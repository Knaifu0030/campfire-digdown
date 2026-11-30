/**
 * Tutorial state shared between the DOM prompts (ui/Tutorial.tsx) and the
 * in-scene highlight (art/TutorialMarker.tsx). Plain module state + a tiny
 * subscribe so the 3D layer can read it per frame without React.
 */
export type TutorialStep = 'move' | 'dig' | 'rock' | 'dash' | 'powerup' | 'combo';

export interface TutorialState {
  step: TutorialStep | null;
  /** Free text for powerup/combo one-liners. */
  title: string;
  body: string;
  /** Rock to highlight in the scene (grid lane,row), or null. */
  target: { lane: number; row: number } | null;
}

export const tutorial: TutorialState = { step: null, title: '', body: '', target: null };

type Listener = () => void;
const listeners = new Set<Listener>();

export function setTutorial(patch: Partial<TutorialState>): void {
  let changed = false;
  for (const k of Object.keys(patch) as (keyof TutorialState)[]) {
    const v = patch[k];
    if (k === 'target') {
      const a = tutorial.target;
      const b = v as TutorialState['target'];
      if (a?.lane !== b?.lane || a?.row !== b?.row) {
        tutorial.target = b ?? null;
        changed = true;
      }
    } else if ((tutorial as unknown as Record<string, unknown>)[k] !== v) {
      (tutorial as unknown as Record<string, unknown>)[k] = v;
      changed = true;
    }
  }
  if (changed) listeners.forEach((l) => l());
}

export function clearTutorial(): void {
  setTutorial({ step: null, title: '', body: '', target: null });
}

export function subscribeTutorial(l: Listener): () => void {
  listeners.add(l);
  return () => {
    listeners.delete(l);
  };
}
