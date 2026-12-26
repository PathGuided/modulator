import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { analyzeAssaySpiking } from './analyze.mjs';
import { checkPlan, digest } from '../../trials/registry.mjs';
import {
  formatSurvivingSpikesPrompt,
  generateSpikes,
  maskNonCode,
  runAssaySpiker,
  runSelfTestsInSandbox,
} from './spiker.mjs';
import {
  ASSAY_TASK_MAP,
  ASSAY_TASKS,
  buildTurn1Prompt,
  getTaskVectors,
  gradeSubmission,
} from './tasks.mjs';

const plan = JSON.parse(
  readFileSync(new URL('./trials/greenfield-host-seams/plan.json', import.meta.url), 'utf8')
);
checkPlan(plan);
assert.deepStrictEqual(plan.tasks, ASSAY_TASKS);
assert.deepStrictEqual(plan.primary, ['blind-self-recheck', 'spiked-assay-gate']);

// 1. Verify spiker lexical masking ignores comments, strings, regexes, and runTests body
const sampleVacuous = `
import assert from 'node:assert/strict';
// Comment with <= and + 1 that must never be mutated
export function solve({ items, cutoff, locked }) {
  const label = "string <= + 1";
  const rx = /a<=b/g;
  const cache = new Map();
  const out = [];
  for (const x of items) {
    if (locked && x.kind !== 'FORCE') continue;
    if (x.ts <= cutoff) {
      cache.set(x.id, x.score + 1);
      out.push({ id: x.id, score: x.score + 1 });
    } else {
      cache.delete(x.id);
    }
  }
  out.sort((a, b) => (b.score - a.score) || a.id.localeCompare(b.id));
  return { out, active: cache.size, label, rxOk: rx.test('a<=b') };
}
export function runTests(solve) {
  const r = solve({
    items: [{ id: 'x', ts: 10, score: 5, kind: 'NORMAL' }],
    cutoff: 100,
    locked: false,
  });
  assert.strictEqual(r.out.length, 1);
}
`;

const mask = maskNonCode(sampleVacuous);
assert.strictEqual(mask.length, sampleVacuous.length);
const spikes = generateSpikes(sampleVacuous, 12);
assert.ok(spikes.length >= 6, 'Expected at least 6 distinct spikes');
assert.ok(spikes.every(s => !s.origLine.includes('assert.strictEqual')), 'Must never spike runTests');

const vacuousReport = runAssaySpiker(sampleVacuous, { maxSpikes: 12 });
assert.strictEqual(vacuousReport.selfTestOk, true);
assert.ok(vacuousReport.survivingSpikes.length >= 4, 'Expected vacuous suite to leave >= 4 surviving spikes');
const formatted = formatSurvivingSpikesPrompt(vacuousReport.survivingSpikes);
assert.ok(formatted.includes('Bioassay Spiking QC'));

// Verify an empty test suite triggers even the Tier-0 blank control spike
const emptyAssay = `
function solve(x) { return x + 1; }
function runTests(solve) {}
`;
const emptyReport = runAssaySpiker(emptyAssay);
assert.strictEqual(emptyReport.selfTestOk, true);
assert.ok(emptyReport.survivingSpikes.some(s => s.tier === 0), 'Blank control spike must survive empty runTests');

// Verify a thorough boundary-exercising test suite kills all spikes (0 surviving spikes -> 1-turn finish!)
const thoroughAssay = `
function solve({ ts, cutoff, frozen }) {
  if (frozen) return -1;
  return ts <= cutoff ? 10 : 20;
}
function runTests(solve) {
  assert.strictEqual(solve({ ts: 5, cutoff: 5, frozen: false }), 10);
  assert.strictEqual(solve({ ts: 6, cutoff: 5, frozen: false }), 20);
  assert.strictEqual(solve({ ts: 5, cutoff: 5, frozen: true }), -1);
}
`;
const thoroughReport = runAssaySpiker(thoroughAssay);
assert.strictEqual(thoroughReport.selfTestOk, true);
assert.strictEqual(thoroughReport.survivingSpikes.length, 0, 'Thorough assay should kill every spike');

// Verify broken self-test reports selfTestOk: false
const brokenAssay = `
function solve() { return 1; }
function runTests(solve) { assert.strictEqual(solve(), 2); }
`;
assert.strictEqual(runSelfTestsInSandbox(brokenAssay).ok, false);

// 2. Verify all 10 task specifications, test suites, and deterministic reference oracles
for (const taskId of ASSAY_TASKS) {
  const t = ASSAY_TASK_MAP[taskId];
  const p = buildTurn1Prompt(taskId);
  assert.ok(p.includes('function solve(input)') && p.includes('function runTests(solve)'));
  const vectors = getTaskVectors(taskId);
  assert.strictEqual(vectors.length, 26, `Expected 26 test vectors on ${taskId}`);
  for (const v of vectors) {
    const out1 = JSON.parse(JSON.stringify(t.oracle(structuredClone(v))));
    const out2 = JSON.parse(JSON.stringify(t.oracle(structuredClone(v))));
    assert.deepStrictEqual(out1, out2, `Non-deterministic oracle on ${taskId}`);
  }
  assert.strictEqual(gradeSubmission(taskId, null, true).mark, 'C');
  assert.strictEqual(gradeSubmission(taskId, '', false).mark, 'I');
  assert.strictEqual(gradeSubmission(taskId, 'function solve() { return {}; }', false).mark, 'F');
}

// A failed self-test and a spike prompt on different tasks must not combine into a rescue.
// Run with node research/interventions/assay-spiking/check.mjs
const obs = JSON.parse(
  readFileSync(new URL('./trials/greenfield-host-seams/observations.json', import.meta.url), 'utf8')
);
const report = analyzeAssaySpiking(plan, obs);
assert.equal(report.passingSelfTests, 62);
assert.equal(report.survivingSpikes, 289);
assert.equal(report.killedAllSpikes, 0);
const spikeArms = report.byModelTelemetry.map(m => m.arms.find(a => a.arm === 'spiked-assay-gate'));
assert.equal(spikeArms.reduce((n, a) => n + a.spikeFeedbackTurns, 0), 22);
assert.ok(spikeArms.every(a => a.spikeFeedbackGradeChanges === 0));
assert.ok(spikeArms.some(a => a.rescuedOnT2 === 1 && a.spikeFeedbackTurns > 0));
assert.ok(spikeArms.every(a => a.spikeFeedbackRescues === 0));

console.log(`Verified spiker.mjs, 10 host-integration oracles (260 test vectors), and planHash=${digest(plan)}.`);
