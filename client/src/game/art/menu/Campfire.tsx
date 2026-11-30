/** Low-poly campfire: stone ring, stacked logs, animated flame tongues, rising embers, flickering light. */
import { useMemo, useRef } from 'react';
import { useFrame } from '../../perf';
import * as THREE from 'three';
import { MeshBuilder, ringXZ, type V3 } from '../tools/meshBuilder';
import { mulberry32 } from './rng';
import { sessionAsset } from '../sessionAsset';

function flameTongue(h: number, r: number, seed: number): THREE.BufferGeometry {
  const rnd = mulberry32(seed);
  const rings: V3[][] = [];
  const N = 6;
  const bottom = new THREE.Color('#ffe58a'), mid = new THREE.Color('#ff9a24'), top = new THREE.Color('#ff3d12');
  const cols: THREE.Color[] = [];
  for (let i = 0; i <= N; i++) {
    const t = i / N;
    const w = Math.sin(Math.PI * Math.min(1, Math.pow(t, 0.75) * 0.92 + 0.04)) * r * (1 - t * 0.2);
    const sway = Math.sin(t * 3 + seed) * 0.12 * t * h;
    rings.push(ringXZ(5, Math.max(0.003, w), Math.max(0.003, w), t * h, sway, 0, rnd() * 0.5));
    cols.push(t < 0.4 ? bottom.clone().lerp(mid, t / 0.4) : mid.clone().lerp(top, (t - 0.4) / 0.6));
  }
  const b = new MeshBuilder(0);
  b.loft(rings, (_s, band) => cols[band].clone().lerp(cols[band + 1], 0.5), null, null);
  const g = b.build();
  const pa = g.getAttribute('position');
  const ca = g.getAttribute('color');
  const c = new THREE.Color();
  for (let i = 0; i < pa.count; i++) {
    const t = Math.min(1, Math.max(0, pa.getY(i) / h));
    if (t < 0.45) c.copy(bottom).lerp(mid, t / 0.45);
    else c.copy(mid).lerp(top, (t - 0.45) / 0.55);
    ca.setXYZ(i, c.r, c.g, c.b);
  }
  return g;
}

const EMBERS = 36;

export default function Campfire({ position, scale = 1 }: { position: [number, number, number]; scale?: number }) {
  const flames = useRef<THREE.Mesh[]>([]);
  const light = useRef<THREE.PointLight>(null);
  const light2 = useRef<THREE.PointLight>(null);
  const glow = useRef<THREE.Mesh>(null);
  const emberMesh = useRef<THREE.InstancedMesh>(null);
  const coalMat = useRef<THREE.MeshBasicMaterial>(null);

  const art = useMemo(() => sessionAsset('menu:campfire', () => {
    const b = new MeshBuilder(0.8);
    // teepee of logs
    const BARK = ['#4a2e1c', '#5a3a22', '#3a2416'];
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * Math.PI * 2 + 0.3;
      const lean = 0.62;
      const len = 1.15;
      const cx = Math.cos(a) * 0.32, cz = Math.sin(a) * 0.32;
      // log as a lofted tilted cylinder, bottom outward on the ground
      const bx = Math.cos(a) * 0.62, bz = Math.sin(a) * 0.62;
      const tx = bx - Math.cos(a) * Math.sin(lean) * len, tz = bz - Math.sin(a) * Math.sin(lean) * len;
      const ty = 0.1 + Math.cos(lean) * len;
      const dir = new THREE.Vector3(tx - bx, ty - 0.1, tz - bz).normalize();
      const up = new THREE.Vector3(0, 1, 0);
      const u = new THREE.Vector3().crossVectors(dir, up).normalize();
      if (u.lengthSq() < 0.01) u.set(1, 0, 0);
      const v = new THREE.Vector3().crossVectors(dir, u).normalize();
      const mk = (px: number, py: number, pz: number, rad: number): V3[] => {
        const ring: V3[] = [];
        for (let k = 0; k < 6; k++) {
          const ang = (k / 6) * Math.PI * 2;
          ring.push([px + (u.x * Math.cos(ang) + v.x * Math.sin(ang)) * rad, py + (u.y * Math.cos(ang) + v.y * Math.sin(ang)) * rad, pz + (u.z * Math.cos(ang) + v.z * Math.sin(ang)) * rad]);
        }
        return ring;
      };
      const rr = 0.11 + (i % 2) * 0.02;
      b.loft([mk(bx, 0.1, bz, rr), mk((bx + tx) / 2, (0.1 + ty) / 2, (bz + tz) / 2, rr * 0.95), mk(tx, ty, tz, rr * 0.8)], (s) => BARK[(s + i) % 3], '#d8a468', '#2a1810');
      void cx; void cz;
    }
    // two horizontal logs at the base
    b.box(0, 0.12, 0.55, 1.5, 0.2, 0.2, '#3a2416', 0.1);
    b.box(0.1, 0.12, -0.55, 1.4, 0.2, 0.2, '#4a2e1c', -0.08);
    // ash bed
    b.cyl(0, 0.03, 0, 0.78, 0.9, 0.08, 9, '#2a2220', '#352c28');
    // stone ring
    const rnd = mulberry32(9);
    const sb = new MeshBuilder(1);
    for (let i = 0; i < 11; i++) {
      const a = (i / 11) * Math.PI * 2 + rnd() * 0.2;
      const rad = 1.1 + rnd() * 0.12;
      const s = 0.2 + rnd() * 0.12;
      sb.blob(Math.cos(a) * rad, 0.1 + s * 0.2, Math.sin(a) * rad, s * 1.25, s * 0.85, s, ['#7b8094', '#656a7f', '#8a8fa3'][i % 3], 0, rnd() * 6);
    }
    // flame tongues
    const defs: { x: number; z: number; h: number; r: number }[] = [
      { x: 0, z: 0, h: 1.75, r: 0.3 },
      { x: 0.25, z: 0.1, h: 1.25, r: 0.22 },
      { x: -0.22, z: 0.12, h: 1.35, r: 0.22 },
      { x: 0.05, z: -0.25, h: 1.15, r: 0.2 },
      { x: -0.1, z: 0.28, h: 0.95, r: 0.18 },
      { x: 0.3, z: -0.15, h: 0.8, r: 0.15 },
    ];
    const tg = defs.map((d, i) => ({ ...d, geo: flameTongue(d.h, d.r, i * 13 + 2) }));
    const fm = new THREE.MeshBasicMaterial({ vertexColors: true, toneMapped: false, side: THREE.DoubleSide });
    const eg = new THREE.OctahedronGeometry(1, 0);
    const em = new THREE.MeshBasicMaterial({ color: new THREE.Color(1.6, 0.7, 0.2), toneMapped: false });
    const ga = new THREE.MeshBasicMaterial({ color: new THREE.Color('#ff7a2a'), transparent: true, opacity: 0.32, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false });
    const gg = new THREE.CircleGeometry(1, 20);
    const std = new THREE.MeshStandardMaterial({ vertexColors: true, flatShading: true, roughness: 0.95 });
    const st = new THREE.MeshStandardMaterial({ vertexColors: true, flatShading: true, roughness: 0.9 });
    const emberState = Array.from({ length: EMBERS }, () => ({ x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, life: Math.random() * 2, max: 2, s: 0.04 }));
    return {
      logs: { geo: b.build(), mat: std }, stones: { geo: sb.build(), mat: st }, tongues: tg, flameMat: fm,
      emberGeo: eg, emberMat: em, glowMatA: ga, glowGeo: gg, ember: emberState,
    };
  }), []);
  const { logs, stones, tongues, flameMat, emberGeo, emberMat, glowMatA, glowGeo, ember } = art;

  const tmp = useMemo(() => ({ m: new THREE.Matrix4(), p: new THREE.Vector3(), q: new THREE.Quaternion(), s: new THREE.Vector3() }), []);

  useFrame((state, delta) => {
    const t = state.clock.elapsedTime;
    const dt = Math.min(delta, 0.05);
    const n = (a: number, ph: number) => Math.sin(t * a + ph) * 0.5 + Math.sin(t * a * 2.31 + ph * 1.7) * 0.3 + Math.sin(t * a * 4.9 + ph * 0.6) * 0.2;
    for (let i = 0; i < flames.current.length; i++) {
      const f = flames.current[i];
      if (!f) continue;
      const k = 0.85 + n(5 + i * 0.7, i * 2.1) * 0.35;
      f.scale.set(1 + n(7, i) * 0.12, Math.max(0.35, k), 1 + n(6, i + 3) * 0.12);
      f.rotation.z = n(3 + i * 0.4, i) * 0.16;
      f.rotation.x = n(2.5 + i * 0.3, i + 5) * 0.12;
    }
    const fl = 1 + n(9, 1) * 0.35;
    if (light.current) light.current.intensity = 7 * fl;
    if (light2.current) light2.current.intensity = 2.2 * (1 + n(13, 4) * 0.3);
    if (glow.current) {
      const s = 3.2 * (1 + n(4, 2) * 0.06);
      glow.current.scale.set(s, s, 1);
    }
    glowMatA.opacity = 0.26 + n(6, 2) * 0.08;
    if (coalMat.current) coalMat.current.color.setRGB(1.2 + n(8, 3) * 0.3, 0.35, 0.08);

    const im = emberMesh.current;
    if (im) {
      for (let i = 0; i < EMBERS; i++) {
        const e = ember[i];
        e.life -= dt;
        if (e.life <= 0) {
          const a = Math.random() * Math.PI * 2, r = Math.random() * 0.35;
          e.x = Math.cos(a) * r; e.z = Math.sin(a) * r; e.y = 0.5 + Math.random() * 0.6;
          e.vx = (Math.random() - 0.5) * 0.5; e.vz = (Math.random() - 0.5) * 0.3; e.vy = 0.9 + Math.random() * 1.6;
          e.max = e.life = 1.4 + Math.random() * 2.2; e.s = 0.025 + Math.random() * 0.035;
        }
        e.x += (e.vx + Math.sin(t * 2.5 + i) * 0.35) * dt; e.y += e.vy * dt; e.z += e.vz * dt;
        const k = e.life / e.max;
        const sc = e.s * Math.min(1, k * 3) * (0.6 + 0.4 * Math.sin(t * 20 + i));
        tmp.p.set(e.x, e.y, e.z);
        tmp.s.set(sc, sc * 1.6, sc);
        tmp.m.compose(tmp.p, tmp.q, tmp.s);
        im.setMatrixAt(i, tmp.m);
      }
      im.instanceMatrix.needsUpdate = true;
    }
  });

  return (
    <group position={position} scale={scale}>
      <mesh geometry={logs.geo} material={logs.mat} castShadow receiveShadow />
      <mesh geometry={stones.geo} material={stones.mat} castShadow receiveShadow />
      {tongues.map((d, i) => (
        <mesh key={i} ref={(m) => { if (m) flames.current[i] = m; }} geometry={d.geo} material={flameMat} position={[d.x, 0.14, d.z]} />
      ))}
      <instancedMesh ref={emberMesh} args={[emberGeo, emberMat, EMBERS]} frustumCulled={false} />
      <mesh ref={glow} geometry={glowGeo} material={glowMatA} rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.06, 0]} renderOrder={2} />
      <mesh position={[0, 0.1, 0]} rotation={[-Math.PI / 2, 0, 0]}>
        <circleGeometry args={[0.42, 9]} />
        <meshBasicMaterial ref={coalMat} color="#ff5a14" toneMapped={false} />
      </mesh>
      <pointLight ref={light} position={[0, 1.1, 0.6]} color="#ff8a3a" intensity={7} distance={20} decay={2} castShadow={false} />
      <pointLight ref={light2} position={[0, 0.5, 2.2]} color="#ffb060" intensity={2.2} distance={8} decay={2} />
    </group>
  );
}
