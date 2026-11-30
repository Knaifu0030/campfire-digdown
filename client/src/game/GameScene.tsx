import { Suspense, useRef, type ReactElement } from 'react';
import { useFrame } from './perf';
import { EffectComposer, Bloom, Vignette, ChromaticAberration } from '@react-three/postprocessing';
import * as THREE from 'three';
import { getQuality } from './art/quality';
import { isReducedMotion } from './art/motionPrefs';
import { camFx } from './fx';
import SimDriver from './SimDriver';
import FeelDirector from './FeelDirector';
import Player from './Player';
import World from './World';
import FollowCamera from './FollowCamera';
import Particles from './Particles';
import Lighting from './Lighting';
import MenuScene3D from './MenuScene3D';
import ScreenFx from './art/ScreenFx';
import SpeedLines from './art/SpeedLines';
import Moments from './art/Moments';
import TutorialMarker from './art/TutorialMarker';
import { useGameStore } from './useGameStore';
import { PERF, PerfFrameBounds } from './perf';

/** Chromatic aberration only pulses while dashing (camFx.kick reaches 1 on a dash, 0.5 on speed bursts). */
function useDashChroma(ref: React.MutableRefObject<{ offset: THREE.Vector2 } | null>) {
  useFrame(() => {
    const ca = ref.current;
    if (!ca) return;
    const k = Math.max(0, camFx.kick - 0.55) / 0.45;
    const a = k * k * 0.0016;
    ca.offset.set(a, a * 0.8);
  });
}

export default function GameScene() {
  const phase = useGameStore((s) => s.phase);
  const depth = useGameStore((s) => s.depth);
  const caRef = useRef<{ offset: THREE.Vector2 } | null>(null);
  useDashChroma(caRef);

  if (phase === 'menu') {
    return (
      <Suspense fallback={null}>
        <MenuScene3D />
        <EffectComposer>
          <Bloom
            intensity={0.25}
            luminanceThreshold={0.5}
            luminanceSmoothing={0.9}
            mipmapBlur
          />
          <Vignette darkness={0.5} offset={0.3} />
        </EffectComposer>
      </Suspense>
    );
  }

  // Bloom is HDR-thresholded: only emissive things (gems, lava, cracks, pickups, crystals) exceed 1.0.
  const vignetteIntensity = Math.min(0.35 + depth * 0.0002, 0.6);
  const lowQ = getQuality() === 'low';
  const bloomIntensity = lowQ ? 0.3 : 0.4;
  const chroma = !lowQ && !isReducedMotion();

  const effects: ReactElement[] = [
    <Bloom key="bloom" intensity={bloomIntensity} luminanceThreshold={1.0} luminanceSmoothing={0.15} mipmapBlur />,
    <Vignette key="vig" darkness={vignetteIntensity} offset={0.3} />,
  ];
  if (chroma) {
    effects.push(
      <ChromaticAberration key="ca" ref={caRef as never} offset={new THREE.Vector2(0, 0)} radialModulation modulationOffset={0.25} />,
    );
  }

  return (
    <Suspense fallback={null}>
      {PERF && <PerfFrameBounds />}
      <FeelDirector />
      <SimDriver />
      <FollowCamera />
      <Lighting />
      <Player />
      <World />
      <Particles />
      <SpeedLines />
      <Moments />
      <TutorialMarker />
      <ScreenFx />
      <EffectComposer>{effects}</EffectComposer>
    </Suspense>
  );
}
