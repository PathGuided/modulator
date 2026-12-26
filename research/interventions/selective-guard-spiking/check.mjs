import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { assignments } from '../../trials/paired.mjs';
import { checkPlan, digest } from '../../trials/registry.mjs';
import {
  formatSpikeFeedbackPrompt,
  generateNoisyMicroSpikes,
  generateSelectiveDeletionSpikes,
  maskNonCode,
  runSpikerGate,
} from './selective-spiker.mjs';
import {
  TASKS,
  buildTurn1Prompt,
  getTaskVectors,
  gradeSubmission,
} from './tasks.mjs';

export function runChecks() {
  const plan = JSON.parse(
    readFileSync(
      new URL('./trials/selective-deletion-finish-gate/plan.json', import.meta.url),
      'utf8',
    ),
  );
  checkPlan(plan);
  assert.deepEqual(plan.tasks, TASKS.map((t) => t.id));
  assert.deepEqual(plan.primary, [
    'noisy-micro-spiking',
    'google-selective-deletion-spiking',
  ]);

  const { planHash, jobs } = assignments(plan);
  assert.equal(planHash, digest(plan));
  assert.equal(jobs.length, 120);

  // 1. Verify Google ICSE-2018 equivalent-mutant suppression on defensive boundary clamping:
  // On a function with an equivalent `x <= 0` clamp (`0` produces identical output either way!)
  // and a well-tested domain guard + state mutation:
  // - `noisy-micro-spiking` FALSE-ALARMS (`<=` -> `<` survives -> earlyAccept === false!)
  // - `google-selective-deletion-spiking` EARLY-EXITS IN 1 TURN (`0` survivors -> earlyAccept === true!)
  const sampleEquivalentBoundary = `
function solve(store, ops) {
  const out = [];
  for (const op of ops) {
    if (op.frozen) {
      out.push('REJECTED');
      continue;
    }
    const bonus = op.delta <= 0 ? 0 : op.delta;
    store.set(op.id, (store.get(op.id) ?? 0) + bonus);
    if (op.purge) {
      store.delete(op.id);
    }
    out.push(store.get(op.id) ?? null);
  }
  return out;
}
function runTests(solve) {
  const m = new Map();
  const r = solve(m, [
    { id: 'a', delta: 0, frozen: false, purge: false },
    { id: 'a', delta: 10, frozen: false, purge: false },
    { id: 'a', delta: 5, frozen: true, purge: false },
    { id: 'a', delta: 0, frozen: false, purge: true },
  ]);
  assert.deepStrictEqual(r, [0, 10, 'REJECTED', null]);
}
`;
  const mask = maskNonCode(sampleEquivalentBoundary);
  assert.equal(mask.length, sampleEquivalentBoundary.length);

  const noisyRep = runSpikerGate(sampleEquivalentBoundary, { mode: 'noisy-micro-spiking' });
  const selRep = runSpikerGate(sampleEquivalentBoundary, {
    mode: 'google-selective-deletion-spiking',
  });
  assert.equal(noisyRep.selfTestOk, true);
  assert.equal(
    noisyRep.earlyAccept,
    false,
    'Expected noisy-micro-spiking to suffer equivalent boundary spike survival on `delta <= 0 ? 0 : delta`',
  );
  assert.equal(selRep.selfTestOk, true);
  assert.ok(selRep.totalSpikes >= 3 && selRep.totalSpikes <= 4);
  assert.equal(
    selRep.earlyAccept,
    true,
    `Expected google-selective-deletion-spiking to kill all ${selRep.totalSpikes} high-dominance deletion spikes and early-accept in 1 turn`,
  );

  // 2. Verify vacuous happy-path-only `runTests` is caught by google-selective-deletion-spiking!
  const sampleVacuous = `
function solve(store, ops) {
  const out = [];
  for (const op of ops) {
    if (op.frozen) {
      out.push('REJECTED');
      continue;
    }
    store.set(op.id, op.val);
    if (op.purge) {
      store.delete(op.id);
    }
    out.push('OK');
  }
  return out;
}
function runTests(solve) {
  const m = new Map();
  assert.deepStrictEqual(solve(m, [{ id: 'a', val: 1, frozen: false, purge: false }]), ['OK']);
}
`;
  const vacSel = runSpikerGate(sampleVacuous, { mode: 'google-selective-deletion-spiking' });
  assert.equal(vacSel.selfTestOk, true);
  assert.equal(vacSel.earlyAccept, false, 'Vacuous happy-path suite must fail selective deletion gate');
  assert.ok(vacSel.survivingSpikes.length >= 2);
  assert.ok(
    formatSpikeFeedbackPrompt(vacSel.survivingSpikes, 'google-selective-deletion-spiking').includes(
      'High-Dominance Guard & State-Mutation Deletion Check',
    ),
  );

  // Verify runTests lines are never spiked
  assert.ok(
    generateNoisyMicroSpikes(sampleEquivalentBoundary, 12).every(
      (s) => !s.origLine.includes('assert.deepStrictEqual'),
    ),
  );
  assert.ok(
    generateSelectiveDeletionSpikes(sampleEquivalentBoundary, 4).every(
      (s) => !s.origLine.includes('assert.deepStrictEqual'),
    ),
  );

  // 3. Verify all 10 task specifications and 220 deterministic reference oracle vectors
  let totalVectors = 0;
  for (const task of TASKS) {
    const prompt = buildTurn1Prompt(task);
    assert.ok(!prompt.includes(task.id), `Prompt leaked task id ${task.id}`);
    assert.ok(prompt.includes('function solve(') && prompt.includes('function runTests(solve)'));

    const vectors = getTaskVectors(task.id);
    assert.equal(vectors.length, 22, `Expected 22 vectors on ${task.id}, got ${vectors.length}`);
    totalVectors += vectors.length;

    for (const v of vectors) {
      const out1 = JSON.parse(JSON.stringify(task.oracle(structuredClone(v))));
      const out2 = JSON.parse(JSON.stringify(task.oracle(structuredClone(v))));
      assert.deepStrictEqual(out1, out2, `Non-deterministic oracle on ${task.id}`);
    }

    assert.equal(gradeSubmission(task.id, null, true).mark, 'C');
    assert.equal(gradeSubmission(task.id, '', false).mark, 'I');
    assert.equal(gradeSubmission(task.id, 'function solve() { return { results: [] }; }', false).mark, 'F');
  }

  return { planHash, tasks: TASKS.length, totalVectors };
}

if (import.meta.main) {
  const info = runChecks();
  console.log(`check ok: selective-spiker + ${info.tasks} tasks (${info.totalVectors} oracle vectors) verified (planHash=${info.planHash})`);
}
