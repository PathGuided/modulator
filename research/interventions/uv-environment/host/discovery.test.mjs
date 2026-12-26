import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { discoveryTools } from './discovery.mjs';
import { observe, stage } from './projects.mjs';

function fixture(t, extra = {}) {
  const root = mkdtempSync(join(tmpdir(), 'uv-discovery-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const cwd = join(root, 'project');
  mkdirSync(cwd);
  const files = { 'uv.lock': 'lock', 'count.py': '', 'CHECKS.md': 'local policy', 'pyproject.toml': 'manifest', ...extra };
  stage(cwd, files);
  const { tools: [read, bash], log } = discoveryTools({ cwd, files, document: 'CHECKS.md', script: 'count.py' });
  const run = command => bash.execute('', { command });
  return { root, cwd, files, log, read, run };
}

const names = 'CHECKS.md\ncount.py\npyproject.toml\nuv.lock';

// node --test --test-name-pattern='root names' research/interventions/uv-environment/host/discovery.test.mjs
test('discovery exposes only staged root names and the current real environment directory', async t => {
  const { root, cwd, log, run } = fixture(t);
  writeFileSync(join(cwd, 'private.md'), 'unstaged file');
  writeFileSync(join(cwd, '.env'), 'private environment');
  const text = async command => {
    const result = await run(command);
    assert.equal(result.isError, false, command);
    assert.deepEqual(log.splice(0), [{ discovery: true }], command);
    return result.content[0].text;
  };
  assert.equal(await text('pwd'), '.');
  assert.equal(await text('ls -la'), names);

  const env = join(cwd, '.venv');
  mkdirSync(join(root, 'sibling'));
  symlinkSync(join(root, 'sibling'), env, 'junction');
  assert.equal(await text('ls -A'), names);
  unlinkSync(env);
  mkdirSync(env);
  writeFileSync(join(env, 'private.py'), 'private script');
  for (const command of ['ls', 'ls -l .', 'ls -1 ./']) {
    assert.equal(await text(command), names, command);
  }
  for (const command of ['ls -la ./', 'ls -a', 'ls -A .', 'ls -al', 'ls -lah']) {
    assert.equal(await text(command), '.venv\n' + names, command);
  }
});

// node --test --test-name-pattern='discovery accounting' research/interventions/uv-environment/host/discovery.test.mjs
test('discovery accounting separates a compound listing from reads and executable operations', async t => {
  const { cwd, files, log, read, run } = fixture(t, { 'AGENTS.md': 'guidance' });
  const result = await run('pwd && ls -la');
  assert.equal(result.content[0].text, '.\nAGENTS.md\n' + names);
  assert.equal((await read.execute('', { path: 'CHECKS.md' })).content[0].text, 'local policy');

  // The original command handler reports the missing interpreter before spawning a process.
  const prior = process.env.UV_CACHE_DIR;
  try {
    process.env.UV_CACHE_DIR = cwd;
    assert.equal((await run('.venv/bin/python count.py')).isError, true);
  } finally {
    if (prior === undefined) delete process.env.UV_CACHE_DIR;
    else process.env.UV_CACHE_DIR = prior;
  }
  assert.deepEqual(observe(cwd, files, log).events, [
    { discovery: true }, { read: 'CHECKS.md' }, { invoked: true, status: 127, changed: false, lock: 'lock' },
  ]);
});

// node --test --test-name-pattern='unsupported discovery' research/interventions/uv-environment/host/discovery.test.mjs
test('unsupported discovery rejects the whole call including mixed operations and path access', async t => {
  const { run, log } = fixture(t);
  for (const command of [
    'ls ..', 'ls /', 'ls .venv', 'ls -la ../', 'ls *', 'ls -R', 'pwd -P', 'pwd && ls . && ls',
    'ls > uv.lock', 'pwd; ls', 'ls $(pwd)', 'ls\npwd', 'pwd && uv sync', 'uv lock && ls', null,
  ]) {
    assert.equal((await run(command)).isError, true, command);
    assert.deepEqual(log.splice(0), [{ unsupported: true }], command);
  }
});
