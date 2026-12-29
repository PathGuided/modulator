// Evident-Validated Casework Verifier, Background Sweep Worker, and KNighter Recipe Crystallizer.
//
// Combines three mechanisms into one deterministic runtime layer:
// 1. Evident (Li et al., 2026) 3-gate harness validation:
//    - Normative spec-quote grounding (rejects illustrative/inferred spec overreach)
//    - Control / HEAD differential gate (rejects broken harnesses & pre-existing failures)
//    - Dynamic V8 diff-reachability gate (rejects weak/vacuous harnesses & unrelated failures)
// 2. Real Rust `casework` execution in isolated disposable copies with 3/3 confirmation,
//    run asynchronously in the background during `build` and cached by `diff_sha256`.
// 3. KNighter (Yang et al., SOSP '25) patch-grounded recipe crystallization:
//    validates (pre-fix = fails 3/3, post-fix = passes + reaches diff) before persisting a
//    reusable $0 background regression recipe.

import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { extname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { isTestFilePath } from '../../../../src/habit-guards.mjs';
import { createBackgroundJob } from '../../background-trajectory-facts/prototype/background-job.mjs';
import { captureChangedLinesFromGit } from '../../background-trajectory-facts/prototype/background-facts.mjs';
import { checkoutRoot, resolveInsideCheckout } from '../../../../src/adapters/pi/observations.mjs';
import { auditSpecObligationQuote } from '../../../../src/adapters/pi/spec-verifier.mjs';
import { copyCleanBaseProject, copyProject, isolatedEnv } from '../../../../src/adapters/pi/witness.mjs';

const execFileAsync = promisify(execFile);

export const CASEWORK_VERIFIER_MARK = '[modulator casework-verifier]';
const DEFAULT_CASEWORK_TIMEOUT_MS = 10_000;
const DEFAULT_EXEC_TIMEOUT_MS = 15_000;
const JS_EXTS = new Set(['.js', '.mjs', '.cjs', '.ts', '.tsx', '.jsx']);

function toPosix(p) {
  return String(p ?? '').replace(/\\/g, '/').replace(/^\.\//, '');
}

/**
 * Resolve the Casework binary path. Prefers explicit option / CASEWORK_BIN, then PATH `casework`.
 */
export function resolveCaseworkBinary(explicit = null) {
  if (explicit && typeof explicit === 'string') return explicit;
  if (process.env.CASEWORK_BIN && existsSync(process.env.CASEWORK_BIN)) {
    return process.env.CASEWORK_BIN;
  }
  return 'casework';
}

function buildLineOffsetTable(source) {
  const starts = [0];
  for (let i = 0; i < source.length; i += 1) {
    if (source.charCodeAt(i) === 10) starts.push(i + 1);
  }
  return starts;
}

function isLikelyExecutableLine(raw) {
  const t = String(raw ?? '').trim();
  if (!t) return false;
  if (t.startsWith('//') || t.startsWith('/*') || t.startsWith('*') || t.startsWith('*/')) return false;
  if (/^[{}\]);,]+$/.test(t)) return false;
  if (/^(?:import|export\s+type|interface|type)\b/.test(t)) return false;
  return true;
}

/**
 * Measure dynamic diff-reachability from a `NODE_V8_COVERAGE` directory produced during
 * a Casework or probe execution inside `workDir`.
 */
export function measureV8DiffReachability(covDir, workDir, changedLinesByFile) {
  const jsChangedFiles = [];
  if (changedLinesByFile) {
    for (const [rel, set] of changedLinesByFile) {
      if (!isTestFilePath(rel) && JS_EXTS.has(extname(rel).toLowerCase()) && set.size > 0) {
        jsChangedFiles.push(rel);
      }
    }
  }
  if (jsChangedFiles.length === 0) {
    return {
      applicable: false,
      diffFilesExecuted: [],
      diffLinesHit: 0,
      executableDiffLines: 0,
      hitByFile: {},
    };
  }

  const absWork = realpathSync.native(workDir);
  const hitLinesByFile = new Map();
  const executedFiles = new Set();

  let covFiles = [];
  try {
    covFiles = existsSync(covDir) ? readdirSync(covDir).filter((f) => f.endsWith('.json')) : [];
  } catch {
    covFiles = [];
  }

  for (const name of covFiles) {
    let parsed;
    try {
      parsed = JSON.parse(readFileSync(join(covDir, name), 'utf8'));
    } catch {
      continue;
    }
    for (const script of parsed?.result ?? []) {
      const url = String(script?.url ?? '');
      if (!url.startsWith('file://')) continue;
      let absFile;
      try {
        absFile = realpathSync.native(fileURLToPath(url));
      } catch {
        continue;
      }
      const rel = toPosix(relative(absWork, absFile));
      if (!rel || rel.startsWith('..') || !changedLinesByFile.has(rel)) continue;
      let src;
      try {
        src = readFileSync(absFile, 'utf8');
      } catch {
        continue;
      }
      executedFiles.add(rel);
      const starts = buildLineOffsetTable(src);
      const lineCount = starts.length;
      const ranges = [];
      for (const fn of script.functions ?? []) {
        for (const r of fn.ranges ?? []) ranges.push(r);
      }
      ranges.sort((a, b) => (b.endOffset - b.startOffset) - (a.endOffset - a.startOffset));

      const lineCountArr = new Int32Array(lineCount + 1).fill(-1);
      for (const r of ranges) {
        let lo = 0;
        let hi = lineCount - 1;
        while (lo < hi) {
          const mid = (lo + hi + 1) >> 1;
          if (starts[mid] <= r.startOffset) lo = mid;
          else hi = mid - 1;
        }
        const startLine = lo + 1;
        let endLine = startLine;
        while (endLine < lineCount && starts[endLine] < r.endOffset) endLine += 1;
        for (let ln = startLine; ln <= endLine; ln += 1) {
          const lStart = starts[ln - 1];
          const lEnd = ln < lineCount ? starts[ln] : src.length;
          const overlapStart = Math.max(lStart, r.startOffset);
          const overlapEnd = Math.min(lEnd, r.endOffset);
          if (overlapEnd <= overlapStart) continue;
          const slice = src.slice(overlapStart, overlapEnd).trim();
          if (!slice || slice === '{' || slice === '}' || slice === ';') continue;
          lineCountArr[ln] = r.count;
        }
      }

      if (!hitLinesByFile.has(rel)) hitLinesByFile.set(rel, new Set());
      const hitSet = hitLinesByFile.get(rel);
      const changedSet = changedLinesByFile.get(rel);
      for (const ln of changedSet) {
        if (ln >= 1 && ln <= lineCount && lineCountArr[ln] > 0) {
          hitSet.add(ln);
        }
      }
    }
  }

  let diffLinesHit = 0;
  let executableDiffLines = 0;
  const hitByFile = {};

  for (const rel of jsChangedFiles) {
    const abs = join(absWork, rel);
    if (!existsSync(abs)) continue;
    const lines = readFileSync(abs, 'utf8').split(/\r?\n/);
    const changedSet = changedLinesByFile.get(rel);
    const execLines = [...changedSet].filter((ln) => isLikelyExecutableLine(lines[ln - 1]));
    executableDiffLines += execLines.length;
    const hitSet = hitLinesByFile.get(rel) ?? new Set();
    const hits = execLines.filter((ln) => hitSet.has(ln));
    diffLinesHit += hits.length;
    hitByFile[rel] = { hit: hits.sort((a, b) => a - b), total: execLines.length };
  }

  return {
    applicable: executableDiffLines > 0,
    diffFilesExecuted: [...executedFiles].sort(),
    diffLinesHit,
    executableDiffLines,
    hitByFile,
  };
}

// Git does not record empty directories, but optional-dir needs one for its control.
function restoreEmptyControl(cwd, copy, recipe) {
  if (recipe?.kind !== 'optional-dir' || !recipe.fixture || !recipe.path) return;
  const rel = join(recipe.fixture, recipe.path);
  const from = resolveInsideCheckout(cwd, rel, { literal: true });
  const to = resolveInsideCheckout(copy, rel, { literal: true });
  if (from.ok && to.ok && existsSync(from.absPath) && !existsSync(to.absPath) &&
      readdirSync(from.absPath).length === 0) {
    mkdirSync(to.absPath, { recursive: true });
  }
}

function confirmedFailure(run) {
  return run.status === 'failed' && run.parsed?.reproduced === '3/3';
}

function parseCaseworkJson(stdout, stderr) {
  const raw = String(stdout ?? '').trim() || String(stderr ?? '').trim();
  if (!raw) return null;
  try {
    return JSON.parse(raw);
  } catch {
    const lines = raw.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
    for (let i = lines.length - 1; i >= 0; i -= 1) {
      if (lines[i].startsWith('{') && lines[i].endsWith('}')) {
        try { return JSON.parse(lines[i]); } catch { /* continue */ }
      }
    }
    return null;
  }
}

/**
 * Execute a Casework JSON recipe (or CLI args) inside a disposable copy of `cwd`
 * with `NODE_V8_COVERAGE` active so diff-reachability is measured in the exact same run.
 */
export async function runCaseworkRecipeInCopy({
  cwd,
  recipe = null,
  args = null,
  changedLinesByFile = null,
  caseworkBin = null,
  timeoutMs = DEFAULT_CASEWORK_TIMEOUT_MS,
  signal = null,
  useGitCopy = false,
  baseSha = null,
} = {}) {
  const bin = resolveCaseworkBinary(caseworkBin);
  const startMs = Date.now();
  let disposableDir = null;
  let cleanupCopy = null;
  const auxDir = realpathSync.native(mkdtempSync(join(tmpdir(), 'modulator-cw-aux-')));
  const covDir = join(auxDir, 'v8cov');
  mkdirSync(covDir, { recursive: true });

  try {
    const proj = await copyProject({
      root: cwd, baseSha, scratchDir: auxDir,
      signal: signal ?? new AbortController().signal, allowSnapshot: !useGitCopy,
    });
    disposableDir = proj.path;
    cleanupCopy = () => proj.remove();
    restoreEmptyControl(cwd, disposableDir, recipe);

    let cliArgs;
    if (recipe) {
      const recipePath = join(auxDir, 'recipe.json');
      writeFileSync(recipePath, JSON.stringify(recipe, null, 2), 'utf8');
      cliArgs = ['--json', '--timeout-ms', String(timeoutMs), 'run', recipePath];
    } else if (Array.isArray(args) && args.length > 0) {
      cliArgs = ['--json', '--timeout-ms', String(timeoutMs), ...args];
    } else {
      throw new Error('runCaseworkRecipeInCopy requires either `recipe` or `args`');
    }

    const env = {
      ...isolatedEnv(process.env, disposableDir),
      NODE_V8_COVERAGE: covDir,
      NO_COLOR: '1',
      FORCE_COLOR: '0',
    };

    let stdout = '';
    let stderr = '';
    let exitCode = 0;
    try {
      const res = await execFileAsync(bin, cliArgs, {
        cwd: disposableDir,
        env,
        timeout: Math.max(DEFAULT_EXEC_TIMEOUT_MS, timeoutMs + 5_000),
        maxBuffer: 2 * 1024 * 1024,
        signal: signal ?? undefined,
      });
      stdout = res.stdout ?? '';
      stderr = res.stderr ?? '';
    } catch (err) {
      if (signal?.aborted || err?.name === 'AbortError') {
        return {
          status: 'aborted',
          exitCode: null,
          parsed: null,
          reachability: null,
          elapsedMs: Date.now() - startMs,
        };
      }
      stdout = err?.stdout ?? '';
      stderr = err?.stderr ?? '';
      exitCode = typeof err?.code === 'number' ? err.code : 1;
    }

    const parsed = parseCaseworkJson(stdout, stderr);
    const reachability = measureV8DiffReachability(covDir, disposableDir, changedLinesByFile);
    const status = parsed?.status === 'passed' && exitCode !== 0 ? 'error' : parsed?.status ?? 'error';

    return {
      status,
      exitCode,
      parsed,
      stdout: stdout.trim(),
      stderr: stderr.trim(),
      reachability,
      elapsedMs: Date.now() - startMs,
    };
  } finally {
    try { await cleanupCopy?.(); } catch { /* ignore */ }
    rmSync(auxDir, { recursive: true, force: true });
  }
}

/**
 * Evaluate a single Casework check (or witness recipe) through all 3 Evident deterministic gates:
 *
 * Gate 1 (Spec Grounding): Normative quote entailment against `<task>` (skipped if `specText` omitted for repo recipes).
 * Gate 2 (Control & Differential Baseline): Control must pass; failures must reproduce 3/3;
 *         for `legacy_preservation` (or when `baselineDir` is supplied), failure must NOT reproduce on baseline/passing control.
 * Gate 3 (Dynamic V8 Diff-Reachability): Check must actually execute edited diff lines when JS/TS source files changed.
 *         - `passed` with 0 diff lines hit -> `VACUOUS_HARNESS` (blocks weak harnesses)
 *         - `failed` with 0 diff lines hit -> `UNRELATED_FAILURE` (blocks out-of-scope spec overreach)
 */
export async function evaluateCaseworkWithEvidentGates({
  cwd,
  recipe = null,
  args = null,
  specText = null,
  specQuote = null,
  contractCertainty = 'explicit',
  checkKind = 'new_or_invariant',
  changedLinesByFile = null,
  baselineDir = null,
  baseSha = null,
  requireSpecQuote = Boolean(specText),
  requireDiffReachability = true,
  caseworkBin = null,
  timeoutMs = DEFAULT_CASEWORK_TIMEOUT_MS,
  signal = null,
} = {}) {
  const gates = {
    specQuote: { passed: true, status: 'NOT_REQUIRED' },
    execution: { passed: false, status: 'PENDING' },
    differentialBaseline: { passed: true, status: 'NOT_APPLICABLE' },
    diffReachability: { passed: true, status: 'NOT_APPLICABLE' },
  };

  // Gate 1: Normative spec-quote entailment (Evident/Spec-Verifier grounding)
  if (requireSpecQuote && specText) {
    const audit = auditSpecObligationQuote({
      specText,
      quote: specQuote,
      contractCertainty,
      checkKind,
      headEnforced: false,
    });
    gates.specQuote = {
      passed: audit.admissible,
      status: audit.status,
      reason: audit.reason ?? null,
      attachedCarveOutHint: audit.attachedCarveOutHint ?? null,
    };
    if (!audit.admissible) {
      return {
        verdict: 'rejected_ungrounded_spec',
        admissible: false,
        confirmedFailure: false,
        gates,
        candidateRun: null,
        baselineRun: null,
      };
    }
  }

  const linesMap = changedLinesByFile ?? captureChangedLinesFromGit(cwd, baseSha || 'HEAD');

  // Gate 2a: Run Casework in disposable copy of candidate
  const candidateRun = await runCaseworkRecipeInCopy({
    cwd,
    recipe,
    args,
    changedLinesByFile: linesMap,
    caseworkBin,
    timeoutMs,
    signal,
  });

  if (candidateRun.status === 'aborted') {
    return {
      verdict: 'aborted',
      admissible: false,
      confirmedFailure: false,
      gates,
      candidateRun,
      baselineRun: null,
    };
  }

  const parsed = candidateRun.parsed;
  const isConfirmedFail = confirmedFailure(candidateRun);
  const isPassed = candidateRun.status === 'passed';
  const isInconclusive = !isConfirmedFail && !isPassed;

  gates.execution = {
    passed: !isInconclusive,
    status: isConfirmedFail ? 'CONFIRMED_FAIL' : isPassed ? 'PASSED' : 'INCONCLUSIVE',
    reproduced: parsed?.reproduced ?? null,
    caseworkStatus: candidateRun.status,
    diagnostic: parsed?.diagnostic || candidateRun.stderr.slice(0, 300) || null,
  };

  if (isInconclusive) {
    return {
      verdict: 'inconclusive_harness',
      admissible: false,
      confirmedFailure: false,
      gates,
      candidateRun,
      baselineRun: null,
    };
  }

  // Gate 3: Evident Dynamic Diff-Reachability Check
  if (requireDiffReachability && candidateRun.reachability?.applicable) {
    const hit = candidateRun.reachability.diffLinesHit;
    const total = candidateRun.reachability.executableDiffLines;
    if (hit === 0) {
      gates.diffReachability = {
        passed: false,
        status: isPassed ? 'VACUOUS_HARNESS' : 'UNRELATED_FAILURE',
        diffLinesHit: hit,
        executableDiffLines: total,
      };
      return {
        verdict: isPassed ? 'rejected_vacuous_harness' : 'rejected_unrelated_failure',
        admissible: false,
        confirmedFailure: false,
        gates,
        candidateRun,
        baselineRun: null,
      };
    }
    gates.diffReachability = {
      passed: true,
      status: 'DIFF_REACHED',
      diffLinesHit: hit,
      executableDiffLines: total,
      hitByFile: candidateRun.reachability.hitByFile,
    };
  }

  // Gate 2b: Differential Baseline Check (blocks pre-existing / spec-overreach false alarms!)
  let baselineRun = null;
  if (isConfirmedFail && (baselineDir || checkKind === 'legacy_preservation')) {
    let basePath = baselineDir;
    let baseCleanup = null;
    try {
      if (!basePath && checkKind === 'legacy_preservation') {
        const cleanBase = await copyCleanBaseProject({ root: cwd, baseSha, signal: signal ?? new AbortController().signal });
        basePath = cleanBase.path;
        baseCleanup = () => cleanBase.remove();
      }
      if (basePath) {
        baselineRun = await runCaseworkRecipeInCopy({
          cwd: basePath,
          recipe,
          args,
          changedLinesByFile: null,
          caseworkBin,
          timeoutMs,
          signal,
        });
        if (baselineRun.status !== 'passed') {
          gates.differentialBaseline = {
            passed: false,
            status: 'FAILED_ON_BASELINE',
            baselineStatus: baselineRun.status,
          };
          return {
            verdict: 'rejected_baseline_overreach',
            admissible: false,
            confirmedFailure: false,
            gates,
            candidateRun,
            baselineRun,
          };
        }
        gates.differentialBaseline = {
          passed: true,
          status: 'PASSED_ON_BASELINE',
          baselineStatus: baselineRun.status,
        };
      }
    } finally {
      try { await baseCleanup?.(); } catch { /* ignore */ }
    }
  }

  return {
    verdict: isConfirmedFail ? 'confirmed_defect' : 'verified_pass',
    admissible: true,
    confirmedFailure: isConfirmedFail,
    gates,
    candidateRun,
    baselineRun,
  };
}

/**
 * KNighter-style Patch-Grounded Recipe Crystallizer.
 *
 * Validates that a candidate Casework recipe strictly separates the buggy `preFixDir`
 * (must fail with confirmed reproduction) from the repaired `postFixDir` (must pass
 * AND reach the edited diff lines). Supply changedLinesByFile for a committed fix.
 * Only validated recipes are eligible
 * to be saved into `.modulator/casework-recipes/` for $0 background scanning.
 */
export async function crystallizeCaseworkRecipe({
  recipe,
  preFixDir,
  postFixDir,
  changedLinesByFile = null,
  specQuote = null,
  summary = '',
  caseworkBin = null,
  timeoutMs = DEFAULT_CASEWORK_TIMEOUT_MS,
  signal = null,
} = {}) {
  if (!recipe || typeof recipe !== 'object') {
    return { valid: false, reason: 'missing_recipe', preFix: null, postFix: null };
  }

  const preFix = await runCaseworkRecipeInCopy({
    cwd: preFixDir,
    recipe,
    changedLinesByFile: null,
    caseworkBin,
    timeoutMs,
    signal,
  });

  if (!confirmedFailure(preFix)) {
    return {
      valid: false,
      reason: `recipe_did_not_catch_pre_fix_bug (status=${preFix.status})`,
      preFix,
      postFix: null,
    };
  }

  const postFix = await runCaseworkRecipeInCopy({
    cwd: postFixDir,
    recipe,
    changedLinesByFile: changedLinesByFile ?? captureChangedLinesFromGit(postFixDir),
    caseworkBin,
    timeoutMs,
    signal,
  });

  if (postFix.status !== 'passed') {
    return {
      valid: false,
      reason: `recipe_false_alarmed_on_post_fix (status=${postFix.status})`,
      preFix,
      postFix,
    };
  }

  if (!postFix.reachability?.applicable || postFix.reachability.diffLinesHit === 0) {
    return {
      valid: false,
      reason: 'recipe_vacuous_on_post_fix_diff_not_reached',
      preFix,
      postFix,
    };
  }

  const recipeSha256 = `sha256:${createHash('sha256').update(JSON.stringify(recipe)).digest('hex')}`;
  return {
    valid: true,
    reason: 'patch_validated',
    recipeSha256,
    crystallized: {
      schema_version: 'pathguided-casework-recipe/v1',
      recipe_sha256: recipeSha256,
      created_at: new Date().toISOString(),
      summary: String(summary || '').slice(0, 300),
      spec_quote: specQuote ? String(specQuote).slice(0, 500) : null,
      recipe,
      validation: {
        pre_fix_status: preFix.status,
        pre_fix_reproduced: preFix.parsed?.reproduced ?? null,
        pre_fix_input: preFix.parsed?.input ?? null,
        post_fix_status: postFix.status,
        post_fix_diff_lines_hit: postFix.reachability?.diffLinesHit ?? null,
      },
    },
    preFix,
    postFix,
  };
}

/**
 * Load validated Casework recipes from `.modulator/casework-recipes/*.json` (or an explicit directory).
 */
export function loadCaseworkRecipes(cwd, recipesDir = null) {
  const dir = recipesDir ? resolve(recipesDir) : join(checkoutRoot(cwd), '.modulator', 'casework-recipes');
  if (!existsSync(dir)) return [];
  const entries = [];
  let names = [];
  try {
    names = readdirSync(dir).filter((f) => f.endsWith('.json')).sort();
  } catch {
    return [];
  }
  for (const name of names) {
    try {
      const parsed = JSON.parse(readFileSync(join(dir, name), 'utf8'));
      const recipe = parsed?.recipe && typeof parsed.recipe === 'object' ? parsed.recipe : parsed;
      if (!recipe || typeof recipe.kind !== 'string' || !Array.isArray(recipe.command)) continue;
      entries.push({
        id: name.replace(/\.json$/i, ''),
        file: join(dir, name),
        summary: parsed?.summary ?? '',
        specQuote: parsed?.spec_quote ?? null,
        recipe,
      });
    } catch {
      continue;
    }
  }
  return entries;
}

function computeFilesDigest(cwd, editedFiles) {
  const h = createHash('sha256');
  for (const rel of [...new Set(editedFiles.map(toPosix))].sort()) {
    h.update(`f:${rel}\0`);
    const res = resolveInsideCheckout(cwd, rel);
    if (res.ok && existsSync(res.absPath)) {
      try { h.update(readFileSync(res.absPath)); } catch { /* ignore */ }
    }
    h.update('\0');
  }
  return `sha256:${h.digest('hex')}`;
}

/**
 * Background Casework Sweep Worker.
 * Runs trusted/crystallized Casework recipes asynchronously in disposable copies while the
 * agent thinks, keyed by `diff_sha256`, delivering only Evident-validated counterexamples at `finish`.
 */
export function createBackgroundCaseworkWorker({
  cwd,
  recipes = null,
  recipesDir = null,
  specText = null,
  caseworkBin = null,
  debounceMs = 150,
  timeoutMs = DEFAULT_CASEWORK_TIMEOUT_MS,
  requireDiffReachability = true,
  requireSpecQuote = false,
} = {}) {
  const root = checkoutRoot(cwd);
  const cacheByDiffSha = new Map();
  let disposed = false;
  const stats = { errors: 0, scheduled: 0, completed: 0, aborted: 0, cacheHits: 0, cacheMisses: 0 };

  function currentRecipes() {
    if (Array.isArray(recipes)) return recipes;
    return loadCaseworkRecipes(root, recipesDir);
  }

  const job = createBackgroundJob(stats);

  async function runSweep({ diffSha, changedLinesByFile, signal }) {
    const startMs = Date.now();
    const list = currentRecipes();
    if (list.length === 0) {
      return { diffSha, findings: [], evaluated: 0, elapsedMs: 0 };
    }
    const linesMap = changedLinesByFile ?? captureChangedLinesFromGit(root);
    const results = [];
    for (const item of list) {
      if (signal?.aborted) return null;
      const evalRes = await evaluateCaseworkWithEvidentGates({
        cwd: root,
        recipe: item.recipe ?? item,
        specText,
        specQuote: item.specQuote ?? null,
        changedLinesByFile: linesMap,
        requireSpecQuote,
        requireDiffReachability,
        caseworkBin,
        timeoutMs,
        signal,
      });
      if (signal.aborted || evalRes.verdict === 'aborted') return null;
      results.push({ id: item.id ?? 'recipe', summary: item.summary ?? '', ...evalRes });
    }
    const findings = results.filter((r) => r.confirmedFailure && r.admissible);
    const rejected = results.filter((r) => !r.admissible);
    const snap = {
      diffSha,
      evaluated: results.length,
      findings,
      rejected,
      results,
      elapsedMs: Date.now() - startMs,
    };
    stats.completed += 1;
    cacheByDiffSha.set(diffSha, snap);
    return snap;
  }

  function scheduleForEdit({ editedFiles = [], diffSha = null, changedLinesByFile = null } = {}) {
    if (disposed || editedFiles.length === 0) return null;
    const key = diffSha || computeFilesDigest(cwd, editedFiles);
    if (cacheByDiffSha.has(key)) {
      job.cancel();
      return Promise.resolve(cacheByDiffSha.get(key));
    }
    if (!job.matches(key)) stats.scheduled += 1;
    return job.start(key, debounceMs, signal => runSweep({ diffSha: key, changedLinesByFile, signal }));
  }

  async function consumeAtFinish({ editedFiles = [], diffSha = null, changedLinesByFile = null, waitMs = 5_000 } = {}) {
    if (disposed || editedFiles.length === 0) return null;
    const waitStart = Date.now();
    const key = diffSha || computeFilesDigest(cwd, editedFiles);
    let snap = cacheByDiffSha.get(key) ?? null;
    const cacheHit = Boolean(snap) || job.matches(key);
    if (snap) job.cancel();
    else snap = await job.finish(key, waitMs, signal => runSweep({ diffSha: key, changedLinesByFile, signal }));
    if (cacheHit && snap) stats.cacheHits += 1;
    else stats.cacheMisses += 1;
    return snap ? { ...snap, cacheHit, finishWaitMs: Date.now() - waitStart } : null;
  }

  function dispose() {
    disposed = true;
    job.cancel();
  }

  return {
    scheduleForEdit,
    consumeAtFinish,
    getStats: () => ({ ...stats }),
    dispose,
  };
}

/**
 * Format Evident-validated Casework counterexamples for a build finish hold.
 * Returns null (0 bytes) when no confirmed, admissible defect exists.
 */
export function formatCaseworkVerifierHoldMessage(snapshot) {
  if (!snapshot || !Array.isArray(snapshot.findings) || snapshot.findings.length === 0) return null;
  const lines = snapshot.findings.map((f, idx) => {
    const p = f.candidateRun?.parsed ?? {};
    const details = [
      p.check && `check=${p.check}`,
      p.reproduced && `reproduced=${p.reproduced}`,
      p.input !== undefined && `input=${JSON.stringify(p.input)}`,
      p.expected !== undefined && `expected=${JSON.stringify(p.expected)}`,
      p.actual !== undefined && `actual=${JSON.stringify(p.actual)}`,
      f.gates?.diffReachability?.diffLinesHit ? `diff_lines_hit=${f.gates.diffReachability.diffLinesHit}` : null,
    ].filter(Boolean).join(', ');
    return [
      `${idx + 1}. [${f.id}] ${f.summary || 'Contract counterexample reproduced'}`,
      details && `   Counterexample: ${details}`,
      p.diagnostic && `   Diagnostic: ${String(p.diagnostic).slice(0, 300)}`,
    ].filter(Boolean).join('\n');
  });
  return [
    `${CASEWORK_VERIFIER_MARK} Deterministic Casework verification reproduced ${snapshot.findings.length} contract failure(s) (${snapshot.cacheHit ? 'warm background cache' : 'fresh'}, ${snapshot.finishWaitMs ?? snapshot.elapsedMs}ms):`,
    ...lines,
    'Verify each reproduced counterexample against the specification and fix any genuine defect before finishing.',
  ].join('\n\n');
}
