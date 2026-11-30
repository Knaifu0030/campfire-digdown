import { useControlsStore } from './useControlsStore';
import { tick, impact } from './ui/haptics';

const GAMEPAD_DEADZONE = 0.15;
const ANALOG_LANE_THRESHOLD = 0.5;

export interface InputState {
  moveLeft: boolean;
  moveRight: boolean;
  moveStrength: number;
  dash: boolean;
  pause: boolean;
}

type InputSource = 'keyboard' | 'gamepad' | 'touch';

const keyboardState: Record<string, boolean> = {};
const prevKeyboardState: Record<string, boolean> = {};

/**
 * Touch input is an ordered queue of lane moves (one dequeued per poll, spaced by MIN_TOUCH_GAP_MS so two
 * quick opposite taps never land in the same sim step and cancel) plus latched dash / pause presses.
 */
const touchQueue: (-1 | 1)[] = [];
const MAX_TOUCH_QUEUE = 6;
const MIN_TOUCH_GAP_MS = 10;
let lastTouchMoveAt = -1e9;

const touchButtons = {
  dashPressed: false,
  pausePressed: false,
};

const gamepadPrev = {
  dash: false,
  pause: false,
  left: false,
  right: false,
};

let activeSource: InputSource = 'keyboard';
let isMobileDevice = false;
let initialized = false;
let gamepadConnected = false;

/** True on touch-first devices (coarse primary pointer, or touch events without a fine pointer). */
function detectMobile(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    if (window.matchMedia?.('(pointer: coarse)').matches) return true;
    if (window.matchMedia?.('(any-pointer: fine)').matches) return false;
  } catch { /* fall through */ }
  return 'ontouchstart' in window || navigator.maxTouchPoints > 0;
}

function onKeyDown(e: KeyboardEvent) {
  keyboardState[e.code] = true;
  activeSource = 'keyboard';
}

function onKeyUp(e: KeyboardEvent) {
  keyboardState[e.code] = false;
}

function preventTouchScroll(e: TouchEvent) {
  if ((e.target as HTMLElement)?.closest?.('[data-touch-control]')) {
    e.preventDefault();
  }
}

export function initInputManager() {
  if (initialized) return;
  initialized = true;
  isMobileDevice = detectMobile();
  if (isMobileDevice) activeSource = 'touch';

  window.addEventListener('keydown', onKeyDown);
  window.addEventListener('keyup', onKeyUp);
  document.addEventListener('touchmove', preventTouchScroll, { passive: false });

  window.addEventListener('gamepadconnected', () => {
    gamepadConnected = true;
  });
  window.addEventListener('gamepaddisconnected', () => {
    gamepadConnected = false;
    if (activeSource === 'gamepad') {
      activeSource = isMobileDevice ? 'touch' : 'keyboard';
    }
  });
}

export function cleanupInputManager() {
  if (!initialized) return;
  initialized = false;
  window.removeEventListener('keydown', onKeyDown);
  window.removeEventListener('keyup', onKeyUp);
  document.removeEventListener('touchmove', preventTouchScroll);
}

/** Queue a lane change from a touch control (-1 left, +1 right). Never dropped unless the queue is flooded. */
export function queueTouchMove(dir: -1 | 1) {
  if (touchQueue.length >= MAX_TOUCH_QUEUE) touchQueue.shift();
  touchQueue.push(dir);
  activeSource = 'touch';
}

/** Drop any queued touch presses (controls hidden, run restarted). */
export function resetTouchInput() {
  touchQueue.length = 0;
  touchButtons.dashPressed = false;
  touchButtons.pausePressed = false;
}

export function triggerTouchDash() {
  touchButtons.dashPressed = true;
  activeSource = 'touch';
}

export function triggerTouchPause() {
  touchButtons.pausePressed = true;
  activeSource = 'touch';
}

export function getActiveSource(): InputSource {
  return activeSource;
}

export function isMobile(): boolean {
  return initialized ? isMobileDevice : detectMobile();
}

/** Vibration for touch controls (kind: lane tick or dash thump). Delegates to ui/haptics. */
export function haptic(kind: 'tick' | 'dash') {
  if (kind === 'dash') impact(); else tick();
}

function isKeyEdge(code: string): boolean {
  return !!keyboardState[code] && !prevKeyboardState[code];
}

function getKeyboardInput(): InputState {
  const bindings = useControlsStore.getState().bindings;
  const leftBinding = bindings.find(b => b.action === 'left');
  const rightBinding = bindings.find(b => b.action === 'right');
  const dashBinding = bindings.find(b => b.action === 'dash');

  const leftPressed = leftBinding
    ? leftBinding.keys.some(k => isKeyEdge(k))
    : false;
  const rightPressed = rightBinding
    ? rightBinding.keys.some(k => isKeyEdge(k))
    : false;
  const dashPressed = dashBinding
    ? dashBinding.keys.some(k => isKeyEdge(k))
    : false;
  const pausePressed = isKeyEdge('Escape');

  return {
    moveLeft: leftPressed,
    moveRight: rightPressed,
    moveStrength: leftPressed || rightPressed ? 1 : 0,
    dash: dashPressed,
    pause: pausePressed,
  };
}

function getGamepadInput(): InputState | null {
  if (!gamepadConnected) return null;

  const gamepads = navigator.getGamepads?.();
  if (!gamepads) return null;

  let gp: Gamepad | null = null;
  for (let i = 0; i < gamepads.length; i++) {
    if (gamepads[i]) {
      gp = gamepads[i];
      break;
    }
  }
  if (!gp) return null;

  const axisX = Math.abs(gp.axes[0]) > GAMEPAD_DEADZONE ? gp.axes[0] : 0;
  const leftAnalog = axisX < -ANALOG_LANE_THRESHOLD;
  const rightAnalog = axisX > ANALOG_LANE_THRESHOLD;
  const dpadLeft = gp.buttons[14]?.pressed ?? false;
  const dpadRight = gp.buttons[15]?.pressed ?? false;
  const dashButton = gp.buttons[0]?.pressed ?? false;
  const pauseButton = gp.buttons[9]?.pressed ?? false;

  const anyInput = leftAnalog || rightAnalog || dpadLeft || dpadRight || dashButton || pauseButton || Math.abs(axisX) > GAMEPAD_DEADZONE;
  if (anyInput) activeSource = 'gamepad';
  if (activeSource !== 'gamepad') return null;

  const moveLeftEdge = (leftAnalog || dpadLeft) && !gamepadPrev.left;
  const moveRightEdge = (rightAnalog || dpadRight) && !gamepadPrev.right;
  const dashEdge = dashButton && !gamepadPrev.dash;
  const pauseEdge = pauseButton && !gamepadPrev.pause;

  gamepadPrev.left = leftAnalog || dpadLeft;
  gamepadPrev.right = rightAnalog || dpadRight;
  gamepadPrev.dash = dashButton;
  gamepadPrev.pause = pauseButton;

  return {
    moveLeft: moveLeftEdge,
    moveRight: moveRightEdge,
    moveStrength: Math.abs(axisX),
    dash: dashEdge,
    pause: pauseEdge,
  };
}

function getTouchInput(): InputState {
  let moveLeft = false;
  let moveRight = false;
  const now = performance.now();
  if (touchQueue.length > 0 && now - lastTouchMoveAt >= MIN_TOUCH_GAP_MS) {
    const dir = touchQueue.shift();
    if (dir === -1) moveLeft = true;
    else moveRight = true;
    lastTouchMoveAt = now;
  }

  const dash = touchButtons.dashPressed;
  const pause = touchButtons.pausePressed;
  touchButtons.dashPressed = false;
  touchButtons.pausePressed = false;

  return { moveLeft, moveRight, moveStrength: moveLeft || moveRight ? 1 : 0, dash, pause };
}

export function pollInput(): InputState {
  const gpInput = getGamepadInput();
  const kbInput = getKeyboardInput();

  Object.assign(prevKeyboardState, keyboardState);

  let result: InputState;

  if (activeSource === 'gamepad' && gpInput) {
    result = gpInput;
  } else if (activeSource === 'touch') {
    result = getTouchInput();
  } else {
    result = kbInput;
  }

  return result;
}

export function vibrateGamepad(duration = 100, intensity = 0.3) {
  try {
    const gamepads = navigator.getGamepads?.();
    if (!gamepads) return;
    for (let i = 0; i < gamepads.length; i++) {
      const gp = gamepads[i];
      if (!gp) continue;
      const actuator = (gp as any).vibrationActuator;
      if (actuator?.playEffect) {
        actuator.playEffect('dual-rumble', {
          startDelay: 0,
          duration,
          weakMagnitude: intensity,
          strongMagnitude: intensity * 0.5,
        });
      }
    }
  } catch (_) {}
}
