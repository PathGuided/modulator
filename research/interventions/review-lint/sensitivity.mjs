// Post-registration exclusion. Keep the registered grades and every bill.
// Exclude the ambiguous RET504 location from all arms in this table only.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { temporary } from '../stream-buffer/matrix.mjs';
import { prepare } from './host.mjs';
import { panel } from './panel.mjs';
import plan from './trials/panel/plan.json' with { type: 'json' };
import results from './trials/panel/result.json' with { type: 'json' };
const keep = [];
for (const [i, task] of plan.tasks.entries()) {
  const spec = panel[task];
  await temporary(async root => {
    const cwd = prepare(root, spec);
    const { status, stdout } = spawnSync('ruff', ['check', '--no-fix', '--no-fix-only', '--output-format', 'json', '.'],
      { cwd, encoding: 'utf8' });
    assert.equal(status, Number(Boolean(spec.fault)));
    const entries = JSON.parse(stdout);
    assert.deepEqual(entries.map(e => e.code), spec.fault ? [spec.fault] : []);
    if (spec.fault) {
      assert(entries[0].filename.endsWith('/' + spec.path));
      if (entries[0].location.row !== spec.line) {
        assert.equal(task, 'fallback');
        assert.equal(entries[0].location.row, 3);
        return;
      }
    }
    keep.push(i);
  });
}
assert.equal(keep.length, 7);
for (const r of results.scores) {
  const marks = keep.map(i => r.marks[i]).join('');
  const right = keep.filter(i => r.verdict[i] === (panel[plan.tasks[i]].fault ? 'needs-fix' : 'pass')).length;
  const total = key => keep.reduce((n, i) => n + Number(r[key][i]), 0);
  console.log(r.model, r.arm, marks, { right, changed: total('changed'), reported: total('reported'),
    declines: total('declined'), calls: total('turns'), usd: total('costs') });
}
