/** Message types shared by the engine and the render worker (and the main-thread fallback). */
import { SFX_RECIPES, renderSfx, type SfxId } from './sfx';
import { renderTrack, type TrackId } from './music';

export type RenderJob = { kind: 'sfx'; id: SfxId } | { kind: 'track'; id: TrackId };

export type RenderResult =
  | { kind: 'sfx'; id: SfxId; sr: number; variants: Float32Array[]; ms: number }
  | {
      kind: 'track'; id: TrackId; sr: number; bpm: number; seconds: number; stemSeconds: number;
      main: Float32Array; inten: Float32Array | null; ms: number;
    };

const now = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());

/** Run one job synchronously (main-thread fallback, tests). */
export function runJob(job: RenderJob): RenderResult {
  const t0 = now();
  if (job.kind === 'sfx') {
    const r = SFX_RECIPES[job.id];
    const variants: Float32Array[] = [];
    for (let v = 0; v < r.variants; v++) variants.push(renderSfx(job.id, v));
    return { kind: 'sfx', id: job.id, sr: r.sr, variants, ms: now() - t0 };
  }
  const t = renderTrack(job.id);
  return {
    kind: 'track', id: job.id, sr: t.sr, bpm: t.bpm, seconds: t.seconds, stemSeconds: t.stemSeconds,
    main: t.main, inten: t.inten, ms: now() - t0,
  };
}
