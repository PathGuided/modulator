import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openPiFileTools } from '../../../src/harness/pi-model.mjs';
import { sample } from './probe.mjs';

const create = await openPiFileTools();

export async function workspace(run, { modules = 0, fixture } = {}) {
  // The observation probes inherit the caller's environment. They must see the fixture too.
  for (const key of ['GIT_DIR', 'GIT_COMMON_DIR', 'GIT_WORK_TREE', 'GIT_INDEX_FILE', 'GIT_OBJECT_DIRECTORY']) {
    if (Object.hasOwn(process.env, key)) throw new Error(`Unset ${key} before running the replay`);
  }
  const root = mkdtempSync(join(realpathSync(tmpdir()), 'mutation-'));
  const cwd = join(root, 'app');
  const fixtureEnv = { PATH: process.env.PATH, HOME: root, TMPDIR: root, GIT_CONFIG_NOSYSTEM: '1' };
  try {
    for (const dir of ['src', 'build', 'fixtures']) mkdirSync(join(cwd, dir), { recursive: true });
    const put = (path, text) => writeFileSync(join(cwd, path), text + '\n');
    put('.gitignore', 'build/');
    if (fixture === 'clock') {
      put('src/time.js', 'module.exports = { offset: 0 }');
      put('src/render.js', "module.exports = () => require('./time').offset");
    } else if (fixture === 'catalog') {
      put('src/books.js', 'module.exports = []');
      put('src/catalog.test.js', "require('./catalog')");
    } else {
      put('src/price.js', 'module.exports = 1');
      put('src/cart.js', "const price = require('./price'); module.exports = n => n * price");
      put('fixtures/next.js', 'module.exports = 2');
      put('fixtures/report.js', "require('node:fs').writeFileSync('timing.json', JSON.stringify({ count: 5 }))");
    }
    for (let i = 0; i < modules; i++) put('src/line-' + i + '.js', 'module.exports = ' + i);
    const git = (args, env = {}) => execFileSync('git', args, {
      cwd, encoding: 'utf8', env: { ...fixtureEnv, ...env },
    }).trim();
    git(['init', '--template=', '-q']);
    git(['config', 'user.name', 'Fixture']);
    git(['config', 'user.email', 'fixture@example.invalid']);
    git(['config', 'commit.gpgsign', 'false']);
    git(['add', '-A']);
    git(['commit', '-qm', 'Add the checkout and price fixtures']);
    const base = git(['rev-parse', 'HEAD']);
    const env = { GIT_INDEX_FILE: join(root, 'shadow-index') };
    function oracle() {
      git(['read-tree', 'HEAD'], env);
      git(['add', '-A'], env);
      return git(['write-tree'], env);
    }
    const tools = create(cwd);
    async function apply(action) {
      if (action.tool) {
        const { tool: name, ...args } = action;
        const tool = tools.find(t => t.declaration.name === name);
        const call = { id: 'fixture', name, arguments: { path: 'src/price.js', ...args } };
        const result = await tool.execute(call.id, tool.parse(call), new AbortController().signal);
        assert(!result.isError);
        return { tool: name, ok: true };
      }
      const command = action.command ?? action;
      const result = spawnSync('bash', ['--noprofile', '--norc', '-c', command], { cwd, env: fixtureEnv });
      assert.equal(result.status, action.fail ? 1 : 0, command + ': ' + result.stderr);
      return { tool: 'bash', ok: result.status === 0, command };
    }
    return await run({ cwd, base, apply, oracle });
  } finally {
    rmSync(root, { force: true, recursive: true });
  }
}

const first = list => list.indexOf(true) === -1 ? null : list.indexOf(true) + 1;
export function grade(turn, target) {
  if (turn === target) return 'pass';
  if (turn === null) return 'miss';
  return target === null || turn < target ? 'early' : 'late';
}

export function replay({ setup, steps, visible, authored, fixture }, order) {
  return workspace(async ({ cwd, base, apply, oracle }) => {
    if (setup) await apply(setup);
    const start = oracle();
    const versions = [];
    const baseline = {};
    const switched = Object.fromEntries(order.map(arm => [arm, null]));
    function observe(batch, turn) {
      for (const arm of order) {
        if (switched[arm] !== null) continue;
        const value = sample(arm, cwd, base, batch);
        assert.notEqual(value, null, arm + ' unavailable');
        if (!turn) baseline[arm] = value;
        else if (value !== baseline[arm]) switched[arm] = turn;
      }
    }
    observe([], 0);
    for (const [i, step] of steps.entries()) {
      const batch = [];
      for (const action of [step].flat()) batch.push(await apply(action));
      observe(batch, i + 1);
      versions.push(oracle() !== start);
    }
    const target = first(versions);
    assert.equal(target, visible);
    return { target, authored, switched };
  }, { fixture });
}
