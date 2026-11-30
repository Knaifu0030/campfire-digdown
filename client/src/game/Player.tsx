import { useRef, useMemo, useEffect } from 'react';
import { useFrame } from './perf';
import * as THREE from 'three';
import { sim } from './sim/simulation';
import type { SimEvent } from './sim/events';
import { addSimEventListener, playerRenderX, playerRenderY } from './session';
import { useGameStore } from './useGameStore';
import { vibrateGamepad } from './InputManager';
import { BlockType, DEATH_DURATION } from './constants';
import { buildTool } from './art/tools/toolModels';
import { ShieldBubble, DrillAura, type ShieldHandle, type DrillAuraHandle } from './art/playerFx';
import TrailFx from './art/trails/TrailFx';
import { decorateTool } from './art/toolFx';
import { viewDt } from './timeScale';
import { sessionAsset } from './art/sessionAsset';

export enum Controls {
  left = 'left',
  right = 'right',
  dash = 'dash',
}

/** World-size multiplier applied to every tool model (all are ~1.56 tall). */
export const TOOL_SCALE = 1.5;
/** Tool centre sits a bit below the sim position so the blade leads and the handle stays on screen. */
const TOOL_OFFSET_Y = 0.35;
/** The tool is drawn in front of the block plane (blocks reach z ~ 0.45) so the blade is never swallowed by the block it is digging. */
const TOOL_Z = 0.55;
const TWO_PI = Math.PI * 2;

export default function Player() {
  const groupRef = useRef<THREE.Group>(null);
  const toolRef = useRef<THREE.Group>(null);
  const shieldRef = useRef<ShieldHandle>(null);
  const auraRef = useRef<DrillAuraHandle>(null);

  const scaleRef = useRef(new THREE.Vector3(1, 1, 1));
  const targetScale = useRef(new THREE.Vector3(1, 1, 1));
  const squashTimer = useRef(0);
  const digPhase = useRef(0);
  const tiltAngle = useRef(0);
  const tiltTarget = useRef(0);
  const thrust = useRef(0);
  const dashAge = useRef(99);
  const spinAngle = useRef(0);
  const tinted = useRef(false);
  const ghosted = useRef(false);
  const tintColor = useMemo(() => new THREE.Color(), []);

  const skin = useGameStore((s) => s.meta.selectedSkin);
  // The decorated tool is a per-skin session asset (art/sessionAsset): built once, reused by every run.
  const rig = useMemo(
    () =>
      sessionAsset(`tool:${skin}`, () => {
        const r = buildTool(skin);
        decorateTool(r);
        return r;
      }),
    [skin],
  );
  // A previous run may have ended mid-tint / mid-ghost-flash: start from the base material state.
  useEffect(() => {
    for (const info of rig.materials) {
      const m = info.mat;
      m.emissive.copy(info.baseEmissive);
      m.emissiveIntensity = info.baseIntensity;
      m.opacity = info.baseOpacity;
      if (m.userData.bt !== undefined) m.transparent = m.userData.bt as boolean;
    }
  }, [rig]);

  // React to simulation events: squash/stretch, tilt, thrust, audio, gamepad rumble.
  useEffect(() => {
    const onEvent = (e: SimEvent) => {
      switch (e.type) {
        case 'moved':
          tiltTarget.current = e.dir < 0 ? 0.15 : -0.15;
          break;
        case 'dashStarted':
          targetScale.current.set(0.75, 1.35, 0.75);
          dashAge.current = 0;
          vibrateGamepad(80, 0.2);
          break;
        case 'dashEnded':
          targetScale.current.set(1.25, 0.75, 1.25);
          squashTimer.current = 0.12;
          break;
        case 'blockBroken':
          thrust.current = e.blockType === BlockType.SOFT ? 1 : 1.4;
          if (e.blockType === BlockType.SOFT) {
            targetScale.current.set(1.12, 0.88, 1.12);
            squashTimer.current = 0.1;
            vibrateGamepad(40, 0.1);
          }
          break;
        case 'shieldBroken':
          targetScale.current.set(0.8, 1.2, 0.8);
          squashTimer.current = 0.15;
          vibrateGamepad(150, 0.5);
          break;
        case 'gemCollected':
          if (e.source === 'dig') {
            targetScale.current.set(1.08, 0.92, 1.08);
            squashTimer.current = 0.06;
            vibrateGamepad(30, 0.15);
          }
          break;
        case 'powerupCollected':
          vibrateGamepad(100, 0.3);
          break;
        case 'crackedSmashed':
          targetScale.current.set(0.8, 1.25, 0.8);
          squashTimer.current = 0.12;
          thrust.current = 1.6;
          vibrateGamepad(120, 0.5);
          break;
        case 'tntExploded':
          vibrateGamepad(250, 0.9);
          break;
        case 'lavaTouched':
          vibrateGamepad(150, 0.6);
          break;
        case 'nearMiss':
          vibrateGamepad(30, 0.15);
          break;
        case 'eventWarning':
          break;
        case 'died':
          vibrateGamepad(300, 1.0);
          break;
      }
    };
    return addSimEventListener(onEvent);
  }, []);

  useFrame((state, delta) => {
    const store = useGameStore.getState();
    if (store.phase !== 'playing' || store.paused) return;

    const dt = viewDt(delta);
    const t = state.clock.elapsedTime;
    const p = sim.player;

    if (!p.alive) {
      const dt2 = sim.deathTimer;
      if (dt2 < DEATH_DURATION && groupRef.current) {
        groupRef.current.position.set(p.visualX, p.y, 0);
        const shake = Math.sin(dt2 * 40) * (DEATH_DURATION - dt2) * 0.3;
        groupRef.current.position.x += shake;
        const s = 1 - dt2 * 0.5;
        groupRef.current.scale.set(s, s, s);
      }
      shieldRef.current?.update(t, false, dt, 0);
      auraRef.current?.update(t, dt, false);
      return;
    }

    if (squashTimer.current > 0) {
      squashTimer.current -= dt;
      if (squashTimer.current <= 0) targetScale.current.set(1, 1, 1);
    }

    tiltTarget.current *= 1 - Math.min(1, 6 * dt);
    tiltAngle.current += (tiltTarget.current - tiltAngle.current) * Math.min(1, 10 * dt);
    scaleRef.current.lerp(targetScale.current, Math.min(1, 14 * dt));

    const drillOn = sim.powerups.drill > 0;
    const dashing = p.dashActive;

    // --- dig animation -------------------------------------------------
    const rate = dashing ? 24 : (4.5 + p.speed * 1.1) * (drillOn ? 1.5 : 1);
    digPhase.current += dt * rate;
    thrust.current = Math.max(0, thrust.current - dt * 8);
    dashAge.current += dt;
    if (dashing) spinAngle.current += dt * 26;
    else {
      const nearest = Math.round(spinAngle.current / TWO_PI) * TWO_PI;
      spinAngle.current += (nearest - spinAngle.current) * Math.min(1, 12 * dt);
      if (Math.abs(nearest - spinAngle.current) < 0.01) spinAngle.current = spinAngle.current % TWO_PI;
    }

    if (groupRef.current) {
      groupRef.current.position.set(playerRenderX(), playerRenderY(), 0);
      groupRef.current.scale.copy(scaleRef.current);
    }

    const tool = toolRef.current;
    if (tool) {
      const ph = digPhase.current;
      const bob = Math.sin(ph * 2) * 0.045;
      const swing = Math.sin(ph) * (dashing ? 0.05 : 0.13);
      const twist = Math.sin(ph * 0.5) * (dashing ? 0 : 0.3);
      // wind-up: pull the tool up/stretch for the first 0.11s of a dash, then slam.
      const wind = dashAge.current < 0.11 ? Math.sin((dashAge.current / 0.11) * Math.PI) : 0;
      const th = thrust.current;
      tool.position.y = TOOL_OFFSET_Y + bob - th * 0.15 + wind * 0.2;
      tool.rotation.set(tiltAngle.current * 0.5, spinAngle.current + twist, swing + tiltAngle.current * 0.4);
      const stretch = 1 + th * 0.08 + wind * 0.12;
      tool.scale.set(TOOL_SCALE / Math.sqrt(stretch), TOOL_SCALE * stretch, TOOL_SCALE / Math.sqrt(stretch));
    }
    if (rig.spin) {
      rig.spin.rotation.y -= dt * (14 + p.speed * 2.4) * (drillOn ? 2 : 1) * (dashing ? 1.8 : 1);
    }
    rig.animate(t, dt);

    // --- material states: heat > drill power-up; invulnerable ghost ------
    const heat = p.heat;
    const mats = rig.materials;
    const wantTint = heat > 0.01 || drillOn;
    for (let i = 0; i < mats.length; i++) {
      const info = mats[i];
      const m = info.mat;
      if (heat > 0.01) {
        tintColor.setRGB(1.0, 0.12, 0.02);
        m.emissive.copy(tintColor);
        m.emissiveIntensity = heat * (1.2 + Math.sin(t * 14) * 0.25) + info.baseIntensity * 0.3;
      } else if (drillOn) {
        m.emissive.setRGB(1.0, 0.5, 0.05);
        m.emissiveIntensity = 0.6 + Math.sin(t * 18) * 0.2;
      } else if (tinted.current) {
        m.emissive.copy(info.baseEmissive);
        m.emissiveIntensity = info.baseIntensity;
      }
    }
    tinted.current = wantTint;

    const ghost = store.invulnerable;
    if (ghost || ghosted.current) {
      const flash = ghost ? (Math.floor(t * 12) % 2 === 0 ? 1 : 0) : 0;
      for (let i = 0; i < mats.length; i++) {
        const info = mats[i];
        const m = info.mat;
        if (m.userData.bt === undefined) m.userData.bt = m.transparent;
        if (ghost) {
          m.transparent = true;
          m.opacity = info.baseOpacity * (flash ? 0.32 : 0.85);
          if (flash && !wantTint) {
            m.emissive.setRGB(0.5, 0.9, 1.0);
            m.emissiveIntensity = 0.7;
          }
        } else {
          m.transparent = m.userData.bt as boolean;
          m.opacity = info.baseOpacity;
          if (!wantTint) {
            m.emissive.copy(info.baseEmissive);
            m.emissiveIntensity = info.baseIntensity;
          }
        }
      }
      ghosted.current = ghost;
      if (ghost && !wantTint) tinted.current = true;
    }

    const urgent = store.shieldTimer > 0 && store.shieldTimer < 2 ? 1 - store.shieldTimer / 2 : 0;
    shieldRef.current?.update(t, store.shieldActive, dt, urgent);
    auraRef.current?.update(t, dt, drillOn);
  });

  return (
    <>
      <group ref={groupRef}>
        <group ref={toolRef} scale={TOOL_SCALE} position-z={TOOL_Z}>
          <primitive object={rig.group} />
        </group>
        <group position={[0, -0.05, TOOL_Z]} scale={[0.82, 1, 0.82]}>
          <ShieldBubble ref={shieldRef} radius={0.98} />
        </group>
        <group position={[0, 0, TOOL_Z - 0.1]}>
          <DrillAura ref={auraRef} />
        </group>
      </group>
      <TrailFx />
    </>
  );
}
