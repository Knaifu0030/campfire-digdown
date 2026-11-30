import { describe, it, expect, beforeEach } from 'vitest';
import * as THREE from 'three';
import { writeEulerTRS, writeQuatTRS } from '../art/instancing';
import { LOW_TIER, getTier, setTier, TIERS } from '../art/quality';
import { feedGovernor, resetGovernor } from '../perfGovernor';
import { advanceSim, playerRenderY, renderLerp, startRun } from '../session';
import { sim, FIXED_DT, type SimInput } from '../sim/simulation';

describe('art/instancing writers match three', () => {
  const rnd = (() => {
    let s = 12345;
    return () => ((s = (s * 16807) % 2147483647) / 2147483647);
  })();

  it('writeEulerTRS == Matrix4.compose(pos, quat(euler XYZ), scale)', () => {
    const a = new Float32Array(16);
    const m = new THREE.Matrix4();
    for (let k = 0; k < 200; k++) {
      const p = new THREE.Vector3(rnd() * 10 - 5, rnd() * 10 - 5, rnd() * 10 - 5);
      const e = new THREE.Euler(rnd() * 7, rnd() * 7, rnd() * 7);
      const s = new THREE.Vector3(rnd() + 0.1, rnd() + 0.1, rnd() + 0.1);
      m.compose(p, new THREE.Quaternion().setFromEuler(e), s);
      writeEulerTRS(a, 0, p.x, p.y, p.z, e.x, e.y, e.z, s.x, s.y, s.z);
      for (let i = 0; i < 16; i++) expect(a[i]).toBeCloseTo(m.elements[i], 5);
    }
  });

  it('writeQuatTRS == Matrix4.compose(pos, quat, scale)', () => {
    const a = new Float32Array(32);
    const m = new THREE.Matrix4();
    for (let k = 0; k < 200; k++) {
      const p = new THREE.Vector3(rnd(), rnd(), rnd());
      const q = new THREE.Quaternion(rnd() - 0.5, rnd() - 0.5, rnd() - 0.5, rnd() - 0.5).normalize();
      const s = new THREE.Vector3(rnd() + 0.1, rnd() + 0.1, rnd() + 0.1);
      m.compose(p, q, s);
      writeQuatTRS(a, 16, p.x, p.y, p.z, q.x, q.y, q.z, q.w, s.x, s.y, s.z);
      for (let i = 0; i < 16; i++) expect(a[16 + i]).toBeCloseTo(m.elements[i], 5);
    }
  });
});

describe('frame-time governor (perfGovernor)', () => {
  beforeEach(() => {
    resetGovernor();
    setTier(0);
  });

  /** Feed `secs` of frames of `ms` each starting at `t0` (ms), in a run (or the menu); returns the end time. */
  const run = (t0: number, secs: number, ms: number, playing = true) => {
    let t = t0;
    const n = Math.round((secs * 1000) / ms);
    for (let i = 0; i < n; i++) {
      t += ms;
      feedGovernor(t, ms, playing, playing);
    }
    return t;
  };
  /** A 60 Hz device: the menu runs at vsync, which teaches the governor the display rate. */
  const menu60 = () => run(0, 3, 1000 / 60, false);

  it('steps down one tier when frames are slow, then waits at least 5 s before the next step', () => {
    let t = run(menu60(), 2.5, 30); // ~33 fps in the run
    expect(getTier()).toBe(1);
    t = run(t, 3, 30); // < 5 s since the change
    expect(getTier()).toBe(1);
    t = run(t, 3, 30);
    expect(getTier()).toBe(2);
    run(t, 60, 30);
    expect(getTier()).toBe(LOW_TIER);
  });

  it('does not step down when the display itself is slow (frames locked at a 30 Hz refresh)', () => {
    const t = run(0, 3, 1000 / 30, false);
    run(t, 20, 1000 / 30);
    expect(getTier()).toBe(0);
  });

  it('steps back up only after 10 s at vsync, and never oscillates on a tier that failed twice', () => {
    let t = run(menu60(), 2.5, 30);
    expect(getTier()).toBe(1);
    t = run(t, 9, 1000 / 60);
    expect(getTier()).toBe(1); // not yet 10 s
    t = run(t, 3, 1000 / 60);
    expect(getTier()).toBe(0);
    t = run(t, 6, 30); // fails again at tier 0
    expect(getTier()).toBe(1);
    t = run(t, 30, 1000 / 60);
    expect(getTier()).toBe(1); // tier 0 failed twice: stays at 1
  });

  it('ignores long frames (tab switch, GC) instead of counting them', () => {
    let t = menu60();
    for (let i = 0; i < 20; i++) {
      t += 400;
      feedGovernor(t, 400);
      t = run(t, 0.3, 1000 / 60);
    }
    expect(getTier()).toBe(0);
  });

  it('ladder: every step keeps the cheaper settings of the previous one', () => {
    for (let i = 1; i < TIERS.length; i++) {
      const a = TIERS[i - 1];
      const b = TIERS[i];
      expect(b.dprMax).toBeLessThanOrEqual(a.dprMax);
      expect(b.msaa).toBeLessThanOrEqual(a.msaa);
      expect(b.bloomLevels).toBeLessThanOrEqual(a.bloomLevels);
      expect(b.fxScale).toBeLessThanOrEqual(a.fxScale);
      expect(Number(b.denseProps)).toBeLessThanOrEqual(Number(a.denseProps));
      expect(Number(b.shadows)).toBeLessThanOrEqual(Number(a.shadows));
    }
  });
});

describe('render interpolation (session.renderLerp)', () => {
  const none: SimInput = { moveLeft: false, moveRight: false, dash: false };

  it('draws the player between the last two sim states, never ahead of the sim', () => {
    startRun({ mode: 'normal', seed: 7 });
    for (let f = 0; f < 120; f++) {
      advanceSim(1 / 90, none);
      const y = playerRenderY();
      const lo = Math.min(renderLerp.prevY, sim.player.y);
      const hi = Math.max(renderLerp.prevY, sim.player.y);
      expect(renderLerp.alpha).toBeGreaterThanOrEqual(0);
      expect(renderLerp.alpha).toBeLessThan(1 + 1e-9);
      expect(y).toBeGreaterThanOrEqual(lo - 1e-9);
      expect(y).toBeLessThanOrEqual(hi + 1e-9);
    }
  });

  it('90 Hz frames give an even on-screen speed (no 1,1,2-step beat)', () => {
    startRun({ mode: 'normal', seed: 7 });
    sim.powerups.shield = 999;
    let last = playerRenderY();
    const steps: number[] = [];
    for (let f = 0; f < 90; f++) {
      advanceSim(1 / 90, none);
      const y = playerRenderY();
      if (f > 10) steps.push(last - y);
      last = y;
    }
    const mean = steps.reduce((a, b) => a + b, 0) / steps.length;
    // without interpolation the per-frame motion alternates 1, 1, 2 steps (+-33 %)
    for (const s of steps) expect(Math.abs(s - mean)).toBeLessThan(mean * 0.12 + FIXED_DT * 0.05);
  });
});
