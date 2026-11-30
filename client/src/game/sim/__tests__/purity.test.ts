/**
 * Purity + cross-engine determinism guards for the code that the leaderboard
 * server re-simulates (and that the Node balance tools run).
 *
 * 1. Import graph: walking the runtime imports (type-only imports are erased
 *    and skipped) from sim/simulation.ts, net/replay.ts and meta/index.ts must
 *    never reach view code (art/, ui/, audio/) or the packages three, react,
 *    react-dom, @react-three/*, howler, zustand.
 * 2. Determinism: no implementation-approximated Math function (exp, sin, pow,
 *    log, ...), no `**`, no Math.random / locale / Intl and no Array sort in
 *    any file the replay simulation executes, nor anywhere under sim/. Use
 *    sim/detMath.ts instead.
 */
import { describe, it, expect } from 'vitest';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const GAME = resolve(dirname(fileURLToPath(import.meta.url)), '../..'); // client/src/game
const SRC = resolve(GAME, '..'); // client/src
const ROOT = resolve(SRC, '../..');
const rel = (f: string) => relative(ROOT, f);

const FORBIDDEN_DIRS = ['art', 'ui', 'audio'].map((d) => join(GAME, d) + '/');
const FORBIDDEN_PACKAGES = ['three', 'react', 'react-dom', 'howler', 'zustand'];
const isForbiddenPackage = (p: string) => FORBIDDEN_PACKAGES.includes(p) || p.startsWith('@react-three/');

// ---------------------------------------------------------------------------
// tiny source helpers
// ---------------------------------------------------------------------------

/** Source with comments removed and string/template contents blanked (keeps quotes and line structure). */
function stripCode(src: string, keepStrings = false): string {
  let out = '';
  let i = 0;
  const n = src.length;
  while (i < n) {
    const c = src[i];
    const d = src[i + 1];
    if (c === '/' && d === '/') {
      while (i < n && src[i] !== '\n') i++;
    } else if (c === '/' && d === '*') {
      i += 2;
      while (i < n && !(src[i] === '*' && src[i + 1] === '/')) i++;
      i += 2;
    } else if (c === "'" || c === '"' || c === '`') {
      const q = c;
      out += q;
      i++;
      while (i < n && src[i] !== q) {
        if (src[i] === '\\') {
          if (keepStrings) out += src[i] + (src[i + 1] ?? '');
          i += 2;
          continue;
        }
        if (keepStrings) out += src[i];
        i++;
      }
      out += q;
      i++;
    } else {
      out += c;
      i++;
    }
  }
  return out;
}

interface Spec { spec: string; typeOnly: boolean }

/** Module specifiers of static imports / re-exports / dynamic imports. */
function importSpecs(src: string): Spec[] {
  const code = stripCode(src, true);
  const out: Spec[] = [];
  const re = /\b(import|export)\s+(type\s+)?([^'";]*?)\s*from\s*['"]([^'"]+)['"]|\bimport\s*['"]([^'"]+)['"]|\bimport\s*\(\s*['"]([^'"]+)['"]\s*\)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(code))) {
    if (m[4]) {
      // `import { type A, type B } from` is erased too when every binding is type-only.
      const clause = m[3] ?? '';
      const inner = /^\{([^}]*)\}$/.exec(clause.trim());
      const allTypes = !!inner && inner[1].split(',').map((x) => x.trim()).filter(Boolean).every((x) => x.startsWith('type '));
      out.push({ spec: m[4], typeOnly: !!m[2] || allTypes });
    } else out.push({ spec: (m[5] ?? m[6])!, typeOnly: false });
  }
  return out;
}

function resolveFile(base: string): string | null {
  for (const cand of [base, `${base}.ts`, `${base}.tsx`, join(base, 'index.ts'), join(base, 'index.tsx')]) {
    if (existsSync(cand) && statSync(cand).isFile()) return cand;
  }
  return null;
}

type Resolved = { file: string } | { pkg: string };

function resolveSpec(spec: string, from: string): Resolved {
  if (spec.startsWith('.')) {
    const f = resolveFile(resolve(dirname(from), spec));
    if (!f) throw new Error(`cannot resolve ${spec} from ${rel(from)}`);
    return { file: f };
  }
  if (spec.startsWith('@/')) {
    const f = resolveFile(join(SRC, spec.slice(2)));
    if (!f) throw new Error(`cannot resolve ${spec} from ${rel(from)}`);
    return { file: f };
  }
  if (spec.startsWith('@shared/')) {
    const f = resolveFile(join(ROOT, 'shared', spec.slice(8)));
    if (!f) throw new Error(`cannot resolve ${spec} from ${rel(from)}`);
    return { file: f };
  }
  const parts = spec.split('/');
  return { pkg: spec.startsWith('@') ? parts.slice(0, 2).join('/') : parts[0] };
}

interface Graph { files: Set<string>; packages: Map<string, string>; violations: string[] }

/** Runtime import closure of `entries`, with the import chain of every violation. */
function walk(entries: string[]): Graph {
  const files = new Set<string>();
  const packages = new Map<string, string>();
  const violations: string[] = [];
  const parent = new Map<string, string>();
  const chain = (f: string) => {
    const c = [rel(f)];
    for (let p = parent.get(f); p; p = parent.get(p)) c.unshift(rel(p));
    return c.join(' -> ');
  };
  const stack = entries.map((e) => resolve(GAME, e));
  for (const e of stack) files.add(e);
  while (stack.length) {
    const f = stack.pop()!;
    for (const { spec, typeOnly } of importSpecs(readFileSync(f, 'utf8'))) {
      if (typeOnly) continue;
      const r = resolveSpec(spec, f);
      if ('pkg' in r) {
        if (!packages.has(r.pkg)) packages.set(r.pkg, rel(f));
        if (isForbiddenPackage(r.pkg)) violations.push(`package ${r.pkg}: ${chain(f)}`);
        continue;
      }
      if (FORBIDDEN_DIRS.some((d) => r.file.startsWith(d))) violations.push(`${rel(r.file)}: ${chain(f)}`);
      if (!files.has(r.file)) {
        files.add(r.file);
        parent.set(r.file, f);
        stack.push(r.file);
      }
    }
  }
  return { files, packages, violations };
}

function listTs(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) {
      if (name !== '__tests__') out.push(...listTs(p));
    } else if (/\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name)) out.push(p);
  }
  return out;
}

// ---------------------------------------------------------------------------

const ENTRIES = ['sim/simulation.ts', 'net/replay.ts', 'meta/index.ts'];

describe('import graph purity', () => {
  it.each(ENTRIES)('%s never reaches art/, ui/, audio/, three, react, @react-three, howler or zustand', (entry) => {
    const g = walk([entry]);
    expect(g.violations).toEqual([]);
    expect(g.files.size).toBeGreaterThan(3);
  });

  it('the replay simulation reaches the whole sim (sanity check of the walker)', () => {
    const g = walk(['net/replay.ts']);
    const files = [...g.files].map(rel);
    for (const f of ['sim/simulation.ts', 'sim/worldGen.ts', 'sim/gen/patterns.ts', 'sim/gen/difficulty.ts', 'sim/detMath.ts', 'constants.ts']) {
      expect(files).toContain(`client/src/game/${f}`);
    }
    expect([...g.packages.keys()]).toEqual([]);
  });

  it('the walker detects a forbidden import (self-test)', () => {
    const g = walk(['art/biome.ts']);
    expect(g.violations.some((v) => v.startsWith('package three'))).toBe(true);
    expect(importSpecs("import type { A } from 'three';\nimport { type B } from 'react';\nimport x from 'howler';").map((s) => s.typeOnly)).toEqual([true, true, false]);
  });

  it('no reachable file touches the DOM or browser storage', () => {
    const g = walk(ENTRIES);
    const bad: string[] = [];
    for (const f of g.files) {
      const code = stripCode(readFileSync(f, 'utf8'));
      if (/\b(document|window|localStorage|sessionStorage|navigator|requestAnimationFrame)\b/.test(code)) bad.push(rel(f));
    }
    expect(bad).toEqual([]);
  });
});

// ---------------------------------------------------------------------------

/** Math members whose results are NOT exactly specified by ECMAScript (or are random). */
const INEXACT_MATH = [
  'exp', 'expm1', 'log', 'log1p', 'log2', 'log10', 'pow', 'sin', 'cos', 'tan', 'asin', 'acos', 'atan', 'atan2',
  'sinh', 'cosh', 'tanh', 'asinh', 'acosh', 'atanh', 'cbrt', 'hypot', 'random',
];
const INEXACT_RE = new RegExp(`\\bMath\\s*\\.\\s*(${INEXACT_MATH.join('|')})\\b`);

/** Engine-dependent behaviour beyond Math (locale, Intl, sort comparator stability is fine but ordering must be total: forbid outright). */
const OTHER_RE = /\*\*|\bIntl\b|\.toLocale\w*\(|\.localeCompare\(|\.sort\(/;

/** Clock access is only allowed in rng.ts randomSeed(), which picks a new seed outside any step. */
const DATE_RE = /\bDate\b|\bperformance\s*\.\s*now\b/;
const DATE_ALLOWED = new Set(['client/src/game/sim/rng.ts']);

function determinismFindings(files: Iterable<string>): string[] {
  const bad: string[] = [];
  for (const f of files) {
    const lines = stripCode(readFileSync(f, 'utf8')).split('\n');
    lines.forEach((line, i) => {
      const where = `${rel(f)}:${i + 1}: ${line.trim()}`;
      if (INEXACT_RE.test(line)) bad.push(where);
      if (OTHER_RE.test(line)) bad.push(where);
      if (rel(f).startsWith('client/src/game/sim/') && DATE_RE.test(line) && !DATE_ALLOWED.has(rel(f))) bad.push(where);
    });
  }
  return bad;
}

describe('cross-engine determinism of the replayed code', () => {
  it('no transcendental Math, `**`, Math.random, locale/Intl or sort anywhere under sim/ or in what replay.ts executes', () => {
    const files = new Set<string>([...listTs(join(GAME, 'sim')), ...walk(['net/replay.ts', 'sim/simulation.ts']).files]);
    expect(determinismFindings(files)).toEqual([]);
  });

  it('the scanner catches forbidden calls (self-test)', () => {
    const src = 'const a = Math.exp(1); // Math.sin in a comment is fine\nconst b = 2 ** 0.5;\nconst c = "Math.pow";\n';
    const lines = stripCode(src).split('\n');
    expect(lines.map((l) => INEXACT_RE.test(l) || OTHER_RE.test(l))).toEqual([true, true, false, false]);
  });
});
