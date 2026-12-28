import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import startPlugin, { ModulatorPlugin } from '@pathguided/modulator/adapters/kilo/plugin';

const KILO_FOLDER = new URL('../src/adapters/kilo/', import.meta.url);

function project(t, env) {
  const root = mkdtempSync(join(tmpdir(), 'kilo-adapter-'));
  const directory = join(root, 'repo');
  mkdirSync(directory);
  writeFileSync(join(directory, 'a.txt'), 'ok\n');
  execFileSync('git', ['init', '-q'], { cwd: directory });
  const saved = Object.entries(process.env).filter(([name]) => /MODULATOR_/i.test(name));
  for (const [name] of saved) delete process.env[name];
  Object.assign(process.env, { MODULATOR_USER_CONFIG: '', MODULATOR_STATE_DIR: join(root, 'state') }, env);
  t.after(() => {
    for (const name of Object.keys(process.env)) if (/MODULATOR_/i.test(name)) delete process.env[name];
    Object.assign(process.env, Object.fromEntries(saved));
    rmSync(root, { recursive: true, force: true });
  });
  const stderr = t.mock.method(process.stderr, 'write', () => true);
  return { directory, warnings: () => stderr.mock.calls.map(({ arguments: [text] }) => text).join('') };
}

const searchDisk = (hooks) => hooks['tool.execute.before']({ sessionID: 's', callID: 'c', tool: 'glob' }, { args: { pattern: '*', path: '/' } });

// `kilo plugin <folder>` reads this package file, and refuses a file plugin without an ID.
test('the folder is a Kilo plugin with one server part', async () => {
  const { exports } = JSON.parse(readFileSync(new URL('package.json', KILO_FOLDER), 'utf8'));
  const { default: plugin } = await import(new URL(exports['./server'].import, KILO_FOLDER));
  assert.equal(typeof startPlugin, 'function');
  assert.equal(ModulatorPlugin, startPlugin);
  assert.equal(plugin.server, startPlugin);
  assert.ok(plugin.id);
});

test('the plugin refuses a whole-disk search and takes its mode from the variable', async (t) => {
  const { directory, warnings } = project(t, { MODULATOR_ROLE: 'build' });
  await assert.rejects(searchDisk(await startPlugin({ directory })), /Scope this lookup/);
  assert.match(warnings(), /explain --adapter kilo/);

  process.env.MODULATOR_MODE = 'off';
  assert.deepEqual(await startPlugin({ directory }), {});
});

test('a named stack with a finish check that Kilo cannot run starts without that check and names it', async (t) => {
  const { directory, warnings } = project(t, { MODULATOR_ROLE: 'build' });
  mkdirSync(join(directory, '.modulator'));
  writeFileSync(join(directory, '.modulator', 'config.json'), JSON.stringify({ stacks: ['typescript-node'] }));
  const hooks = await startPlugin({ directory });
  await hooks['chat.message']({ sessionID: 's' }, { message: { id: 'm' }, parts: [] });
  assert.match(warnings(), /Kilo Code cannot run these rules.*ts-typecheck-before-finish/);
  await assert.rejects(searchDisk(hooks), /Scope this lookup/);
});
