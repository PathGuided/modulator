import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createSeededRng } from '../../../src/eval/stats.mjs';
import { assignments, score } from '../../trials/paired.mjs';
import { candidates, clean, detects } from './explain-fixture.mjs';

const read = file => JSON.parse(readFileSync(new URL('./trials/explain/'+file+'.json', import.meta.url)));
const plan = read('plan');
assert.deepEqual(plan.tasks, candidates);
const { jobs, planHash } = assignments(plan);

// Independently implement the call study's six-order designs.
function permutations(items) {
  if (!items.length) return [''];
  return [...items].flatMap(x => permutations(items.replace(x,'')).map(tail => x+tail));
}
const orders = permutations('012345');
const templates = { williams:'015243', spread:'021453' };
function suite(template, labels) {
  const rows = [...labels].map((_, shift) =>
    [...template].map(i => labels[(Number(i)+shift)%6]).join(''));
  assert.equal(new Set(rows).size, 6);
  return rows;
}
const designs = Object.entries(templates).map(([arm, template]) =>
  [arm, orders.map(labels => suite(template, labels))]);
const failures = new Map();
const details = [];
for (const name of candidates) {
  const misses = new Set(orders.filter(order => detects(name, [...order].map(Number))));
  assert.equal(misses.size === 0, clean.includes(name), name);
  failures.set(name, misses);
  if (clean.includes(name)) continue;
  let escape = 1;
  for (let i=0; i<6; i++) escape *= Math.max(0,720-misses.size-i)/(720-i);
  const rates = designs.map(([arm, suites]) =>
    [arm, suites.filter(rows => rows.some(row => misses.has(row))).length/720]);
  details.push({ name, revealing:misses.size, random:1-escape, ...Object.fromEntries(rates) });
}
const exact = Object.fromEntries(Object.keys(plan.arms).map(arm =>
  [arm, details.reduce((sum,d) => sum+d[arm],0)]));
const worst = Math.min(...details.map(d => d.spread-d.random));
const advance = exact.spread >= exact.random+1 && exact.spread > exact.williams && worst >= -0.15;

const rng = createSeededRng(plan.seed);
const pick = () => Math.floor(rng()*720);
const repeats = Array.from({length:plan.repeats}, () => {
  const index = pick();
  const random = new Set();
  while (random.size<6) random.add(orders[pick()]);
  return { random:[...random], ...Object.fromEntries(designs.map(([arm,suites]) => [arm,suites[index]])) };
});
const outcomes = jobs.map(job => {
  const found = repeats[job.repeat-1][job.arm].some(order => failures.get(job.task).has(order));
  return { ...job, usd:0, mark:found === clean.includes(job.task) ? 'F' : 'P' };
});
const card = score(plan, {planHash,date:new Date().toISOString().slice(0,10),outcomes});
const result = { ...card, decision:advance?'advance':'hold', exact, worst, details };
if (process.argv.includes('--check')) {
  const {finding, next, ...saved} = read('result');
  assert.deepEqual({...result, date:saved.date}, saved);
} else {
  console.log(JSON.stringify(result, null, 2));
}
