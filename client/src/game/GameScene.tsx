import { Suspense } from 'react';
import { EffectComposer, Bloom, Vignette } from '@react-three/postprocessing';
import { getQuality } from './art/quality';
import SimDriver from './SimDriver';
import Player from './Player';
import World from './World';
import FollowCamera from './FollowCamera';
import Particles from './Particles';
import Lighting from './Lighting';
import MenuScene3D from './MenuScene3D';
import { useGameStore } from './useGameStore';

export default function GameScene() {
  const phase = useGameStore((s) => s.phase);
  const depth = useGameStore((s) => s.depth);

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
  const bloomIntensity = getQuality() === 'low' ? 0.3 : 0.4;

  return (
    <Suspense fallback={null}>
      <SimDriver />
      <FollowCamera />
      <Lighting />
      <Player />
      <World />
      <Particles />
      <EffectComposer>
        <Bloom
          intensity={bloomIntensity}
          luminanceThreshold={1.0}
          luminanceSmoothing={0.15}
          mipmapBlur
        />
        <Vignette darkness={vignetteIntensity} offset={0.3} />
      </EffectComposer>
    </Suspense>
  );
}
