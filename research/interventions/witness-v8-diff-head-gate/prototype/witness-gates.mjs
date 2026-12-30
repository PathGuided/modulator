// Standalone Language-Agnostic $0-LLM Smart Clean-HEAD Differential Replay Gate (v2).
//
// Zero V8 / Node-only dependencies — works identically across JS/TS, Go, Python, Rust, C, Java, Elixir:
// 1. Mechanically extracts newly introduced identifiers (exports, function/method/type names,
//    option/config/struct/kwarg keys) from `+` lines of `git diff -U0 HEAD` that are absent in clean HEAD.
// 2. Replays every confirmed witness probe on a clean HEAD worktree (`copyCleanBaseProject`).
//    - Clean HEAD PASSES -> KEEP (diff-introduced regression!).
//    - Clean HEAD FAILS with missing symbol/module/import/compile error -> KEEP (new API/file!).
//    - Clean HEAD FAILS behaviorally AND probe exercises a newly added diff identifier -> KEEP
//      (protects recall on newly added options/features without requiring an oracle!).
//    - Otherwise (pre-existing behavioral failure on clean HEAD touching 0 new diff identifiers) -> DROP!

import { execFileSync } from 'node:child_process';
import { mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { copyCleanBaseProject, runProbe } from '../../../../src/adapters/pi/witness.mjs';

const COMMON_KEYWORDS = new Set([
  'const', 'let', 'var', 'function', 'return', 'if', 'else', 'for', 'while', 'do', 'switch',
  'case', 'default', 'break', 'continue', 'throw', 'try', 'catch', 'finally', 'new', 'typeof',
  'instanceof', 'void', 'delete', 'in', 'of', 'async', 'await', 'export', 'import', 'from',
  'class', 'extends', 'super', 'this', 'true', 'false', 'null', 'undefined', 'NaN', 'Infinity',
  'def', 'func', 'pub', 'fn', 'struct', 'impl', 'type', 'interface', 'package', 'module', 'end',
  'Math', 'Number', 'String', 'Boolean', 'Array', 'Object', 'Error', 'TypeError', 'RangeError',
  'Set', 'Map', 'RegExp', 'JSON', 'Date', 'Promise', 'console', 'length', 'push', 'pop', 'map',
  'filter', 'reduce', 'slice', 'split', 'join', 'trim', 'test', 'match', 'replace', 'includes',
  'indexOf', 'startsWith', 'endsWith', 'toLowerCase', 'toUpperCase', 'keys', 'values', 'entries',
  'hasOwnProperty', 'prototype', 'constructor',
]);

/**
 * Language-agnostic extractor of net-new identifiers introduced in `+` lines of `git diff HEAD`
 * across non-test source files (absent from clean `HEAD` of the touched files).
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
  const headByFile = new Map();
  let currentFile = null;

  for (const line of diffText.split(/\r?\n/)) {
    if (line.startsWith('+++ b/')) {
      currentFile = line.slice(6).trim();
      if (!headByFile.has(currentFile)) {
        try {
          headByFile.set(
            currentFile,
            execFileSync('git', ['show', `${baseRef}:${currentFile}`], {
              cwd: repoDir,
              encoding: 'utf8',
              stdio: ['ignore', 'pipe', 'ignore'],
            }),
          );
        } catch {
          headByFile.set(currentFile, '');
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

    // 1. Exported / public declarations (JS/TS/Python/Go/Rust/Elixir)
    for (const m of body.matchAll(/\b(?:export\s+(?:async\s+)?(?:function|const|let|class)|def|func|pub\s+fn)\s+([A-Za-z_$][A-Za-z0-9_$]*)/g)) {
      bucket.add(m[1]);
    }
    // 2. Destructured option / struct / map keys: `{ foo = ..., bar }`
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

  const allHeadText = [...headByFile.values()].join('\n');
  const netNew = new Set();
  for (const id of addedIdents) {
    if (id.length < 3 || COMMON_KEYWORDS.has(id) || removedIdents.has(id)) continue;
    const re = new RegExp(`\\b${id.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`);
    if (!re.test(allHeadText)) netNew.add(id);
  }
  return netNew;
}

export function probeReferencesNewDiffIdentifier(probeCode, newDiffIdents) {
  if (!probeCode || !newDiffIdents || newDiffIdents.size === 0) return [];
  const hits = [];
  for (const id of newDiffIdents) {
    const re = new RegExp(`\\b${id.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`);
    if (re.test(probeCode)) hits.push(id);
  }
  return hits;
}

function classifyHeadFailure(headRun) {
  const txt = String(headRun?.output ?? '');
  if (/\b(?:ERR_MODULE_NOT_FOUND|SyntaxError|ReferenceError|ImportError|ModuleNotFoundError|NameError|AttributeError)\b/.test(txt)) {
    return 'missing_symbol_or_module';
  }
  if (/does not provide an export named|is not a function|Cannot find module|undefined:|no such file/i.test(txt)) {
    return 'missing_symbol_or_module';
  }
  return 'behavioral_failure';
}

/**
 * Evaluate the language-agnostic Clean-HEAD differential replay gates (naive vs smart):
 * - `keepNaiveHead`: passes on clean HEAD OR clean HEAD lacks symbol/module
 * - `keepSmartHead`: passes on clean HEAD OR clean HEAD lacks symbol/module OR probe exercises a newly added diff identifier
 */
export async function evaluateCleanHeadWitnessGate(probe, {
  candidateDir,
  newDiffIdents = null,
  env = process.env,
} = {}) {
  const newIdents = newDiffIdents ?? extractNewlyAddedDiffIdentifiers(candidateDir, 'HEAD');
  let headStatus = 'error';
  let headFailureClass = null;
  let headCopy = null;
  const scratchDir = probe.path
    ? dirname(dirname(probe.path))
    : realpathSync.native(mkdtempSync(join(tmpdir(), 'ws-')));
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

  return {
    headStatus,
    headFailureClass,
    passesCleanHead,
    matchedNewIdents,
    keepNaiveHead: passesCleanHead || missingOnHead,
    keepSmartHead: passesCleanHead || missingOnHead || matchedNewIdents.length > 0,
  };
}
