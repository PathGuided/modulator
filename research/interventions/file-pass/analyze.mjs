import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { assignments, score } from '../../trials/paired.mjs';
import { summarize } from '../../trials/registry.mjs';
import { observe } from './observe.mjs';
import { cases, correct } from './tasks.mjs';
const read = file => JSON.parse(readFileSync(new URL('./trials/filters/' + file + '.json', import.meta.url)));
const plan = read('plan');
const { planHash, jobs } = assignments(plan);
assert.equal(planHash, '7190006d723ff2dee90ed5a461d4fdbbbbbc41ba422ad8b6e7d1fe2fdb3c6324');

async function replay() {
  const fixtures = cases(), seen = new Map();
  const outcomes = [];
  for (const job of jobs) {
    if (!seen.has(job.task)) seen.set(job.task, await observe(fixtures[job.task]));
    const actual = seen.get(job.task);
    const candidate = { ...actual, note: actual.notes[job.arm] };
    outcomes.push({ ...job, mark: correct(actual, candidate) ? 'P' : 'F', usd: 0 });
  }
  const bits = k => plan.tasks.map(t => Number(seen.get(t)[k])).join('');
  return { ...score(plan, { outcomes, date: '2026-12-27', planHash }),
    ran: bits('ran'), protocolCredit: bits('credited'), observedPass: bits('passed') };
}
const calculating = process.argv[2] === '--replay';
const result = calculating ? await replay() : read('result');
if (calculating) console.log(JSON.stringify(result));
else summarize(plan, result);
for (const key of ['ran', 'protocolCredit', 'observedPass']) {
  assert.match(result[key], /^[01]{20}$/);
  console.log(key, result[key]);
}
const pass = arm => [...result.scores.find(s => s.arm === arm).marks].map(m => m === 'P');
const yes = mask => mask.filter(Boolean).length;
for (const { arm, marks } of result.scores) console.log(arm, marks, yes(pass(arm)));
const stock = pass('stock'), candidate = pass('guarded');
const gains = yes(candidate) - yes(stock);
const falseAlert = candidate.some((ok, i) => !ok && result.ran[i] === '1');
const lost = stock.some((ok, i) => ok && !candidate[i]);
const old = plan.tasks.filter(t => t.includes('-old-'));
const caught = old.every(t => candidate[plan.tasks.indexOf(t)] && result.ran[plan.tasks.indexOf(t)] === '0');
const decision = falseAlert || gains <= 0 ? 'retire' : !lost && gains >= 5 &&
  yes(candidate) > yes(pass('tap')) && caught ? 'advance' : 'hold';
console.log(decision);
if (!calculating) assert.equal(result.decision, decision);
