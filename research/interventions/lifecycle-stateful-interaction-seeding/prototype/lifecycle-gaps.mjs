// Language-Agnostic $0-LLM Stateful Lifecycle & Repeated-Operation Gap Detector (Study F).
//
// Targets DeepSeek #3 ("combinations of independently tested behaviors involving ordering,
// lifecycle transitions, partial state and repeated operations") and Finding #2 (improving
// initial build quality before review).
//
// Mechanism ($0 LLM, zero V8 / Node-loader hooks):
// 1. Scans `src/core/` and `src/services/` (and `git diff HEAD -- src/`) for stateful storage,
//    error/rollback paths, and multi-operation lifecycle APIs.
// 2. Splits every test file into per-test blocks (`test(...)` / `it(...)` / `def test_...` /
//    `func Test...`) and checks 3 concrete `$0` lifecycle test invariants:
//    - `repeated_operation`: does any test invoke the service entrypoint >= 2 times sequentially
//      on the same state/instance?
//    - `post_error_recovery`: when source contains error/throw/validation failure paths AND
//      stateful mutation, does any test trigger a failure/throw and THEN inspect or re-invoke
//      the same state instance to verify clean recovery (no partial-write corruption or leak)?
//    - `transition_sequence`: when a stateful module exposes >= 2 lifecycle operations
//      (e.g. acquire/release, put/get, subscribe/unsubscribe/emit), does any test combine them
//      in a multi-step sequence?
// 3. Emits a concise one-shot finish hold naming ONLY the missing lifecycle/sequence patterns.

import { readdirSync, readFileSync } from 'node:fs';
import { extname, join, relative } from 'node:path';

const SKIP_DIRS = new Set(['.git', 'node_modules', 'dist', 'build', 'target', '.venv', 'venv']);
const CODE_EXTS = new Set(['.mjs', '.js', '.cjs', '.ts', '.tsx', '.py', '.go', '.rs', '.rb', '.ex', '.exs', '.java']);

function toPosix(p) {
  return String(p ?? '').replace(/\\/g, '/').replace(/^\.\//, '');
}

function isTestFile(rel) {
  const p = toPosix(rel);
  return /(?:^|\/)(?:test|tests|__tests__)\/|\.(?:test|spec)\.[a-z]+$|_test\.[a-z]+$/i.test(p);
}

function listFiles(cwd) {
  const srcFiles = [];
  const testFiles = [];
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
  return { srcFiles: srcFiles.sort(), testFiles: testFiles.sort() };
}

export function parseTestBlocks(relFile, text) {
  const lines = String(text ?? '').split(/\r?\n/);
  const startRe = /^\s*(?:(?:test|it)\s*\(\s*['"`]([^'"`]+)['"`]|def\s+(test_[A-Za-z0-9_]+)\s*\(|func\s+(Test[A-Za-z0-9_]+)\s*\(|test\s+["']([^"']+)["'])/;
  const starts = [];
  for (let i = 0; i < lines.length; i += 1) {
    const m = startRe.exec(lines[i]);
    if (m) starts.push({ line: i, name: m[1] || m[2] || m[3] || m[4] || `L${i + 1}` });
  }
  if (starts.length === 0) return [{ id: `${relFile}::file`, file: relFile, name: relFile, body: text }];
  return starts.map((st, i) => ({
    id: `${relFile}::${st.name}`,
    file: relFile,
    name: st.name,
    body: lines.slice(st.line, i + 1 < starts.length ? starts[i + 1].line : lines.length).join('\n'),
  }));
}

function extractServiceEntrypoints(cwd, srcFiles) {
  const entries = [];
  for (const rel of srcFiles) {
    if (!rel.startsWith('src/services/') || rel.endsWith('health.mjs')) continue;
    const text = readFileSync(join(cwd, rel), 'utf8');
    const exports = [];
    for (const m of text.matchAll(/export\s+(?:async\s+)?function\s+([A-Za-z_][A-Za-z0-9_]*)/g)) {
      exports.push(m[1]);
    }
    // Also detect method names on returned stateful objects (e.g., `put(`, `get(`, `acquire(`, `release(`)
    const methods = [];
    for (const m of text.matchAll(/^\s{2,6}([a-z][A-Za-z0-9_]{2,24})\s*\([^)]*\)\s*\{/gm)) {
      if (!/^(?:if|for|while|switch|catch|return|function)$/.test(m[1])) methods.push(m[1]);
    }
    const isStateful = /\b(?:new\s+(?:Map|Set)|\.set\(|\.delete\(|\.push\(|\.splice\(|\.shift\(|state|store|locks|cache|idle|listeners)\b/.test(text);
    const hasErrorPath = /\b(?:throw\s+|catch\b|ok:\s*false|invalid|error|reject|fail)\b/i.test(text) || /cache\.set\(/.test(text);
    const opNames = methods.length > 0
      ? [...new Set(methods)]
      : [...new Set(exports)].filter((e) => !/^(?:create|make|new)[A-Z]/.test(e));
    entries.push({
      file: rel,
      exports: [...new Set(exports)],
      methods: [...new Set(methods)],
      opNames,
      isStateful,
      hasErrorPath,
    });
  }
  return entries;
}

/**
 * Analyze stateful lifecycle & repeated-operation coverage gaps (`$0` LLM).
 */
export function analyzeLifecycleGaps({ cwd } = {}) {
  const { srcFiles, testFiles } = listFiles(cwd);
  const serviceEntries = extractServiceEntrypoints(cwd, srcFiles);
  const blocks = [];
  for (const tf of testFiles) {
    blocks.push(...parseTestBlocks(tf, readFileSync(join(cwd, tf), 'utf8')));
  }

  const gaps = [];
  for (const svc of serviceEntries) {
    if (!svc.isStateful) continue;
    const names = svc.opNames;
    if (names.length === 0) continue;

    // 1. Check whether ANY test invokes a service function/method >= 2 times in the same test block
    let hasRepeatedOp = false;
    for (const blk of blocks) {
      let totalCalls = 0;
      for (const fn of names) {
        const matches = blk.body.match(new RegExp(`\\b${fn}\\s*\\(`, 'g'));
        if (matches) totalCalls += matches.length;
      }
      if (totalCalls >= 2) {
        hasRepeatedOp = true;
        break;
      }
    }

    // 2. Check post-error / rollback recovery: test triggers error/throw/failure AND makes a
    //    subsequent assertion/call on state after the error!
    let hasPostErrorRecovery = !svc.hasErrorPath;
    if (svc.hasErrorPath) {
      for (const blk of blocks) {
        const invokesSvc = names.some((fn) => new RegExp(`\\b${fn}\\s*\\(`).test(blk.body));
        if (!invokesSvc) continue;
        const lines = blk.body.split(/\r?\n/);
        const errLineIdx = lines.findIndex((l) => /\b(?:throws|rejects|ok:\s*false|ok,\s*false|throw\s+new|invalid|fail)\b/i.test(l));
        if (errLineIdx >= 0) {
          const afterErr = lines.slice(errLineIdx + 1).join('\n');
          const assertsAfter = /\bassert(?:\.\w+)?\s*\(/.test(afterErr);
          const callsAfter = names.some((fn) => new RegExp(`\\b${fn}\\s*\\(`).test(afterErr)) || /\.(?:get|has|size|length)\b/.test(afterErr);
          if (assertsAfter && callsAfter) {
            hasPostErrorRecovery = true;
            break;
          }
        }
      }
    }

    // 3. Check multi-operation lifecycle sequence (if service exposes >= 2 methods)
    let hasMultiOpSequence = svc.methods.length < 2;
    if (svc.methods.length >= 2) {
      for (const blk of blocks) {
        const used = svc.methods.filter((m) => new RegExp(`\\b${m}\\s*\\(`).test(blk.body));
        if (used.length >= 2) {
          // Require at least 3 total method calls in one test (e.g., put -> put -> get -> put, or acquire -> release -> release -> acquire)
          const totalMethodCalls = used.reduce((n, m) => n + (blk.body.match(new RegExp(`\\b${m}\\s*\\(`, 'g'))?.length ?? 0), 0);
          if (totalMethodCalls >= 3) {
            hasMultiOpSequence = true;
            break;
          }
        }
      }
    }

    const missing = [];
    if (!hasRepeatedOp) missing.push('repeated_operation (invoke the stateful service >= 2 times on the same instance)');
    if (!hasPostErrorRecovery) missing.push('post_error_recovery (trigger a failure/exception mid-operation and assert subsequent calls/state on the same instance recover cleanly with zero partial-write or lock leak)');
    if (!hasMultiOpSequence) missing.push(`lifecycle_transition_sequence (combine ${svc.methods.slice(0, 4).map((m) => `\`${m}\``).join(' -> ')} in >= 3-step stateful transitions including repeated calls/eviction/unsubscribe-during-emit)`);

    if (missing.length > 0) {
      gaps.push({ file: svc.file, exports: svc.exports, methods: svc.methods, missing });
    }
  }

  return { serviceCount: serviceEntries.length, testBlockCount: blocks.length, gaps };
}

export function formatLifecycleGapHold(analysis) {
  if (!analysis?.gaps?.length) return null;
  const lines = [
    '[modulator: lifecycle-interaction-gap] Static stateful-lifecycle analysis of your test suite found untested state-transition / recovery invariants on the service entrypoint:',
  ];
  for (const g of analysis.gaps) {
    lines.push(`- Service \`${g.file}\` (${[...g.exports, ...g.methods].join(', ')}):`);
    for (const m of g.missing) lines.push(`  * Missing: ${m}`);
  }
  lines.push(
    'Add permanent end-to-end stateful tests against `SPEC.md` exercising these exact repeated-call, transition-sequence, and post-error recovery behaviors through the service entrypoint, fix any stateful defect uncovered, and re-run `node --test`.',
  );
  return lines.join('\n');
}
