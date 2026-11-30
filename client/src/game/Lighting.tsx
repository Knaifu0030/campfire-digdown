import { useRef, useMemo, useEffect } from 'react';
import { useThree } from '@react-three/fiber';
import { useFrame } from './perf';
import * as THREE from 'three';
import { sim } from './sim/simulation';
import { useGameStore } from './useGameStore';
import { ROW_SPACING } from './constants';
import { createBiomeBlend, getBiomeBlend } from './art/biome';
import { useTierParams } from './perfGovernor';

/** three r155+ uses physical light units: scale palette intensities so albedo reads true. */
const LIGHT_SCALE = Math.PI;

export default function Lighting() {
  const ambientRef = useRef<THREE.AmbientLight>(null);
  const hemiRef = useRef<THREE.HemisphereLight>(null);
  const dirRef = useRef<THREE.DirectionalLight>(null);
  const rimRef = useRef<THREE.DirectionalLight>(null);
  const playerLightRef = useRef<THREE.PointLight>(null);
  const { scene, gl } = useThree();

  useEffect(() => {
    // Dev-only perf probe: window.__gl.info
    if (import.meta.env.DEV) (window as unknown as { __gl: unknown }).__gl = gl;
  }, [gl]);
  const blend = useMemo(() => createBiomeBlend(), []);
  const shadows = useTierParams().shadows;

  useFrame((state, delta) => {
    const store = useGameStore.getState();
    if (store.phase !== 'playing' && store.phase !== 'gameover') return;

    const dt = Math.min(delta, 0.05);
    const playerState = sim.player;
    const depth = -playerState.y / ROW_SPACING;
    const b = getBiomeBlend(depth, blend);

    if (scene.background instanceof THREE.Color) scene.background.copy(b.background);
    else scene.background = b.background.clone();

    if (scene.fog) {
      const fog = scene.fog as THREE.Fog;
      fog.color.copy(b.fog);
      // fog distances were tuned for a camera 14 units away; keep them relative to the actual (aspect-dependent) distance
      const camOff = state.camera.position.z - 14;
      fog.near = b.fogNear + camOff;
      fog.far = b.fogFar + camOff;
    }

    if (ambientRef.current) {
      ambientRef.current.color.copy(b.ambient);
      ambientRef.current.intensity = b.ambientIntensity * LIGHT_SCALE * 0.55;
    }
    if (hemiRef.current) {
      hemiRef.current.color.copy(b.ambient);
      hemiRef.current.groundColor.copy(b.wall);
      hemiRef.current.intensity = b.ambientIntensity * LIGHT_SCALE * 0.45;
    }

    if (dirRef.current) {
      dirRef.current.color.copy(b.key);
      dirRef.current.intensity = b.keyIntensity * LIGHT_SCALE * 0.9;
      dirRef.current.position.set(-4, playerState.y + 9, 9);
      dirRef.current.target.position.set(0, playerState.y - 3, 0);
      dirRef.current.target.updateMatrixWorld();
    }
    if (rimRef.current) {
      // cold-ish back/side kicker so facets on the right side keep an edge
      rimRef.current.color.copy(b.accent).lerp(b.key, 0.6);
      rimRef.current.intensity = 0.35 * LIGHT_SCALE;
      rimRef.current.position.set(6, playerState.y + 3, 6);
      rimRef.current.target.position.set(0, playerState.y - 2, 0);
      rimRef.current.target.updateMatrixWorld();
    }

    if (playerLightRef.current) {
      playerLightRef.current.position.set(playerState.visualX, playerState.y + 0.5, 3);
      const dashGlow = playerState.dashActive ? 1.5 : 0;
      playerLightRef.current.intensity += ((0.5 + dashGlow) * LIGHT_SCALE * 0.9 - playerLightRef.current.intensity) * Math.min(1, 8 * dt);
      if (playerState.dashActive) {
        playerLightRef.current.color.setRGB(0.3, 0.7, 1.0);
      } else {
        playerLightRef.current.color.setRGB(1.0, 0.85, 0.6);
      }
    }
  });

  return (
    <>
      <fog attach="fog" args={['#3a2416', 14, 46]} />
      <ambientLight ref={ambientRef} intensity={0.75} />
      <hemisphereLight ref={hemiRef} intensity={0.6} />
      <directionalLight
        ref={dirRef}
        intensity={1.25}
        position={[-4, 9, 9]}
        castShadow={shadows}
        shadow-mapSize={[1024, 1024]}
        shadow-camera-left={-9}
        shadow-camera-right={9}
        shadow-camera-top={16}
        shadow-camera-bottom={-16}
        shadow-camera-near={1}
        shadow-camera-far={40}
        shadow-bias={-0.0006}
        shadow-normalBias={0.04}
      />
      <directionalLight ref={rimRef} intensity={0.4} position={[6, 3, 6]} />
      <pointLight ref={playerLightRef} position={[0, 0, 3]} intensity={1.5} color="#ffeecc" distance={12} decay={2} />
    </>
  );
}
