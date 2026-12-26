// Explore whether a small suite chosen from known error signatures can
// safely approve a new plan generator after a repair.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { catalogBuild } from '../batch-edits/build.mjs';
import { fixture, taskIds } from '../batch-edits/catalog-fixtures.mjs';
import { assignments, score } from '../../trials/paired.mjs';

function planFor(task) {
  const router = fixture('router-peers').rows.find(r => r.id === 'rt-037');
  const keep = { channel: ['beta'], target: ['watch'] };
  const [field, value, ...select] = {
    'router-peers': ['mtu', '9000', { where: { site: [router.site], rack: [router.rack] }, except: { id: [router.id] } }],
    'banner-theme': ['theme', 'cobalt', { where: { market: ['ca'], language: ['fr'], product: ['trail'] } }],
    'session-policy': ['idleLimit', '15m', { where: { role: ['editor'], access: ['remote'] } }],
    'metrics-sink': ['sink', 'lake', { where: { family: ['cpu', 'disk', 'net', 'mem'] } }],
    'reader-buffer': ['buffer', '64KiB', { where: { input: ['file', 'pipe'] } }],
    'vendor-sync': ['cadence', 'hourly', { where: { vendor: ['maple', 'pine', 'oak'], status: ['active', 'testing'] } }],
    'calendar-format': ['format', 'iso', { where: { format: ['short', 'long'] } }],
    'image-resize': ['width', '640', { where: { app: ['shop'] }, except: { kind: ['icon'] } }, { where: { collection: ['featured'] } }],
    'bundle-source': ['source', 'cdn', { where: { region: ['east', 'west'] }, except: keep }, { where: { audience: ['public'] }, except: keep }],
    'notify-window': ['window', '5m', { where: { channel: ['push'], priority: ['high', 'urgent'] }, except: { account: ['guest'] } },
      { where: { topic: ['alerts'], channel: ['push', 'email'] }, except: { account: ['guest'] } }],
  }[task];
  return { field, value, select };
}

// Each mutation models a remaining defect in the generator. No modification
// is made to Casework or to the independently authored expected files.
const known = {
  'drop-exceptions': p => { for (const c of p.select) delete c.except; },
  'first-clause': p => { p.select.length = 1; },
  'first-choice': p => { for (const c of p.select) for (const a of Object.values(c.where)) a.length = 1; },
  'first-key': p => { for (const c of p.select) c.where = Object.fromEntries(Object.entries(c.where).slice(0, 1)); },
};
const unseen = {
  'lowercase-value': p => { p.value = p.value.toLowerCase(); },
  'self-filter': p => { for (const c of p.select) delete c.where[p.field]; },
  'two-choices': p => { for (const c of p.select) for (const a of Object.values(c.where)) if (a.length > 2) a.length = 2; },
  'one-exception-key': p => {
    for (const c of p.select) if (c.except) c.except = Object.fromEntries(Object.entries(c.except).slice(0, 1));
  },
};

async function probe(task, mutate) {
  const proposal = planFor(task);
  mutate(proposal);
  const actions = [proposal, { apply: true }];
  const result = await catalogBuild({ task, arm: 'control' }, async () => ({ text: JSON.stringify(actions.shift()) }));
  assert.ok(['P','F'].includes(result.mark), task);
  return result.mark === 'F';
}

async function failures(generators) {
  const result = {};
  for (const [name, mutate] of Object.entries(generators)) {
    result[name] = [];
    for (const task of taskIds) if (await probe(task, mutate)) result[name].push(task);
  }
  return result;
}

const plan = JSON.parse(readFileSync(new URL('trials/unmodeled/plan.json', import.meta.url)));
const { jobs, planHash } = assignments(plan);
const training = await failures(known);
const replay = [taskIds[0]];
let combined;
for (let mask = 1; mask < 2 ** taskIds.length; mask += 2) {
  const suite = taskIds.filter((_, i) => mask & (1 << i));
  if (combined && suite.length >= combined.length) continue;
  if (Object.values(training).every(set => suite.some(id => set.includes(id)))) combined = suite;
}
assert.ok(combined);
const checks = { replay, combined, full: taskIds };
const testing = await failures({ clean: () => {}, ...unseen });
assert.equal(testing.clean.length, 0);
for (const name of Object.keys(unseen)) assert.ok(testing[name].length, 'Undetectable defect ' + name);
const outcomes = jobs.map(job => {
  const rejected = checks[job.arm].some(id => testing[job.task].includes(id));
  return { ...job, mark: rejected === (job.task !== 'clean') ? 'P' : 'F', usd: 0 };
});
const card = score(plan, { planHash, date: new Date().toISOString().slice(0, 10), outcomes });
console.log(JSON.stringify({ card, training, combined, testing }, null, 2));
