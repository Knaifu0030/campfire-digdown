import * as THREE from 'three';
import { OBJECT } from './palette';
import { finish, merge, place } from './geo';
import { makeArtMaterial, type ArtMaterial } from './materials';

/** Readable 3D pickup icons. Colours are baked (OBJECT.*), one mesh per powerup. */

function extrude(shape: THREE.Shape, depth: number, bevel = 0.03): THREE.BufferGeometry {
  const g = new THREE.ExtrudeGeometry(shape, {
    depth,
    bevelEnabled: true,
    bevelThickness: bevel,
    bevelSize: bevel,
    bevelSegments: 1,
    curveSegments: 5,
  });
  g.translate(0, 0, -depth / 2);
  return g;
}

function shield(): THREE.BufferGeometry {
  const s = new THREE.Shape();
  s.moveTo(-0.3, 0.34);
  s.lineTo(0.3, 0.34);
  s.lineTo(0.3, 0.04);
  s.quadraticCurveTo(0.27, -0.24, 0, -0.42);
  s.quadraticCurveTo(-0.27, -0.24, -0.3, 0.04);
  s.closePath();
  const body = finish(extrude(s, 0.12), { color: OBJECT.shield, hi: 1.35, lo: 0.7 });
  // pale emblem cross + rim stripe on the face
  const v = new THREE.BoxGeometry(0.1, 0.46, 0.05);
  place(v, 0, 0.0, 0.1);
  const h = new THREE.BoxGeometry(0.4, 0.1, 0.05);
  place(h, 0, 0.1, 0.1);
  return merge([
    body,
    finish(v, { color: '#dff0ff', hi: 1.1, lo: 0.9 }),
    finish(h, { color: '#dff0ff', hi: 1.1, lo: 0.9 }),
  ]);
}

function magnet(): THREE.BufferGeometry {
  const s = new THREE.Shape();
  s.moveTo(-0.32, -0.2);
  s.lineTo(-0.32, 0);
  s.absarc(0, 0, 0.32, Math.PI, 0, true);
  s.lineTo(0.32, -0.2);
  s.lineTo(0.15, -0.2);
  s.lineTo(0.15, 0);
  s.absarc(0, 0, 0.15, 0, Math.PI, false);
  s.lineTo(-0.15, -0.2);
  s.closePath();
  const body = finish(extrude(s, 0.16, 0.025), { color: OBJECT.magnet, hi: 1.35, lo: 0.7 });
  const parts = [body];
  for (const sx of [-1, 1]) {
    const tip = new THREE.BoxGeometry(0.17, 0.15, 0.2);
    place(tip, sx * 0.235, -0.27, 0);
    parts.push(finish(tip, { color: '#e8edf2', hi: 1.15, lo: 0.8 }));
  }
  const g = merge(parts);
  g.translate(0, 0.06, 0);
  return g;
}

function bolt(): THREE.BufferGeometry {
  const s = new THREE.Shape();
  s.moveTo(0.1, 0.44);
  s.lineTo(-0.2, -0.04);
  s.lineTo(-0.02, -0.04);
  s.lineTo(-0.12, -0.44);
  s.lineTo(0.22, 0.06);
  s.lineTo(0.03, 0.06);
  s.lineTo(0.2, 0.44);
  s.closePath();
  return finish(extrude(s, 0.12, 0.025), { color: OBJECT.speed, hi: 1.4, lo: 0.75 });
}

function drill(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  // spiral-striped cone, tip pointing down the shaft
  const bands = 4;
  for (let i = 0; i < bands; i++) {
    const t0 = i / bands;
    const t1 = (i + 1) / bands;
    const r0 = 0.24 * (1 - t0) + 0.015;
    const r1 = 0.24 * (1 - t1) + 0.015;
    const seg = new THREE.CylinderGeometry(r0, r1, 0.14, 6, 1);
    // cylinder: top radius = first arg; we want the wide end up, so top=r0
    place(seg, 0, 0.1 - i * 0.14, 0, 0, i * 0.5, 0);
    parts.push(finish(seg, { color: i % 2 ? '#ffd08a' : OBJECT.drill, hi: 1.35, lo: 0.75 }));
  }
  const collar = new THREE.CylinderGeometry(0.27, 0.27, 0.1, 6, 1);
  place(collar, 0, 0.22, 0);
  parts.push(finish(collar, { color: OBJECT.shovelMetal, hi: 1.25, lo: 0.7 }));
  const shaft = new THREE.CylinderGeometry(0.09, 0.09, 0.22, 5, 1);
  place(shaft, 0, 0.36, 0);
  parts.push(finish(shaft, { color: '#7d8791', hi: 1.25, lo: 0.7 }));
  const g = merge(parts);
  g.translate(0, -0.05, 0);
  return g;
}

export interface PowerModels {
  shield: THREE.BufferGeometry;
  magnet: THREE.BufferGeometry;
  speed: THREE.BufferGeometry;
  drill: THREE.BufferGeometry;
  material: ArtMaterial;
  ringTexture: THREE.CanvasTexture;
}

export function buildPowerModels(): PowerModels {
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const g = c.getContext('2d')!;
  const grad = g.createRadialGradient(64, 64, 0, 64, 64, 64);
  grad.addColorStop(0.0, 'rgba(255,255,255,0.10)');
  grad.addColorStop(0.5, 'rgba(255,255,255,0.12)');
  grad.addColorStop(0.68, 'rgba(255,255,255,0.95)');
  grad.addColorStop(0.76, 'rgba(255,255,255,0.55)');
  grad.addColorStop(0.9, 'rgba(255,255,255,0.12)');
  grad.addColorStop(1.0, 'rgba(255,255,255,0)');
  g.fillStyle = grad;
  g.fillRect(0, 0, 128, 128);
  const ringTexture = new THREE.CanvasTexture(c);
  ringTexture.colorSpace = THREE.SRGBColorSpace;
  return {
    shield: shield(),
    magnet: magnet(),
    speed: bolt(),
    drill: drill(),
    material: makeArtMaterial({ roughness: 0.35, metalness: 0.3, emit: 0.5 }),
    ringTexture,
  };
}
