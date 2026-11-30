/**
 * Session-lifetime cache for the game's procedural art (geometries, materials, textures, instanced
 * meshes). Each in-run view builds its resources once per session instead of once per run: starting
 * a run no longer rebuilds every model (CPU) or re-uploads every buffer, the shader warm-up done in the
 * menu (GameScene ShaderWarmup) keeps its compiled programs (a program is released when its last
 * material is disposed), and nothing accumulates across runs (one instance per key, never disposed).
 */
const cache = new Map<string, unknown>();

export function sessionAsset<T>(key: string, build: () => T): T {
  let v = cache.get(key) as T | undefined;
  if (v === undefined) {
    v = build();
    cache.set(key, v);
  }
  return v;
}
