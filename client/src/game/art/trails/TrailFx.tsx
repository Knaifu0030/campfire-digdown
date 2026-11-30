/**
 * Cosmetic dig/dash trail. Two pooled InstancedMeshes (structure-of-arrays,
 * zero allocation per frame):
 *   - the trail particles, styled per selected trail (dust / ember / frost /
 *     toxic / royal), emitted lightly while falling and heavily while dashing;
 *   - a faint always-on speed streak that intensifies with fall speed.
 */
import { useMemo, useRef, useEffect } from 'react';
import { useFrame } from '../../perf';
import * as THREE from 'three';
import { sim } from '../../sim/simulation';
import { useGameStore } from '../../useGameStore';
import { MAX_SPEED } from '../../constants';
import { viewDt } from '../../timeScale';
import { sessionAsset } from '../sessionAsset';
import { uploadRange, writeEulerTRS, writeQuatTRS } from '../instancing';

type Shape = 'puff' | 'spark' | 'shard' | 'bubble' | 'glitter';

interface TrailCfg {
  shape: Shape;
  colors: string[];
  glow: number; // colour multiplier for emissive-looking trails
  basic: boolean;
  size: [number, number];
  life: [number, number];
  gravity: number; // world y accel (negative = falls, positive = rises)
  drag: number;
  spreadX: number;
  kickY: number; // initial vy (+ up)
  ambient: number; // particles/sec while falling at max speed
  dash: number; // particles/sec while dashing
  streak: string;
}

const CFG: Record<string, TrailCfg> = {
  dust: {
    shape: 'puff', colors: ['#a88458', '#8f6d46', '#c39a68', '#7a5b3b'], glow: 1, basic: false,
    size: [0.1, 0.2], life: [0.35, 0.65], gravity: 0.6, drag: 2.2, spreadX: 1.2, kickY: 1.4, ambient: 22, dash: 110, streak: '#c39a68',
  },
  ember: {
    shape: 'spark', colors: ['#ff6a1f', '#ffa030', '#ffd060', '#ff4a10'], glow: 1.7, basic: true,
    size: [0.045, 0.09], life: [0.4, 0.8], gravity: 5, drag: 0.8, spreadX: 1.4, kickY: 2.2, ambient: 26, dash: 130, streak: '#ff8a3c',
  },
  frost: {
    shape: 'shard', colors: ['#d8f3ff', '#9fd8ff', '#ffffff', '#7fc4ff'], glow: 1.35, basic: true,
    size: [0.06, 0.12], life: [0.4, 0.75], gravity: -1.2, drag: 1.6, spreadX: 1.6, kickY: 1.2, ambient: 20, dash: 100, streak: '#8fd8ff',
  },
  toxic: {
    shape: 'bubble', colors: ['#7dff4a', '#4fe03a', '#b6ff7a', '#38c25a'], glow: 1.3, basic: true,
    size: [0.07, 0.16], life: [0.5, 0.95], gravity: 2.4, drag: 1.3, spreadX: 1.1, kickY: 1.0, ambient: 18, dash: 85, streak: '#7dff4a',
  },
  royal: {
    shape: 'glitter', colors: ['#b05cff', '#ffd23e', '#e6c0ff', '#ffffff', '#ffd23e'], glow: 1.6, basic: true,
    size: [0.05, 0.1], life: [0.45, 0.9], gravity: -0.5, drag: 1.4, spreadX: 1.8, kickY: 1.5, ambient: 24, dash: 120, streak: '#c58cff',
  },
};

const MAX_P = 420;
const MAX_S = 56;

function makeGeo(shape: Shape): THREE.BufferGeometry {
  switch (shape) {
    case 'puff': return new THREE.IcosahedronGeometry(1, 0);
    case 'spark': return new THREE.OctahedronGeometry(1, 0);
    case 'shard': return new THREE.TetrahedronGeometry(1, 0);
    case 'bubble': return new THREE.IcosahedronGeometry(1, 1);
    case 'glitter': return new THREE.OctahedronGeometry(1, 0);
  }
}

function r(a: number, b: number) {
  return a + Math.random() * (b - a);
}

export default function TrailFx() {
  const trailId = useGameStore((s) => s.meta.selectedTrail);
  const cfg = CFG[trailId] ?? CFG.dust;
  return <TrailInner key={trailId in CFG ? trailId : 'dust'} cfg={cfg} />;
}

function TrailInner({ cfg }: { cfg: TrailCfg }) {
  const pMesh = useRef<THREE.InstancedMesh>(null);
  const sMesh = useRef<THREE.InstancedMesh>(null);

  const pool = useMemo(
    () => ({
      n: 0,
      px: new Float32Array(MAX_P), py: new Float32Array(MAX_P), pz: new Float32Array(MAX_P),
      vx: new Float32Array(MAX_P), vy: new Float32Array(MAX_P), vz: new Float32Array(MAX_P),
      life: new Float32Array(MAX_P), max: new Float32Array(MAX_P), size: new Float32Array(MAX_P),
      cr: new Float32Array(MAX_P), cg: new Float32Array(MAX_P), cb: new Float32Array(MAX_P),
      rot: new Float32Array(MAX_P), rotV: new Float32Array(MAX_P), seed: new Float32Array(MAX_P),
      sn: 0,
      sx: new Float32Array(MAX_S), sy: new Float32Array(MAX_S), sz: new Float32Array(MAX_S),
      sl: new Float32Array(MAX_S), slife: new Float32Array(MAX_S), smax: new Float32Array(MAX_S), sk: new Float32Array(MAX_S),
      accP: 0, accS: 0,
    }),
    [],
  );
  const palette = useMemo(() => cfg.colors.map((c) => new THREE.Color(c)), [cfg]);
  const streakCol = useMemo(() => new THREE.Color(cfg.streak), [cfg]);
  const tmp = useMemo(
    () => ({ m: new THREE.Matrix4(), p: new THREE.Vector3(), q: new THREE.Quaternion(), s: new THREE.Vector3(), e: new THREE.Euler(), c: new THREE.Color() }),
    [],
  );

  // per-trail session asset (art/sessionAsset): reused by every run, never disposed
  const { geo, mat, sGeo, sMat } = useMemo(() => sessionAsset(`trail:${cfg.shape}:${cfg.basic}`, () => {
    const g = makeGeo(cfg.shape);
    const m: THREE.Material = cfg.basic
      ? new THREE.MeshBasicMaterial({ toneMapped: false, transparent: cfg.shape === 'bubble', opacity: cfg.shape === 'bubble' ? 0.78 : 1, depthWrite: cfg.shape !== 'bubble' })
      : new THREE.MeshStandardMaterial({ flatShading: true, roughness: 0.95, metalness: 0 });
    const sg = new THREE.BoxGeometry(0.03, 1, 0.03);
    const sm = new THREE.MeshBasicMaterial({ toneMapped: false, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false });
    return { geo: g, mat: m, sGeo: sg, sMat: sm };
  }), [cfg]);

  const spawn = (x: number, y: number, dash: boolean) => {
    if (pool.n >= MAX_P) return;
    const i = pool.n++;
    const c = palette[(Math.random() * palette.length) | 0];
    const wide = dash ? 1.4 : 1;
    pool.px[i] = x + (Math.random() - 0.5) * 0.7;
    pool.py[i] = y - 0.45 + Math.random() * 1.05;
    pool.pz[i] = 0.1 + Math.random() * 0.5;
    pool.vx[i] = (Math.random() - 0.5) * cfg.spreadX * wide;
    pool.vy[i] = cfg.kickY * (0.6 + Math.random() * 0.8) * (dash ? 1.4 : 1);
    pool.vz[i] = (Math.random() - 0.5) * 0.8;
    pool.max[i] = pool.life[i] = r(cfg.life[0], cfg.life[1]) * (dash ? 1.25 : 1);
    pool.size[i] = r(cfg.size[0], cfg.size[1]) * (dash ? 1.5 : 1.2) * 1.4;
    pool.cr[i] = c.r; pool.cg[i] = c.g; pool.cb[i] = c.b;
    pool.rot[i] = Math.random() * 6.28;
    pool.rotV[i] = (Math.random() - 0.5) * (cfg.shape === 'shard' || cfg.shape === 'glitter' ? 10 : 3);
    pool.seed[i] = Math.random() * 6.28;
  };

  useFrame((state, delta) => {
    const pm = pMesh.current, sm = sMesh.current;
    if (!pm || !sm) return;
    const store = useGameStore.getState();
    const live = store.phase === 'playing' && !store.paused;
    const p = sim.player;
    const dt = viewDt(delta);
    const t = state.clock.elapsedTime;
    const speedRatio = Math.min(1, p.speed / MAX_SPEED);

    if (live && p.alive) {
      const rate = p.dashActive ? cfg.dash : cfg.ambient * Math.max(0.12, speedRatio * speedRatio);
      pool.accP += rate * dt;
      while (pool.accP >= 1) {
        pool.accP -= 1;
        spawn(p.visualX, p.y, p.dashActive);
      }
      // Streaks: faint vertical lines left behind in the world; denser/longer when fast.
      const sRate = speedRatio < 0.2 ? 0 : (p.dashActive ? 60 : 36 * speedRatio);
      pool.accS += sRate * dt;
      while (pool.accS >= 1 && pool.sn < MAX_S) {
        pool.accS -= 1;
        const i = pool.sn++;
        const side = Math.random() < 0.5 ? -1 : 1;
        pool.sx[i] = p.visualX + side * (0.35 + Math.random() * 0.9);
        pool.sy[i] = p.y + 0.6 + Math.random() * 2.0;
        pool.sz[i] = (Math.random() - 0.5) * 0.7;
        pool.sl[i] = 0.4 + p.speed * 0.16 * (p.dashActive ? 1.5 : 1) * (0.6 + Math.random() * 0.8);
        pool.smax[i] = pool.slife[i] = 0.22 + Math.random() * 0.2;
        pool.sk[i] = Math.pow(speedRatio, 1.4) * (p.dashActive ? 0.42 : 0.2);
      }
      pool.accS = Math.min(pool.accS, 2);
    } else if (!live && store.phase !== 'gameover') {
      pool.n = 0;
      pool.sn = 0;
    }

    // Integrate particles (swap-remove).
    for (let i = pool.n - 1; i >= 0; i--) {
      pool.life[i] -= dt;
      if (pool.life[i] <= 0) {
        const l = --pool.n;
        if (i !== l) {
          pool.px[i] = pool.px[l]; pool.py[i] = pool.py[l]; pool.pz[i] = pool.pz[l];
          pool.vx[i] = pool.vx[l]; pool.vy[i] = pool.vy[l]; pool.vz[i] = pool.vz[l];
          pool.life[i] = pool.life[l]; pool.max[i] = pool.max[l]; pool.size[i] = pool.size[l];
          pool.cr[i] = pool.cr[l]; pool.cg[i] = pool.cg[l]; pool.cb[i] = pool.cb[l];
          pool.rot[i] = pool.rot[l]; pool.rotV[i] = pool.rotV[l]; pool.seed[i] = pool.seed[l];
        }
        continue;
      }
      const dr = Math.max(0, 1 - cfg.drag * dt);
      pool.vy[i] += cfg.gravity * dt;
      pool.vx[i] *= dr; pool.vz[i] *= dr; pool.vy[i] *= 1 - cfg.drag * 0.25 * dt;
      if (cfg.shape === 'bubble') pool.vx[i] += Math.sin(t * 7 + pool.seed[i]) * 0.9 * dt;
      pool.px[i] += pool.vx[i] * dt; pool.py[i] += pool.vy[i] * dt; pool.pz[i] += pool.vz[i] * dt;
      pool.rot[i] += pool.rotV[i] * dt;
    }
    const pma = pm.instanceMatrix.array as Float32Array;
    const pca = pm.instanceColor ? (pm.instanceColor.array as Float32Array) : null;
    const glitter = cfg.shape === 'glitter';
    const spark = cfg.shape === 'spark';
    const prevP = pm.count;
    pm.count = pool.n;
    for (let i = 0; i < pool.n; i++) {
      const age = 1 - pool.life[i] / pool.max[i]; // 0 -> 1
      let sc = pool.size[i];
      let sx = 1, sy = 1, sz = 1;
      let bright = 1;
      switch (cfg.shape) {
        case 'puff': sc *= (0.5 + age * 1.1) * (1 - Math.pow(age, 3)); bright = 1 - age * 0.35; break;
        case 'spark': sc *= 1 - age * age; sy = 2.4; bright = 1 - age * 0.5 + Math.sin(t * 40 + pool.seed[i]) * 0.15; break;
        case 'shard': sc *= 1 - Math.pow(age, 2.5); sy = 2.0; bright = 0.8 + 0.4 * Math.abs(Math.sin(pool.rot[i] * 2)); break;
        case 'bubble': sc *= age < 0.85 ? 0.55 + age * 0.6 : 1.2 + (age - 0.85) * 5; if (age > 0.95) sc *= 0.1; bright = 0.85 + 0.25 * Math.sin(t * 9 + pool.seed[i]); break;
        case 'glitter': { const tw = Math.max(0, Math.sin(t * 22 + pool.seed[i] * 5)); sc *= (1 - age * age) * (0.45 + tw * 0.9); sz = 0.25; bright = 0.7 + tw * 0.8; break; }
      }
      const rot = pool.rot[i];
      writeEulerTRS(
        pma, i * 16, pool.px[i], pool.py[i], pool.pz[i],
        glitter ? rot * 0.5 : 0, glitter ? rot : 0, rot * (spark ? 0.15 : 1),
        sc * sx, Math.max(0.0001, sc * sy), Math.max(0.0001, sc * sz),
      );
      const g = cfg.glow * bright;
      if (pca) {
        pca[i * 3] = pool.cr[i] * g;
        pca[i * 3 + 1] = pool.cg[i] * g;
        pca[i * 3 + 2] = pool.cb[i] * g;
      } else {
        tmp.c.setRGB(pool.cr[i] * g, pool.cg[i] * g, pool.cb[i] * g);
        pm.setColorAt(i, tmp.c);
      }
    }
    if (pool.n > 0 || prevP > 0) {
      uploadRange(pm.instanceMatrix, pool.n);
      if (pm.instanceColor) uploadRange(pm.instanceColor, pool.n);
    }

    // Streaks
    for (let i = pool.sn - 1; i >= 0; i--) {
      pool.slife[i] -= dt;
      if (pool.slife[i] <= 0) {
        const l = --pool.sn;
        if (i !== l) {
          pool.sx[i] = pool.sx[l]; pool.sy[i] = pool.sy[l]; pool.sz[i] = pool.sz[l];
          pool.sl[i] = pool.sl[l]; pool.slife[i] = pool.slife[l]; pool.smax[i] = pool.smax[l]; pool.sk[i] = pool.sk[l];
        }
      }
    }
    const prevS = sm.count;
    sm.count = pool.sn;
    const sma = sm.instanceMatrix.array as Float32Array;
    const scr = streakCol.r, scg = streakCol.g, scb = streakCol.b;
    for (let i = 0; i < pool.sn; i++) {
      const k = pool.slife[i] / pool.smax[i];
      const fade = Math.sin(Math.min(1, k) * Math.PI);
      writeQuatTRS(sma, i * 16, pool.sx[i], pool.sy[i], pool.sz[i], 0, 0, 0, 1, 1, pool.sl[i], 1);
      const g = pool.sk[i] * fade;
      tmp.c.setRGB(scr * g, scg * g, scb * g);
      sm.setColorAt(i, tmp.c);
    }
    if (pool.sn > 0 || prevS > 0) {
      uploadRange(sm.instanceMatrix, pool.sn);
      if (sm.instanceColor) uploadRange(sm.instanceColor, pool.sn);
    }
  });

  return (
    <>
      <instancedMesh ref={pMesh} args={[geo, mat, MAX_P]} frustumCulled={false} />
      <instancedMesh ref={sMesh} args={[sGeo, sMat, MAX_S]} frustumCulled={false} renderOrder={3} />
    </>
  );
}
