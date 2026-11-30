import { useRef, useMemo, useEffect } from 'react';
import { useThree } from '@react-three/fiber';
import { useFrame } from './perf';
import * as THREE from 'three';
import { LANE_COUNT, BLOCK_SIZE, getLaneX } from './constants';
import { useGameStore } from './useGameStore';
import { BIOMES, OBJECT } from './art/palette';
import { buildTool, type ToolRig } from './art/tools/toolModels';
import Turntable, { turntableSkin } from './art/tools/Turntable';
import Sky from './art/menu/Sky';
import Campfire from './art/menu/Campfire';
import { GroundAndShaft, Scatter, Lantern, Stump, GROUND_Y } from './art/menu/Ground';
import { MeshBuilder } from './art/tools/meshBuilder';
import { mulberry32 } from './art/menu/rng';
import { computeFraming, type Framing } from './art/framing';
import { sessionAsset } from './art/sessionAsset';

/**
 * Menu = a night-time surface diorama seen as a side cut-away: campfire and the
 * selected tool off-centre (left third), the open dig shaft in the middle (kept
 * visually calm for the title/buttons), a lantern and rocks on the right.
 *
 * `menuTransition > 0` plays the cinematic: the tool is pulled from the dirt,
 * arcs over the shaft mouth and dives while the camera follows it down; at the
 * end `startGame()` is called (same contract as before).
 */

const SHAFT_ROWS = 15;
const HERO_SCALE = 2.7;
interface Layout { toolX: number; camp: [number, number, number]; lantern: [number, number, number]; stumps: [number, number, number][] }
const LAND: Layout = {
  toolX: 9.4, camp: [-10.0, GROUND_Y, 2.2], lantern: [11.9, GROUND_Y, -0.6],
  stumps: [[-8.9, GROUND_Y, 4.8], [-11.8, GROUND_Y, 4.6]],
};
const PORT: Layout = {
  toolX: -5.7, camp: [-9.6, GROUND_Y, 2.2], lantern: [-13.2, GROUND_Y, -0.6],
  stumps: [[-7.6, GROUND_Y, 4.6], [-11.6, GROUND_Y, 4.4]],
};
const smooth = (a: number, b: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
/** Hero tool y at the end of the dive (see the transition in MenuSceneInner). */
const HERO_END_Y = 3.4 - 21;
const framingScratch = {} as Framing;

export default function MenuScene3D() {
  const tt = turntableSkin();
  if (tt) return <Turntable skin={tt} />;
  return <MenuSceneInner />;
}

function ShaftBlocks() {
  const meshRef = useRef<THREE.InstancedMesh>(null);
  const gemRef = useRef<THREE.InstancedMesh>(null);
  const data = useMemo(() => {
    const rnd = mulberry32(99);
    const soft = new THREE.Color(BIOMES[0].soft), softAlt = new THREE.Color(BIOMES[0].softAlt), hard = new THREE.Color(BIOMES[0].hard);
    const blocks: { x: number; y: number; c: THREE.Color }[] = [];
    const gems: { x: number; y: number; c: THREE.Color }[] = [];
    for (let row = 0; row < SHAFT_ROWS; row++) {
      for (let lane = 0; lane < LANE_COUNT; lane++) {
        if (rnd() < 0.12) continue;
        const x = getLaneX(lane), y = -(row + 1.5) * 1.1;
        const r = rnd();
        if (r < 0.18) blocks.push({ x, y, c: hard.clone().multiplyScalar(0.9 + rnd() * 0.3) });
        else {
          blocks.push({ x, y, c: (rnd() < 0.5 ? soft : softAlt).clone().multiplyScalar(0.8 + rnd() * 0.3) });
          if (r > 0.93) gems.push({ x, y: y + 0.3, c: new THREE.Color(OBJECT.gem[(rnd() * 4) | 0]) });
        }
      }
    }
    return { blocks, gems };
  }, []);
  useEffect(() => {
    const m = new THREE.Matrix4();
    const bm = meshRef.current, gm = gemRef.current;
    if (bm) {
      data.blocks.forEach((b, i) => {
        m.makeTranslation(b.x, b.y, 0);
        bm.setMatrixAt(i, m);
        bm.setColorAt(i, b.c);
      });
      bm.instanceMatrix.needsUpdate = true;
      if (bm.instanceColor) bm.instanceColor.needsUpdate = true;
    }
    if (gm) {
      data.gems.forEach((b, i) => {
        m.makeTranslation(b.x, b.y, 0.55);
        gm.setMatrixAt(i, m);
        gm.setColorAt(i, b.c);
      });
      gm.instanceMatrix.needsUpdate = true;
      if (gm.instanceColor) gm.instanceColor.needsUpdate = true;
    }
  }, [data]);
  const s = BLOCK_SIZE * 0.94;
  return (
    <>
      <instancedMesh ref={meshRef} args={[undefined, undefined, data.blocks.length]} castShadow receiveShadow frustumCulled={false}>
        <boxGeometry args={[s, s, s]} />
        <meshStandardMaterial roughness={0.85} flatShading />
      </instancedMesh>
      <instancedMesh ref={gemRef} args={[undefined, undefined, Math.max(1, data.gems.length)]} frustumCulled={false}>
        <octahedronGeometry args={[0.24, 0]} />
        <meshBasicMaterial toneMapped={false} />
      </instancedMesh>
    </>
  );
}

function MenuSceneInner() {
  const heroRef = useRef<THREE.Group>(null);
  const heroInner = useRef<THREE.Group>(null);
  const dirRef = useRef<THREE.DirectionalLight>(null);
  const transitionProgress = useRef(0);
  const pop = useRef(1);
  const skin = useGameStore((s) => s.meta.selectedSkin);
  const portrait = useThree((st) => st.size.width / Math.max(1, st.size.height) < 1.1);
  const layout = portrait ? PORT : LAND;
  const layoutRef = useRef(layout);
  layoutRef.current = layout;
  // menu art is a session asset (art/sessionAsset): built once, kept for the next visit to the menu
  const rig = useMemo<ToolRig>(() => sessionAsset(`menu:tool:${skin}`, () => buildTool(skin)), [skin]);
  useEffect(() => {
    pop.current = 0;
  }, [rig]);

  const mound = useMemo(() => sessionAsset('menu:mound', () => {
    const b = new MeshBuilder(0.9);
    b.blob(0, 0, 0, 0.62, 0.2, 0.55, '#5e3d25', 0, 0.4);
    b.blob(0.3, 0.02, 0.2, 0.28, 0.12, 0.25, '#6b4630', 0, 1.2);
    b.blob(-0.3, 0.02, -0.1, 0.25, 0.1, 0.22, '#4a2e1c', 0, 2.2);
    return { geo: b.build(), mat: new THREE.MeshStandardMaterial({ vertexColors: true, flatShading: true, roughness: 1 }) };
  }), []);

  const camera = useThree((st) => st.camera) as THREE.PerspectiveCamera;
  useEffect(() => {
    const oldFar = camera.far;
    camera.far = 700;
    camera.updateProjectionMatrix();
    return () => {
      camera.far = oldFar;
      camera.updateProjectionMatrix();
    };
  }, [camera]);

  useEffect(() => {
    const d = dirRef.current;
    if (d) d.target.position.set(0, 0, 0);
  }, []);

  useFrame((state, delta) => {
    const dt = Math.min(delta, 0.05);
    const t = state.clock.elapsedTime;
    const store = useGameStore.getState();

    if (store.menuTransition > 0 && transitionProgress.current < 1) {
      transitionProgress.current = Math.min(1, transitionProgress.current + dt * 0.8);
    }
    const p = transitionProgress.current;
    const eased = p * p * (3 - 2 * p);

    // Layout adapts to aspect ratio: portrait pans the camera over to the campfire side.
    const aspect = state.size.width / Math.max(1, state.size.height);
    const q = aspect < 1.1 ? 1 : 0;
    const toolX = layoutRef.current.toolX;
    const dist = lerp(16.5, 24, q);
    const camX0 = lerp(0, -6.8, q);
    const camY0 = lerp(3.3, 5.2, q);
    const lookY0 = lerp(1.1, 10, q);

    // --- hero tool -------------------------------------------------------
    pop.current = Math.min(1, pop.current + dt * 4);
    const popS = 1 + Math.sin(pop.current * Math.PI) * 0.12 * (1 - pop.current);
    const a = smooth(0, 0.3, p);
    const d = smooth(0.22, 1, p);
    const hero = heroRef.current;
    const inner = heroInner.current;
    const idleSway = Math.sin(t * 0.7) * 0.012;
    if (hero && inner) {
      const baseY = GROUND_Y - 0.5 + 0.78 * HERO_SCALE;
      const x = lerp(toolX, 0, a);
      const y = lerp(baseY, 3.4, a) + Math.sin(Math.PI * a) * 1.4 - d * 21;
      hero.position.set(x, y, lerp(1.2, 0, a));
      const sc = lerp(HERO_SCALE, 1.5, a) * popS;
      hero.scale.setScalar(sc);
      hero.rotation.z = lerp((portrait ? 0.13 : -0.13) + idleSway, 0, a);
      const dig = p > 0 ? 6 + p * 14 : 0;
      const swing = Math.sin(t * dig) * (0.1 + p * 0.2) * (p > 0 ? 1 : 0);
      const spinY = p > 0 ? t * 9 * a : Math.sin(t * 0.5) * 0.12;
      inner.rotation.set(0, spinY, swing);
      rig.animate(t, dt);
      if (rig.spin) rig.spin.rotation.y -= dt * (p > 0 ? 24 : 0.7);
    }

    // --- camera: slow idle drift, then dive into the shaft ---------------
    const drift = 1 - eased;
    // The dive lands exactly on the in-game camera pose for this aspect (art/framing.ts): the tool ends at the
    // player's on-screen spot, so the cut to the game scene is seamless.
    const fr = computeFraming(aspect, framingScratch);
    const cx = lerp(camX0 + Math.sin(t * 0.13) * 0.7 * drift, 0, eased);
    const cy = lerp(camY0 + Math.sin(t * 0.21) * 0.22 * drift, HERO_END_Y + fr.offY, eased);
    const cz = lerp(dist + Math.sin(t * 0.1) * 0.5 * drift, fr.dist, eased);
    state.camera.position.set(cx, cy, cz);
    const lookY = lerp(lookY0, cy - fr.dist * Math.tan(fr.pitch), eased);
    state.camera.lookAt(lerp(lerp(camX0 * 0.5, camX0, q) + 0.8 * drift * Math.sin(t * 0.13), 0, eased), lookY, 0);

    if (p >= 1 && store.menuTransition > 0) {
      store.startGame();
    }
  });

  const campPos = layout.camp;

  return (
    <>
      <fog attach="fog" args={['#171630', 60, 230]} />
      <ambientLight intensity={0.75} color="#7a8ad0" />
      <hemisphereLight args={['#8896e0', '#6a4a36', 0.9]} />
      <directionalLight position={[-4, 3, 16]} intensity={0.45} color="#ffb27a" />
      <directionalLight
        ref={dirRef}
        position={[9, 12, 8]}
        intensity={1.3}
        color="#b4c6ff"
        castShadow
        shadow-mapSize={[1024, 1024]}
        shadow-camera-left={-16}
        shadow-camera-right={16}
        shadow-camera-top={12}
        shadow-camera-bottom={-6}
        shadow-camera-near={1}
        shadow-camera-far={50}
        shadow-bias={-0.0004}
      />
      <pointLight position={[0, -3, 4]} intensity={2.2} color="#58b7c9" distance={14} decay={2} />

      <Sky />
      <GroundAndShaft />
      <Scatter campX={campPos[0]} />
      <ShaftBlocks />
      <Campfire position={campPos} scale={1.2} />
      <Stump position={layout.stumps[0]} rotY={0.4} />
      <Stump position={layout.stumps[1]} rotY={1.1} />
      <Lantern position={layout.lantern} />

      <mesh geometry={mound.geo} material={mound.mat} position={[layout.toolX, GROUND_Y, 1.2]} receiveShadow />
      <group ref={heroRef} position={[layout.toolX, 1.2, 1.2]}>
        <group ref={heroInner}>
          <primitive object={rig.group} />
        </group>
      </group>
    </>
  );
}
