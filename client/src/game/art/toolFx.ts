import * as THREE from 'three';
import type { ToolRig } from './tools/toolModels';
import { makeHullGeometry } from './outline';

/**
 * Player-only readability pass for a tool rig:
 *  - a thin dark inverted-hull outline on every opaque mesh (separates wood and
 *    steel from soil of the same hue);
 *  - a fresnel rim light (pale warm) added to the standard materials' emissive.
 * Returns a disposer for the extra geometry/materials.
 */
export function decorateTool(rig: ToolRig, outline = 0.024, rim = '#ffe7c0'): () => void {
  const hullMat = new THREE.MeshBasicMaterial({ color: '#120a06', side: THREE.BackSide, fog: false });
  const geos: THREE.BufferGeometry[] = [];
  const meshes: THREE.Mesh[] = [];
  rig.group.traverse((o) => {
    const m = o as THREE.Mesh;
    if (!m.isMesh) return;
    const mat = m.material as THREE.Material;
    if (!(mat as THREE.MeshStandardMaterial).isMeshStandardMaterial || mat.transparent) return;
    meshes.push(m);
  });
  for (const m of meshes) {
    const hg = makeHullGeometry(m.geometry, outline);
    geos.push(hg);
    const h = new THREE.Mesh(hg, hullMat);
    h.userData.hull = true;
    h.renderOrder = -1;
    m.add(h);
  }

  const rimCol = new THREE.Color(rim);
  const patched = new Set<THREE.Material>();
  for (const info of rig.materials) {
    const mat = info.mat;
    if (patched.has(mat)) continue;
    patched.add(mat);
    const prev = mat.onBeforeCompile;
    mat.onBeforeCompile = (shader, renderer) => {
      prev?.call(mat, shader, renderer);
      shader.uniforms.uToolRim = { value: rimCol };
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', '#include <common>\nuniform vec3 uToolRim;')
        .replace(
          '#include <emissivemap_fragment>',
          `#include <emissivemap_fragment>
{
  float rimK = pow(1.0 - clamp(dot(normal, normalize(vViewPosition)), 0.0, 1.0), 2.4);
  totalEmissiveRadiance += uToolRim * rimK * 0.5;
}`,
        );
    };
    mat.customProgramCacheKey = () => 'toolrim1';
    mat.needsUpdate = true;
  }

  return () => {
    for (const m of meshes) {
      for (let i = m.children.length - 1; i >= 0; i--) if (m.children[i].userData.hull) m.remove(m.children[i]);
    }
    geos.forEach((g) => g.dispose());
    hullMat.dispose();
  };
}
