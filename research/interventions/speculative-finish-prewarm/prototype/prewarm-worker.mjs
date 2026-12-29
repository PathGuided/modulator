// Speculative Finish Pre-Warming Worker & $0-LLM 0%-Coverage Cone Builder.
//
// While the coding agent is still thinking/explaining after an edit, runs in the background
// keyed by `diff_sha256`:
// 1. Node ESM syntax check (`node --check`) on changed JS/MJS files
// 2. Affected unit test run under `NODE_V8_COVERAGE`
// 3. Exact character-level V8 diff-line coverage extraction (separating executed vs 0%-executed
//    changed executable lines)
// 4. Compact `<prewarmed_verification_cone>` handoff payload for isolated review
//
// At finish / review start, if `diff_sha256` matches the completed background bundle, handoff
// latency is ~0ms (100% latency hiding) with $0 extra LLM spend.

import { execFile, execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { extname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { isTestFilePath } from '../../../../src/habit-guards.mjs';
import { captureChangedLinesFromGit } from '../../background-trajectory-facts/prototype/background-facts.mjs';
import { createBackgroundJob } from '../../background-trajectory-facts/prototype/background-job.mjs';

const execFileAsync = promisify(execFile);
const JS_EXTS = new Set(['.js', '.mjs', '.cjs']);

function toPosix(p) {
  return String(p ?? '').replace(/\\/g, '/').replace(/^\.\//, '');
}

function isLikelyExecutableLine(raw) {
  const t = String(raw ?? '').trim();
  if (!t) return false;
  if (t.startsWith('//') || t.startsWith('/*') || t.startsWith('*') || t.startsWith('*/')) return false;
  if (/^[{}\]);,]+$/.test(t)) return false;
  if (/^(?:import|export\s+type|interface|type)\b/.test(t)) return false;
  if (/^(?:export\s+(?:default\s+)?)?(?:async\s+)?function\s+[A-Za-z_$][A-Za-z0-9_$]*\s*\([^{]*\)\s*\{?\s*$/.test(t)) {
    return false;
  }
  return true;
}

export function computeWorkspaceDiffSha256(cwd) {
  const h = createHash('sha256');
  try {
    const status = execFileSync('git', ['status', '--porcelain'], { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
    h.update(status);
    const diff = execFileSync('git', ['diff', 'HEAD'], { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
    h.update('\0DIFF\0');
    h.update(diff);
  } catch {
    h.update(String(Date.now()));
  }
  return h.digest('hex').slice(0, 16);
}

function findTestFiles(cwd) {
  const testDir = join(cwd, 'test');
  if (!existsSync(testDir)) return [];
  const out = [];
  const walk = (dir) => {
    for (const ent of readdirSync(dir, { withFileTypes: true })) {
      const full = join(dir, ent.name);
      if (ent.isDirectory()) walk(full);
      else if (/\.test\.m?js$/.test(ent.name)) out.push(toPosix(relative(cwd, full)));
    }
  };
  walk(testDir);
  return out.sort();
}

function extractExactCoverageMap(covDir, cwd, changedLinesByFile) {
  const absWork = realpathSync.native(cwd);
  const hitLinesByFile = new Map();
  const covFiles = existsSync(covDir) ? readdirSync(covDir).filter((f) => f.endsWith('.json')) : [];

  for (const name of covFiles) {
    let parsed;
    try { parsed = JSON.parse(readFileSync(join(covDir, name), 'utf8')); } catch { continue; }
    for (const script of parsed?.result ?? []) {
      const url = String(script?.url ?? '');
      if (!url.startsWith('file://')) continue;
      let absFile;
      try { absFile = realpathSync.native(fileURLToPath(url)); } catch { continue; }
      const rel = toPosix(relative(absWork, absFile));
      if (!rel || rel.startsWith('..') || !changedLinesByFile.has(rel)) continue;
      let src;
      try { src = readFileSync(absFile, 'utf8'); } catch { continue; }

      const ranges = [];
      for (const fn of script.functions ?? []) {
        for (const r of fn.ranges ?? []) ranges.push(r);
      }
      ranges.sort((a, b) => (b.endOffset - b.startOffset) - (a.endOffset - a.startOffset));
      const charCount = new Int32Array(src.length).fill(-1);
      for (const r of ranges) {
        const s = Math.max(0, r.startOffset);
        const e = Math.min(src.length, r.endOffset);
        for (let i = s; i < e; i += 1) charCount[i] = r.count;
      }

      const starts = [0];
      for (let i = 0; i < src.length; i += 1) {
        if (src.charCodeAt(i) === 10) starts.push(i + 1);
      }

      if (!hitLinesByFile.has(rel)) hitLinesByFile.set(rel, new Set());
      const hitSet = hitLinesByFile.get(rel);
      for (const ln of changedLinesByFile.get(rel)) {
        if (ln < 1 || ln > starts.length) continue;
        const lStart = starts[ln - 1];
        const lEnd = ln < starts.length ? starts[ln] : src.length;
        for (let i = lStart; i < lEnd; i += 1) {
          const ch = src[i];
          if (ch === ' ' || ch === '\t' || ch === '\r' || ch === '\n' || ch === '{' || ch === '}' || ch === ';') continue;
          if (charCount[i] > 0) {
            hitSet.add(ln);
            break;
          }
        }
      }
    }
  }

  const uncoveredByFile = {};
  const coveredByFile = {};
  let totalExec = 0;
  let totalHit = 0;

  for (const [rel, changedSet] of changedLinesByFile) {
    if (isTestFilePath(rel) || !JS_EXTS.has(extname(rel).toLowerCase())) continue;
    const abs = join(absWork, rel);
    if (!existsSync(abs)) continue;
    const lines = readFileSync(abs, 'utf8').split(/\r?\n/);
    const execLines = [...changedSet].filter((ln) => isLikelyExecutableLine(lines[ln - 1])).sort((a, b) => a - b);
    const hitSet = hitLinesByFile.get(rel) ?? new Set();
    const covered = [];
    const uncovered = [];
    for (const ln of execLines) {
      totalExec += 1;
      if (hitSet.has(ln)) {
        totalHit += 1;
        covered.push(ln);
      } else {
        uncovered.push({ line: ln, code: String(lines[ln - 1] ?? '').trim() });
      }
    }
    coveredByFile[rel] = covered;
    if (uncovered.length > 0) uncoveredByFile[rel] = uncovered;
  }

  return {
    totalExec,
    totalHit,
    coveragePct: totalExec > 0 ? Math.round((totalHit / totalExec) * 100) : 100,
    coveredByFile,
    uncoveredByFile,
  };
}

export function formatPrewarmedCoverageCone(bundle) {
  const lines = [
    '<prewarmed_verification_cone>',
    `Pre-warmed deterministic checks for diff ${bundle.diffSha} (0ms review wait):`,
    `- Syntax check (node --check): ${bundle.syntaxOk ? 'PASS' : `FAIL (${bundle.syntaxErrors.join('; ')})`}`,
    `- Affected tests (${bundle.testFiles.length} files): ${bundle.testsOk ? 'PASS' : 'FAIL'}`,
    `- Dynamic V8 diff-line coverage: ${bundle.coverage.totalHit}/${bundle.coverage.totalExec} changed executable lines executed (${bundle.coverage.coveragePct}%)`,
  ];

  const uncovFiles = Object.keys(bundle.coverage.uncoveredByFile).sort();
  if (uncovFiles.length === 0) {
    lines.push('- Unexecuted (0%-coverage) changed lines: NONE (100% of changed lines ran in tests).');
  } else {
    lines.push('- Unexecuted (0%-coverage) changed lines NOT exercised by any unit test — inspect these branches carefully against the spec (note: untested code is not automatically buggy; report needs_fix ONLY if it genuinely violates the spec):');
    for (const rel of uncovFiles) {
      lines.push(`  * ${rel}:`);
      for (const entry of bundle.coverage.uncoveredByFile[rel].slice(0, 12)) {
        lines.push(`      L${entry.line}: ${entry.code}`);
      }
    }
  }
  lines.push('</prewarmed_verification_cone>');
  return lines.join('\n');
}

/**
 * Execute the full pre-warm bundle (syntax + affected tests + exact V8 0%-coverage cone).
 */
export async function runPrewarmBundle(cwd) {
  const totalStart = Date.now();
  const diffSha = computeWorkspaceDiffSha256(cwd);
  const changedLinesByFile = captureChangedLinesFromGit(cwd, 'HEAD');
  const changedSrcFiles = [...changedLinesByFile.keys()].filter(
    (rel) => !isTestFilePath(rel) && JS_EXTS.has(extname(rel).toLowerCase()) && existsSync(join(cwd, rel)),
  );

  // Stage 1: syntax checks
  const syntaxStart = Date.now();
  const syntaxErrors = [];
  for (const rel of changedSrcFiles) {
    try {
      await execFileAsync(process.execPath, ['--check', rel], { cwd, timeout: 5_000 });
    } catch (err) {
      syntaxErrors.push(`${rel}: ${String(err.stderr || err.message).trim().slice(0, 120)}`);
    }
  }
  const syntaxMs = Date.now() - syntaxStart;

  // Stage 2: affected tests with V8 coverage
  const testFiles = findTestFiles(cwd);
  const covDir = realpathSync.native(mkdtempSync(join(tmpdir(), 'sfp-v8-')));
  const testsStart = Date.now();
  let testsOk = true;
  let testOutput = '';
  try {
    if (testFiles.length > 0) {
      const res = await execFileAsync(process.execPath, ['--test', ...testFiles], {
        cwd,
        env: { ...process.env, NODE_V8_COVERAGE: covDir, NO_COLOR: '1' },
        timeout: 15_000,
        maxBuffer: 1024 * 1024,
      });
      testOutput = String(res.stdout ?? '').slice(0, 1000);
    }
  } catch (err) {
    testsOk = false;
    testOutput = `${err.stdout ?? ''}\n${err.stderr ?? ''}`.slice(0, 1000);
  }
  const testsMs = Date.now() - testsStart;

  // Stage 3: V8 diff-line coverage cone
  const v8Start = Date.now();
  const coverage = extractExactCoverageMap(covDir, cwd, changedLinesByFile);
  const v8Ms = Date.now() - v8Start;
  rmSync(covDir, { recursive: true, force: true });

  const bundle = {
    diffSha,
    syntaxOk: syntaxErrors.length === 0,
    syntaxErrors,
    testsOk,
    testFiles,
    testOutput,
    coverage,
    timings: {
      syntaxMs,
      testsMs,
      v8Ms,
      totalMs: Date.now() - totalStart,
    },
  };
  bundle.coneText = formatPrewarmedCoverageCone(bundle);
  return bundle;
}

/**
 * Background speculative finish/review pre-warm controller keyed by `diff_sha256`.
 */
export function createSpeculativePrewarmController({ cwd, debounceMs = 25 } = {}) {
  let cached = null;
  const stats = { aborted: 0, errors: 0 };
  const job = createBackgroundJob(stats);

  const compute = async () => {
    const bundle = await runPrewarmBundle(cwd);
    cached = bundle;
    return bundle;
  };

  return {
    onEdit() {
      const key = computeWorkspaceDiffSha256(cwd);
      if (cached && cached.diffSha === key) return;
      job.start(key, debounceMs, compute);
    },
    async awaitOrComputeForReview(timeoutMs = 15_000) {
      const waitStart = Date.now();
      const currentSha = computeWorkspaceDiffSha256(cwd);
      if (cached && cached.diffSha === currentSha) {
        return {
          cacheHit: true,
          waitMs: Date.now() - waitStart,
          bundle: cached,
        };
      }
      const pending = job.matches(currentSha);
      const joined = await job.finish(currentSha, timeoutMs, compute);
      if (joined && joined.diffSha === currentSha) {
        return {
          cacheHit: pending,
          waitMs: Date.now() - waitStart,
          bundle: joined,
        };
      }
      const fresh = await compute();
      return {
        cacheHit: false,
        waitMs: Date.now() - waitStart,
        bundle: fresh,
      };
    },
    dispose() {
      job.cancel();
    },
  };
}
