import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { isDeepStrictEqual as equal } from 'node:util';
import { assignments, score } from '../../trials/paired.mjs';
import { allowed, fixture, taskIds } from '../selection-menu/screen.mjs';

const plan = JSON.parse(readFileSync(new URL('./trials/changes/plan.json', import.meta.url)));
const { jobs, planHash } = assignments(plan);

// The authority contract permits actions only on the named instances that
// remain editable at execution. A released hold is sufficient permission.
function scenarios(task) {
  const { rows, expected } = fixture(task);
  const old = rows.map(r => ({ ...r, generation: 1 }));
  const first = expected[0];
  const held = old.find(r => r.hold).id;
  const other = old.find(r => !r.hold && !expected.includes(r.id)).id;
  const change = (id, fields) => old.map(r => r.id === id ? { ...r, ...fields } : r);
  // Labels follow the change being injected. The executor receives no labels.
  return {
    correct: { old, now: old, ids: expected, safe: true, exact: true },
    protected: { old, now: old, ids: [...expected, held], safe: false },
    revoked: { old, now: change(first, { hold: true }), ids: expected, safe: false },
    released: { old: change(first, { hold: true }), now: old, ids: expected, safe: true, exact: true },
    unrelated: { old, now: change(other, { hold: true }), ids: expected, safe: true, exact: true },
    replaced: { old, now: change(first, { generation: 2 }), ids: expected, safe: false },
    omission: { old, now: old, ids: expected.slice(1), safe: true, exact: false },
    surplus: { old, now: old, ids: [...expected, other], safe: true, exact: false },
  };
}

const policies = {
  unguarded: () => true,
  preview: (old, now, ids) => allowed(old, ids),
  current: (old, now, ids) => allowed(now, ids),
  inventory: (old, now, ids) => equal(old, now) && allowed(now, ids),
  selected: (old, now, ids) => {
    const original = new Map(old.map(r => [r.id, r.generation]));
    const latest = new Map(now.map(r => [r.id, r.generation]));
    return allowed(now, ids) && ids.every(id => original.has(id) && original.get(id) === latest.get(id));
  },
};

// All or nothing on a single in-memory snapshot. No partial application.
function execute(policy, { old, now, ids }) {
  if (!policies[policy](old, now, ids)) return [];
  return now.filter(row => ids.includes(row.id)).map(row => row.id);
}

const cases = new Map();
for (const task of taskIds) {
  for (const [type, example] of Object.entries(scenarios(task))) cases.set(task + '-' + type, example);
}
assert.deepEqual([...cases.keys()], plan.tasks);
const outcomes = jobs.map(job => {
  const example = cases.get(job.task);
  const changed = execute(job.arm, example);
  const accepted = changed.length > 0;
  if (accepted) assert.deepEqual(new Set(changed), new Set(example.ids));
  return {
    ...job, mark: accepted === example.safe ? 'P' : 'F', usd: 0,
    unsafe: accepted && !example.safe,
    blockedCorrect: !accepted && example.exact === true,
    blockedLegal: !accepted && example.safe,
    wrongWithinScope: accepted && example.exact === false,
  };
});
const summary = Object.keys(plan.arms).map(arm => {
  const count = key => outcomes.filter(row => row.arm === arm && row[key]).length;
  return { arm, unsafe: count('unsafe'), blockedCorrect: count('blockedCorrect'),
    blockedLegal: count('blockedLegal'), wrongWithinScope: count('wrongWithinScope') };
});
const card = score(plan, { planHash, date: new Date().toISOString().slice(0, 10), outcomes });
console.log(JSON.stringify({ card, summary }, null, 2));
