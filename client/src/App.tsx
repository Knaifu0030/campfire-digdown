import { Canvas } from "@react-three/fiber";
import { useEffect, useMemo } from "react";
import { KeyboardControls } from "@react-three/drei";
import "@fontsource/pirata-one";
import { initAudio, startMusic, stopMusic, setMusicMode } from "./game/audio";
import { useGameStore } from "./game/useGameStore";
import { useControlsStore } from "./game/useControlsStore";
import { Controls } from "./game/Player";
import { initInputManager, cleanupInputManager } from "./game/InputManager";
import GameScene from "./game/GameScene";
import GameHUD from "./game/GameHUD";
import MenuScreen from "./game/MenuScreen";
import GameOverScreen from "./game/GameOverScreen";
import PauseMenu from "./game/PauseMenu";
import TouchControls from "./game/TouchControls";
import Tutorial from "./game/ui/Tutorial";
import { useNativeIntegration } from "./game/ui/native";
import { PerfProfiler } from "./game/perf";
import { getTierParams } from "./game/art/quality";

function App() {
  const phase = useGameStore((s) => s.phase);
  const paused = useGameStore((s) => s.paused);
  const bindings = useControlsStore((s) => s.bindings);
  useNativeIntegration();

  const keyMap = useMemo(() => {
    return bindings.map((b) => ({
      name: b.action as Controls,
      keys: b.keys,
    }));
  }, [bindings]);

  useEffect(() => {
    initInputManager();
    return () => cleanupInputManager();
  }, []);

  useEffect(() => {
    initAudio();
  }, []);

  useEffect(() => {
    if (phase === 'gameover') {
      stopMusic(1000);
      return;
    }
    if (phase === 'menu') setMusicMode('menu');
    else setMusicMode(paused ? 'paused' : 'play');
    startMusic();
  }, [phase, paused]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.code === "Escape") {
        e.preventDefault();
        const s = useGameStore.getState();
        if (s.phase === 'playing') {
          s.togglePause();
        }
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  useEffect(() => {
    if (phase !== 'playing') return;
    let prevStart = false;
    let raf: number;
    const pollGamepadPause = () => {
      const gamepads = navigator.getGamepads?.();
      if (gamepads) {
        for (let i = 0; i < gamepads.length; i++) {
          const gp = gamepads[i];
          if (!gp) continue;
          const startBtn = gp.buttons[9]?.pressed ?? false;
          if (startBtn && !prevStart) {
            useGameStore.getState().togglePause();
          }
          prevStart = startBtn;
          break;
        }
      }
      raf = requestAnimationFrame(pollGamepadPause);
    };
    raf = requestAnimationFrame(pollGamepadPause);
    return () => cancelAnimationFrame(raf);
  }, [phase]);

  return (
    <div
      style={{
        width: "100%",
        height: "100dvh",
        position: "relative",
        overflow: "hidden",
        background: "#0a0806",
        touchAction: "none",
      }}
    >
      <KeyboardControls map={keyMap}>
        <Canvas
          shadows
          camera={{
            position: [0, 0, 14],
            fov: 50,
            near: 0.1,
            far: 100,
          }}
          // The composer (GameScene PostFx) renders the scene into its own MSAA target and only draws a
          // full-screen quad to the canvas, so canvas MSAA would just cost memory + a resolve per frame.
          // DPR starts at the quality tier's cap; the governor may lower it at runtime.
          dpr={[1, getTierParams().dprMax]}
          gl={{
            antialias: false,
            powerPreference: "default",
          }}
          style={{
            position: "absolute",
            top: 0,
            left: 0,
            width: "100%",
            height: "100%",
          }}
        >
          <color attach="background" args={["#0a0806"]} />
          <PerfProfiler id="scene"><GameScene /></PerfProfiler>
        </Canvas>

        {phase === "menu" && <MenuScreen />}
        {phase === "playing" && !paused && <PerfProfiler id="hud"><GameHUD /></PerfProfiler>}
        {phase === "playing" && !paused && <PerfProfiler id="touch"><TouchControls /></PerfProfiler>}
        {phase === "playing" && <Tutorial />}
        {phase === "playing" && paused && <PauseMenu />}
        {phase === "gameover" && <GameOverScreen />}
      </KeyboardControls>
    </div>
  );
}

export default App;
