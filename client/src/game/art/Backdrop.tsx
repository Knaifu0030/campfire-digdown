import { useEffect, useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import { sim } from '../sim/simulation';
import { useGameStore } from '../useGameStore';
import { ROW_SPACING } from '../constants';
import { createBiomeBlend, getBiomeBlend } from './biome';
import { finish, jitter, merge } from './geo';
import { hash3, hashByte } from './rng';
import { makeArtMaterial } from './materials';

const CAP = 64;

interface Layer {
  /** Parallax factor: fraction of the player's motion the layer scrolls at. */
  f: number;
  spacing: number;
  z: number;
  perSlot: number;
  xMin: number;
  xMax: number;
  dark: number;
}

const LAYERS: Layer[] = [
  { f: 0.86, spacing: 9, z: -13, perSlot: 2, xMin: 9, xMax: 24, dark: 0.75 },
  { f: 0.66, spacing: 11, z: -27, perSlot: 3, xMin: 0, xMax: 36, dark: 0.55 },
];

function spire(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const body = new THREE.CylinderGeometry(1.1, 3.4, 18, 5, 3);
  jitter(body, new THREE.Vector3(0.7, 0.8, 0.7), 91);
  parts.push(finish(body, { hi: 1.3, lo: 0.6, facet: 0.12 }));
  const tip = new THREE.ConeGeometry(1.1, 5, 5, 1);
  tip.translate(0.2, 11.4, 0);
  jitter(tip, 0.25, 92);
  parts.push(finish(tip, { hi: 1.3, lo: 0.6, facet: 0.12 }));
  return merge(parts);
}

/** Far gradient glow + dark parallax rock silhouettes behind the shaft. */
export default function Backdrop() {
  const glowRef = useRef<THREE.Mesh>(null);
  const ctx = useMemo(() => {
    const geo = spire();
    const mat = makeArtMaterial({ roughness: 1 });
    const mesh = new THREE.InstancedMesh(geo, mat, CAP);
    mesh.frustumCulled = false;
    mesh.count = 0;
    mesh.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(CAP * 3), 3);

    const c = document.createElement('canvas');
    c.width = c.height = 256;
    const g = c.getContext('2d')!;
    const grad = g.createRadialGradient(128, 128, 0, 128, 128, 128);
    grad.addColorStop(0, 'rgba(255,255,255,1)');
    grad.addColorStop(0.45, 'rgba(255,255,255,0.35)');
    grad.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = grad;
    g.fillRect(0, 0, 256, 256);
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    const glowMat = new THREE.MeshBasicMaterial({
      map: tex,
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      fog: false,
      toneMapped: false,
    });
    return {
      mesh,
      geo,
      mat,
      tex,
      glowMat,
      tmp: {
        mat: new THREE.Matrix4(),
        pos: new THREE.Vector3(),
        quat: new THREE.Quaternion(),
        euler: new THREE.Euler(),
        scale: new THREE.Vector3(),
        color: new THREE.Color(),
        blend: createBiomeBlend(),
      },
    };
  }, []);

  useEffect(
    () => () => {
      ctx.geo.dispose();
      ctx.mat.dispose();
      ctx.tex.dispose();
      ctx.glowMat.dispose();
      ctx.mesh.dispose();
    },
    [ctx],
  );

  useFrame((state) => {
    const store = useGameStore.getState();
    if (store.phase !== 'playing' || store.paused) return;
    const { tmp, mesh } = ctx;
    const py = sim.player.y;
    const bl = getBiomeBlend(-py / ROW_SPACING, tmp.blend);
    ctx.mat.art.uTime.value = state.clock.elapsedTime;

    if (glowRef.current) {
      glowRef.current.position.set(0, py - 4, -36);
      ctx.glowMat.color.copy(bl.accent).multiplyScalar(0.09);
    }

    let n = 0;
    for (const L of LAYERS) {
      const iMin = Math.floor((-L.f * py - 30) / L.spacing);
      const iMax = Math.ceil((-L.f * py + 30) / L.spacing);
      for (let i = iMin; i <= iMax; i++) {
        for (let k = 0; k < L.perSlot; k++) {
          if (n >= CAP) break;
          const h = hash3(i, k + Math.round(L.z), 77);
          const side = hashByte(h, 0) < 0.5 ? -1 : 1;
          const x = side * (L.xMin + hashByte(h, 1) * (L.xMax - L.xMin));
          const yLayer = -i * L.spacing + (hashByte(h, 2) - 0.5) * L.spacing * 0.7;
          const y = yLayer + (1 - L.f) * py;
          const sc = 0.8 + hashByte(h, 3) * 0.9;
          tmp.pos.set(x, y, L.z - hashByte(h, 1) * 4);
          tmp.euler.set(0, hashByte(h, 2) * 6.28, (hashByte(h, 0) - 0.5) * 0.2);
          tmp.quat.setFromEuler(tmp.euler);
          tmp.scale.set(sc, sc * (0.8 + hashByte(h, 1) * 0.5), sc);
          tmp.mat.compose(tmp.pos, tmp.quat, tmp.scale);
          mesh.setMatrixAt(n, tmp.mat);
          tmp.color.copy(bl.wall).multiplyScalar(L.dark * (0.8 + hashByte(h, 2) * 0.4));
          mesh.setColorAt(n, tmp.color);
          n++;
        }
      }
    }
    mesh.count = n;
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
  });

  return (
    <>
      <mesh ref={glowRef} position={[0, 0, -36]} renderOrder={-1} frustumCulled={false}>
        <planeGeometry args={[170, 110]} />
        <primitive object={ctx.glowMat} attach="material" />
      </mesh>
      <primitive object={ctx.mesh} />
    </>
  );
}
