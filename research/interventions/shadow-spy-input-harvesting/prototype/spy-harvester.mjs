// Study 2 Prototype: $0-LLM Shadow Spy Input Harvesting -> Automatic Dynamic Invariant Fuzzing.
//
// Stage 1 (Harvest): Runs the repo's passing unit tests in an isolated Node process with a
// lightweight ESM `--import` loader hook that transparently wraps exported functions of edited
// `src/` modules to record guaranteed-valid real `(args, returned, threw)` invocations.
//
// Stage 2 (Dynamic Invariant Sweeps): Feeds those harvested real inputs (no LLM guessing!) into
// three universal, zero-spec-overreach dynamic invariants:
//   1. Caller-input immutability (deep-cloned object/array args must not be mutated in place)
//   2. Repeated-call & post-error state isolation (consecutive calls & post-error replay must match)
//   3. Boundary perturbation on harvested shapes (empty array -> silent NaN leak; missing optional
//      nested object -> unhandled TypeError null-deref)

import { execFile } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

export const SHADOW_SPY_MARK = '[modulator: shadow-spy-invariants]';

const SPY_HOOK_SOURCE = `
import { register } from 'node:module';
register(new URL('./spy-loader.mjs', import.meta.url));
`;

const SPY_LOADER_SOURCE = `
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const targets = new Set(JSON.parse(process.env.MODULATOR_SPY_TARGETS || '[]'));

export async function load(url, context, nextLoad) {
  if (!url.startsWith('file://')) return nextLoad(url, context);
  const absPath = fileURLToPath(url);
  if (!targets.has(absPath)) return nextLoad(url, context);

  const src = readFileSync(absPath, 'utf8');
  // Re-export module via a sibling inner URL query so we can wrap every exported function cleanly.
  if (url.includes('?__modulator_raw=1')) {
    return { format: 'module', shortCircuit: true, source: src };
  }
  const names = [];
  for (const m of src.matchAll(/^\\s*export\\s+(?:async\\s+)?function\\s+([A-Za-z_$][\\w$]*)/gm)) {
    names.push(m[1]);
  }
  for (const m of src.matchAll(/^\\s*export\\s+const\\s+([A-Za-z_$][\\w$]*)\\s*=\\s*(?:async\\s*)?(?:\\([^)]*\\)|[A-Za-z_$][\\w$]*)\\s*=>/gm)) {
    names.push(m[1]);
  }
  const unique = [...new Set(names)];
  if (unique.length === 0) return nextLoad(url, context);

  const rawUrl = JSON.stringify(url + '?__modulator_raw=1');
  const recorderUrl = JSON.stringify(new URL('./spy-recorder.mjs', import.meta.url).href);
  const lines = [
    'import * as __raw from ' + rawUrl + ';',
    'import { __wrapExport } from ' + recorderUrl + ';',
    ...unique.map((n) => 'export const ' + n + ' = __wrapExport(' + JSON.stringify(absPath) + ', ' + JSON.stringify(n) + ', __raw[' + JSON.stringify(n) + ']);'),
  ];
  // Re-export any non-function constants directly
  for (const m of src.matchAll(/^\\s*export\\s+(?:const|let|var|class)\\s+([A-Za-z_$][\\w$]*)/gm)) {
    if (!unique.includes(m[1])) {
      lines.push('export const ' + m[1] + ' = __raw[' + JSON.stringify(m[1]) + '];');
    }
  }
  return { format: 'module', shortCircuit: true, source: lines.join('\\n') };
}
`;

const SPY_RECORDER_SOURCE = `
import { appendFileSync } from 'node:fs';

const logPath = process.env.MODULATOR_SPY_LOG;
let recorded = 0;

function safeClone(val) {
  try {
    return JSON.parse(JSON.stringify(val));
  } catch {
    return undefined;
  }
}

export function __wrapExport(absPath, name, fn) {
  if (typeof fn !== 'function') return fn;
  return function wrapped(...args) {
    const clonedArgs = safeClone(args);
    let threw = false;
    let ret;
    try {
      ret = fn.apply(this, args);
      return ret;
    } catch (err) {
      threw = true;
      throw err;
    } finally {
      if (logPath && recorded < 64 && Array.isArray(clonedArgs) && !(ret && typeof ret.then === 'function')) {
        recorded += 1;
        try {
          appendFileSync(logPath, JSON.stringify({
            absPath,
            name,
            args: clonedArgs,
            threw,
            returned: threw ? null : safeClone(ret),
          }) + '\\n');
        } catch {}
      }
    }
  };
}
`;

const INVARIANT_DRIVER_SOURCE = `
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const logPath = process.env.MODULATOR_SPY_LOG;
const rows = readFileSync(logPath, 'utf8').split(/\\r?\\n/).filter(Boolean).map((l) => JSON.parse(l));

function containsNaN(val, depth = 0) {
  if (depth > 6) return false;
  if (typeof val === 'number') return Number.isNaN(val);
  if (Array.isArray(val)) return val.some((v) => containsNaN(v, depth + 1));
  if (val && typeof val === 'object') return Object.values(val).some((v) => containsNaN(v, depth + 1));
  return false;
}

const byTarget = new Map();
for (const r of rows) {
  if (r.threw) continue;
  const k = r.absPath + '::' + r.name;
  if (!byTarget.has(k)) byTarget.set(k, r);
}

const violations = [];

for (const sample of byTarget.values()) {
  const mod = await import(pathToFileURL(sample.absPath).href);
  const fn = mod[sample.name];
  if (typeof fn !== 'function') continue;

  // Invariant 1: Caller-input immutability (object/array arguments must not be mutated in place)
  const hasMutableArg = sample.args.some((a) => a && typeof a === 'object');
  if (hasMutableArg) {
    const argsBefore = structuredClone(sample.args);
    const argsLive = structuredClone(sample.args);
    try {
      fn(...argsLive);
      try {
        assert.deepStrictEqual(argsLive, argsBefore);
      } catch {
        violations.push({
          kind: 'caller_input_mutated',
          file: sample.absPath,
          exportName: sample.name,
          input: argsBefore,
          after: argsLive,
          detail: 'Mutated caller-owned object/array argument in place (before=' + JSON.stringify(argsBefore).slice(0, 120) + ', after=' + JSON.stringify(argsLive).slice(0, 120) + ').',
        });
      }
    } catch {
      // ignore if call threw
    }
  }

  // Invariant 2: Repeated-call & post-error state isolation
  try {
    const r1 = fn(...structuredClone(sample.args));
    const r2 = fn(...structuredClone(sample.args));
    let leakedRepeat = false;
    try {
      assert.deepStrictEqual(r2, r1);
    } catch {
      leakedRepeat = true;
      violations.push({
        kind: 'repeated_call_state_leak',
        file: sample.absPath,
        exportName: sample.name,
        input: sample.args,
        detail: 'Two identical calls with harvested valid input produced different outputs (call1=' + JSON.stringify(r1).slice(0, 100) + ', call2=' + JSON.stringify(r2).slice(0, 100) + ').',
      });
    }
    if (!leakedRepeat) {
      // Poke with an invalid call that may throw, then verify the next valid call is unaffected!
      try { fn(null, undefined); } catch {}
      try { fn(undefined, null); } catch {}
      const r3 = fn(...structuredClone(sample.args));
      try {
        assert.deepStrictEqual(r3, r1);
      } catch {
        violations.push({
          kind: 'post_error_state_leak',
          file: sample.absPath,
          exportName: sample.name,
          input: sample.args,
          detail: 'Output changed after an intervening invalid/error call (before=' + JSON.stringify(r1).slice(0, 100) + ', after=' + JSON.stringify(r3).slice(0, 100) + ').',
        });
      }
    }
  } catch {
    // ignore
  }

  // Invariant 3a: Empty-array perturbation -> check for silent NaN leakage
  for (let i = 0; i < sample.args.length; i += 1) {
    if (Array.isArray(sample.args[i]) && sample.args[i].length > 0) {
      const perturbed = structuredClone(sample.args);
      perturbed[i] = [];
      try {
        const out = fn(...perturbed);
        if (containsNaN(out)) {
          violations.push({
            kind: 'silent_nan_on_empty_array',
            file: sample.absPath,
            exportName: sample.name,
            input: perturbed,
            detail: 'Empty array perturbation on arg[' + i + '] returned NaN (' + JSON.stringify(out, (_, v) => Number.isNaN(v) ? 'NaN' : v) + ').',
          });
        }
      } catch {
        // Explicit thrown error on empty array is acceptable (not silent NaN).
      }
    }
  }

  // Invariant 3b: Missing optional nested object / omitted trailing options object -> check unhandled TypeError null-deref
  if (sample.args.length >= 2) {
    const lastIdx = sample.args.length - 1;
    const lastArg = sample.args[lastIdx];
    if (lastArg && typeof lastArg === 'object' && !Array.isArray(lastArg)) {
      const perturbed = structuredClone(sample.args);
      perturbed[lastIdx] = {};
      try {
        fn(...perturbed);
      } catch (err) {
        if (err instanceof TypeError && /Cannot read properties of (?:undefined|null)/i.test(String(err.message))) {
          violations.push({
            kind: 'unhandled_null_deref_empty_options',
            file: sample.absPath,
            exportName: sample.name,
            input: perturbed,
            detail: 'Passing empty options object {} on arg[' + lastIdx + '] caused unhandled TypeError: ' + err.message,
          });
        }
      }
    }
  }
}

console.log(JSON.stringify({ harvestedTargets: byTarget.size, totalCalls: rows.length, violations }));
`;

/**
 * Run $0-LLM Shadow Spy Input Harvesting + Automatic Invariant Fuzzing on edited ESM files.
 */
export async function runShadowSpyHarvestAndFuzz({
  cwd,
  editedFiles = [],
  testFiles = [],
  timeoutMs = 10_000,
} = {}) {
  const startMs = Date.now();
  const absTargets = [...new Set(editedFiles)]
    .filter((f) => /\.[cm]?js$/i.test(f) && !f.startsWith('test/') && existsSync(join(cwd, f)))
    .map((f) => realpathSync.native(resolve(cwd, f)));

  const runnableTests = [...new Set(testFiles)].filter((t) => existsSync(join(cwd, t)));
  if (absTargets.length === 0 || runnableTests.length === 0) {
    return { status: 'skipped', harvestedTargets: 0, totalCalls: 0, violations: [], elapsedMs: 0 };
  }

  const aux = realpathSync.native(mkdtempSync(join(tmpdir(), 'modulator-spy-')));
  const hookPath = join(aux, 'spy-hook.mjs');
  const loaderPath = join(aux, 'spy-loader.mjs');
  const recPath = join(aux, 'spy-recorder.mjs');
  const driverPath = join(aux, 'invariant-driver.mjs');
  const logPath = join(aux, 'harvested.jsonl');

  writeFileSync(hookPath, SPY_HOOK_SOURCE, 'utf8');
  writeFileSync(loaderPath, SPY_LOADER_SOURCE, 'utf8');
  writeFileSync(recPath, SPY_RECORDER_SOURCE, 'utf8');
  writeFileSync(driverPath, INVARIANT_DRIVER_SOURCE, 'utf8');
  writeFileSync(logPath, '', 'utf8');

  const env = {
    PATH: process.env.PATH ?? '/usr/bin:/bin',
    HOME: aux,
    TMPDIR: aux,
    NO_COLOR: '1',
    NODE_NO_WARNINGS: '1',
    MODULATOR_SPY_TARGETS: JSON.stringify(absTargets),
    MODULATOR_SPY_LOG: logPath,
  };

  try {
    // Stage 1: Harvest real valid inputs from the passing unit test run
    try {
      await execFileAsync(process.execPath, ['--import', hookPath, '--test', ...runnableTests], {
        cwd,
        env,
        timeout: timeoutMs,
        maxBuffer: 2 * 1024 * 1024,
      });
    } catch {
      // Even if a test fails, continue if any valid calls were harvested; otherwise skip.
    }

    const rawLog = readFileSync(logPath, 'utf8').trim();
    if (!rawLog) {
      return { status: 'no_calls_harvested', harvestedTargets: 0, totalCalls: 0, violations: [], elapsedMs: Date.now() - startMs };
    }

    // Stage 2: Replay harvested inputs through the 3 deterministic invariant checks
    const { stdout } = await execFileAsync(process.execPath, [driverPath], {
      cwd,
      env,
      timeout: timeoutMs,
      maxBuffer: 2 * 1024 * 1024,
    });
    const parsed = JSON.parse(String(stdout).trim().split('\n').at(-1));
    // Normalize file paths back to repo-relative
    const absRoot = realpathSync.native(cwd);
    const violations = (parsed.violations ?? []).map((v) => ({
      ...v,
      file: v.file.startsWith(absRoot) ? v.file.slice(absRoot.length + 1).replace(/\\/g, '/') : v.file,
    }));
    return {
      status: violations.length > 0 ? 'violations_found' : 'clean',
      harvestedTargets: parsed.harvestedTargets ?? 0,
      totalCalls: parsed.totalCalls ?? 0,
      violations,
      elapsedMs: Date.now() - startMs,
    };
  } catch (err) {
    return {
      status: 'error',
      error: String(err?.message ?? err).slice(0, 300),
      harvestedTargets: 0,
      totalCalls: 0,
      violations: [],
      elapsedMs: Date.now() - startMs,
    };
  } finally {
    rmSync(aux, { recursive: true, force: true });
  }
}

export function formatShadowSpyHoldMessage(result) {
  if (!result || !Array.isArray(result.violations) || result.violations.length === 0) return null;
  const rows = result.violations.slice(0, 5).map(
    (v, i) => `${i + 1}. [${v.kind}] ${v.file} -> ${v.exportName}(): ${v.detail}`,
  );
  return [
    `${SHADOW_SPY_MARK} Harvested ${result.totalCalls} real test call(s) across ${result.harvestedTargets} edited export(s) and reproduced ${result.violations.length} dynamic invariant violation(s) (${result.elapsedMs}ms):`,
    ...rows,
    'Verify each reproduced violation against the task specification, fix any genuine defect (avoid mutating caller inputs, leaking state across calls, returning NaN on empty arrays, or dereferencing missing optional fields), and re-run tests.',
  ].join('\n');
}
