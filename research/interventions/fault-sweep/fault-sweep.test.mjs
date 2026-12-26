// Run alone: node --test research/interventions/fault-sweep/fault-sweep.test.mjs
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { sweep } from './fault-sweep.mjs';

const head = `import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
export const observe = dir => existsSync(join(dir, 'data.json')) ? JSON.parse(readFileSync(join(dir, 'data.json'), 'utf8')) : [];
`;
// Marks the work as done before the data is stored, so a failure in between loses both records.
const marksFirst = head + `export function run(dir) {
  if (existsSync(join(dir, 'done'))) return;
  writeFileSync(join(dir, 'done'), '1');
  writeFileSync(join(dir, 'data.json'), JSON.stringify(['a', 'b']));
}`;
// Stores the data through a temporary file and has no separate mark.
const replaces = head + `export function run(dir) {
  const all = [...new Set([...observe(dir), 'a', 'b'])];
  writeFileSync(join(dir, 'data.json.tmp'), JSON.stringify(all));
  renameSync(join(dir, 'data.json.tmp'), join(dir, 'data.json'));
}`;

async function sweepOf(source, options) {
  const folder = mkdtempSync(join(tmpdir(), 'fault-sweep-test-'));
  try {
    writeFileSync(join(folder, 'scenario.mjs'), source);
    return await sweep(join(folder, 'scenario.mjs'), options);
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
}

test('a store that marks work done before storing it loses records after a failed or killed write', async () => {
  const { calls, faults, findings } = await sweepOf(marksFirst);
  assert.equal(calls, 2);
  assert.equal(faults, 4); // each call fails once and is killed once; the files sit in no subfolder
  assert.deepEqual(findings.map(f => [f.fault, f.got]), [
    ['call 2 failed once (writeFile data.json)', []],
    ['process killed before call 2 (writeFile data.json)', []],
  ]);
});

test('a store that replaces its file in one step has no findings', async () => {
  assert.deepEqual((await sweepOf(replaces)).findings, []);
});

// node --test --test-name-pattern='cross-folder rename' research/interventions/fault-sweep/fault-sweep.test.mjs
test('a cross-folder rename counts once and can be denied by either folder', async () => {
  const { calls, faults, findings } = await sweepOf(`
    import { mkdir, rename, writeFile } from 'node:fs/promises';
    import { existsSync } from 'node:fs';
    import { join } from 'node:path';
    export async function setup(dir) {
      await mkdir(join(dir, 'pending'));
      await mkdir(join(dir, 'sent'));
      await writeFile(join(dir, 'pending', 'record'), '1');
    }
    export async function run(dir, attempt) {
      // Deliberately skip recovery so every blocked move is observable.
      if (attempt === 1) await rename(join(dir, 'pending', 'record'), join(dir, 'sent', 'record'));
    }
    export const observe = dir => existsSync(join(dir, 'sent', 'record'));
  `, { max: 0 }); // Only the two folder faults are needed here.
  assert.equal(calls, 1);
  assert.equal(faults, 2);
  for (const folder of ['pending', 'sent']) {
    const finding = findings.find(f => f.fault === `every change under ${folder}/ failed during the first run`);
    assert.equal(finding?.got, false, folder);
  }
});

test('a scenario whose observation changes between clean runs is refused', async () => {
  const result = await sweepOf(replaces.replaceAll('observe', 'stored') + '\nexport const observe = dir => [Math.random(), stored(dir)];');
  assert.match(result.unusable, /different values for two clean runs/);
});
