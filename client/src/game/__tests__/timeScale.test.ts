import { describe, it, expect, afterEach } from 'vitest';
import { useSettings } from '../ui/settingsStore';
import { ASSIST_TIME_SCALE, getTimeScale, resetTimeScale, setTimeScale, stepTimeScale, viewDt } from '../timeScale';

describe('view time scale + assist slow mode', () => {
  afterEach(() => {
    useSettings.setState({ assistSlowMode: false });
    resetTimeScale();
  });

  it('assist slow mode multiplies the base scale by ASSIST_TIME_SCALE', () => {
    resetTimeScale();
    expect(getTimeScale()).toBe(1);
    useSettings.setState({ assistSlowMode: true });
    expect(ASSIST_TIME_SCALE).toBe(0.8);
    expect(getTimeScale()).toBeCloseTo(0.8, 12);
    expect(viewDt(0.02)).toBeCloseTo(0.016, 12);
  });

  it('slow-mo composes on top of the assist base scale', () => {
    useSettings.setState({ assistSlowMode: true });
    setTimeScale(0.5, 1000);
    stepTimeScale(0.05);
    expect(getTimeScale()).toBeCloseTo(0.4, 6);
  });
});
