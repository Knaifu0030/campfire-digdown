import { useLayoutEffect, useRef } from 'react';
import { useGameStore } from './useGameStore';

type State = ReturnType<typeof useGameStore.getState>;

/**
 * Transient store binding for values that change every frame (bars, rings, countdown text): calls
 * `apply(value)` on mount and whenever `selector(state)` changes (Object.is), by writing the DOM
 * directly -- no React re-render. Use a React selector only for the discrete parts (shown / hidden,
 * low / hot thresholds), so the HUD commits on discrete changes only.
 *
 * `selector` and `apply` may be inline closures; `deps` re-subscribe when they capture changing values.
 */
export function useStoreBinding<T>(selector: (s: State) => T, apply: (v: T) => void, deps: readonly unknown[] = []): void {
  const sel = useRef(selector);
  const app = useRef(apply);
  sel.current = selector;
  app.current = apply;
  useLayoutEffect(() => {
    app.current(sel.current(useGameStore.getState()));
    return useGameStore.subscribe(
      (s) => sel.current(s),
      (v) => app.current(v),
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
}
