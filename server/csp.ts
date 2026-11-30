/**
 * Content-Security-Policy for the game page (F3), sent as a header on HTML
 * responses only (server/static.ts; not a <meta> tag). Defence in depth: React
 * escapes text and player names are allowlisted, so this mainly limits the
 * damage of a future bug (no injected script can run, nothing can be exfiltrated
 * to another origin, no <base>/<object>/foreign form targets).
 *
 * Derived from the real production build, driven in Chromium (first load, service
 * worker registration, SW-controlled reload, a run with key presses, the audio
 * render workers, music, game over + score submission, every menu):
 *   - zero violations with this policy;
 *   - probing with a policy that also forbids inline styles and every data:/blob:
 *     source, the ONLY violations were inline <style> elements (index.html's
 *     first-paint block and <style> elements the UI injects at runtime), hence
 *     style-src 'unsafe-inline' (style attributes set by React go through the
 *     CSSOM and are not affected). Hashes are not used: the injected styles change
 *     with every UI edit.
 *   - no data:/blob: source is needed: audio is synthesised into Web Audio
 *     buffers (no media URLs), the render worker is a same-origin module script
 *     (/assets/renderWorker-*.js), fonts are separate .woff/.woff2 files, the
 *     bundle has no inline scripts, eval or new Function, and no third-party host.
 * If a future feature needs one (e.g. blob: images), add exactly that source here.
 * The API has its own, stricter policy (default-src 'none', see app.ts).
 */

/** frame-ancestors sources: 'self' plus FRAME_ANCESTORS (space/comma-separated origins, '*.' host wildcards ok) or 'none'. */
const FRAME_SOURCE_RE = /^https?:\/\/(\*\.)?[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)*(:\d{1,5})?$/;

export interface ParsedFrameAncestors {
  value: string;
  rejected: string[];
}

export function parseFrameAncestors(env: string | undefined): ParsedFrameAncestors {
  const parts = (env ?? '').split(/[\s,]+/).map((s) => s.trim()).filter(Boolean);
  if (parts.length === 1 && parts[0].toLowerCase() === "'none'") return { value: "'none'", rejected: [] };
  const sources = ["'self'"];
  const rejected: string[] = [];
  for (const p of parts) {
    const lower = p.toLowerCase().replace(/\/$/, '');
    if (FRAME_SOURCE_RE.test(lower)) {
      if (!sources.includes(lower)) sources.push(lower);
    } else rejected.push(p);
  }
  return { value: sources.join(' '), rejected };
}

export function buildGameCsp(frameAncestors: string): string {
  return [
    "default-src 'self'",
    "base-uri 'self'",
    "object-src 'none'",
    "form-action 'self'",
    "script-src 'self'",
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self'",
    "font-src 'self'",
    "media-src 'self'",
    "worker-src 'self'",
    "connect-src 'self'",
    "manifest-src 'self'",
    `frame-ancestors ${frameAncestors}`,
  ].join('; ');
}
