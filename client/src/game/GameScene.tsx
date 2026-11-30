import { Suspense, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal, useThree } from '@react-three/fiber';
import * as THREE from 'three';
import {
  BlendFunction,
  BloomEffect,
  ChromaticAberrationEffect,
  EffectComposer,
  EffectPass,
  RenderPass,
  VignetteEffect,
} from 'postprocessing';
import { getQuality, getTierParams, onTierChange } from './art/quality';
import { isReducedMotion } from './art/motionPrefs';
import { camFx } from './fx';
import { sim } from './sim/simulation';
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
import { PERF, PerfFrameBounds, useFrame } from './perf';
import { useFrameGovernor, useGovernorOverlay } from './perfGovernor';

/**
 * Root of the 3D scene. Re-renders only on menu <-> game switches (never per row: that used to rebuild
 * the whole post-processing chain each time the depth changed).
 */
export default function GameScene() {
  const menu = useGameStore((s) => s.phase === 'menu');
  return (
    <>
      {PERF && <PerfFrameBounds />}
      <QualityDriver />
      <Suspense fallback={null}>{menu ? <MenuScene3D /> : <GameWorld />}</Suspense>
      {menu && <ShaderWarmup />}
      <PostFx menu={menu} />
    </>
  );
}

/** `warm`: shader warm-up copy (see ShaderWarmup): only the parts that own materials, none that drive state. */
function GameWorld({ warm = false }: { warm?: boolean }) {
  return (
    <>
      {!warm && <FeelDirector />}
      {!warm && <SimDriver />}
      {!warm && <FollowCamera />}
      <Lighting />
      <Player />
      <World />
      <Particles />
      <SpeedLines />
      <Moments />
      <TutorialMarker />
      <ScreenFx />
    </>
  );
}

let warmedUp = false;
/** Frames for which PostFx renders with the aberration pass on (set by ShaderWarmup). */
const postWarm = { frames: 0 };

/**
 * First-run stutter fix: while the menu is up (idle, or as soon as the dig-in transition starts) mount
 * the game world once into a private scene that the composer never draws, compile every program it needs
 * with the in-game renderer state (render target bound -> linear output, same lights/fog/shadows), draw it
 * once into a 1x1 target to upload its buffers, then unmount.
 * Programs are cached by three, and the heavy block/wall art is cached by its layers, so the cut into
 * the first run no longer compiles ~20 shaders + builds all the art in one frame. With
 * checkShaderErrors off (production) compile() does not wait for the driver: linking finishes in the
 * background during the menu.
 */
function ShaderWarmup() {
  const gl = useThree((s) => s.gl);
  const camera = useThree((s) => s.camera);
  const warmScene = useMemo(() => new THREE.Scene(), []);
  const [mounted, setMounted] = useState(false);
  const frames = useRef(0);
  const transition = useGameStore((s) => s.menuTransition > 0);

  useEffect(() => {
    if (warmedUp || mounted) return;
    if (transition) {
      setMounted(true);
      return;
    }
    const w = window as unknown as { requestIdleCallback?: (cb: () => void, o?: { timeout: number }) => number; cancelIdleCallback?: (h: number) => void };
    let idle = 0;
    const t = setTimeout(() => {
      if (w.requestIdleCallback) idle = w.requestIdleCallback(() => setMounted(true), { timeout: 1500 });
      else setMounted(true);
    }, 1200);
    return () => {
      clearTimeout(t);
      if (idle && w.cancelIdleCallback) w.cancelIdleCallback(idle);
    };
  }, [transition, mounted]);

  useFrame(() => {
    if (!mounted || warmedUp) return;
    const f = ++frames.current;
    // frame 2: issue every program compile (non-blocking in production); ~0.5 s later, once the driver
    // has linked them, draw the private scene once into a 1x1 target so every geometry / instance
    // buffer is uploaded too. Hidden objects are made visible for both passes (compile and the render
    // list skip invisible objects); instanced meshes have count 0, so nothing is actually rasterised.
    if (f !== 2 && f !== 30) return;
    const rt = new THREE.WebGLRenderTarget(1, 1);
    const prev = gl.getRenderTarget();
    const hidden: THREE.Object3D[] = [];
    warmScene.traverse((o) => {
      if (!o.visible) {
        hidden.push(o);
        o.visible = true;
      }
    });
    try {
      gl.setRenderTarget(rt);
      if (f === 2) {
        gl.compile(warmScene, camera);
        postWarm.frames = 2;
      }
      else gl.render(warmScene, camera);
    } finally {
      gl.setRenderTarget(prev);
      for (const o of hidden) o.visible = false;
      rt.dispose();
    }
    if (f === 30) {
      warmedUp = true;
      setMounted(false);
    }
  });

  return mounted && !warmedUp ? createPortal(<GameWorld warm />, warmScene) : null;
}

/** Applies the quality tier to the canvas (DPR cap, shadow maps) and runs the frame-time governor. */
function QualityDriver() {
  const setDpr = useThree((s) => s.setDpr);
  const gl = useThree((s) => s.gl);
  // Production: do not force a synchronous compile/link status read per new program (three checks
  // shader errors by default, which blocks the main thread until the driver finished compiling).
  useLayoutEffect(() => {
    gl.debug.checkShaderErrors = import.meta.env.DEV;
  }, [gl]);
  useEffect(() => {
    const apply = () => {
      const p = getTierParams();
      setDpr(Math.min(typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1, p.dprMax));
      gl.shadowMap.enabled = p.shadows;
    };
    apply();
    return onTierChange(apply);
  }, [setDpr, gl]);
  useFrameGovernor();
  useGovernorOverlay();
  return null;
}

/**
 * Priority of the composer's render callback. Above every view callback (SpeedLines 1, Moments 2,
 * ScreenFx 5) so they all update before the frame is drawn instead of one frame late.
 */
const RENDER_PRIORITY = 100;

/** Menu / in-run post-processing parameters (bloom is HDR-thresholded in a run: only emissives > 1.0 glow). */
const LOOK = {
  menu: { bloom: 0.25, threshold: 0.5, smoothing: 0.9 },
  game: { bloom: 0.4, bloomLow: 0.3, threshold: 1.0, smoothing: 0.15 },
};

/**
 * One persistent post-processing chain for menu and game (built once, so starting a run neither
 * recompiles shaders nor leaks the previous composer's render targets):
 *   RenderPass (HalfFloat, MSAA per tier) -> EffectPass(bloom + vignette) [-> EffectPass(chromatic aberration)]
 * The chromatic-aberration pass is a separate convolution pass; it is only enabled while its offset is
 * non-zero (dash kick), otherwise the bloom/vignette pass renders straight to the screen, saving one
 * full-screen pass + three texture reads per pixel in normal play (identical image: offset 0 is a no-op).
 * Every per-frame parameter is a uniform write.
 */
function PostFx({ menu }: { menu: boolean }) {
  const gl = useThree((s) => s.gl);
  const scene = useThree((s) => s.scene);
  const camera = useThree((s) => s.camera);
  const size = useThree((s) => s.size);
  const dpr = useThree((s) => s.viewport.dpr);

  const fx = useMemo(() => {
    const p = getTierParams();
    const composer = new EffectComposer(gl, { frameBufferType: THREE.HalfFloatType, multisampling: p.msaa });
    const bloom = new BloomEffect({
      blendFunction: BlendFunction.ADD,
      mipmapBlur: true,
      intensity: LOOK.menu.bloom,
      luminanceThreshold: LOOK.menu.threshold,
      luminanceSmoothing: LOOK.menu.smoothing,
      levels: p.bloomLevels,
      resolutionScale: p.bloomScale,
    });
    const vignette = new VignetteEffect({ darkness: 0.5, offset: 0.3 });
    const ca = new ChromaticAberrationEffect({ offset: new THREE.Vector2(0, 0), radialModulation: true, modulationOffset: 0.25 });
    const main = new EffectPass(camera, bloom, vignette);
    const caPass = new EffectPass(camera, ca);
    composer.addPass(new RenderPass(scene, camera));
    composer.addPass(main);
    composer.addPass(caPass);
    // The aberration pass starts off (main pass to screen); ShaderWarmup turns it on for a couple of
    // frames during the idle menu so both main-pass variants are compiled before the first dash.
    caPass.enabled = false;
    main.renderToScreen = true;
    caPass.renderToScreen = false;
    return { composer, bloom, vignette, ca, main, caPass, caOn: false };
  }, [gl, scene, camera]);

  // Renderer state the chain expects (same as @react-three/postprocessing): tone mapping off.
  useEffect(() => {
    const prev = gl.toneMapping;
    gl.toneMapping = THREE.NoToneMapping;
    return () => {
      gl.toneMapping = prev;
      fx.composer.dispose();
    };
  }, [gl, fx]);

  useEffect(() => fx.composer.setSize(size.width, size.height), [fx, size, dpr]);

  // Quality tier: MSAA, bloom resolution / mip levels (render-target changes only, no shader recompiles).
  useEffect(() => {
    const apply = () => {
      const p = getTierParams();
      if (fx.composer.multisampling !== p.msaa) fx.composer.multisampling = p.msaa;
      if (fx.bloom.mipmapBlurPass.levels !== p.bloomLevels) fx.bloom.mipmapBlurPass.levels = p.bloomLevels;
      if (fx.bloom.resolution.scale !== p.bloomScale) fx.bloom.resolution.scale = p.bloomScale;
      fx.composer.setSize(size.width, size.height);
    };
    return onTierChange(apply);
  }, [fx, size]);

  // Menu vs run look.
  useEffect(() => {
    const L = menu ? LOOK.menu : LOOK.game;
    fx.bloom.intensity = menu ? LOOK.menu.bloom : getQuality() === 'low' ? LOOK.game.bloomLow : LOOK.game.bloom;
    fx.bloom.luminanceMaterial.threshold = L.threshold;
    fx.bloom.luminanceMaterial.smoothing = L.smoothing;
  }, [fx, menu]);

  useFrame((_s, delta) => {
    const { composer, vignette, ca, main, caPass } = fx;
    if (menu) {
      vignette.darkness = 0.5;
    } else {
      // the shaft darkens slowly with depth
      vignette.darkness = Math.min(0.35 + Math.max(0, sim.depth) * 0.0002, 0.6);
    }
    // Chromatic aberration only pulses while dashing (camFx.kick reaches 1 on a dash, 0.5 on speed bursts).
    let a = 0;
    if (!menu && getTierParams().chroma && !isReducedMotion()) {
      const k = Math.max(0, camFx.kick - 0.55) / 0.45;
      a = k * k * 0.0016;
    }
    ca.offset.set(a, a * 0.8);
    const wantCa = a > 0 || postWarm.frames > 0;
    if (postWarm.frames > 0) postWarm.frames--;
    if (wantCa !== fx.caOn) {
      fx.caOn = wantCa;
      caPass.enabled = wantCa;
      main.renderToScreen = !wantCa;
      caPass.renderToScreen = wantCa;
    }
    composer.render(delta);
  }, RENDER_PRIORITY);

  return null;
}
