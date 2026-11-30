/**
 * Dev-only CPU profiler for the frame loop (everything here is dead code in production builds:
 * `PERF` is `import.meta.env.DEV`, and `useFrame` below is R3F's own hook when it is false).
 *
 *   useFrame(cb, priority)       drop-in for R3F's useFrame; in dev each callback is timed under the
 *                                name of the component/hook that registered it (taken from the stack)
 *   perfNow() / perfAdd(name,t0) manual scopes (sim steps, store sync, event listeners)
 *   perfCount(name, n?)          counters (setState calls, store notifications, commits)
 *   <PerfProfiler id>            React.Profiler that counts commits + render ms per id
 *
 * Collection is off until `window.__perf.start()`; `window.__perf.report()` returns per-frame means,
 * p95 and max per scope, counters per second and renderer stats. Driven by the Playwright harness
 * (see the perf/ scripts in the session scratchpad; README in the final report).
 */
import { createElement, Fragment, Profiler, useRef, type ProfilerOnRenderCallback, type ReactNode } from 'react';
import { useFrame as r3fUseFrame, useThree, type RenderCallback } from '@react-three/fiber';

export const PERF = import.meta.env.DEV;

interface Scope {
  /** ms accumulated in the current frame */
  cur: number;
  /** per-frame totals since start() */
  frames: number[];
  calls: number;
}

const st = {
  on: false,
  startedAt: 0,
  frameStart: 0,
  frameCount: 0,
  scopes: new Map<string, Scope>(),
  counters: new Map<string, number>(),
  frameTotals: [] as number[],
  frameIntervals: [] as number[],
  lastFrameAt: 0,
};

function scope(name: string): Scope {
  let s = st.scopes.get(name);
  if (!s) {
    s = { cur: 0, frames: [], calls: 0 };
    st.scopes.set(name, s);
  }
  return s;
}

/** performance.now() while collecting, else 0 (cheap). */
export function perfNow(): number {
  return PERF && st.on ? performance.now() : 0;
}

export function perfAdd(name: string, t0: number): void {
  if (!PERF || !st.on || t0 === 0) return;
  const s = scope(name);
  s.cur += performance.now() - t0;
  s.calls++;
}

export function perfCount(name: string, n = 1): void {
  if (!PERF || !st.on) return;
  st.counters.set(name, (st.counters.get(name) ?? 0) + n);
}

/** Name of the first caller frame outside this module (component or hook name), dev only. */
export function callerName(skip: RegExp = /perf\.ts/): string {
  const lines = (new Error().stack ?? '').split('\n').slice(1);
  for (const l of lines) {
    if (skip.test(l) || /perf\.ts/.test(l)) continue;
    const file = /\/([\w.-]+)\.tsx?[?:]/.exec(l)?.[1];
    if (!file) continue; // library frames (react, r3f, vite deps)
    const fn = /at (?:Object\.)?([\w$.]+) \(/.exec(l)?.[1];
    return fn && fn !== file ? `${file}:${fn}` : file;
  }
  return 'anon';
}

function devUseFrame(cb: RenderCallback, priority?: number): null {
  const name = useRef<string>('');
  if (!name.current) name.current = callerName();
  return r3fUseFrame((state, delta, frame) => {
    if (!st.on) return cb(state, delta, frame);
    const t0 = performance.now();
    cb(state, delta, frame);
    const s = scope('frame:' + name.current);
    s.cur += performance.now() - t0;
    s.calls++;
  }, priority);
}

/** R3F useFrame; timed per registering component in dev. */
export const useFrame: typeof r3fUseFrame = PERF ? devUseFrame : r3fUseFrame;

/* ------------------------------------------------------------------ frame boundaries */

function frameBegin() {
  if (!st.on) return;
  const now = performance.now();
  if (st.lastFrameAt) st.frameIntervals.push(now - st.lastFrameAt);
  st.lastFrameAt = now;
  st.frameStart = now;
}

function frameEnd() {
  if (!st.on || !st.frameStart) return;
  st.frameTotals.push(performance.now() - st.frameStart);
  st.frameCount++;
  st.scopes.forEach((s) => {
    s.frames.push(s.cur);
    s.cur = 0;
  });
}

/** Mount once inside the Canvas (dev only): marks frame start/end around every other callback. */
export function PerfFrameBounds(): null {
  const renderer = useThree((s) => s.gl);
  const clock = useThree((s) => s.clock);
  const scene = useThree((s) => s.scene);
  (window as unknown as { __scene: unknown; __gl: unknown }).__scene = scene;
  (window as unknown as { __gl: unknown }).__gl = renderer;
  instrumentRenderer(renderer);
  patchClock(clock);
  r3fUseFrame(frameBegin, -10000);
  r3fUseFrame(frameEnd, 10000);
  return null;
}

/**
 * "Phone cadence" (dev only): with window.__perfFixedDt = 1/60 every frame advances the clock (and so
 * every useFrame delta, the sim accumulator and all animation) by exactly that step, whatever the real
 * frame time is. Under SwiftShader (a few fps) this makes the per-frame workload identical to a 60 Hz
 * device: 2 sim steps per frame, the same store changes per frame, the same particle counts.
 */
function patchClock(clock: { getDelta: () => number; elapsedTime: number; __perf?: boolean }) {
  if (clock.__perf) return;
  clock.__perf = true;
  const orig = clock.getDelta.bind(clock);
  clock.getDelta = () => {
    const real = orig();
    const fixed = (window as unknown as { __perfFixedDt?: number }).__perfFixedDt;
    if (!fixed) return real;
    clock.elapsedTime += fixed - real;
    return fixed;
  };
}

/* ------------------------------------------------------------------ React commits */

const onRender: ProfilerOnRenderCallback = (id, phase, actualDuration) => {
  if (!st.on) return;
  perfCount(`commit:${id}`);
  perfCount(`commit:${id}:${phase}`);
  const s = scope(`react:${id}`);
  s.cur += actualDuration;
  s.calls++;
};

function DevProfiler({ id, children }: { id: string; children?: ReactNode }) {
  return createElement(Profiler, { id, onRender }, children);
}
function ProdProfiler({ children }: { id: string; children?: ReactNode }) {
  return createElement(Fragment, null, children);
}
/** React.Profiler in dev (commit counts + render ms per id), a plain fragment in production. */
export const PerfProfiler = PERF ? DevProfiler : ProdProfiler;

/* ------------------------------------------------------------------ zustand */

interface StoreLike {
  setState: (...a: never[]) => void;
  subscribe: (...a: never[]) => () => void;
}

/** Count + time external setState calls of a zustand store (dev only; actions' internal set() is not seen). */
export function instrumentStore(name: string, store: StoreLike): void {
  if (!PERF) return;
  const s = store as unknown as { setState: (...a: unknown[]) => void; subscribe: (...a: unknown[]) => () => void; __perf?: boolean };
  if (s.__perf) return;
  s.__perf = true;
  const set = s.setState;
  s.setState = (...a: unknown[]) => {
    perfCount(`setState:${name}`);
    const t0 = perfNow();
    set(...a);
    perfAdd(`setState:${name}`, t0);
  };
}

/* ------------------------------------------------------------------ renderer */

interface GlLike {
  info: { render: { calls: number; triangles: number; points: number; lines: number }; programs?: unknown[] | null; memory: { geometries: number; textures: number }; autoReset: boolean };
  render: (...a: unknown[]) => void;
}
let gl: GlLike | null = null;
const frameGl = { calls: 0, triangles: 0 };

/** Wrap renderer.render to time CPU-side submission and count draw calls per frame (dev only). */
export function instrumentRenderer(renderer: unknown): void {
  if (!PERF) return;
  const r = renderer as GlLike & { __perf?: boolean };
  gl = r;
  if (r.__perf) return;
  r.__perf = true;
  const render = r.render.bind(r);
  r.render = (...a: unknown[]) => {
    if (!st.on) return render(...a);
    const before = r.info.render.calls;
    const tri = r.info.render.triangles;
    const t0 = performance.now();
    render(...a);
    const sc = a[0] as { children?: unknown[] } | undefined;
    const s = scope((sc?.children?.length ?? 0) > 4 ? 'gl.render:scene' : 'gl.render:post');
    s.cur += performance.now() - t0;
    s.calls++;
    // with info.autoReset the counters restart at every render() call
    frameGl.calls += r.info.autoReset ? r.info.render.calls : r.info.render.calls - before;
    frameGl.triangles += r.info.autoReset ? r.info.render.triangles : r.info.render.triangles - tri;
  };
}

/* ------------------------------------------------------------------ report */

function pct(a: number[], p: number): number {
  if (!a.length) return 0;
  const b = [...a].sort((x, y) => x - y);
  return b[Math.min(b.length - 1, Math.floor(p * b.length))];
}
const r3 = (n: number) => Math.round(n * 1000) / 1000;

export function perfStart(): void {
  st.on = true;
  st.startedAt = performance.now();
  st.frameCount = 0;
  st.scopes.clear();
  st.counters.clear();
  st.frameTotals = [];
  st.frameIntervals = [];
  st.lastFrameAt = 0;
  frameGl.calls = 0;
  frameGl.triangles = 0;
}

export function perfReport() {
  const secs = (performance.now() - st.startedAt) / 1000;
  const frames = Math.max(1, st.frameCount);
  const scopes: Record<string, { mean: number; p95: number; max: number; callsPerFrame: number }> = {};
  for (const [k, s] of Array.from(st.scopes.entries()).sort()) {
    const sum = s.frames.reduce((a, b) => a + b, 0);
    scopes[k] = { mean: r3(sum / frames), p95: r3(pct(s.frames, 0.95)), max: r3(Math.max(0, ...s.frames)), callsPerFrame: r3(s.calls / frames) };
  }
  const counters: Record<string, number> = {};
  for (const [k, v] of Array.from(st.counters.entries()).sort()) counters[k] = r3(v / secs);
  const info = gl?.info;
  return {
    seconds: r3(secs),
    frames: st.frameCount,
    fps: r3(st.frameCount / secs),
    frameCpu: { mean: r3(st.frameTotals.reduce((a, b) => a + b, 0) / frames), p95: r3(pct(st.frameTotals, 0.95)), max: r3(Math.max(0, ...st.frameTotals)) },
    frameInterval: { mean: r3(st.frameIntervals.reduce((a, b) => a + b, 0) / Math.max(1, st.frameIntervals.length)), p95: r3(pct(st.frameIntervals, 0.95)) },
    scopes,
    perSecond: counters,
    gl: info
      ? {
          drawCallsPerFrame: r3(frameGl.calls / frames),
          trianglesPerFrame: Math.round(frameGl.triangles / frames),
          programs: info.programs?.length ?? 0,
          geometries: info.memory.geometries,
          textures: info.memory.textures,
        }
      : null,
  };
}

export function perfStop() {
  const r = perfReport();
  st.on = false;
  return r;
}

if (PERF && typeof window !== 'undefined') {
  (window as unknown as { __perf: unknown }).__perf = { start: perfStart, report: perfReport, stop: perfStop, count: perfCount };
}
