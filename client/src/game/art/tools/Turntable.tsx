/** Dev-only close-up viewer: /?turntable=<skin>[&spin=0] renders one tool on a plain backdrop. */
import { useEffect, useMemo, useRef } from 'react';
import { useFrame } from '../../perf';
import * as THREE from 'three';
import { buildTool } from './toolModels';

export function turntableSkin(): string | null {
  if (!import.meta.env.DEV || typeof window === 'undefined') return null;
  return new URLSearchParams(window.location.search).get('turntable');
}

export default function Turntable({ skin }: { skin: string }) {
  const ref = useRef<THREE.Group>(null);
  const rig = useMemo(() => buildTool(skin), [skin]);
  useEffect(() => () => rig.dispose(), [rig]);
  const spin = new URLSearchParams(window.location.search).get('spin') !== '0';
  const angle = parseFloat(new URLSearchParams(window.location.search).get('angle') ?? '0');
  useFrame((state) => {
    state.camera.position.set(0, 0, 4.2);
    state.camera.lookAt(0, 0, 0);
    rig.animate(state.clock.elapsedTime, 0.016);
    if (rig.spin) rig.spin.rotation.y -= 0.2;
    if (ref.current) ref.current.rotation.y = spin ? state.clock.elapsedTime * 0.8 : angle;
  });
  return (
    <>
      <color attach="background" args={['#3a2a1e']} />
      <ambientLight intensity={0.8} color="#ffe2b8" />
      <directionalLight intensity={1.4} position={[3, 6, 8]} color="#fff1d6" />
      <group ref={ref}>
        <primitive object={rig.group} />
      </group>
    </>
  );
}
