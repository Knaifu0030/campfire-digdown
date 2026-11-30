import { useFrame } from '@react-three/fiber';
import { getCurrentRow } from './sim/simulation';
import { useGameStore } from './useGameStore';
import { setMusicIntensity } from './audio';
import BlockLayer from './art/BlockLayer';
import WallLayer from './art/WallLayer';
import Backdrop from './art/Backdrop';
import Debris from './art/Debris';

/**
 * The shaft: procedural block models, rock walls with biome props, far backdrop
 * and break debris. All geometry is built in code (see ./art).
 */
export default function World() {
  useFrame(() => {
    const store = useGameStore.getState();
    if (store.phase !== 'playing' || store.paused) return;
    setMusicIntensity(Math.min(getCurrentRow() / 800, 1));
  });

  return (
    <>
      <Backdrop />
      <WallLayer />
      <BlockLayer />
      <Debris />
    </>
  );
}
