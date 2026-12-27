import assert from 'node:assert/strict';
import { TASKS, buildGotohPrompt, gradeGotohSubmission } from './tasks.mjs';

assert.equal(TASKS.length, 10, 'Expected 10 disjoint Gotoh affine-gap alignment tasks');

const ids = new Set();
const fns = new Set();

// Verify strict disjointness from reserved calibration domains (manuscript scribe collation & seismogram wavelets):
const FORBIDDEN_CALIBRATION_TOKENS = /\b(manuscript|scribe|collation|seismogram|wavelet|seismic)\b/i;

for (const task of TASKS) {
  assert.ok(!ids.has(task.id), `Duplicate task id: ${task.id}`);
  assert.ok(!fns.has(task.fnName), `Duplicate fnName: ${task.fnName}`);
  assert.ok(!FORBIDDEN_CALIBRATION_TOKENS.test(task.id + ' ' + task.spec), `Task ${task.id} leaks calibration domain`);
  ids.add(task.id);
  fns.add(task.fnName);

  for (const arm of ['direct', 'affine-gap-dp-advice', 'gotoh-three-matrix-state-machine']) {
    const p = buildGotohPrompt(task, arm);
    assert.ok(p.includes(task.fnName), `Prompt missing fnName for ${task.id}/${arm}`);
  }

  const oracleRes = gradeGotohSubmission(task, task.oracleCode);
  assert.equal(
    oracleRes.pass,
    true,
    `${task.id}: oracleCode failed verifier (${oracleRes.failureKind}: ${oracleRes.detail})`
  );

  const naiveRes = gradeGotohSubmission(task, task.naiveCode);
  assert.equal(
    naiveRes.pass,
    false,
    `${task.id}: naiveCode unexpectedly passed verifier!`
  );
  assert.notEqual(
    naiveRes.failureKind,
    'runtime_or_api_error',
    `${task.id}: naiveCode failed with runtime error instead of domain failure: ${naiveRes.detail}`
  );

  console.log(
    `[check] ${task.id.padEnd(46)} fn=${task.fnName.padEnd(36)} oracle=PASS naive=${naiveRes.failureKind}`
  );
}

// Cross-check Local, Dovetail, and Glocal Gotoh oracles against exhaustive all-substring Global Gotoh:
{
  const globalFn = new Function(`${TASKS[0].oracleCode}; return alignGlobalDnaSequences;`)();
  const localFn = new Function(`${TASKS[1].oracleCode}; return findLocalAffineMotifAlignment;`)();
  const doveFn = new Function(`${TASKS[2].oracleCode}; return alignReadOverlapSuffixPrefix;`)();
  const glocalFn = new Function(`${TASKS[3].oracleCode}; return fitAdapterIntoReadStream;`)();

  const p = { match: 7, mismatch: -5, gapOpen: 6, gapExtend: 2 };
  const sA = 'ACGTTAGC', sB = 'TTAGACGG';

  let bestLocal = 0;
  for (let i0 = 0; i0 <= sA.length; i0++) {
    for (let i1 = i0; i1 <= sA.length; i1++) {
      for (let j0 = 0; j0 <= sB.length; j0++) {
        for (let j1 = j0; j1 <= sB.length; j1++) {
          const sc = globalFn(sA.slice(i0, i1), sB.slice(j0, j1), p).optimalScore;
          if (sc > bestLocal) bestLocal = sc;
        }
      }
    }
  }
  assert.equal(localFn(sA, sB, p).bestScore, bestLocal);

  let bestDove = 0;
  for (let i0 = 0; i0 <= sA.length; i0++) {
    for (let j1 = 0; j1 <= sB.length; j1++) {
      const sc = globalFn(sA.slice(i0), sB.slice(0, j1), p).optimalScore;
      if (sc > bestDove) bestDove = sc;
    }
  }
  assert.equal(doveFn(sA, sB, p).overlapScore, bestDove);

  let bestGlocal = -Infinity;
  const adp = 'TAGC';
  for (let i0 = 0; i0 <= sA.length; i0++) {
    for (let i1 = i0; i1 <= sA.length; i1++) {
      const sc = globalFn(sA.slice(i0, i1), adp, p).optimalScore;
      if (sc > bestGlocal) bestGlocal = sc;
    }
  }
  assert.equal(glocalFn(sA, adp, p).optimalScore, bestGlocal);
}

// Corrupt one part of a valid answer so unrelated errors cannot mask a false pass.
const badScore = 'bellman_crossover_or_suboptimal_score';
const badTrace = 'sequence_reconstruction_or_band_violation';
for (const [fnName, corrupt, expected] of [
  ['findLocalAffineMotifAlignment', 'delete result.bestScore', badScore],
  ['findLocalAffineMotifAlignment', 'if (result.bestScore === 0) result.startA = -args[0].length', badTrace],
  ['reconcileEventLogsAffine', 'if (args[0].length === 950) result.minTotalCost = -1', badScore],
  ['reconcileEventLogsAffine', 'if (args[0].length === 950) result.script = []', badTrace],
]) {
  const task = TASKS.find(t => t.fnName === fnName);
  const submission = `const reference = ${task.oracleCode};
    function ${fnName}(...args) {
      const result = reference(...args);
      ${corrupt};
      return result;
    }`;
  const verdict = gradeGotohSubmission(task, submission);
  assert.equal(verdict.pass, false, `${fnName} accepted ${corrupt}`);
  assert.equal(verdict.failureKind, expected, verdict.detail);
}

console.log('gotoh-affine-gap-alignment check passed (10/10 tasks verified).');
