import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import * as pluginModule from '../src/adapters/kilo/plugin.mjs';

function project(t, env) {
  const root = mkdtempSync(join(tmpdir(), 'kilo-adapter-'));
  const directory = join(root, 'repo');
  mkdirSync(directory);
  writeFileSync(join(directory, 'a.txt'), 'ok\n');
  execFileSync('git', ['init', '-q'], { cwd: directory });
  const saved = Object.entries(process.env).filter(([name]) => /MODULATOR_/i.test(name));
  for (const [name] of saved) delete process.env[name];
  Object.assign(process.env, { MODULATOR_USER_CONFIG: '', KILO_MODULATOR_STATE_DIR: join(root, 'state') }, env);
  t.after(() => {
    for (const name of Object.keys(process.env)) if (/MODULATOR_/i.test(name)) delete process.env[name];
    Object.assign(process.env, Object.fromEntries(saved));
    rmSync(root, { recursive: true, force: true });
  });
  const stderr = t.mock.method(process.stderr, 'write', () => true);
  return { directory, warnings: () => stderr.mock.calls.map(({ arguments: [text] }) => text).join('') };
}

const searchDisk = (hooks) => hooks['tool.execute.before']({ sessionID: 's', callID: 'c', tool: 'glob' }, { args: { pattern: '*', path: '/' } });

// Kilo calls every exported function as a plugin, so a second function would run the rules twice.
test('the plugin file exports one function', () => {
  assert.equal(new Set(Object.values(pluginModule)).size, 1);
});

test('the plugin refuses a whole-disk search and reads its own variables, not those of OpenCode', async (t) => {
  const { directory, warnings } = project(t, { OPENCODE_MODULATOR_MODE: 'off', MODULATOR_ROLE: 'build' });
  await assert.rejects(searchDisk(await pluginModule.default({ directory })), /Scope this lookup/);
  assert.match(warnings(), /explain --adapter kilo/);

  process.env.KILO_MODULATOR_MODE = 'off';
  assert.deepEqual(await pluginModule.default({ directory }), {});
});

test('a named stack with a finish check stops the session and names the variable that corrects it', async (t) => {
  const { directory, warnings } = project(t, { MODULATOR_STACK: 'typescript-node', MODULATOR_ROLE: 'build' });
  const hooks = await pluginModule.default({ directory });
  await assert.rejects(hooks['chat.message']({ sessionID: 's' }, { message: { id: 'm' }, parts: [] }), /activation failed closed/);
  const [, name, rules] = /^\s+(\w+)=(\S*ts-typecheck-before-finish\S*)$/m.exec(warnings());
  assert.equal(name, 'KILO_MODULATOR_DISABLE_RULES');

  process.env[name] = rules;
  await assert.rejects(searchDisk(await pluginModule.default({ directory })), /Scope this lookup/);
});
