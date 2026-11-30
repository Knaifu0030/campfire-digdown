/**
 * Player-attached effects: faceted fresnel shield bubble and the drill
 * power-up aura. Both are driven imperatively by <Player/> through refs so
 * nothing allocates per frame.
 */
import { forwardRef, useImperativeHandle, useMemo, useRef } from 'react';
import * as THREE from 'three';
import { OBJECT } from './palette';
import { sessionAsset } from './sessionAsset';

const SHIELD_VERT = /* glsl */ `
varying vec3 vView;
varying float vFace;
attribute float aFace;
void main() {
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  vView = mv.xyz;
  vFace = aFace;
  gl_Position = projectionMatrix * mv;
}`;

const SHIELD_FRAG = /* glsl */ `
uniform vec3 uColor;
uniform vec3 uRim;
uniform float uTime;
uniform float uAlpha;
varying vec3 vView;
varying float vFace;
void main() {
  // Flat facet normal from screen-space derivatives -> hex/faceted look.
  vec3 n = normalize(cross(dFdx(vView), dFdy(vView)));
  vec3 v = normalize(-vView);
  float fres = pow(1.0 - abs(dot(n, v)), 2.2);
  float shimmer = 0.5 + 0.5 * sin(uTime * 2.4 + vFace * 6.2831);
  float a = (0.05 + fres * 0.5 + shimmer * 0.05) * uAlpha;
  vec3 c = mix(uColor, uRim, fres) + shimmer * 0.08;
  gl_FragColor = vec4(c, a);
}`;

export interface ShieldHandle {
  update: (t: number, visible: boolean, dt: number, urgency: number) => void;
}

export const ShieldBubble = forwardRef<ShieldHandle, { radius: number }>(function ShieldBubble({ radius }, ref) {
  const group = useRef<THREE.Group>(null);
  const pop = useRef(0);
  const res = useMemo(() => sessionAsset(`shield:${radius}`, () => {
    const g = new THREE.IcosahedronGeometry(radius, 1);
    const n = g.getAttribute('position').count / 3;
    const face = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) {
      const h = (Math.sin(i * 12.9898) * 43758.5453) % 1;
      const v = h < 0 ? h + 1 : h;
      face[i * 3] = face[i * 3 + 1] = face[i * 3 + 2] = v;
    }
    g.setAttribute('aFace', new THREE.BufferAttribute(face, 1));
    const m = new THREE.ShaderMaterial({
      vertexShader: SHIELD_VERT,
      fragmentShader: SHIELD_FRAG,
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
      // additive + no depth write: a single pass draws the same image as three's default back-then-front
      // double pass, without flipping side/needsUpdate (program lookups) twice per frame
      forceSinglePass: true,
      uniforms: {
        uColor: { value: new THREE.Color(OBJECT.shield).multiplyScalar(0.45) },
        uRim: { value: new THREE.Color('#bfe6ff') },
        uTime: { value: 0 },
        uAlpha: { value: 1 },
      },
    });
    const eg = new THREE.EdgesGeometry(new THREE.IcosahedronGeometry(radius * 1.003, 1), 1);
    const em = new THREE.LineBasicMaterial({ color: new THREE.Color('#8fd0ff'), transparent: true, opacity: 0.14, toneMapped: false, depthWrite: false });
    return { geo: g, edgeGeo: eg, mat: m, edgeMat: em };
  }), [radius]);
  const { geo, edgeGeo, mat, edgeMat } = res;

  useImperativeHandle(ref, () => ({
    update(t, visible, dt, urgency) {
      const g = group.current;
      if (!g) return;
      if (!visible) {
        g.visible = false;
        pop.current = 0;
        return;
      }
      g.visible = true;
      pop.current = Math.min(1, pop.current + dt * 5);
      const k = pop.current;
      const ease = 1 + Math.sin(k * Math.PI) * 0.18 - (1 - k) * 0.6; // overshoot pop-in
      const wobble = 1 + Math.sin(t * 3) * 0.015;
      g.scale.setScalar(Math.max(0.01, ease) * wobble);
      g.rotation.y = t * 0.5;
      g.rotation.x = t * 0.23;
      mat.uniforms.uTime.value = t;
      // Flicker when the shield is about to expire (urgency 0..1).
      const flick = urgency > 0 ? 0.55 + 0.45 * Math.sin(t * (14 + urgency * 14)) : 1;
      mat.uniforms.uAlpha.value = flick;
      edgeMat.opacity = 0.14 * flick;
    },
  }));

  return (
    <group ref={group} visible={false}>
      <mesh geometry={geo} material={mat} renderOrder={5} />
      <lineSegments geometry={edgeGeo} material={edgeMat} renderOrder={6} />
    </group>
  );
});

export interface DrillAuraHandle {
  update: (t: number, dt: number, on: boolean) => void;
}

/** Spinning twisted cone + rings below the tool while the drill power-up is active. */
export const DrillAura = forwardRef<DrillAuraHandle, object>(function DrillAura(_p, ref) {
  const group = useRef<THREE.Group>(null);
  const spinA = useRef<THREE.Group>(null);
  const spinB = useRef<THREE.Group>(null);
  const k = useRef(0);
  const res = useMemo(() => sessionAsset('drillAura', () => {
    const lobes = 3;
    const per = lobes * 2;
    const NR = 10;
    const pos: number[] = [];
    const col: number[] = [];
    const c = new THREE.Color();
    const pt = (i: number, kk: number) => {
      const t = i / NR;
      const y = -t * 1.15;
      const rOut = 0.5 * (1 - t * 0.97);
      const a = (kk / per) * Math.PI * 2 + t * 5;
      const rr = kk % 2 ? rOut * 0.45 : rOut;
      return [Math.cos(a) * rr, y, Math.sin(a) * rr];
    };
    for (let i = 0; i < NR; i++) {
      for (let kk = 0; kk < per; kk++) {
        const k2 = (kk + 1) % per;
        const a = pt(i, kk), b = pt(i, k2), cc = pt(i + 1, k2), d = pt(i + 1, kk);
        for (const tri of [a, b, cc, a, cc, d]) pos.push(tri[0], tri[1], tri[2]);
        const bright = 1 - i / NR;
        c.set(kk % 2 ? '#ff7a10' : '#ffc23a').multiplyScalar(0.25 + bright * 0.9);
        for (let v = 0; v < 6; v++) col.push(c.r, c.g, c.b);
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
    const ringG = new THREE.TorusGeometry(0.5, 0.025, 4, 14);
    const mk = (o: number) =>
      new THREE.MeshBasicMaterial({
        vertexColors: true, transparent: true, opacity: o, side: THREE.DoubleSide, forceSinglePass: true,
        blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false,
      });
    const mb = new THREE.MeshBasicMaterial({
      color: new THREE.Color(1.6, 0.8, 0.15), transparent: true, opacity: 0.8, toneMapped: false, depthWrite: false, blending: THREE.AdditiveBlending,
    });
    return { cone: g, ring: ringG, matA: mk(0.5), matB: mb };
  }), []);
  const { cone, ring, matA, matB } = res;

  useImperativeHandle(ref, () => ({
    update(t, dt, on) {
      const g = group.current;
      if (!g) return;
      k.current += ((on ? 1 : 0) - k.current) * Math.min(1, 10 * dt);
      g.visible = k.current > 0.02;
      if (!g.visible) return;
      g.scale.setScalar(k.current);
      if (spinA.current) spinA.current.rotation.y = -t * 22;
      if (spinB.current) {
        spinB.current.rotation.y = t * 9;
        spinB.current.position.y = -0.15 - ((t * 2.2) % 1) * 0.6;
        spinB.current.scale.setScalar(0.9 - ((t * 2.2) % 1) * 0.5);
      }
      matA.opacity = 0.42 + Math.sin(t * 30) * 0.08;
    },
  }));

  return (
    <group ref={group} visible={false} position={[0, -0.55, 0]}>
      <group ref={spinA}>
        <mesh geometry={cone} material={matA} renderOrder={4} />
      </group>
      <group ref={spinB}>
        <mesh geometry={ring} material={matB} rotation={[Math.PI / 2, 0, 0]} />
      </group>
    </group>
  );
});
