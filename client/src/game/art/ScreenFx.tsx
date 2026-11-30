import { useEffect, useMemo, useRef } from 'react';
import { sessionAsset } from './sessionAsset';
import { useFrame } from '../perf';
import * as THREE from 'three';
import { flash, sweep } from '../fx';
import { isReduceFlashes } from './motionPrefs';

const VERT = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = vec4(position.xy, 0.0, 1.0);
}`;

const FRAG = /* glsl */ `
uniform vec4 uFlash;
uniform float uSweepPos;
uniform float uSweepAmt;
uniform vec3 uSweepCol;
varying vec2 vUv;
void main() {
  // colour flash: strongest at the screen edges so the player area stays readable
  float e = clamp(length(vUv - 0.5) * 1.5, 0.0, 1.0);
  float fa = uFlash.a * mix(0.75, 1.0, e);
  // light sweep: a soft band travelling down the screen
  float d = (vUv.y - uSweepPos) / 0.13;
  float band = exp(-d * d) * uSweepAmt;
  float a = 1.0 - (1.0 - fa) * (1.0 - band * 0.6);
  vec3 c = (uFlash.rgb * fa * (1.0 - band * 0.6) + uSweepCol * band * 0.6) / max(a, 0.0001);
  gl_FragColor = vec4(c, a);
}`;

/** Full-screen flash + light-sweep overlay, drawn in-scene (clip space) so bloom still applies. */
export default function ScreenFx() {
  const mesh = useRef<THREE.Mesh>(null);
  const { geo, mat } = useMemo(() => sessionAsset('screenfx', () => {
    const g = new THREE.PlaneGeometry(2, 2);
    const m = new THREE.ShaderMaterial({
      vertexShader: VERT,
      fragmentShader: FRAG,
      transparent: true,
      depthTest: false,
      depthWrite: false,
      toneMapped: false,
      uniforms: {
        uFlash: { value: new THREE.Vector4(1, 1, 1, 0) },
        uSweepPos: { value: 2 },
        uSweepAmt: { value: 0 },
        uSweepCol: { value: new THREE.Color(1, 1, 1) },
      },
    });
    return { geo: g, mat: m };
  }), []);
  // geo/mat are a session asset (art/sessionAsset): reused by every run, never disposed

  useFrame(() => {
    const m = mesh.current;
    if (!m) return;
    // Reduce flashes: drop the full-screen colour flash entirely (the slow biome sweep band stays).
    if (flash.a > 0 && isReduceFlashes()) flash.a = 0;
    const on = flash.a > 0.003 || sweep.t >= 0;
    m.visible = on;
    if (!on) return;
    const u = mat.uniforms;
    (u.uFlash.value as THREE.Vector4).set(flash.r, flash.g, flash.b, Math.min(1, flash.a));
    if (sweep.t >= 0) {
      const k = sweep.t;
      u.uSweepPos.value = 1.15 - k * 1.3;
      u.uSweepAmt.value = Math.sin(Math.min(1, k) * Math.PI);
      (u.uSweepCol.value as THREE.Color).setRGB(sweep.r, sweep.g, sweep.b);
    } else u.uSweepAmt.value = 0;
  }, 5);

  return <mesh ref={mesh} geometry={geo} material={mat} renderOrder={1000} frustumCulled={false} visible={false} />;
}
