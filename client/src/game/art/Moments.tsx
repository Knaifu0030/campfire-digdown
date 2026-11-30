import { useEffect, useMemo, useRef } from 'react';
import { sessionAsset } from './sessionAsset';
import { useFrame } from '../perf';
import * as THREE from 'three';
import { getCurrentRow, sim } from '../sim/simulation';
import { useGameStore } from '../useGameStore';
import { getRowY } from '../constants';
import { BIOMES } from './palette';
import { createBiomeBlend, getBiomeBlend } from './biome';
import { dispatchBiomeArrival, MILESTONE_EVENT } from './biomeEvents';
import { addTrauma, triggerFlash, triggerSweep, fxGeneration } from '../fx';
import { emitBiomeMotes, emitRing } from '../vfx';
import { viewDt } from '../timeScale';

const MILESTONE_EVERY = 100;
const RING_R = 4.35;

/**
 * Scene moments tied to depth:
 *  - biome arrival (1.5 s): accent flash + light sweep + drifting motes + ring,
 *    and the `digdown:biome` DOM event for the HUD banner;
 *  - a ring of light every 100 m at that row that the player falls through.
 */
export default function Moments() {
  const ctx = useMemo(() => sessionAsset('moments', () => {
    const geo = new THREE.TorusGeometry(RING_R, 0.05, 4, 40);
    geo.rotateX(Math.PI / 2);
    const mat = new THREE.MeshBasicMaterial({
      color: new THREE.Color(1, 1, 1), toneMapped: false, fog: false, transparent: true, depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.frustumCulled = false;
    mesh.visible = false;
    mesh.renderOrder = 6;
    return { geo, mat, mesh, blend: createBiomeBlend(), c: new THREE.Color() };
  }), []);
  // ctx is a session asset (art/sessionAsset): reused by every run, never disposed

  const s = useRef({ lastRow: -1, next: MILESTONE_EVERY, pass: -1, passRow: 0, gen: -1 });

  useFrame((_st, delta) => {
    const store = useGameStore.getState();
    if (store.phase !== 'playing' || store.paused) return;
    const st = s.current;
    const row = getCurrentRow();
    const dt = viewDt(delta);

    if (st.gen !== fxGeneration.n || row < st.lastRow - 3) {
      // new run (or the player was moved up): re-arm
      st.gen = fxGeneration.n;
      st.lastRow = row;
      st.next = Math.floor(row / MILESTONE_EVERY) * MILESTONE_EVERY + MILESTONE_EVERY;
      st.pass = -1;
    }

    // --- biome arrival
    if (row > st.lastRow) {
      for (let k = 1; k < BIOMES.length; k++) {
        const b = BIOMES[k];
        if (st.lastRow < b.startDepth && row >= b.startDepth) {
          const accent = new THREE.Color(b.accent);
          dispatchBiomeArrival({ id: b.id, name: b.name, index: k, depth: b.startDepth });
          triggerFlash(accent.r * 1.4, accent.g * 1.4, accent.b * 1.4, 0.26, 1.8);
          triggerSweep(accent.r * 2, accent.g * 2, accent.b * 2, 1.5);
          emitBiomeMotes([accent.r * 2.2, accent.g * 2.2, accent.b * 2.2]);
          addTrauma(0.15);
          emitRing(sim.player.visualX, sim.player.y, 0.55, 0.8, 7, [accent.r * 1.3, accent.g * 1.3, accent.b * 1.3], 0.8);
        }
      }
    }

    // --- 100 m ring
    if (row >= st.next) {
      st.pass = 0;
      st.passRow = st.next;
      window.dispatchEvent(new CustomEvent(MILESTONE_EVENT, { detail: { depth: st.next } }));
      st.next += MILESTONE_EVERY;
      if (row >= st.next) st.next = Math.floor(row / MILESTONE_EVERY) * MILESTONE_EVERY + MILESTONE_EVERY;
    }
    st.lastRow = row;

    const m = ctx.mesh;
    let showRow = st.next;
    let k = 0; // brightness 0..1
    let grow = 1;
    if (st.pass >= 0) {
      st.pass += dt / 0.9;
      if (st.pass >= 1) st.pass = -1;
      else {
        showRow = st.passRow;
        k = 1 - st.pass;
        grow = 1 + st.pass * 0.45;
      }
    }
    if (st.pass < 0) {
      const ahead = showRow - row;
      k = ahead < 26 ? Math.min(1, (26 - ahead) / 18) * 0.7 : 0;
    }
    m.visible = k > 0.01;
    if (!m.visible) return;
    const bl = getBiomeBlend(showRow, ctx.blend);
    ctx.c.copy(bl.accent);
    ctx.c.r += (1 - ctx.c.r) * 0.35;
    ctx.c.g += (1 - ctx.c.g) * 0.35;
    ctx.c.b += (1 - ctx.c.b) * 0.35;
    ctx.c.multiplyScalar(1.4 * k);
    ctx.mat.color.copy(ctx.c);
    m.position.set(0, getRowY(showRow), 0);
    m.scale.set(grow, 1, grow);
  }, 2);

  return <primitive object={ctx.mesh} />;
}
