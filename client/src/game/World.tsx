import { useRef, useMemo } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import { sim, getCurrentRow } from './sim/simulation';
import { useGameStore } from './useGameStore';
import { setMusicIntensity } from './audio';
import {
  LANE_COUNT,
  BLOCK_SIZE,
  BlockType,
  getLaneX,
  getRowY,
  getLayerColors,
  SHAFT_HALF_WIDTH,
} from './constants';

const MAX_INSTANCES = 500;

/** Canvas texture helpers (built once, client only). */
function makeCanvasTexture(size: number, draw: (g: CanvasRenderingContext2D, n: number) => void): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const g = c.getContext('2d')!;
  draw(g, size);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/** Deterministic jagged crack polylines in 0..1 space (shared by colour and emissive maps). */
const CRACK_LINES: ReadonlyArray<ReadonlyArray<readonly [number, number]>> = [
  [[0.5, 0.0], [0.42, 0.18], [0.55, 0.32], [0.38, 0.5], [0.52, 0.68], [0.44, 0.84], [0.5, 1.0]],
  [[0.55, 0.32], [0.78, 0.4], [0.9, 0.58], [1.0, 0.62]],
  [[0.38, 0.5], [0.2, 0.46], [0.08, 0.6], [0.0, 0.58]],
  [[0.52, 0.68], [0.7, 0.8], [0.74, 0.95]],
  [[0.42, 0.18], [0.25, 0.12], [0.18, 0.0]],
];

function drawCracks(g: CanvasRenderingContext2D, n: number, base: string, line: string, width: number) {
  g.fillStyle = base;
  g.fillRect(0, 0, n, n);
  g.strokeStyle = line;
  g.lineWidth = width;
  g.lineCap = 'round';
  g.lineJoin = 'round';
  for (const pl of CRACK_LINES) {
    g.beginPath();
    pl.forEach(([x, y], i) => (i === 0 ? g.moveTo(x * n, y * n) : g.lineTo(x * n, y * n)));
    g.stroke();
  }
}

function finish(m: THREE.InstancedMesh | null, count: number) {
  if (!m) return;
  m.count = count;
  m.instanceMatrix.needsUpdate = true;
  if (m.instanceColor) m.instanceColor.needsUpdate = true;
}

export default function World() {
  const softRef = useRef<THREE.InstancedMesh>(null);
  const hardRef = useRef<THREE.InstancedMesh>(null);
  const gemRef = useRef<THREE.InstancedMesh>(null);
  const powerupRef = useRef<THREE.InstancedMesh>(null);
  const crackedRef = useRef<THREE.InstancedMesh>(null);
  const tntRef = useRef<THREE.InstancedMesh>(null);
  const lavaRef = useRef<THREE.InstancedMesh>(null);
  const drillRef = useRef<THREE.InstancedMesh>(null);
  const wallLeftRef = useRef<THREE.Mesh>(null);
  const wallRightRef = useRef<THREE.Mesh>(null);

  const tmp = useMemo(() => {
    return {
      mat: new THREE.Matrix4(),
      pos: new THREE.Vector3(),
      quat: new THREE.Quaternion(),
      scale: new THREE.Vector3(1, 1, 1),
      color: new THREE.Color(),
      rotQuat: new THREE.Quaternion(),
      axis: new THREE.Vector3(0, 1, 0),
    };
  }, []);

  useFrame((state) => {
    const store = useGameStore.getState();
    if (store.phase !== 'playing' || store.paused) return;

    const currentRow = getCurrentRow();
    const depth = currentRow;

    setMusicIntensity(Math.min(depth / 800, 1));

    const visMin = currentRow - 5;
    const visMax = currentRow + 30;
    const t = state.clock.elapsedTime;

    let softCount = 0;
    let hardCount = 0;
    let gemCount = 0;
    let puCount = 0;
    let crackedCount = 0;
    let tntCount = 0;
    let lavaCount = 0;
    let drillCount = 0;

    const grid = sim.grid;
    for (let row = visMin; row <= visMax; row++) {
      if (!grid.hasRow(row)) continue;
      const y = getRowY(row);
      const lc = getLayerColors(row);
      for (let lane = 0; lane < LANE_COUNT; lane++) {
      const block = grid.get(lane, row);
      if (!block || block.broken) continue;
      const x = getLaneX(lane);

      switch (block.type) {
        case BlockType.SOFT: {
          if (softCount >= MAX_INSTANCES || !softRef.current) break;
          tmp.pos.set(x, y, 0);
          tmp.quat.identity();
          tmp.scale.set(1, 1, 1);
          tmp.mat.compose(tmp.pos, tmp.quat, tmp.scale);
          softRef.current.setMatrixAt(softCount, tmp.mat);
          tmp.color.setRGB(lc.softBlock[0], lc.softBlock[1], lc.softBlock[2]);
          softRef.current.setColorAt(softCount, tmp.color);
          softCount++;
          break;
        }
        case BlockType.HARD: {
          if (hardCount >= MAX_INSTANCES || !hardRef.current) break;
          tmp.pos.set(x, y, 0);
          tmp.quat.identity();
          tmp.scale.set(1, 1, 1);
          tmp.mat.compose(tmp.pos, tmp.quat, tmp.scale);
          hardRef.current.setMatrixAt(hardCount, tmp.mat);
          tmp.color.setRGB(lc.hardBlock[0], lc.hardBlock[1], lc.hardBlock[2]);
          hardRef.current.setColorAt(hardCount, tmp.color);
          hardCount++;
          break;
        }
        case BlockType.GEM: {
          if (gemCount >= MAX_INSTANCES || !gemRef.current) break;
          tmp.pos.set(x, y + Math.sin(t * 3 + row * 0.7) * 0.12, 0);
          tmp.rotQuat.setFromAxisAngle(tmp.axis, t * 2 + row);
          tmp.scale.set(1, 1, 1);
          tmp.mat.compose(tmp.pos, tmp.rotQuat, tmp.scale);
          gemRef.current.setMatrixAt(gemCount, tmp.mat);
          tmp.color.setRGB(1.0, 0.85, 0.1);
          gemRef.current.setColorAt(gemCount, tmp.color);
          gemCount++;
          break;
        }
        case BlockType.CRACKED: {
          if (crackedCount >= MAX_INSTANCES || !crackedRef.current) break;
          tmp.pos.set(x, y, 0);
          tmp.quat.identity();
          tmp.scale.set(1, 1, 1);
          tmp.mat.compose(tmp.pos, tmp.quat, tmp.scale);
          crackedRef.current.setMatrixAt(crackedCount, tmp.mat);
          tmp.color.setRGB(0.85, 0.92, 1.0);
          crackedRef.current.setColorAt(crackedCount, tmp.color);
          crackedCount++;
          break;
        }
        case BlockType.TNT: {
          if (tntCount >= MAX_INSTANCES || !tntRef.current) break;
          const pulse = 1 + Math.sin(t * 9 + row * 1.3) * 0.04;
          tmp.pos.set(x, y, 0);
          tmp.quat.identity();
          tmp.scale.set(pulse, pulse, pulse);
          tmp.mat.compose(tmp.pos, tmp.quat, tmp.scale);
          tntRef.current.setMatrixAt(tntCount, tmp.mat);
          tmp.color.setRGB(1, 1, 1);
          tntRef.current.setColorAt(tntCount, tmp.color);
          tntCount++;
          break;
        }
        case BlockType.LAVA: {
          if (lavaCount >= MAX_INSTANCES || !lavaRef.current) break;
          const wob = Math.sin(t * 3 + row * 0.9 + lane * 1.7);
          const sc = 1 + wob * 0.035;
          tmp.pos.set(x, y, 0);
          tmp.quat.identity();
          tmp.scale.set(sc, sc, 1);
          tmp.mat.compose(tmp.pos, tmp.quat, tmp.scale);
          lavaRef.current.setMatrixAt(lavaCount, tmp.mat);
          tmp.color.setRGB(1.0, 0.8 + wob * 0.2, 0.55 + wob * 0.25);
          lavaRef.current.setColorAt(lavaCount, tmp.color);
          lavaCount++;
          break;
        }
        case BlockType.POWERUP_DRILL: {
          if (drillCount >= MAX_INSTANCES || !drillRef.current) break;
          tmp.pos.set(x, y + Math.sin(t * 2.5 + row) * 0.15, 0);
          // Cone tip points down the shaft; spin around the vertical axis.
          tmp.rotQuat.setFromAxisAngle(tmp.axis, t * 6 + row);
          tmp.scale.set(1.2, 1.2, 1.2);
          tmp.mat.compose(tmp.pos, tmp.rotQuat, tmp.scale);
          drillRef.current.setMatrixAt(drillCount, tmp.mat);
          tmp.color.setRGB(1.0, 0.55, 0.08);
          drillRef.current.setColorAt(drillCount, tmp.color);
          drillCount++;
          break;
        }
        case BlockType.POWERUP_SHIELD:
        case BlockType.POWERUP_MAGNET:
        case BlockType.POWERUP_SPEED: {
          if (puCount >= MAX_INSTANCES || !powerupRef.current) break;
          tmp.pos.set(x, y + Math.sin(t * 2.5 + row) * 0.15, 0);
          tmp.rotQuat.setFromAxisAngle(tmp.axis, t * 1.5 + row);
          tmp.scale.set(1.2, 1.2, 1.2);
          tmp.mat.compose(tmp.pos, tmp.rotQuat, tmp.scale);
          powerupRef.current.setMatrixAt(puCount, tmp.mat);

          if (block.type === BlockType.POWERUP_SHIELD) tmp.color.setRGB(0.2, 0.5, 1.0);
          else if (block.type === BlockType.POWERUP_MAGNET) tmp.color.setRGB(0.8, 0.2, 1.0);
          else tmp.color.setRGB(0.2, 1.0, 0.3);

          powerupRef.current.setColorAt(puCount, tmp.color);
          puCount++;
          break;
        }
      }
      }
    }

    if (softRef.current) {
      softRef.current.count = softCount;
      softRef.current.instanceMatrix.needsUpdate = true;
      if (softRef.current.instanceColor)
        softRef.current.instanceColor.needsUpdate = true;
    }
    if (hardRef.current) {
      hardRef.current.count = hardCount;
      hardRef.current.instanceMatrix.needsUpdate = true;
      if (hardRef.current.instanceColor)
        hardRef.current.instanceColor.needsUpdate = true;
    }
    if (gemRef.current) {
      gemRef.current.count = gemCount;
      gemRef.current.instanceMatrix.needsUpdate = true;
      if (gemRef.current.instanceColor)
        gemRef.current.instanceColor.needsUpdate = true;
    }
    if (powerupRef.current) {
      powerupRef.current.count = puCount;
      powerupRef.current.instanceMatrix.needsUpdate = true;
      if (powerupRef.current.instanceColor)
        powerupRef.current.instanceColor.needsUpdate = true;
    }

    finish(crackedRef.current, crackedCount);
    finish(tntRef.current, tntCount);
    finish(lavaRef.current, lavaCount);
    finish(drillRef.current, drillCount);

    const wallY = sim.player.y;
    const wc = getLayerColors(depth);
    if (wallLeftRef.current) {
      wallLeftRef.current.position.set(-SHAFT_HALF_WIDTH, wallY, -0.3);
    }
    if (wallRightRef.current) {
      wallRightRef.current.position.set(SHAFT_HALF_WIDTH, wallY, -0.3);
    }
    wallMat.color.setRGB(wc.wallColor[0], wc.wallColor[1], wc.wallColor[2]);
    wallMat.emissive.setRGB(wc.emissive[0] * 0.3, wc.emissive[1] * 0.3, wc.emissive[2] * 0.3);
    wallMat.emissiveIntensity = wc.emissiveIntensity;
  });

  const textures = useMemo(() => {
    const crackedMap = makeCanvasTexture(128, (g, n) => drawCracks(g, n, '#9fb0cc', '#ffffff', 5));
    const crackedGlow = makeCanvasTexture(128, (g, n) => drawCracks(g, n, '#000000', '#ffffff', 5));
    const tntMap = makeCanvasTexture(128, (g, n) => {
      g.fillStyle = '#c4161c';
      g.fillRect(0, 0, n, n);
      g.fillStyle = '#f5e6b8';
      g.fillRect(0, n * 0.32, n, n * 0.36);
      g.fillStyle = '#7a0a0e';
      g.font = `bold ${Math.floor(n * 0.3)}px sans-serif`;
      g.textAlign = 'center';
      g.textBaseline = 'middle';
      g.fillText('TNT', n / 2, n * 0.51);
    });
    const lavaMap = makeCanvasTexture(128, (g, n) => {
      g.fillStyle = '#ff6a00';
      g.fillRect(0, 0, n, n);
      for (let i = 0; i < 26; i++) {
        const gx = ((i * 53) % 100) / 100 * n;
        const gy = ((i * 37 + 11) % 100) / 100 * n;
        const r = n * (0.08 + ((i * 17) % 10) / 100);
        const grad = g.createRadialGradient(gx, gy, 0, gx, gy, r);
        const hot = i % 2 === 0;
        grad.addColorStop(0, hot ? 'rgba(255,240,120,1)' : 'rgba(150,20,0,0.9)');
        grad.addColorStop(1, 'rgba(255,106,0,0)');
        g.fillStyle = grad;
        g.fillRect(0, 0, n, n);
      }
    });
    return { crackedMap, crackedGlow, tntMap, lavaMap };
  }, []);

  const wallMat = useMemo(
    () =>
      new THREE.MeshStandardMaterial({
        color: new THREE.Color(0.25, 0.18, 0.1),
        roughness: 0.9,
        metalness: 0.05,
        emissive: new THREE.Color(0, 0, 0),
      }),
    [],
  );

  return (
    <>
      <instancedMesh ref={softRef} args={[undefined, undefined, MAX_INSTANCES]} frustumCulled={false}>
        <boxGeometry args={[BLOCK_SIZE, BLOCK_SIZE * 0.9, BLOCK_SIZE * 0.7]} />
        <meshStandardMaterial roughness={0.8} metalness={0.05} />
      </instancedMesh>

      <instancedMesh ref={hardRef} args={[undefined, undefined, MAX_INSTANCES]} frustumCulled={false}>
        <boxGeometry args={[BLOCK_SIZE, BLOCK_SIZE, BLOCK_SIZE * 0.9]} />
        <meshStandardMaterial roughness={0.3} metalness={0.4} />
      </instancedMesh>

      <instancedMesh ref={gemRef} args={[undefined, undefined, MAX_INSTANCES]} frustumCulled={false}>
        <octahedronGeometry args={[0.22, 0]} />
        <meshStandardMaterial
          emissive={new THREE.Color(1, 0.7, 0)}
          emissiveIntensity={0.6}
          roughness={0.15}
          metalness={0.9}
        />
      </instancedMesh>

      <instancedMesh ref={crackedRef} args={[undefined, undefined, MAX_INSTANCES]} frustumCulled={false}>
        <boxGeometry args={[BLOCK_SIZE, BLOCK_SIZE, BLOCK_SIZE * 0.9]} />
        <meshStandardMaterial
          map={textures.crackedMap}
          emissiveMap={textures.crackedGlow}
          emissive={new THREE.Color(0.35, 0.75, 1.0)}
          emissiveIntensity={1.1}
          roughness={0.35}
          metalness={0.3}
        />
      </instancedMesh>

      <instancedMesh ref={tntRef} args={[undefined, undefined, MAX_INSTANCES]} frustumCulled={false}>
        <boxGeometry args={[BLOCK_SIZE * 0.92, BLOCK_SIZE * 0.92, BLOCK_SIZE * 0.8]} />
        <meshStandardMaterial
          map={textures.tntMap}
          emissiveMap={textures.tntMap}
          emissive={new THREE.Color(0.5, 0.12, 0.1)}
          emissiveIntensity={0.7}
          roughness={0.6}
          metalness={0.05}
        />
      </instancedMesh>

      <instancedMesh ref={lavaRef} args={[undefined, undefined, MAX_INSTANCES]} frustumCulled={false}>
        <boxGeometry args={[BLOCK_SIZE, BLOCK_SIZE * 0.95, BLOCK_SIZE * 0.6]} />
        <meshBasicMaterial map={textures.lavaMap} toneMapped={false} />
      </instancedMesh>

      <instancedMesh ref={drillRef} args={[undefined, undefined, MAX_INSTANCES]} frustumCulled={false}>
        <coneGeometry args={[0.24, 0.6, 6]} onUpdate={(g) => g.rotateX(Math.PI)} />
        <meshStandardMaterial
          emissive={new THREE.Color(1.0, 0.45, 0.0)}
          emissiveIntensity={0.9}
          roughness={0.2}
          metalness={0.8}
        />
      </instancedMesh>

      <instancedMesh ref={powerupRef} args={[undefined, undefined, MAX_INSTANCES]} frustumCulled={false}>
        <octahedronGeometry args={[0.28, 1]} />
        <meshStandardMaterial
          emissive={new THREE.Color(0.5, 0.5, 1.0)}
          emissiveIntensity={0.8}
          roughness={0.1}
          metalness={0.8}
          transparent
          opacity={0.85}
        />
      </instancedMesh>

      <mesh ref={wallLeftRef} position={[-SHAFT_HALF_WIDTH, 0, -0.3]}>
        <boxGeometry args={[0.8, 80, 2.5]} />
        <primitive object={wallMat} attach="material" />
      </mesh>
      <mesh ref={wallRightRef} position={[SHAFT_HALF_WIDTH, 0, -0.3]}>
        <boxGeometry args={[0.8, 80, 2.5]} />
        <primitive object={wallMat} attach="material" />
      </mesh>
    </>
  );
}
