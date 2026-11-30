import * as THREE from 'three';

export interface ArtUniforms {
  uRim: { value: THREE.Color };
  uRimK: { value: number };
  /** Self-light proportional to the (tinted) diffuse colour, whole object. */
  uEmit: { value: number };
  /** Self-light on facets flagged by the aGlow attribute (shimmers over time). */
  uGlow: { value: number };
  uTime: { value: number };
}

export type ArtMaterial = THREE.MeshStandardMaterial & { art: ArtUniforms };

export interface ArtMaterialOpts {
  roughness?: number;
  metalness?: number;
  rim?: boolean;
  emit?: number;
  glow?: number;
  vertexColors?: boolean;
  side?: THREE.Side;
}

/**
 * Flat-shaded standard material with three cheap extensions (palette rules 1, 5):
 *  - aRim: blends the diffuse towards a cold rim colour on upward facets;
 *  - uEmit: emissive = diffuse * k (so instance tints glow in their own colour);
 *  - aGlow/uGlow: facet-selective emissive with a slow shimmer.
 */
export function makeArtMaterial(o: ArtMaterialOpts = {}): ArtMaterial {
  const m = new THREE.MeshStandardMaterial({
    flatShading: true,
    roughness: o.roughness ?? 0.85,
    metalness: o.metalness ?? 0.0,
    vertexColors: o.vertexColors ?? true,
    side: o.side ?? THREE.FrontSide,
  }) as ArtMaterial;
  const art: ArtUniforms = {
    uRim: { value: new THREE.Color('#7d8a99') },
    uRimK: { value: o.rim ? 0.6 : 0 },
    uEmit: { value: o.emit ?? 0 },
    uGlow: { value: o.glow ?? 0 },
    uTime: { value: 0 },
  };
  m.art = art;
  m.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, art);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute float aRim;\nattribute float aGlow;\nvarying float vRim;\nvarying float vGlow;\nvarying float vPhase;')
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
vRim = aRim; vGlow = aGlow;
#ifdef USE_INSTANCING
vPhase = instanceMatrix[3].x * 1.7 + instanceMatrix[3].y * 0.9;
#else
vPhase = 0.0;
#endif
vPhase += position.x * 5.0 + position.y * 5.0;`,
      );
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform vec3 uRim;\nuniform float uRimK;\nuniform float uEmit;\nuniform float uGlow;\nuniform float uTime;\nvarying float vRim;\nvarying float vGlow;\nvarying float vPhase;')
      .replace('#include <color_fragment>', '#include <color_fragment>\ndiffuseColor.rgb = mix(diffuseColor.rgb, uRim, vRim * uRimK);')
      .replace(
        '#include <emissivemap_fragment>',
        `#include <emissivemap_fragment>
totalEmissiveRadiance += diffuseColor.rgb * (uEmit + vGlow * uGlow * (0.82 + 0.18 * sin(uTime * 2.6 + vPhase)));
totalEmissiveRadiance += uRim * vRim * uRimK * 0.12;`,
      );
  };
  m.customProgramCacheKey = () => `art-${o.rim ? 1 : 0}`;
  return m;
}
