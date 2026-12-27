import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { assignments, score } from '../../trials/paired.mjs';
import { summarize } from '../../trials/registry.mjs';
import { paths, tasks } from './cases.mjs';
import { complete } from './grade.mjs';
import { appendIndex, lookup } from './ranges.mjs';
import { replay } from './replay.mjs';

const read = name => JSON.parse(readFileSync(new URL('./trials/records/' + name + '.json', import.meta.url)));
const plan = read('plan');
const { jobs, planHash } = assignments(plan);
assert.equal(planHash, '95b504db8196db4afa9b0cf99b7c2ea9c081fe96982467e1654339f9aeb94376');
const cases = tasks();
assert.deepEqual(Object.keys(cases), plan.tasks);
assert.ok(plan.source.includes(createHash('sha256').update(JSON.stringify(cases)).digest('hex')));

function totals() {
  return Object.fromEntries(Object.keys(plan.arms).map(a => [a, {
    passed: 0, full: 0, added: 0, read: 0, bytes: 0,
  }]));
}
const groups = Object.fromEntries(Object.keys(paths).map(group => [group, totals()]));
const all = totals();
const outcomes = [];
for (const job of jobs) {
  const { group, key, dictionary } = cases[job.task];
  const arm = job.arm;
  await replay(paths[group], async ({ text, body, follow }) => {
    const root = JSON.parse(text);
    const expected = dictionary ? root.$defs[key] : root.rules.find(rule => rule.id === key);
    assert.ok(expected);
    const pointer = appendIndex(text, body, arm);
    assert.ok(pointer.startsWith(body));
    assert.ok(Buffer.byteLength(pointer) <= 4096);
    const range = lookup(pointer, key);
    const reply = await follow(range);
    if (!range.offset) assert.equal(reply, text);
    const passed = complete(reply, key, expected, dictionary);
    const added = Buffer.byteLength(pointer) - Buffer.byteLength(body);
    for (const stats of [groups[group][arm], all[arm]]) {
      stats.passed += Number(passed);
      stats.full += Number(!range.offset);
      stats.added += added;
      stats.read += Buffer.byteLength(reply);
      stats.bytes = stats.added + stats.read;
    }
    if (!passed) console.error(job.task, group, key, arm);
    outcomes.push({ ...job, mark: passed ? 'P' : 'F', usd: 0 });
  }, dictionary ? null : key);
}

const { whole, fixed, next, span } = all;
assert.equal(whole.passed, plan.tasks.length);
const useful = span.passed === whole.passed && span.bytes <= .7 * whole.bytes;
const extra = span.passed > next.passed || span.bytes <= .95 * next.bytes;
const decision = !useful || !extra ? 'retire' : span.passed >= fixed.passed + 2 ? 'advance' : 'hold';
const report = { ...score(plan, { planHash, date: '2026-12-27', outcomes }), all, groups };
console.error(decision, all);
for (const [name, group] of Object.entries(groups)) {
  console.error(name, ...Object.values(group).map(g => [g.passed, g.full, g.bytes].join('/')));
}
if (process.argv.includes('--report')) console.log(JSON.stringify(report));
else {
  const stored = read('result');
  summarize(plan, stored);
  const { byModel, finding, next: action, ...saved } = stored;
  assert.deepEqual(saved, report);
  assert.equal(byModel[plan.models[0]].decision, decision);
}
