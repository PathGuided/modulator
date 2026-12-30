// Language-Agnostic $0-LLM Pairwise Feature Co-Occurrence Matrix & Interaction Gap Detector (Study B).
//
// Works across JS/TS, Python, Go, Rust, Ruby, Java, Elixir (zero V8 / Node-loader hooks):
// 1. Extracts active feature/option/flag identifiers `F` from `SPEC.md` / prompt backticked
//    option identifiers, `git diff -U3 HEAD` (added/edited destructured keys), and service
//    entrypoint option signatures in `src/services/`.
// 2. Scans every test block across all workspace test files to map each feature `f` -> `tests(f)`.
// 3. Computes the pairwise co-occurrence matrix and emits every untested pair `(f_a, f_b)` where:
//      tests(f_a).size > 0  AND  tests(f_b).size > 0  AND  (tests(f_a) ∩ tests(f_b)).size === 0
//    — i.e., behaviors that are BOTH individually tested yet NEVER exercised together!

import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { extname, join, relative } from 'node:path';

const SKIP_DIRS = new Set(['.git', 'node_modules', 'dist', 'build', 'target', '.venv', 'venv']);
const CODE_EXTS = new Set(['.mjs', '.js', '.cjs', '.ts', '.tsx', '.py', '.go', '.rs', '.rb', '.ex', '.exs', '.java']);

const STOP_WORDS = new Set([
  'const', 'let', 'var', 'function', 'return', 'true', 'false', 'null', 'undefined', 'default',
  'options', 'opts', 'config', 'input', 'output', 'result', 'value', 'values', 'items', 'rows',
  'list', 'array', 'object', 'string', 'number', 'boolean', 'error', 'Error', 'RangeError',
  'TypeError', 'assert', 'test', 'expect', 'length', 'index', 'count', 'total', 'Math',
  'String', 'Number', 'Boolean', 'Object', 'Array', 'JSON', 'Date', 'Map', 'Set', 'RegExp',
  'base', 'store', 'breaker', 'path', 'body', 'headers', 'name', 'code', 'version', 'status',
  'SPEC', 'node', 'export', 'import', 'from', 'async', 'await', 'throw', 'catch', 'finally',
]);

function toPosix(p) {
  return String(p ?? '').replace(/\\/g, '/').replace(/^\.\//, '');
}

export function isTestFile(rel) {
  const p = toPosix(rel);
  return /(?:^|\/)(?:test|tests|__tests__)\/|\.(?:test|spec)\.[a-z]+$|_test\.[a-z]+$/i.test(p);
}

function listCodeFiles(cwd) {
  const testFiles = [];
  const srcFiles = [];
  const walk = (dir) => {
    for (const ent of readdirSync(dir, { withFileTypes: true })) {
      if (SKIP_DIRS.has(ent.name)) continue;
      const abs = join(dir, ent.name);
      if (ent.isDirectory()) walk(abs);
      else if (CODE_EXTS.has(extname(ent.name).toLowerCase())) {
        const rel = toPosix(relative(cwd, abs));
        if (isTestFile(rel)) testFiles.push(rel);
        else srcFiles.push(rel);
      }
    }
  };
  walk(cwd);
  return { testFiles: testFiles.sort(), srcFiles: srcFiles.sort() };
}

function extractOptionKeysFromCode(text, out) {
  // Match destructured option objects `{ optA = ..., optB = ... }` and `opts.optC`
  for (const line of String(text).split(/\r?\n/)) {
    for (const m of line.matchAll(/\{\s*([a-z][A-Za-z0-9_]{3,32}\s*=\s*[^{}]{1,240})\}/g)) {
      for (const part of m[1].split(',')) {
        const km = /^\s*([a-z][A-Za-z0-9_]{3,32})\s*=/.exec(part.trim());
        if (km && !STOP_WORDS.has(km[1])) out.add(km[1]);
      }
    }
    for (const m of line.matchAll(/\b(?:opts|options)\.([a-z][A-Za-z0-9_]{3,32})\b/g)) {
      if (!STOP_WORDS.has(m[1])) out.add(m[1]);
    }
  }
}

/**
 * Extract active option/feature identifiers from `SPEC.md`, `git diff`, and `src/` option signatures.
 */
export function extractActiveFeatureTokens({ cwd, spec = '', candidateFeatures = null } = {}) {
  if (Array.isArray(candidateFeatures) && candidateFeatures.length > 0) {
    return [...new Set(candidateFeatures)].sort();
  }
  const found = new Set();

  // 1. Scan `src/` option-destructuring signatures & `opts.<flag>` accesses (language-neutral option keys)
  const { srcFiles } = listCodeFiles(cwd);
  for (const rel of srcFiles) {
    if (!rel.startsWith('src/core/') && !rel.startsWith('src/services/')) continue;
    extractOptionKeysFromCode(readFileSync(join(cwd, rel), 'utf8'), found);
  }

  // 2. Scan `git diff -U3 HEAD -- src/` for newly added/edited option keys
  let diff = '';
  try {
    diff = execFileSync('git', ['diff', '-U3', 'HEAD', '--', 'src/'], {
      cwd,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    });
  } catch {
    diff = '';
  }
  extractOptionKeysFromCode(diff, found);

  // 3. Cross-check against backticked camelCase/snake_case identifiers in SPEC.md & task prompt
  const specPath = join(cwd, 'SPEC.md');
  const specText = `${spec}\n${existsSync(specPath) ? readFileSync(specPath, 'utf8') : ''}`;
  const specIds = new Set();
  for (const m of specText.matchAll(/`([a-z][A-Za-z0-9_]{3,32})`/g)) {
    if (!STOP_WORDS.has(m[1])) specIds.add(m[1]);
  }
  // If we found option keys in src/, keep ones mentioned in SPEC.md (or all if SPEC.md is absent)
  if (found.size > 0 && specIds.size > 0) {
    const filtered = [...found].filter((k) => specIds.has(k));
    if (filtered.length >= 2) return filtered.sort();
  }
  for (const id of specIds) {
    // Only add camelCase / snake_case identifiers from spec if src extraction was sparse
    if (found.size < 2 && /[A-Z_]/.test(id)) found.add(id);
  }

  return [...found].sort();
}

/**
 * Language-agnostic test-block splitter: extracts `{ id, file, name, body }` for each test
 * function/case across JS/TS (`test(...)`/`it(...)`), Python (`def test_...`), Go (`func Test...`),
 * Rust (`#[test] fn ...`), and Elixir (`test "..."`).
 */
export function parseTestBlocks(relFile, text) {
  const lines = String(text ?? '').split(/\r?\n/);
  const startRe = /^\s*(?:(?:test|it)\s*\(\s*['"`]([^'"`]+)['"`]|def\s+(test_[A-Za-z0-9_]+)\s*\(|func\s+(Test[A-Za-z0-9_]+)\s*\(|test\s+["']([^"']+)["'])/;
  const starts = [];
  for (let i = 0; i < lines.length; i += 1) {
    const m = startRe.exec(lines[i]);
    if (m) {
      const name = m[1] || m[2] || m[3] || m[4] || `L${i + 1}`;
      starts.push({ line: i, name });
    }
  }
  if (starts.length === 0) {
    return [{ id: `${relFile}::file`, file: relFile, name: relFile, body: text }];
  }
  const blocks = [];
  for (let i = 0; i < starts.length; i += 1) {
    const s = starts[i].line;
    const e = i + 1 < starts.length ? starts[i + 1].line : lines.length;
    blocks.push({
      id: `${relFile}::${starts[i].name}`,
      file: relFile,
      name: starts[i].name,
      body: lines.slice(s, e).join('\n'),
    });
  }
  return blocks;
}

/**
 * Compute the exact `$0`-LLM pairwise feature co-occurrence matrix over the repository's tests.
 */
export function computePairwiseCooccurrence({ cwd, spec = '', candidateFeatures = null } = {}) {
  const features = extractActiveFeatureTokens({ cwd, spec, candidateFeatures });
  const { testFiles } = listCodeFiles(cwd);
  const allBlocks = [];
  for (const rel of testFiles) {
    const text = readFileSync(join(cwd, rel), 'utf8');
    allBlocks.push(...parseTestBlocks(rel, text));
  }

  const testsByFeature = new Map();
  for (const f of features) {
    const re = new RegExp(`\\b${f.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`);
    const hit = new Set();
    for (const blk of allBlocks) {
      if (re.test(blk.body)) hit.add(blk.id);
    }
    testsByFeature.set(f, hit);
  }

  const individuallyTested = features.filter((f) => (testsByFeature.get(f)?.size ?? 0) > 0);
  const untestedIndividual = features.filter((f) => (testsByFeature.get(f)?.size ?? 0) === 0);
  const testedPairs = [];
  const untestedPairs = [];

  for (let i = 0; i < individuallyTested.length; i += 1) {
    for (let j = i + 1; j < individuallyTested.length; j += 1) {
      const a = individuallyTested[i];
      const b = individuallyTested[j];
      const setA = testsByFeature.get(a);
      const setB = testsByFeature.get(b);
      let shared = 0;
      for (const id of setA) {
        if (setB.has(id)) shared += 1;
      }
      if (shared > 0) testedPairs.push([a, b, shared]);
      else untestedPairs.push([a, b]);
    }
  }

  return {
    features,
    testBlockCount: allBlocks.length,
    individuallyTested,
    untestedIndividual,
    testedPairs,
    untestedPairs,
  };
}

export function formatInteractionGapHold(matrix) {
  if (!matrix || (matrix.untestedPairs.length === 0 && matrix.untestedIndividual.length === 0)) {
    return null;
  }
  const lines = [
    '[modulator: pairwise-interaction-gap] Static co-occurrence analysis of your test suite found individually supported options/behaviors that have NEVER been exercised together through the service entrypoint:',
  ];
  if (matrix.untestedPairs.length > 0) {
    lines.push('- Untested feature pairs (each tested alone, 0 tests combining both):');
    for (const [a, b] of matrix.untestedPairs.slice(0, 6)) {
      lines.push(`  * \`${a}\` × \`${b}\``);
    }
  }
  if (matrix.untestedIndividual.length > 0) {
    lines.push(`- Individually untested features/options: ${matrix.untestedIndividual.slice(0, 4).map((f) => `\`${f}\``).join(', ')}`);
  }
  lines.push(
    'Add permanent end-to-end interaction test(s) exercising these exact combined behaviors against SPEC.md (including evaluation ordering, precedence, isolation, and repeated/error-state transitions), fix any interaction defect uncovered in the service pipeline, and re-run `node --test`.',
  );
  return lines.join('\n');
}
