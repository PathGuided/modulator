import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { assignments, score } from '../../trials/paired.mjs';
import { summarize } from '../../trials/registry.mjs';
import { arms } from './cue.mjs';
import { cases } from './cases.mjs';
import { grade, replay } from './replay.mjs';
import { owner } from './workspace.mjs';

const read = name => JSON.parse(readFileSync(new URL('./trials/partial/' + name + '.json', import.meta.url)));
const plan = read('plan');
const { jobs, planHash } = assignments(plan);
assert.equal(planHash, '56c81a61068016c536bf76b6574cbdf1b0ef6d0d00b69541848b6836b95325da');
assert.deepEqual(plan.tasks, cases.map(c => c.id));
assert.deepEqual(arms, Object.keys(plan.arms));
const data = new Map(), outcomes = [];
for (const job of jobs) {
  const spec = cases.find(c => c.id === job.task);
  if (!data.has(spec)) data.set(spec, await replay(spec));
  const notes = data.get(spec).notes[arms.indexOf(job.arm)];
  outcomes.push({ ...job, mark: grade(notes, spec.needs), usd: 0 });
}
const result = score(plan, { planHash, date: '2026-12-27', outcomes });
const bits = fn => cases.map(c => Number(fn(c))).join('');
result.needed = bits(c => c.needs);
result.stockPostEdit = bits(c => data.get(c).post);
for (const e of result.scores) {
  const notes = c => data.get(c).notes[arms.indexOf(e.arm)];
  e.requests = bits(c => Boolean(notes(c)[0]));
  e.trueSignals = cases.filter(c => c.needs && notes(c)[0]).length;
  e.locations = cases.filter(c => c.needs && notes(c)[0].includes(owner)).length;
  e.falseSignals = cases.filter(c => !c.needs && notes(c)[0]).length;
  e.repeats = cases.filter(c => notes(c)[1]).length;
  e.bytes = cases.reduce((n, c) => n + Buffer.byteLength(notes(c).join('')), 0);
}
const passes = arm => result.scores.find(r => r.arm === arm).marks.split('P').length - 1;
const writer = result.scores.find(r => r.arm === 'writer');
const gain = passes('writer') - passes('stock');
const decision = gain <= 0 || writer.repeats ? 'retire' : !writer.falseSignals && gain >= 4 &&
  passes('writer') >= Math.max(passes('banner'), passes('early')) + 2 ? 'advance' : 'hold';
if (process.argv.includes('--report')) {
  console.error('Signal milliseconds across both reads by arm, including cold parser load:',
    arms.map((_, i) => Math.round(cases.reduce((n, c) => n + data.get(c).times[i], 0))));
  console.log(JSON.stringify({ ...result, decision }, null, 2));
} else {
  const { finding, next, decision: saved, ...expected } = read('result');
  summarize(plan, read('result'));
  assert.equal(saved, decision);
  assert.deepEqual(result, expected);
  console.log(decision, arms.map(passes));
}
