/** Surface diorama pieces: ground slabs with the shaft cut-away, rocks, grass, stump, lantern. */
import { useMemo, useRef } from 'react';
import { useFrame } from '../../perf';
import * as THREE from 'three';
import { MeshBuilder } from '../tools/meshBuilder';
import { mulberry32 } from './rng';
import { sessionAsset } from '../sessionAsset';

export const SHAFT_HALF = 4.7;
export const GROUND_Y = 0.05;

function stdMat(o: THREE.MeshStandardMaterialParameters = {}) {
  return new THREE.MeshStandardMaterial({ vertexColors: true, flatShading: true, roughness: 0.9, metalness: 0, ...o });
}

export function GroundAndShaft() {
  const art = useMemo(() => sessionAsset('menu:ground', () => {
    const b = new MeshBuilder(0.8);
    const rnd = mulberry32(21);
    const DIRT = '#7a5030';
    const GRASS = '#3b5a38';
    const STRATA = ['#8a5c38', '#6a4328', '#94663f', '#5e3b24', '#a2714a'];
    for (const side of [-1, 1]) {
      const x0 = SHAFT_HALF, x1 = 46;
      const cx = side * (x0 + x1) / 2, sx = x1 - x0;
      b.box(cx, -20, -2.75, sx, 40, 18.5, DIRT);
      // grass cap with a slightly raised rim at the shaft lip
      b.box(cx, GROUND_Y - 0.17, -2.75, sx, 0.4, 18.5, GRASS);
      b.box(side * (SHAFT_HALF + 0.12), GROUND_Y - 0.1, 2.9, 0.55, 0.4, 7.3, '#4a6e44');
      // exposed strata stripes on the front face (z = +10)
      let y = -0.7;
      while (y > -34) {
        const h = 0.35 + rnd() * 1.1;
        b.box(cx + (rnd() - 0.5) * 2, y - h / 2, 6.53, sx * (0.5 + rnd() * 0.5), h, 0.12, STRATA[(rnd() * STRATA.length) | 0]);
        y -= h + 0.3 + rnd() * 1.4;
      }
      // pebbles + embedded stones in the cut face
      for (let i = 0; i < 70; i++) {
        const px = side * (x0 + 1 + rnd() * (sx - 2));
        const py = -0.8 - rnd() * 32;
        const s = 0.12 + rnd() * 0.3;
        b.blob(px, py, 6.55, s * 1.3, s, s * 0.7, rnd() < 0.5 ? '#7d7f8c' : '#9a8a72', 0, rnd() * 6);
      }
      // a few buried gems winking in the cut face
      for (let i = 0; i < 5; i++) {
        const px = side * (x0 + 1.2 + rnd() * 14);
        b.gem(px, -1.5 - rnd() * 8, 6.6, 0.11, 0.15, 0.08, ['#3ee6ff', '#ffd23e', '#ff5fa8'][i % 3], rnd());
      }
    }
    // back wall of the shaft + shaft side-wall tint
    b.box(0, -20, -1.25, SHAFT_HALF * 2 + 0.2, 40, 0.5, '#2c1b11');
    // rim stones
    for (const side of [-1, 1]) {
      for (let i = 0; i < 6; i++) {
        const z = -0.8 + i * 1.1 + rnd() * 0.4;
        b.blob(side * (SHAFT_HALF - 0.1), GROUND_Y + 0.12, z, 0.38 + rnd() * 0.2, 0.2, 0.55 + rnd() * 0.3, '#8a8f9e', 0, rnd() * 6, 0.95);
      }
    }
    // timber braces at the mouth
    for (const side of [-1, 1]) {
      b.box(side * (SHAFT_HALF - 0.25), GROUND_Y - 1.3, 5.8, 0.35, 2.6, 0.5, '#6b4423');
      b.box(side * (SHAFT_HALF - 0.25), GROUND_Y - 0.15, 5.8, 0.55, 0.22, 0.7, '#8a5a2b');
    }
    return { geo: b.build(), mat: stdMat() };
  }), []);
  const { geo, mat } = art;
  return <mesh geometry={geo} material={mat} receiveShadow castShadow />;
}

export function Scatter({ campX }: { campX: number }) {
  const art = useMemo(() => sessionAsset(`menu:scatter:${campX}`, () => {
    const rnd = mulberry32(5);
    const rb = new MeshBuilder(1);
    const gb = new MeshBuilder(0.6);
    const fb = new MeshBuilder(0.3);
    const avoid = (x: number, z: number) => Math.abs(x - campX) < 1.6 && Math.abs(z - 2.2) < 1.6;
    // rocks
    const clusters: [number, number][] = [[6.2, 4.4], [12.8, 3.8], [15.5, 0.5], [-17, 3], [-16.5, -2], [19, 3]];
    for (const [cx, cz] of clusters) {
      const n = 3 + ((rnd() * 3) | 0);
      for (let i = 0; i < n; i++) {
        const s = 0.18 + rnd() * 0.45;
        const x = cx + (rnd() - 0.5) * 2.2, z = cz + (rnd() - 0.5) * 1.6;
        if (avoid(x, z)) continue;
        const tint = ['#767b8e', '#666b80', '#8a8fa3', '#5a5f74'][(rnd() * 4) | 0];
        rb.blob(x, GROUND_Y + s * 0.32, z, s * 1.2, s * 0.8, s, tint, 0, rnd() * 6);
        if (rnd() < 0.5) rb.blob(x + s * 0.3, GROUND_Y + s * 0.9, z, s * 0.3, s * 0.12, s * 0.22, '#4f8a5a', 0, rnd() * 6, 0.8); // moss cap
      }
    }
    // grass tufts
    for (let i = 0; i < 150; i++) {
      const side = rnd() < 0.5 ? -1 : 1;
      const x = side * (SHAFT_HALF + 0.8 + rnd() * 26);
      const z = -6 + rnd() * 11.8;
      if (avoid(x, z)) continue;
      const blades = 4 + ((rnd() * 3) | 0);
      for (let k = 0; k < blades; k++) {
        const a = (k / blades) * Math.PI * 2 + rnd();
        const h = 0.35 + rnd() * 0.55;
        const lean = (rnd() - 0.3) * 0.5;
        const bx = x + Math.cos(a) * 0.12, bz = z + Math.sin(a) * 0.12;
        const col = ['#3f7a4e', '#4c8f57', '#336a45', '#5ea35f'][(rnd() * 4) | 0];
        const base = GROUND_Y;
        gb.tri([bx - 0.05, base, bz], [bx + 0.05, base, bz], [bx + lean, base + h, bz], col, [bx, base - 1, bz + 1]);
        gb.tri([bx, base, bz - 0.05], [bx, base, bz + 0.05], [bx + lean, base + h, bz], col, [bx - 1, base - 1, bz]);
      }
      if (rnd() < 0.18) {
        const fx = x + (rnd() - 0.5) * 0.4;
        fb.cyl(fx, GROUND_Y + 0.22, z, 0.015, 0.015, 0.44, 3, '#3f7a4e', undefined, false);
        fb.gem(fx, GROUND_Y + 0.48, z, 0.1, 0.1, 0.06, ['#ffd23e', '#ff8a9a', '#cfd8ff'][(rnd() * 3) | 0], 0);
      }
    }
    const mm = stdMat();
    const gm = stdMat({ side: THREE.DoubleSide, roughness: 1 });
    const flm = new THREE.MeshBasicMaterial({ vertexColors: true, toneMapped: false });
    return { rocks: rb.build(), grass: gb.build(), flowers: fb.build(), mats: { mm, gm, flm } };
  }), [campX]);
  const { rocks, grass, flowers, mats } = art;
  return (
    <>
      <mesh geometry={rocks} material={mats.mm} castShadow receiveShadow />
      <mesh geometry={grass} material={mats.gm} receiveShadow />
      <mesh geometry={flowers} material={mats.flm} />
    </>
  );
}

/** Wooden post with a hanging glass lantern; flickers. */
export function Lantern({ position }: { position: [number, number, number] }) {
  const light = useRef<THREE.PointLight>(null);
  const glowMat = useRef<THREE.MeshBasicMaterial>(null);
  const art = useMemo(() => sessionAsset('menu:lantern', () => {
    const p = new MeshBuilder(0.8);
    p.cyl(0, 1.0, 0, 0.09, 0.12, 2.0, 5, '#5a3a22', '#6b4630');
    p.box(0.4, 1.95, 0, 0.9, 0.1, 0.1, '#5a3a22');
    p.box(0.16, 1.84, 0, 0.5, 0.06, 0.06, '#4a2e1c', -0.7);
    p.blob(0, 0.04, 0, 0.5, 0.18, 0.4, '#6a6f80', 0);
    const l = new MeshBuilder(0.5);
    l.box(0.8, 1.45, 0, 0.3, 0.05, 0.3, '#2a2420'); // base plate
    l.box(0.8, 1.78, 0, 0.34, 0.05, 0.34, '#2a2420'); // roof
    l.cone(0.8, 1.8, 1.92, 0, 0.17, 4, '#2a2420');
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) l.box(0.8 + sx * 0.13, 1.62, sz * 0.13, 0.03, 0.3, 0.03, '#2a2420');
    l.cyl(0.8, 1.97, 0, 0.012, 0.012, 0.12, 3, '#2a2420', undefined, false);
    const g = new MeshBuilder(0);
    g.box(0.8, 1.62, 0, 0.22, 0.28, 0.22, '#ffcf6a');
    return { post: p.build(), lamp: { frame: l.build(), glow: g.build() }, mats: { std: stdMat() } };
  }), []);
  const { post, lamp, mats } = art;
  useFrame((s) => {
    const t = s.clock.elapsedTime;
    const f = 0.88 + Math.sin(t * 9) * 0.05 + Math.sin(t * 23.3) * 0.04;
    if (light.current) light.current.intensity = 1.6 * f;
    if (glowMat.current) glowMat.current.color.setRGB(1.4 * f, 1.0 * f, 0.4 * f);
  });
  return (
    <group position={position}>
      <mesh geometry={post} material={mats.std} castShadow receiveShadow />
      <mesh geometry={lamp.frame} material={mats.std} castShadow />
      <mesh geometry={lamp.glow}>
        <meshBasicMaterial ref={glowMat} vertexColors toneMapped={false} />
      </mesh>
      <pointLight ref={light} position={[0.8, 1.6, 0.5]} color="#ffb85a" intensity={1.6} distance={9} decay={2} />
    </group>
  );
}

/** Small cut log used as a seat. */
export function Stump({ position, rotY = 0 }: { position: [number, number, number]; rotY?: number }) {
  const art = useMemo(() => sessionAsset('menu:stump', () => {
    const b = new MeshBuilder(0.9);
    b.cyl(0, 0.3, 0, 0.36, 0.42, 0.6, 7, '#5e3d25', '#6b4630');
    b.cyl(0, 0.61, 0, 0.34, 0.34, 0.03, 7, '#c79a62', '#b88a54');
    return { geo: b.build(), mat: stdMat() };
  }), []);
  const { geo, mat } = art;
  return <mesh geometry={geo} material={mat} position={position} rotation={[0, rotY, 0]} castShadow receiveShadow />;
}
