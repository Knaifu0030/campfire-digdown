/**
 * Procedural tool models, one per skin. All point DOWN (the digging direction),
 * share a pivot at the middle of the tool (tip y = -0.78, butt y = +0.78) and a
 * footprint of about 0.55 wide, so they are interchangeable in <Player/> and
 * the menu diorama. Flat shaded, vertex coloured, ~250-700 triangles each.
 */
import * as THREE from 'three';
import { MeshBuilder, ringXZ, type V3 } from './meshBuilder';
import { OBJECT } from '../palette';

export interface ToolMaterialInfo {
  mat: THREE.MeshStandardMaterial;
  baseEmissive: THREE.Color;
  baseIntensity: number;
  baseOpacity: number;
}

export interface ToolRig {
  id: string;
  group: THREE.Group;
  /** Rotates about Y (the drill bit). */
  spin: THREE.Object3D | null;
  materials: ToolMaterialInfo[];
  /** Per-frame cosmetic animation (sparkles, crystal pulse). */
  animate: (time: number, dt: number) => void;
  triangles: number;
  dispose: () => void;
}

export const TOOL_TIP_Y = -0.78;

const WOOD = ['#8a5a2b', '#9c6a35', '#7a4d24'];
const STEEL = OBJECT.shovelMetal;

function std(opts: THREE.MeshStandardMaterialParameters): THREE.MeshStandardMaterial {
  return new THREE.MeshStandardMaterial({ vertexColors: true, flatShading: true, roughness: 0.62, metalness: 0.12, ...opts });
}

class Rig {
  group = new THREE.Group();
  materials: ToolMaterialInfo[] = [];
  geos: THREE.BufferGeometry[] = [];
  mats: THREE.Material[] = [];
  triangles = 0;
  anim: ((t: number, dt: number) => void)[] = [];

  add(parent: THREE.Object3D, b: MeshBuilder, mat: THREE.Material, shadow = true): THREE.Mesh {
    const g = b.build();
    this.geos.push(g);
    this.triangles += b.triangles;
    const m = new THREE.Mesh(g, mat);
    m.castShadow = shadow;
    parent.add(m);
    if (!this.mats.includes(mat)) {
      this.mats.push(mat);
      const sm = mat as THREE.MeshStandardMaterial;
      if (sm.emissive) {
        this.materials.push({ mat: sm, baseEmissive: sm.emissive.clone(), baseIntensity: sm.emissiveIntensity, baseOpacity: sm.opacity });
      }
    }
    return m;
  }

  finish(id: string, spin: THREE.Object3D | null = null): ToolRig {
    const geos = this.geos;
    const mats = this.mats;
    const anim = this.anim;
    return {
      id,
      group: this.group,
      spin,
      materials: this.materials,
      animate: (t, dt) => anim.forEach((f) => f(t, dt)),
      triangles: this.triangles,
      dispose: () => {
        geos.forEach((g) => g.dispose());
        mats.forEach((m) => m.dispose());
      },
    };
  }
}

/** D-grip handle (rectangular loop) at the top of a shovel-like tool. */
function dGrip(b: MeshBuilder, y: number, wood: string, wrap: string) {
  b.box(0, y - 0.075, 0, 0.1, 0.05, 0.07, wood);
  b.box(-0.125, y - 0.01, 0, 0.05, 0.16, 0.07, wood, 0.18);
  b.box(0.125, y - 0.01, 0, 0.05, 0.16, 0.07, wood, -0.18);
  b.box(0, y + 0.07, 0, 0.3, 0.055, 0.075, wrap);
  b.box(-0.085, y - 0.065, 0, 0.1, 0.03, 0.08, wood, 0.5);
  b.box(0.085, y - 0.065, 0, 0.1, 0.03, 0.08, wood, -0.5);
}

function shaft(b: MeshBuilder, yTop: number, yBot: number, r: number, cols: string[]) {
  const n = 5;
  const h = (yTop - yBot) / n;
  for (let i = 0; i < n; i++) {
    b.cyl(0, yTop - h * (i + 0.5), 0, r * (1 - 0.04 * i), r * (1 - 0.04 * (i + 1)), h * 1.02, 6, cols[i % cols.length], cols[(i + 1) % cols.length], false);
  }
}

// ---------------------------------------------------------------- shovel

function buildShovel(): ToolRig {
  const r = new Rig();
  const b = new MeshBuilder();
  shaft(b, 0.64, -0.08, 0.055, WOOD);
  dGrip(b, 0.70, '#8a5a2b', '#3a2a22');
  // steel socket / collar
  b.cyl(0, -0.1, 0, 0.058, 0.082, 0.1, 7, '#8d97a4', '#aeb7c2');
  b.cyl(0, -0.17, 0, 0.082, 0.06, 0.06, 7, '#c3ccd6', '#9aa4b0');
  b.cyl(0, 0.0, 0, 0.056, 0.056, 0.035, 7, '#4a4f58', '#5a606a');
  const b2 = new MeshBuilder();
  const outline: [number, number][] = [
    [-0.065, -0.185], [-0.17, -0.26], [-0.265, -0.38], [-0.26, -0.52], [-0.19, -0.64], [-0.09, -0.73], [0, -0.79],
    [0.09, -0.73], [0.19, -0.64], [0.26, -0.52], [0.265, -0.38], [0.17, -0.26], [0.065, -0.185],
  ];
  b2.plate(outline, 0, 0.05, 0.5, '#9aa4b1', '#cdd6e0', '#6f7986', 1.08);
  // central ridge highlight + rivets
  b2.box(0, -0.43, 0.052, 0.045, 0.34, 0.022, '#d9e1ea');
  b2.box(-0.135, -0.3, 0.05, 0.035, 0.035, 0.03, '#59616d');
  b2.box(0.135, -0.3, 0.05, 0.035, 0.035, 0.03, '#59616d');
  b2.box(0, -0.235, 0.05, 0.05, 0.04, 0.03, '#59616d');
  r.add(r.group, b, std({}));
  r.add(r.group, b2, std({ metalness: 0.35, roughness: 0.45 }));
  return r.finish('shovel');
}

// ---------------------------------------------------------------- pickaxe

function buildPickaxe(): ToolRig {
  const r = new Rig();
  const b = new MeshBuilder();
  shaft(b, 0.72, -0.5, 0.058, WOOD);
  b.cyl(0, 0.76, 0, 0.056, 0.05, 0.07, 6, '#5a3a1c', '#6a4624'); // butt knob (top)
  b.cyl(0, 0.52, 0, 0.056, 0.056, 0.03, 6, '#3a2a22'); // leather wrap bands
  b.cyl(0, 0.44, 0, 0.056, 0.056, 0.03, 6, '#3a2a22');
  // metal ferrule + spike at the very tip
  b.cyl(0, -0.54, 0, 0.056, 0.05, 0.08, 6, '#8d97a4', '#aeb7c2');
  b.cone(0, -0.58, TOOL_TIP_Y, 0, 0.05, 6, '#c3ccd6', '#8d97a4');
  // curved head: lofted arc with pointed ends (tips curve downward)
  const rings: V3[][] = [];
  const N = 11;
  for (let i = 0; i < N; i++) {
    const u = (i / (N - 1)) * 2 - 1;
    const x = u * 0.44;
    const y = -0.2 - u * u * 0.16;
    const slope = -2 * u * 0.16 / 0.44; // dy/dx
    const t = new THREE.Vector3(1, slope, 0).normalize();
    const nrm = new THREE.Vector3(-t.y, t.x, 0); // in-plane normal
    const rad = 0.001 + 0.095 * Math.pow(1 - Math.abs(u), 0.55) * (Math.abs(u) < 0.2 ? 1.15 : 1);
    const ring: V3[] = [];
    for (let k = 0; k < 6; k++) {
      const a = (k / 6) * Math.PI * 2 + Math.PI / 6;
      const ca = Math.cos(a) * rad, sa = Math.sin(a) * rad * 0.85;
      ring.push([x + nrm.x * ca, y + nrm.y * ca, sa]);
    }
    rings.push(ring);
  }
  b.loft(rings, (s, band) => {
    const mid = Math.abs(band - (N - 2) / 2) < 1.6;
    return s % 2 ? (mid ? '#8a929e' : '#aab3bf') : mid ? '#c0c8d2' : '#d6dde6';
  });
  // eye band where the handle passes through the head
  b.box(0, -0.2, 0, 0.13, 0.15, 0.13, '#2e3138');
  b.box(0, -0.2, 0.07, 0.14, 0.03, 0.02, '#6a717c');
  b.box(0, -0.2, -0.07, 0.14, 0.03, 0.02, '#6a717c');
  r.add(r.group, b, std({ metalness: 0.25, roughness: 0.5 }));
  return r.finish('pickaxe');
}

// ---------------------------------------------------------------- drill

function buildDrill(): ToolRig {
  const r = new Rig();
  const body = new MeshBuilder();
  const Y = '#f2b233', Yd = '#d9921a', K = '#2c2f36';
  // housing
  const prof: [number, number, string][] = [
    [0.7, 0.13, Y], [0.62, 0.18, Y], [0.5, 0.2, '#ffd45a'], [0.38, 0.2, Y], [0.27, 0.18, Yd], [0.2, 0.14, K],
  ];
  for (let i = 0; i < prof.length - 1; i++) {
    const [y0, r0] = prof[i], [y1, r1] = prof[i + 1];
    body.cyl(0, (y0 + y1) / 2, 0, r0, r1, y0 - y1, 8, prof[i][2], i % 2 ? '#e3a022' : undefined);
  }
  // vents
  for (let i = 0; i < 3; i++) body.box(0, 0.5 - i * 0.055, 0.19, 0.14, 0.02, 0.03, K);
  // top handle loop
  body.box(0, 0.76, 0, 0.26, 0.05, 0.07, K);
  body.box(-0.115, 0.72, 0, 0.04, 0.1, 0.07, K);
  body.box(0.115, 0.72, 0, 0.04, 0.1, 0.07, K);
  // side grip
  body.box(0.24, 0.42, 0, 0.1, 0.05, 0.06, K);
  body.box(0.295, 0.36, 0, 0.05, 0.16, 0.06, '#e8431f');
  // chuck
  body.cyl(0, 0.14, 0, 0.13, 0.1, 0.12, 8, '#8d97a4', '#aeb7c2');
  body.cyl(0, 0.065, 0, 0.1, 0.1, 0.03, 8, '#4a4f58', '#6a717c');
  r.add(r.group, body, std({ metalness: 0.2 }));

  // spiral-fluted bit (spins)
  const spin = new THREE.Group();
  spin.position.set(0, 0, 0);
  r.group.add(spin);
  const bit = new MeshBuilder();
  const rings: V3[][] = [];
  const NR = 16, lobes = 3, per = lobes * 2;
  const top = 0.05, bot = TOOL_TIP_Y;
  for (let i = 0; i <= NR; i++) {
    const t = i / NR;
    const y = top + (bot - top) * t;
    const rOut = t > 0.98 ? 0.004 : 0.125 * (1 - Math.pow(t, 2.2) * 0.98);
    const twist = t * 7.5;
    const ring: V3[] = [];
    for (let k = 0; k < per; k++) {
      const a = (k / per) * Math.PI * 2 + twist;
      const rr = k % 2 ? rOut * 0.5 : rOut;
      ring.push([Math.cos(a) * rr, y, Math.sin(a) * rr]);
    }
    rings.push(ring);
  }
  bit.loft(rings, (s, band) => (s % 2 ? '#8794a3' : band % 2 ? '#f2f6fb' : '#d3dbe4'), '#8d97a4', null);
  r.add(spin, bit, std({ metalness: 0.4, roughness: 0.4 }));
  return r.finish('drill', spin);
}

// ---------------------------------------------------------------- golden

function buildGolden(): ToolRig {
  const r = new Rig();
  const G = '#ffe05a', Gd = '#e0a420', Gl = '#fff4b0';
  const b = new MeshBuilder();
  shaft(b, 0.64, -0.08, 0.058, [G, '#e8b92f', Gd, '#f2c43a']);
  dGrip(b, 0.70, G, '#a8741a');
  b.box(0, 0.8, 0, 0.05, 0.06, 0.05, Gl, Math.PI / 4);
  // fancy collar: stacked rings
  b.cyl(0, -0.02, 0, 0.07, 0.07, 0.03, 8, Gl, Gd);
  b.cyl(0, -0.09, 0, 0.06, 0.09, 0.1, 8, G, '#e8b92f');
  b.cyl(0, -0.17, 0, 0.09, 0.06, 0.06, 8, Gl, Gd);
  const b2 = new MeshBuilder();
  const outline: [number, number][] = [
    [-0.065, -0.185], [-0.15, -0.23], [-0.25, -0.27], [-0.3, -0.34], [-0.275, -0.42], [-0.285, -0.52], [-0.21, -0.64], [-0.1, -0.73], [0, -0.79],
    [0.1, -0.73], [0.21, -0.64], [0.285, -0.52], [0.275, -0.42], [0.3, -0.34], [0.25, -0.27], [0.15, -0.23], [0.065, -0.185],
  ];
  b2.plate(outline, 0, 0.055, 0.5, G, Gl, Gd, 1.12);
  // engraved chevrons
  b2.box(-0.09, -0.52, 0.058, 0.2, 0.03, 0.02, Gd, -0.7);
  b2.box(0.09, -0.52, 0.058, 0.2, 0.03, 0.02, Gd, 0.7);
  b2.box(-0.07, -0.6, 0.058, 0.14, 0.025, 0.02, Gd, -0.7);
  b2.box(0.07, -0.6, 0.058, 0.14, 0.025, 0.02, Gd, 0.7);
  b2.box(0, -0.4, 0.058, 0.04, 0.3, 0.02, Gl);
  r.add(r.group, b, std({ metalness: 0.5, roughness: 0.35, emissive: new THREE.Color('#b07000'), emissiveIntensity: 0.55 }));
  r.add(r.group, b2, std({ metalness: 0.5, roughness: 0.3, emissive: new THREE.Color('#b07000'), emissiveIntensity: 0.55 }));
  // glowing gems
  const gm = new MeshBuilder(0.5);
  gm.gem(0, -0.31, 0.075, 0.06, 0.085, 0.04, '#ff5fa8');
  gm.gem(-0.2, -0.36, 0.07, 0.032, 0.045, 0.025, '#3ee6ff');
  gm.gem(0.2, -0.36, 0.07, 0.032, 0.045, 0.025, '#3ee6ff');
  gm.gem(0, 0.81, 0, 0.04, 0.055, 0.04, '#ff5fa8');
  const gemMat = std({ emissive: new THREE.Color('#ff3a9a'), emissiveIntensity: 0.9, roughness: 0.25 });
  r.add(r.group, gm, gemMat, false);
  // twinkling sparkles
  const sp = new MeshBuilder(0);
  sp.gem(0, 0, 0, 0.5, 0.5, 0.1, '#fff6c0');
  sp.gem(0, 0, 0, 0.12, 0.5, 0.1, '#ffffff');
  const spGeo = sp.build();
  r.geos.push(spGeo);
  const spMat = new THREE.MeshBasicMaterial({ vertexColors: true, toneMapped: false, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending });
  r.mats.push(spMat);
  const spots: [number, number, number][] = [[-0.22, -0.4, 0.1], [0.2, -0.55, 0.1], [0, -0.28, 0.12], [0.14, 0.72, 0.1], [-0.12, 0.2, 0.1]];
  const stars = spots.map((p, i) => {
    const m = new THREE.Mesh(spGeo, spMat);
    m.position.set(...p);
    m.userData.phase = i * 1.7;
    r.group.add(m);
    return m;
  });
  r.anim.push((t) => {
    for (const s of stars) {
      const k = Math.max(0, Math.sin(t * 3.2 + (s.userData.phase as number)));
      const sc = 0.03 + k * k * 0.15;
      s.scale.set(sc, sc, sc);
      s.rotation.z = t * 1.5 + (s.userData.phase as number);
    }
  });
  return r.finish('golden');
}

// ---------------------------------------------------------------- bone

function buildBone(): ToolRig {
  const r = new Rig();
  const B = '#e8e0cc', Bd = '#bdb092', Bh = '#f6f0de';
  const b = new MeshBuilder();
  // femur shaft (slightly bowed look via stacked tapered cylinders)
  b.cyl(0, 0.5, 0, 0.05, 0.036, 0.36, 7, B, Bh, false);
  b.cyl(0, 0.2, 0, 0.036, 0.05, 0.3, 7, B, Bh, false);
  b.cyl(0, 0.62, 0, 0.055, 0.05, 0.08, 7, Bd, B, false);
  // knobbly joint heads (top)
  b.blob(-0.06, 0.74, 0, 0.075, 0.07, 0.075, B, 0, 0.3);
  b.blob(0.06, 0.74, 0, 0.075, 0.07, 0.075, B, 0, 1.1);
  b.blob(0, 0.68, 0, 0.07, 0.06, 0.07, Bd, 0, 0.2);
  // lower knob + lashing where the tooth blade attaches
  b.blob(-0.045, 0.03, 0, 0.065, 0.06, 0.06, B, 0, 0.6);
  b.blob(0.045, 0.03, 0, 0.065, 0.06, 0.06, B, 0, 0.9);
  b.cyl(0, -0.06, 0, 0.065, 0.065, 0.025, 7, '#5a3a22', '#6a4630');
  b.cyl(0, -0.1, 0, 0.065, 0.065, 0.025, 7, '#6a4630', '#5a3a22');
  b.cyl(0, -0.14, 0, 0.065, 0.065, 0.025, 7, '#5a3a22', '#6a4630');
  const b2 = new MeshBuilder();
  // big serrated fossil tooth
  const outline: [number, number][] = [
    [-0.06, -0.16], [-0.17, -0.2], [-0.24, -0.28], [-0.215, -0.34], [-0.255, -0.4], [-0.2, -0.46], [-0.225, -0.53], [-0.15, -0.58], [-0.15, -0.66],
    [-0.07, -0.7], [0, -0.79],
    [0.07, -0.7], [0.15, -0.66], [0.15, -0.58], [0.225, -0.53], [0.2, -0.46], [0.255, -0.4], [0.215, -0.34], [0.24, -0.28], [0.17, -0.2], [0.06, -0.16],
  ];
  b2.plate(outline, 0, 0.05, 0.55, '#f3ecd6', Bh, Bd, 1.1);
  // root (darker, upper third) + fossil cracks
  b2.box(0, -0.25, 0.052, 0.3, 0.1, 0.02, '#cdbf9a');
  b2.box(-0.04, -0.46, 0.052, 0.02, 0.18, 0.02, '#8f8060', 0.3);
  b2.box(0.06, -0.55, 0.052, 0.02, 0.14, 0.02, '#8f8060', -0.4);
  r.add(r.group, b, std({ roughness: 0.8, metalness: 0 }));
  r.add(r.group, b2, std({ roughness: 0.7, metalness: 0.02 }));
  return r.finish('bone');
}

// ---------------------------------------------------------------- crystal

function buildCrystal(): ToolRig {
  const r = new Rig();
  const b = new MeshBuilder();
  const M = '#56628f', Md = '#3d4770', S = '#b4c2e0';
  shaft(b, 0.62, -0.1, 0.052, [M, Md]);
  b.cyl(0, 0.3, 0, 0.05, 0.05, 0.03, 6, S, '#aab8d6');
  b.cyl(0, 0.5, 0, 0.05, 0.05, 0.03, 6, S, '#aab8d6');
  b.cyl(0, -0.12, 0, 0.055, 0.085, 0.07, 6, S, '#aab8d6');
  // claws holding the crystal
  for (const sx of [-1, 1]) b.box(sx * 0.07, -0.19, 0, 0.03, 0.14, 0.05, S, sx * -0.35);
  b.gem(0, 0.76, 0, 0.07, 0.11, 0.07, '#9ff0ff');
  r.add(r.group, b, std({ metalness: 0.3, emissive: new THREE.Color('#2a6a9a'), emissiveIntensity: 0.5 }));

  // glassy crystal blade
  const mk = (scale: number, tint: string, tint2: string) => {
    const cb = new MeshBuilder(0.9);
    const prof: [number, number][] = [
      [-0.16, 0.06], [-0.27, 0.15], [-0.4, 0.2], [-0.6, 0.14], [-0.8, 0.0],
    ];
    const rings: V3[][] = prof.map(([y, rad], i) => {
      const rr = rad * scale;
      const ring = ringXZ(6, rr, rr * 0.5, y * (i === 4 ? scale + (1 - scale) * 0 : 1), 0, 0, Math.PI / 6);
      if (i === 4) ring.forEach((p) => (p[0] = p[0] * 0.01, p[2] = p[2] * 0.01));
      return ring;
    });
    cb.loft(rings, (s, band) => (s % 2 ? tint2 : tint), '#d9f6ff', null);
    return cb;
  };
  const glass = std({
    emissive: new THREE.Color('#38c6ff'), emissiveIntensity: 0.55, transparent: true, opacity: 0.78,
    roughness: 0.15, metalness: 0.1, depthWrite: false, side: THREE.DoubleSide,
  });
  const core = new THREE.MeshBasicMaterial({ vertexColors: true, toneMapped: false, transparent: true, opacity: 0.9 });
  const coreB = mk(0.5, '#c8f8ff', '#8ae9ff');
  const coreMesh = r.add(r.group, coreB, core, false);
  coreMesh.position.y = -0.03;
  coreMesh.scale.set(1, 0.92, 1);
  const outer = r.add(r.group, mk(1, '#7fe3ff', '#4fb6ff'), glass, false);
  outer.renderOrder = 2;
  // side shards
  const sh = new MeshBuilder(0.9);
  for (const sx of [-1, 1]) {
    const g = new THREE.OctahedronGeometry(1, 0);
    const m = new THREE.Matrix4().compose(
      new THREE.Vector3(sx * 0.2, -0.42, 0.02),
      new THREE.Quaternion().setFromEuler(new THREE.Euler(0, 0, sx * -0.22)),
      new THREE.Vector3(0.07, 0.2, 0.05),
    );
    sh.geo(g, m, sx > 0 ? '#9be8ff' : '#6cc6ff');
    g.dispose();
  }
  const shMesh = r.add(r.group, sh, glass, false);
  shMesh.renderOrder = 2;
  r.anim.push((t) => {
    glass.emissiveIntensity = (glass.userData.base ?? 0.55) * (0.85 + Math.sin(t * 3) * 0.15);
  });
  return r.finish('crystal');
}

// ---------------------------------------------------------------- public

const BUILDERS: Record<string, () => ToolRig> = {
  shovel: buildShovel,
  pickaxe: buildPickaxe,
  drill: buildDrill,
  golden: buildGolden,
  bone: buildBone,
  crystal: buildCrystal,
};

export const TOOL_IDS = Object.keys(BUILDERS);

export function buildTool(id: string): ToolRig {
  return (BUILDERS[id] ?? buildShovel)();
}
