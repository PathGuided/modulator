// Offline acceptance checks for the external CLI. Run explicitly with CASEWORK_BIN.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { build, catalogBuild } from '../interventions/batch-edits/build.mjs';
import { build as copy } from '../interventions/reference-edits/build.mjs';
import { histogram } from '../interventions/failure-groups/screen.mjs';
import * as pilot from '../interventions/failure-groups/pilot.mjs';
import * as fresh from '../interventions/failure-groups/replication.mjs';

const binary = process.env.CASEWORK_BIN || 'casework';
const dir = mkdtempSync(join(tmpdir(), 'casework-logs-'));
let runs = 0, groups = 0;
try {
  for (const fixtures of [pilot, fresh]) {
    for (const id of fixtures.taskIds) {
      const { records } = fixtures.fixture(id);
      const input = records.map(([lane, platform, check, code]) => ({ lane, platform, check, code }));
      writeFileSync(join(dir, 'log.json'), JSON.stringify(input));
      const grouped = JSON.parse(execFileSync(binary, ['--json', 'group', 'log.json', '--full'], { cwd: dir }));
      assert.equal(grouped.omitted, 0);
      assert.equal(grouped.total, input.length);
      assert.deepEqual(grouped.groups.map(({ row, count }) => [row.lane, row.platform, row.check, row.code, count]),
        histogram(records), id);
      runs += grouped.total;
      groups += grouped.unique;
    }
  }
} finally {
  rmSync(dir, { recursive: true, force: true });
}

const actions = (...replies) => async () => ({ text: JSON.stringify(replies.shift()) });
const apply = { apply: true };
const mirrors = { task: 'package-mirrors', arm: 'tool' };
const partial = { field: 'mirror', value: 'fast',
  select: [{ where: { network: ['internal'] }, except: { os: ['windows'] } }] };
const corrected = { ...partial, select: [...partial.select, { where: { ring: ['pilot'] } }] };
assert.equal((await build(mirrors, actions(partial, apply))).mark, 'F');
assert.equal((await build(mirrors, actions(partial, corrected, apply))).mark, 'P');
assert.equal((await build({ ...mirrors, arm: 'control' }, actions(corrected, apply, apply))).mark, 'I');

const plan = { field: 'format', value: 'iso', select: [{ where: { format: ['short', 'long'] } }] };
const calendars = { task: 'calendar-format', arm: 'tool' };
assert.equal((await catalogBuild(calendars, actions(plan, { read: true }, apply, apply))).mark, 'I');
assert.equal((await catalogBuild(calendars, actions({ read: true }, plan, apply))).mark, 'P');
const transfer = { from: { row: 1, field: 'setting' } };
assert.equal((await copy({ task: 'theme', arm: 'tool' }, actions(transfer, apply))).mark, 'P');
assert.equal((await copy({ task: 'theme', arm: 'control' }, actions(transfer, apply, apply))).mark, 'I');
console.log({ logs: pilot.taskIds.length + fresh.taskIds.length, runs, groups, editSessions: 7 });
