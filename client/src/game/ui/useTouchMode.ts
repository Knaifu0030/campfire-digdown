import { useEffect, useState } from 'react';
import { isMobile } from '../InputManager';
import { useSettings } from './settingsStore';

/**
 * Are the on-screen touch controls shown? 'on' / 'off' force it; 'auto' = touch-first devices
 * (pointer: coarse) or after the first real touch on a hybrid device. Never on a plain desktop.
 */
export function useTouchControlsActive(): boolean {
  const mode = useSettings((s) => s.showTouchControls);
  const [touched, setTouched] = useState(false);
  useEffect(() => {
    if (mode !== 'auto' || touched) return;
    const on = () => setTouched(true);
    window.addEventListener('touchstart', on, { once: true, passive: true });
    return () => window.removeEventListener('touchstart', on);
  }, [mode, touched]);
  if (mode === 'on') return true;
  if (mode === 'off') return false;
  return isMobile() || touched;
}
