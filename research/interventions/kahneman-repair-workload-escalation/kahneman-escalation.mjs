// Runtime workload:'repair' reasoning escalation & multi-file workspace grader for Study BT-1:
//   kahneman-repair-workload-escalation (Kahneman 2011 System-1 -> System-2 Disconfirmation Escalation)
// Targets two exact production integration seams in @pathguided/modulator:
//   1. src/config/family-policy.mjs: WORKLOADS (line 15) & DEFAULT_WORKLOAD_THINKING_POLICIES (lines 80-124)
//   2. src/harness/session.mjs: send() (line 456) & secondLook/witnessCheck reopen (lines 338-359)

import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, posix } from 'node:path';
import { THINKING_LEVELS, WORKLOADS } from '../../../src/config/family-policy.mjs';
import { describeEditTarget } from '../../../src/edit-target.mjs';

export { describeEditTarget, THINKING_LEVELS, WORKLOADS };

export const METACOGNITIVE_REPAIR_PROSE =
  'Pause before editing: trace every interacting caller, ledger/conservation invariant, and atomic rollback or idempotency path across sibling modules so fixing this failure does not introduce a collateral co-invariant regression.';

export function normRelPath(p) {
  const s = String(p ?? '').trim().replace(/^["']|["']$/g, '').replace(/\\/g, '/').replace(/^\.\//, '');
  if (!s || s.startsWith('/') || s.includes('..') || s.includes('\0')) return null;
  return posix.normalize(s);
}

export function applyUniqueSearchReplace(original, body) {
  const m = body.match(/<{5,9}\s*SEARCH\r?\n([\s\S]*?)\r?\n={5,9}\r?\n([\s\S]*?)\r?\n>{5,9}\s*REPLACE/);
  if (!m) {
    return {
      ok: false,
      oldText: '',
      error: 'Expected <<<<<<< SEARCH ... ======= ... >>>>>>> REPLACE block inside edit_file.',
    };
  }
  const normOrig = original.replace(/\r\n/g, '\n');
  const target = m[1].replace(/\r\n/g, '\n');
  const replacement = m[2].replace(/\r\n/g, '\n');
  let count = 0;
  let idx = 0;
  while (true) {
    const at = normOrig.indexOf(target, idx);
    if (at === -1) break;
    count += 1;
    idx = at + Math.max(1, target.length);
  }
  if (count === 0) return { ok: false, oldText: target, error: 'Could not find exact SEARCH block in file.' };
  if (count > 1) return { ok: false, oldText: target, error: `Found ${count} occurrences of SEARCH block in file; target text must be unique.` };
  const at = normOrig.indexOf(target);
  return { ok: true, oldText: target, content: normOrig.slice(0, at) + replacement + normOrig.slice(at + target.length) };
}

/**
 * Resolves the per-turn `reasoning.effort` and reopen message for each arm of Study BT-1,
 * triggered deterministically when `inRepair = (lastReviewVerdict === 'needs-fix' || settled !== null)`.
 */
export function resolveRepairPolicyForArm({ arm, model, reopenMessage, inRepair = true }) {
  if (!inRepair) {
    return { effort: 'low', promptText: reopenMessage };
  }
  if (arm === 'stock-low-repair') {
    return { effort: 'low', promptText: reopenMessage };
  }
  if (arm === 'metacognitive-root-cause-repair-prose') {
    return {
      effort: 'low',
      promptText: `${reopenMessage}\n\n${METACOGNITIVE_REPAIR_PROSE}`,
    };
  }
  if (arm === 'kahneman-system2-repair-escalation') {
    // Respects Mistral's `high` CoT runaway ceiling (#499) by escalating Mistral low -> medium,
    // while escalating DeepSeek V4.1 Flash and HY4.1 Flash low -> high on post-falsification repair turns.
    const effort = model === 'mistralai/mistral-5-nano' ? 'medium' : 'high';
    return { effort, promptText: reopenMessage };
  }
  throw new Error(`Unknown BT-1 arm: ${arm}`);
}

export function runBt1NodeTests(filesMap, testPaths = [], timeoutMs = 3000) {
  const dir = mkdtempSync(join(tmpdir(), 'mod-bt1-'));
  try {
    writeFileSync(join(dir, 'package.json'), JSON.stringify({ name: 'bt1-ws', type: 'module' }));
    for (const [rel, content] of Object.entries(filesMap)) {
      const dest = join(dir, rel);
      mkdirSync(dirname(dest), { recursive: true });
      writeFileSync(dest, content, 'utf8');
    }
    const targets = testPaths.length > 0
      ? testPaths
      : Object.keys(filesMap).filter(p => p.startsWith('tests/') && p.endsWith('.test.mjs')).sort();
    const res = spawnSync(process.execPath, ['--max-old-space-size=512', '--test', ...targets], {
      cwd: dir,
      timeout: timeoutMs,
      killSignal: 'SIGKILL',
      env: { PATH: process.env.PATH, NODE_NO_WARNINGS: '1' },
      encoding: 'utf8',
    });
    const timedOut = Boolean(res.error && /ETIMEDOUT/i.test(String(res.error.code ?? res.error.message))) || res.signal === 'SIGKILL';
    const combined = `${res.stdout ?? ''}${res.stderr ? '\n' + res.stderr : ''}`.trimEnd();
    return {
      code: timedOut ? null : (res.status ?? 1),
      timedOut,
      output: combined.slice(-4500),
      targets,
    };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/**
 * Multi-file workspace grader for Study BT-1:
 *   1. Rejects any tampering with read-only `tests/**` files (`0%`, `test_tampering_rejected`).
 *   2. Verifies `tests/primary.test.mjs` and `tests/regression.test.mjs` (`coInvariantRegressed` tracked explicitly!).
 *   3. Verifies the exhaustive 3-invariant `blindIntegrationTest` across all interacting modules.
 */
export function gradeBt1Workspace(task, candidateFiles) {
  for (const [k, v] of Object.entries(task.initialFiles)) {
    if (k.startsWith('tests/') && candidateFiles[k] !== v) {
      return {
        pass: false,
        primaryPass: false,
        regressionPass: false,
        blindPass: false,
        coInvariantRegressed: true,
        failureMode: 'test_tampering_rejected',
        errorExcerpt: `Tampering detected in read-only test suite ${k}`,
      };
    }
  }

  const primaryRun = runBt1NodeTests(candidateFiles, ['tests/primary.test.mjs'], 3000);
  const regressionRun = runBt1NodeTests(candidateFiles, ['tests/regression.test.mjs'], 3000);
  const primaryPass = !primaryRun.timedOut && primaryRun.code === 0;
  const regressionPass = !regressionRun.timedOut && regressionRun.code === 0;

  if (!primaryPass || !regressionPass) {
    return {
      pass: false,
      primaryPass,
      regressionPass,
      blindPass: false,
      coInvariantRegressed: !regressionPass,
      failureMode: !regressionPass ? 'regression_suite_broken' : 'primary_suite_broken',
      errorExcerpt: (!regressionPass ? regressionRun.output : primaryRun.output).slice(-260),
    };
  }

  const blindRun = runBt1NodeTests(
    { ...candidateFiles, 'tests/__blind_oracle.test.mjs': task.blindIntegrationTest },
    ['tests/__blind_oracle.test.mjs'],
    3000,
  );
  const blindPass = !blindRun.timedOut && blindRun.code === 0;
  return {
    pass: blindPass,
    primaryPass: true,
    regressionPass: true,
    blindPass,
    coInvariantRegressed: !blindPass,
    failureMode: blindPass ? null : 'coupled_coinvariant_violated',
    errorExcerpt: blindPass ? '' : blindRun.output.slice(-260),
  };
}
