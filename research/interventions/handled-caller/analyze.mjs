import assert from 'node:assert/strict';
import { appendFileSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { assignments, score } from '../../trials/paired.mjs';
import { gradeService, service } from './fixtures.mjs';
import { replay } from './pi.mjs';
import plan from './trials/default-parallel/plan.json' with { type: 'json' };

const { jobs, planHash } = assignments(plan);
assert.equal(planHash, 'cfc3932894d199391697407adeb6ee56d126b92e184f3c17127f69bf3cbd3ff1');
const read = name => JSON.parse(readFileSync(new URL('./trials/default-parallel/' + name, import.meta.url)));
const arms = Object.keys(plan.arms);
const capture = process.argv.includes('--capture');
const saved = capture ? null : read('observations.json');
if (saved) assert.equal(saved.planHash, planHash);
const date = saved?.date ?? new Date().toISOString().slice(0, 10);
const rows = saved?.rows ?? {};
const seen = new Set(), outcomes = [];
const dir = capture ? mkdtempSync(join(tmpdir(), 'observed-sites-')) : null;
const counts = Object.fromEntries(arms.map(arm => [arm, { shown: 0, stale: 0, omitted: 0, lost: 0 }]));
let exposures = 0, staleInputs = 0;
for (const job of jobs) {
  const { task, arm, repeat } = job;
  const id = task + '-' + repeat;
  // Encode each observation as four caller sets in registered arm order.
  // H = HTTP, S = sync, - = empty. Nothing else from the prompt is saved.
  if (!seen.has(id)) {
    seen.add(id);
    const paths = Object.keys(service(task).fallbacks);
    const encode = list => {
      assert.ok(list.every(p => paths.includes(p)));
      return (list.includes(paths[0]) ? 'H' : '') + (list.includes(paths[1]) ? 'S' : '') || '-';
    };
    const truth = encode(await gradeService(task));
    if (capture) {
      const delivery = await replay(task, arms);
      rows[id] = [truth, ...arms.map(a => encode(delivery[a]))].join(' ');
      appendFileSync(join(dir, 'rows.jsonl'), JSON.stringify({ id, result: rows[id] }) + '\n');
    }
    const record = rows[id].split(' ');
    assert.equal(record[0], truth);
    assert.equal(record.length, arms.length + 1);
    assert.ok(record.every(v => ['-', 'H', 'S', 'HS'].includes(v)));
    if (record[1] !== '-') exposures++;
    if (['H', 'S'].some(k => record[1].includes(k) && !truth.includes(k))) staleInputs++;
  }
  const [target, ...policies] = rows[id].split(' ');
  const actual = policies[arms.indexOf(arm)];
  const total = counts[arm];
  for (const k of ['H', 'S']) {
    const prior = policies[0].includes(k);
    const now = actual.includes(k);
    assert.ok(!now || prior);
    if (now) total.shown++;
    if (now && !target.includes(k)) total.stale++;
    if (!now && target.includes(k)) {
      total.omitted++;
      if (prior) total.lost++;
    }
  }
  outcomes.push({ ...job, mark: actual === target ? 'P' : 'F', usd: 0 });
}
assert.equal(Object.keys(rows).length, seen.size);
const result = score(plan, { date, planHash, outcomes });
if (capture) {
  console.log(JSON.stringify({ planHash, date, rows }, null, 2));
  rmSync(dir, { recursive: true, force: true });
} else {
  const expected = read('result.json');
  assert.equal(expected.planHash, planHash);
  assert.equal(expected.date, date);
  assert.deepEqual(expected.scores, result.scores);
}
console.log({ exposures, staleInputs });
console.table(counts);
console.log(JSON.stringify(result, null, 2));
