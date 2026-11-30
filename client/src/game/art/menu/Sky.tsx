/** Night sky: gradient dome, twinkling stars, low-poly moon and layered hill silhouettes. */
import { useMemo } from 'react';
import { useFrame } from '../../perf';
import * as THREE from 'three';
import { mulberry32 } from './rng';
import { sessionAsset } from '../sessionAsset';

const DOME_V = /* glsl */ `
varying vec3 vDir;
void main() {
  vDir = normalize(position);
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}`;
const DOME_F = /* glsl */ `
varying vec3 vDir;
void main() {
  float h = clamp(vDir.y, -0.2, 1.0);
  vec3 top = vec3(0.016, 0.028, 0.09);
  vec3 mid = vec3(0.085, 0.075, 0.24);
  vec3 low = vec3(0.30, 0.15, 0.30);
  vec3 hor = vec3(0.62, 0.30, 0.22);
  vec3 c = mix(hor, low, smoothstep(0.0, 0.10, h));
  c = mix(c, mid, smoothstep(0.08, 0.38, h));
  c = mix(c, top, smoothstep(0.30, 0.95, h));
  gl_FragColor = vec4(c, 1.0);
}`;

const STAR_V = /* glsl */ `
attribute float aSize;
attribute float aPhase;
uniform float uTime;
varying float vTw;
void main() {
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  gl_Position = projectionMatrix * mv;
  vTw = 0.55 + 0.45 * sin(uTime * (0.8 + aPhase * 1.6) + aPhase * 40.0);
  gl_PointSize = aSize * (0.8 + 0.4 * vTw);
}`;
const STAR_F = /* glsl */ `
varying float vTw;
void main() {
  vec2 d = gl_PointCoord - 0.5;
  float a = smoothstep(0.5, 0.05, length(d));
  gl_FragColor = vec4(vec3(0.85, 0.9, 1.0) * (0.6 + 0.6 * vTw), a * vTw);
}`;

function ridge(seed: number, z: number, base: number, amp: number, color: string, step = 5): THREE.Mesh {
  const rnd = mulberry32(seed);
  const pos: number[] = [];
  const xs: number[] = [];
  for (let x = -170; x <= 170; x += step) xs.push(x);
  const hs = xs.map((x) => base + Math.sin(x * 0.045 + seed) * amp * 0.6 + Math.sin(x * 0.11 + seed * 2) * amp * 0.3 + rnd() * amp * 0.4);
  const bottom = -30;
  for (let i = 0; i < xs.length - 1; i++) {
    pos.push(xs[i], bottom, z, xs[i + 1], bottom, z, xs[i], hs[i], z);
    pos.push(xs[i + 1], bottom, z, xs[i + 1], hs[i + 1], z, xs[i], hs[i], z);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  const m = new THREE.MeshBasicMaterial({ color, fog: false, side: THREE.DoubleSide });
  return new THREE.Mesh(g, m);
}

export default function Sky() {
  const art = useMemo(() => sessionAsset('menu:sky', () => {
    const rnd = mulberry32(7);
    const N = 360;
    const pos = new Float32Array(N * 3);
    const size = new Float32Array(N);
    const phase = new Float32Array(N);
    for (let i = 0; i < N; i++) {
      const a = rnd() * Math.PI * 2;
      const e = Math.pow(rnd(), 0.7) * 1.2 + 0.05;
      const r = 150;
      pos[i * 3] = Math.cos(a) * Math.cos(e) * r;
      pos[i * 3 + 1] = Math.sin(e) * r * 0.9 + 6;
      pos[i * 3 + 2] = -Math.abs(Math.sin(a)) * Math.cos(e) * r - 20;
      size[i] = 2.5 + rnd() * rnd() * 9;
      phase[i] = rnd();
    }
    const sg = new THREE.BufferGeometry();
    sg.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    sg.setAttribute('aSize', new THREE.BufferAttribute(size, 1));
    sg.setAttribute('aPhase', new THREE.BufferAttribute(phase, 1));
    const sm = new THREE.ShaderMaterial({
      vertexShader: STAR_V, fragmentShader: STAR_F, transparent: true, depthWrite: false,
      uniforms: { uTime: { value: 0 } },
    });
    const hl = [
      ridge(3, -150, 20, 20, '#3b2f58', 6),
      ridge(11, -110, 14, 18, '#2a2447', 6),
      ridge(23, -75, 6, 14, '#1b1a38', 5),
      ridge(41, -48, 1, 8, '#0f1228', 4),
    ];
    const mg = new THREE.IcosahedronGeometry(1, 1);
    const hg = new THREE.PlaneGeometry(2, 2);
    const mm = new THREE.MeshBasicMaterial({ color: '#fff1c8', fog: false, toneMapped: false });
    const cv = document.createElement('canvas');
    cv.width = cv.height = 128;
    const cx = cv.getContext('2d')!;
    const gr = cx.createRadialGradient(64, 64, 0, 64, 64, 64);
    gr.addColorStop(0, 'rgba(150,170,255,0.55)');
    gr.addColorStop(0.35, 'rgba(110,130,230,0.2)');
    gr.addColorStop(1, 'rgba(80,100,200,0)');
    cx.fillStyle = gr;
    cx.fillRect(0, 0, 128, 128);
    const hm = new THREE.MeshBasicMaterial({ map: new THREE.CanvasTexture(cv), fog: false, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false });
    return { starGeo: sg, starMat: sm, hills: hl, moonGeo: mg, haloGeo: hg, moonMat: mm, haloMat: hm };
  }), []);
  const { starGeo, starMat, hills, moonGeo, haloGeo, moonMat, haloMat } = art;

  useFrame((s) => {
    starMat.uniforms.uTime.value = s.clock.elapsedTime;
  });

  return (
    <group>
      <mesh renderOrder={-10} frustumCulled={false}>
        <sphereGeometry args={[400, 24, 16]} />
        <shaderMaterial vertexShader={DOME_V} fragmentShader={DOME_F} side={THREE.BackSide} depthWrite={false} fog={false} />
      </mesh>
      <points geometry={starGeo} material={starMat} frustumCulled={false} renderOrder={-9} />
      <group position={[58, 50, -140]}>
        <mesh geometry={moonGeo} material={moonMat} scale={8} />
        <mesh geometry={haloGeo} material={haloMat} scale={18} position={[0, 0, -1]} />
        <mesh geometry={haloGeo} material={haloMat} scale={34} position={[0, 0, -2]} />
      </group>
      {hills.map((h, i) => (
        <primitive key={i} object={h} />
      ))}
    </group>
  );
}
