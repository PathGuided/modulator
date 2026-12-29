// Standalone $0-LLM deterministic replay gates for witness probes:
// 1. Dynamic Node V8 diff-reachability gate (`NODE_V8_COVERAGE`):
//    Executes the confirmed probe once in a disposable copy of the candidate repo and drops
//    any probe that executes 0 changed executable source lines (`diffLinesHit === 0`).
// 2. Smart differential clean-HEAD gate (`copyCleanBaseProject`):
//    Replays the confirmed probe on clean HEAD. If the probe passes on clean HEAD, it proves
//    a diff-introduced regression -> KEEP. If it fails on clean HEAD with the same behavioral
//    failure AND the probe does not exercise any newly introduced export/option identifier
//    from the git diff, it is a pre-existing HEAD wart -> DROP.

import { execFile, execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, extname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { isTestFilePath } from '../../../../src/habit-guards.mjs';
import { copyCleanBaseProject, copyProject, isolatedEnv, runProbe } from '../../../../src/adapters/pi/witness.mjs';
import { captureChangedLinesFromGit } from '../../background-trajectory-facts/prototype/background-facts.mjs';

const JS_EXTS = new Set(['.js', '.mjs', '.cjs', '.ts', '.tsx', '.jsx']);

function toPosix(p) {
  return String(p ?? '').replace(/\\/g, '/').replace(/^\.\//, '');
}

function isLikelyExecutableLine(raw) {
  const t = String(raw ?? '').trim();
  if (!t) return false;
  if (t.startsWith('//') || t.startsWith('/*') || t.startsWith('*') || t.startsWith('*/')) return false;
  if (/^[{}\]);,]+$/.test(t)) return false;
  if (/^(?:import|export\s+type|interface|type)\b/.test(t)) return false;
  // Hoisted function/class declaration headers are marked count=1 by V8 on module import
  // even when the function is never called; only body statements prove runtime execution.
  if (/^(?:export\s+(?:default\s+)?)?(?:async\s+)?function\s+[A-Za-z_$][A-Za-z0-9_$]*\s*\([^{]*\)\s*\{?\s*$/.test(t)) {
    return false;
  }
  return true;
}

/**
 * Exact character-level V8 diff-reachability: for each changed executable line, assigns every
 * character its innermost V8 range count and marks the line HIT if any code character on that
 * line has count > 0. Correctly handles single-line ternaries (`a ? b : c`), `??`, `&&`, and `||`
 * without letting an untaken sub-expression mask an executed line.
 */
export function measureExactV8DiffReachability(covDir, workDir, changedLinesByFile) {
  const jsChangedFiles = [];
  if (changedLinesByFile) {
    for (const [rel, set] of changedLinesByFile) {
      if (!isTestFilePath(rel) && JS_EXTS.has(extname(rel).toLowerCase()) && set.size > 0) {
        jsChangedFiles.push(rel);
      }
    }
  }
  if (jsChangedFiles.length === 0) {
    return { applicable: false, diffFilesExecuted: [], diffLinesHit: 0, executableDiffLines: 0, hitByFile: {} };
  }

  const absWork = realpathSync.native(workDir);
  const hitLinesByFile = new Map();
  const executedFiles = new Set();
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
      executedFiles.add(rel);

      const ranges = [];
      for (const fn of script.functions ?? []) {
        for (const r of fn.ranges ?? []) ranges.push(r);
      }
      // Paint largest -> smallest onto per-character counts so each offset gets its innermost range count.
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

  let diffLinesHit = 0;
  let executableDiffLines = 0;
  const hitByFile = {};
  for (const rel of jsChangedFiles) {
    const abs = join(absWork, rel);
    if (!existsSync(abs)) continue;
    const lines = readFileSync(abs, 'utf8').split(/\r?\n/);
    const execLines = [...changedLinesByFile.get(rel)].filter((ln) => isLikelyExecutableLine(lines[ln - 1]));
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

const execFileAsync = promisify(execFile);

const JS_KEYWORDS = new Set([
  'const', 'let', 'var', 'function', 'return', 'if', 'else', 'for', 'while', 'do', 'switch',
  'case', 'default', 'break', 'continue', 'throw', 'try', 'catch', 'finally', 'new', 'typeof',
  'instanceof', 'void', 'delete', 'in', 'of', 'async', 'await', 'export', 'import', 'from',
  'class', 'extends', 'super', 'this', 'true', 'false', 'null', 'undefined', 'NaN', 'Infinity',
  'Math', 'Number', 'String', 'Boolean', 'Array', 'Object', 'Error', 'TypeError', 'RangeError',
  'Set', 'Map', 'RegExp', 'JSON', 'Date', 'Promise', 'console', 'length', 'push', 'pop', 'map',
  'filter', 'reduce', 'slice', 'split', 'join', 'trim', 'test', 'match', 'replace', 'includes',
  'indexOf', 'startsWith', 'endsWith', 'toLowerCase', 'toUpperCase', 'keys', 'values', 'entries',
  'hasOwnProperty', 'prototype', 'constructor',
]);

/**
 * Extract newly introduced public-facing identifiers from the git diff against `baseRef`:
 * - newly exported function/const/class names
 * - newly added option/property keys (e.g., destructured `{ foo = ... }` or `options.foo` / `opts?.foo`)
 * that appear in `+` lines of non-test source files and did NOT appear anywhere in clean HEAD.
 */
export function extractNewlyAddedDiffIdentifiers(repoDir, baseRef = 'HEAD') {
  let diffText = '';
  try {
    diffText = execFileSync('git', ['diff', '-U0', baseRef, '--', 'src/'], {
      cwd: repoDir,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    });
  } catch {
    return new Set();
  }

  const addedIdents = new Set();
  const removedIdents = new Set();
  const currentFileHeadSource = new Map();

  let currentFile = null;
  for (const line of diffText.split(/\r?\n/)) {
    if (line.startsWith('+++ b/')) {
      currentFile = line.slice(6).trim();
      if (!currentFileHeadSource.has(currentFile)) {
        try {
          const headText = execFileSync('git', ['show', `${baseRef}:${currentFile}`], {
            cwd: repoDir,
            encoding: 'utf8',
            stdio: ['ignore', 'pipe', 'ignore'],
          });
          currentFileHeadSource.set(currentFile, headText);
        } catch {
          currentFileHeadSource.set(currentFile, '');
        }
      }
      continue;
    }
    if (line.startsWith('--- ') || line.startsWith('@@')) continue;
    const isAdd = line.startsWith('+');
    const isRem = line.startsWith('-');
    if (!isAdd && !isRem) continue;
    const body = line.slice(1);
    const bucket = isAdd ? addedIdents : removedIdents;

    // 1. Exported symbol names
    for (const m of body.matchAll(/\bexport\s+(?:async\s+)?(?:function|const|let|class)\s+([A-Za-z_$][A-Za-z0-9_$]*)/g)) {
      bucket.add(m[1]);
    }
    // 2. Destructured option keys in function signatures or option objects: `{ foo = ..., bar }`
    for (const m of body.matchAll(/\{([^{}]{1,200})\}/g)) {
      for (const part of m[1].split(',')) {
        const keyMatch = /^\s*([A-Za-z_$][A-Za-z0-9_$]*)\s*(?:=|:|$)/.exec(part.trim());
        if (keyMatch) bucket.add(keyMatch[1]);
      }
    }
    // 3. Property accesses on options/opts/config/cfg/params
    for (const m of body.matchAll(/\b(?:options|opts|config|cfg|params)\??\.([A-Za-z_$][A-Za-z0-9_$]*)/g)) {
      bucket.add(m[1]);
    }
  }

  const allHeadText = [...currentFileHeadSource.values()].join('\n');
  const netNew = new Set();
  for (const id of addedIdents) {
    if (id.length < 3 || JS_KEYWORDS.has(id) || removedIdents.has(id)) continue;
    const re = new RegExp(`\\b${id.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`);
    if (!re.test(allHeadText)) {
      netNew.add(id);
    }
  }
  return netNew;
}

/**
 * Check whether a witness probe's code explicitly references any newly introduced identifier
 * from the diff (e.g. a newly added export or option key).
 */
export function probeReferencesNewDiffIdentifier(probeCode, newDiffIdents) {
  if (!probeCode || !newDiffIdents || newDiffIdents.size === 0) return [];
  const hits = [];
  for (const id of newDiffIdents) {
    const re = new RegExp(`\\b${id.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`);
    if (re.test(probeCode)) hits.push(id);
  }
  return hits;
}

/**
 * Execute a confirmed witness probe once under `NODE_V8_COVERAGE` in a fresh disposable copy
 * of `candidateDir` and compute how many executable changed diff lines it hit.
 */
export async function measureProbeV8DiffReachability(probe, candidateDir, changedLinesByFile = null) {
  const changed = changedLinesByFile ?? captureChangedLinesFromGit(candidateDir, 'HEAD');
  const aux = realpathSync.native(mkdtempSync(join(tmpdir(), 'wvg-v8-')));
  const covDir = join(aux, 'cov');
  mkdirSync(covDir, { recursive: true });
  let copy = null;
  try {
    copy = await copyProject({
      root: candidateDir,
      scratchDir: aux,
      signal: new AbortController().signal,
    });
    if (probe.relDest) {
      const dest = join(copy.path, probe.relDest);
      mkdirSync(dirname(dest), { recursive: true });
      writeFileSync(dest, probe.code, 'utf8');
    } else if (probe.path) {
      writeFileSync(probe.path, probe.code, 'utf8');
    }
    const env = {
      ...isolatedEnv(process.env, copy.path),
      NODE_V8_COVERAGE: covDir,
      NO_COLOR: '1',
      FORCE_COLOR: '0',
    };
    let exitCode = 0;
    let output = '';
    try {
      const res = await execFileAsync('bash', ['-c', probe.runCmd], {
        cwd: copy.path,
        env,
        timeout: 15_000,
        maxBuffer: 1024 * 1024,
      });
      output = `${res.stdout ?? ''}\n${res.stderr ?? ''}`;
    } catch (err) {
      exitCode = typeof err.code === 'number' ? err.code : 1;
      output = `${err.stdout ?? ''}\n${err.stderr ?? ''}`;
    }
    const reach = measureExactV8DiffReachability(covDir, copy.path, changed);
    return {
      ...reach,
      exitCode,
      output: output.slice(0, 4000),
    };
  } finally {
    try { await copy?.remove(); } catch { /* ignore */ }
    rmSync(aux, { recursive: true, force: true });
  }
}

function classifyHeadFailure(headRun) {
  const txt = `${headRun?.output ?? ''}`;
  if (/\b(?:ERR_MODULE_NOT_FOUND|SyntaxError|ReferenceError)\b/.test(txt)) return 'missing_symbol_or_module';
  if (/does not provide an export named|is not a function|Cannot find module/i.test(txt)) return 'missing_symbol_or_module';
  return 'behavioral_failure';
}

/**
 * Evaluate both deterministic gates on a confirmed witness probe:
 * - Gate 1 (`v8ReachPassed`): Probe executed >= 1 changed executable line in the candidate diff.
 * - Gate 2a (`naiveHeadPassed`): Probe passes on clean HEAD (or clean HEAD throws missing-symbol/module).
 * - Gate 2b (`smartHeadPassed`): Probe passes on clean HEAD, OR clean HEAD lacks the symbol/module,
 *   OR the probe explicitly exercises a newly added diff identifier (new export/option key).
 */
export async function evaluateWitnessReplayGates(probe, {
  candidateDir,
  changedLinesByFile = null,
  newDiffIdents = null,
  env = process.env,
} = {}) {
  const changed = changedLinesByFile ?? captureChangedLinesFromGit(candidateDir, 'HEAD');
  const newIdents = newDiffIdents ?? extractNewlyAddedDiffIdentifiers(candidateDir, 'HEAD');

  const v8 = await measureProbeV8DiffReachability(probe, candidateDir, changed);
  const v8ReachPassed = !v8.applicable || v8.diffLinesHit > 0;

  let headStatus = 'error';
  let headFailureClass = null;
  let headCopy = null;
  const scratchDir = probe.path ? dirname(dirname(probe.path)) : mkdtempSync(join(tmpdir(), 'wvg-head-scr-'));
  const ownScratch = !probe.path;

  try {
    headCopy = await copyCleanBaseProject({
      root: candidateDir,
      signal: new AbortController().signal,
    });
    const headRun = await runProbe(probe, {
      root: headCopy.path,
      scratchDir,
      signal: new AbortController().signal,
      env,
      probeTimeoutMs: 15_000,
    });
    headStatus = headRun.status;
    if (headRun.status !== 'passed') {
      headFailureClass = classifyHeadFailure(headRun);
    }
  } catch {
    headStatus = 'error';
    headFailureClass = 'error';
  } finally {
    try { await headCopy?.remove(); } catch { /* ignore */ }
    if (ownScratch) rmSync(scratchDir, { recursive: true, force: true });
  }

  const matchedNewIdents = probeReferencesNewDiffIdentifier(probe.code ?? '', newIdents);
  const passesCleanHead = headStatus === 'passed';
  const missingOnHead = headFailureClass === 'missing_symbol_or_module';

  const naiveHeadPassed = passesCleanHead || missingOnHead;
  const smartHeadPassed = passesCleanHead || missingOnHead || matchedNewIdents.length > 0;

  return {
    v8ReachPassed,
    diffLinesHit: v8.diffLinesHit,
    executableDiffLines: v8.executableDiffLines,
    diffFilesExecuted: v8.diffFilesExecuted,
    headStatus,
    headFailureClass,
    passesCleanHead,
    matchedNewIdents,
    naiveHeadPassed,
    smartHeadPassed,
    // Arm decisions
    keepV8ReachOnly: v8ReachPassed,
    keepV8PlusNaiveHead: v8ReachPassed && naiveHeadPassed,
    keepV8PlusSmartHead: v8ReachPassed && smartHeadPassed,
  };
}
