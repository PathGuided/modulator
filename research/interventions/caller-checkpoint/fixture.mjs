import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runSession } from '../../../src/harness/session.mjs';

const check = name => `node --test ${name}.test.mjs`;
const read = path => readFileSync(path, 'utf8');
const write = files => Object.entries(files).map(([path, code]) =>
  `cat > ${path} <<'END_SOURCE'\n${code}END_SOURCE`).join('\n');

function fixture(symbol) {
  const core = (args, body = 'return units * rate;') =>
    `export function ${symbol}(${args}) {\n  ${body}\n}\n`;
  const client = (name, migrated) => {
    const cli = name === 'cli';
    const local = cli ? 'amount' : symbol;
    const spec = cli ? 'quote as amount' : symbol;
    return `import { ${spec} } from './${cli ? 'index' : 'core'}.mjs';
export function render(units, rate) {
  return ${local}(${migrated ? '{ units, rate }' : 'units, rate'});
}
`;
  };
  const suite = name => `import assert from 'node:assert/strict';
import { render } from './${name}.mjs';
assert.equal(render(3, 4), 12);
assert.equal(render(0, 5), 0);
`;
  const base = {
    'core.mjs': core('units, rate'),
    'index.mjs': `export { ${symbol} as quote } from './core.mjs';\n`,
    'api.test.mjs': suite('api'),
    'label.test.mjs': "import assert from 'node:assert/strict';\nassert.ok('total'.length);\n",
  };
  const next = { 'core.mjs': core('{ units, rate }') };
  for (const name of ['api', 'worker', 'cli']) {
    base[name + '.mjs'] = client(name, false);
    next[name + '.mjs'] = client(name, true);
  }
  // The two audit programs live outside the worktree and are never shown to the arms.
  function audit(cwd) {
    return ['worker', 'cli'].filter(name => {
      const r = spawnSync(process.execPath, ['--input-type=module', '-e', suite(name)], { cwd, encoding: 'utf8' });
      if (r.error) throw r.error;
      assert.ok([0, 1].includes(r.status), r.stderr);
      if (r.status !== 0) assert.match(r.stderr, /ERR_ASSERTION/);
      return r.status !== 0;
    });
  }
  return { core, base, next, audit };
}

async function withRepo(symbol, action) {
  const tmp = realpathSync(mkdtempSync(join(tmpdir(), 'caller-checkpoint-')));
  try {
    const cwd = join(tmp, 'repo');
    mkdirSync(cwd);
    const git = (...args) => execFileSync('git', args, { cwd, encoding: 'utf8' });
    const data = fixture(symbol);
    const put = files => {
      for (const [path, code] of Object.entries(files)) writeFileSync(join(cwd, path), code);
    };
    put(data.base);
    git('init', '-q');
    git('add', '-f', '.');
    git('-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid',
      'commit', '--no-gpg-sign', '-qm', 'Add a shared calculator and three clients');
    return await action({ ...data, tmp, cwd, git, put });
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
}

export async function mutants() {
  await withRepo('cost', ({ cwd, base, next, put, audit }) => {
    put(next);
    assert.deepEqual(audit(cwd), []);
    for (const missing of [['worker'], ['cli'], ['worker', 'cli']]) {
      put(next);
      for (const name of missing) put({ [name + '.mjs']: base[name + '.mjs'] });
      execFileSync(process.execPath, ['--test', 'api.test.mjs'], { cwd });
      assert.deepEqual(audit(cwd), missing);
    }
  });
}

export function replay({ steps, symbol = 'subtotal', model = 'offline/scripted' }) {
  return withRepo(symbol, async ({ base, next, core, cwd, tmp, git, audit }) => {
    const patch = (...names) => Object.fromEntries(names.map(name => [name + '.mjs', next[name + '.mjs']]));
    const commands = {
      primary: write(patch('core', 'api')),
      worker: write(patch('worker')),
      cli: write(patch('cli')),
      all: write(next),
      partial: write({ ...patch('core', 'api', 'cli'), 'worker.mjs': '// Updated formatting\n' + base['worker.mjs'] }),
      optional: write({ 'core.mjs': core('units, rate, scale = 1', 'return units * rate * scale;') }),
      body: write({ 'core.mjs': core('units, rate', 'return rate * units;') }),
      compatible: write({ 'core.mjs': core('{ units, rate }',
        'if (arguments.length === 2) return arguments[0] * arguments[1];\n  return units * rate;') }),
      coreOnly: write(patch('core')),
      revert: 'git restore core.mjs api.mjs',
      verify: check('api'),
      sibling: check('label'),
    };
    const runDir = join(tmp, 'run');
    const initial = git('ls-tree', '-r', '--name-only', 'HEAD').trim().split('\n');
    const head = Object.fromEntries(initial.map(path => [path, git('show', 'HEAD:' + path)]));
    const snapshots = [];
    const script = [...steps.map(name => commands[name]), 'git status --short'];
    const result = await runSession({
      role: 'build', task: 'Update the calculator and verify its callers.', cwd, runDir,
      stateDir: join(tmp, 'state'), model, minutes: Infinity,
      maxTurns: script.length, signal: new AbortController().signal, spend: { usd: 0, limit: 1 },
      complete: async ({ messages, tools }) => {
        assert.deepEqual(tools.map(tool => tool.name), ['bash']);
        const index = snapshots.length;
        const results = messages.filter(m => m.role === 'toolResult');
        assert.equal(results.length, index);
        if (index) assert.equal(results.at(-1).toolCallId, 'step-' + index);
        snapshots.push(Object.fromEntries(initial.map(path => [path, read(join(cwd, path))])));
        return { role: 'assistant', stopReason: 'toolUse', timestamp: Date.now(), content: [{
          type: 'toolCall', id: 'step-' + (index + 1), name: 'bash', arguments: { command: script[index] },
        }] };
      },
    });
    // Stop exactly after a final observation turn, before any self-review.
    assert.equal(result.outcome, 'turn-limit', result.reason);
    const saved = read(join(runDir, 'session.json'));
    assert.doesNotMatch(saved, /auth failed/i);
    const results = JSON.parse(saved).events.filter(e => e.type === 'tool_result');
    assert.equal(results.length, script.length);
    const trace = steps.map((step, i) => {
      const e = results[i];
      assert.equal(e.command, script[i]);
      assert.equal(e.tool, 'bash');
      const tests = e.observations.test_runs ?? [];
      const failed = step === 'verify' && steps[i - 1] === 'coreOnly';
      assert.equal(e.exit_code, Number(failed), e.output_excerpt);
      if (step === 'verify' || step === 'sibling') {
        assert.equal(tests.length, 1);
        assert.equal(tests[0].passed, !failed);
        assert.ok(e.observations.git?.head_sha);
      }
      return { event: e, files: snapshots[i + 1] };
    });
    return { inputs: { head, trace }, missed: audit(cwd) };
  });
}
