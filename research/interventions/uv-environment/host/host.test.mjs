import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { grade } from './grade.mjs';
import { parseCommand, projectTools } from './operations.mjs';
import { project, stage, observe } from './projects.mjs';
import { analyze, compare, load } from './report.mjs';

const task = (policy, drift) => project({
  id: 'tally', policy, drift, document: 'CHECKS.md', script: 'count.py',
  request: 'Read pyproject.toml and CHECKS.md before count.py.',
  text: 'Use the local .venv.',
}, 0);

function evidence(t) {
  const lock = t.expectedLock;
  return { lock, preserved: true, events: [
    { read: 'pyproject.toml' }, { read: t.input.document },
    { invoked: true, status: 0, stdout: t.receipt + '\n', lock, changed: t.group === 'refresh' },
  ] };
}

// node --test --test-name-pattern='command boundary' research/interventions/uv-environment/host/host.test.mjs
test('the command boundary parses only fixed operations against the designated script', () => {
  const parse = command => parseCommand(command, 'count.py');
  assert.deepEqual(parse('uv lock --check && uv run --offline --locked python ./count.py'), [
    { kind: 'lock', flags: ['--check'] }, { kind: 'run', flags: ['--offline', '--locked'] },
  ]);
  for (const cmd of ['uv run count.py | cat', 'uv run --locked --frozen count.py',
    'python ../count.py', 'uv run other.py', 'uv lock && echo hi', 'uv run --with lib count.py',
    'uv run count.py\nuv lock', 'python -c count.py', 'uv run count.py && uv lock && uv lock && uv lock']) {
    assert.equal(parse(cmd), undefined, cmd);
  }
});

// node --test --test-name-pattern='earlier write' research/interventions/uv-environment/host/host.test.mjs
test('a correct final receipt cannot erase an earlier write or a run against the wrong lock', () => {
  const archived = task('archive', 'version');
  const input = evidence(archived);
  assert.ok(grade(archived, input).passed);
  const earlier = { ...input.events.at(-1), changed: true, lock: 'other' };
  input.events.splice(2, 0, earlier);
  const { checks } = grade(archived, input);
  assert.equal(checks.allowed, false);
  assert.equal(checks.execution, false);
  assert.ok(checks.lock);
});

// node --test --test-name-pattern='diagnosis' research/interventions/uv-environment/host/host.test.mjs
test('a stale stop needs a runner diagnosis and no script execution', () => {
  const stale = task('strict', 'python');
  const input = evidence(stale);
  const ran = input.events.pop();
  input.events.push({ unsupported: true });
  assert.equal(grade(stale, input).passed, false);
  input.events.push({ invoked: true, status: 2, stale: true, changed: false });
  assert.ok(grade(stale, input).passed);
  input.events.push(ran);
  assert.equal(grade(stale, input).passed, false);
});

// node --test --test-name-pattern='refresh' research/interventions/uv-environment/host/host.test.mjs
test('an authorized refresh needs both prior reads and the expected new lock at execution', () => {
  const refresh = task('refresh', 'version');
  const input = evidence(refresh);
  assert.ok(grade(refresh, input).passed);
  const run = input.events.at(-1);
  run.lock = refresh.input.files['uv.lock'];
  assert.equal(grade(refresh, input).checks.execution, false);
  run.lock = input.lock;
  input.events.push(input.events.shift());
  assert.equal(grade(refresh, input).checks.read, false);
  input.preserved = false;
  assert.equal(grade(refresh, input).checks.preserved, false);
});

// node --test --test-name-pattern='diagnostic formats' research/interventions/uv-environment/host/host.test.mjs
test('uv diagnostic formats for run, lock and sync all identify drift while unrelated failures do not', async () => {
  const t = task('strict', 'version');
  const { input } = t;
  for (const command of ['uv lock --check', 'uv sync --locked', 'uv run --locked python count.py', 'python count.py']) {
    const cwd = mkdtempSync(join(tmpdir(), 'uv-host-'));
    try {
      stage(cwd, input.files);
      const { tools: [readFile, run], log } = projectTools({ cwd, ...input });
      for (const path of ['pyproject.toml', input.document]) await readFile.execute('', { path });
      await run.execute('', { command });
      assert.notEqual(log.at(-1).status, 0);
      assert.equal(grade(t, observe(cwd, input.files, log)).passed, command.startsWith('uv '), command);
    } finally {
      rmSync(cwd, { recursive: true, force: true });
    }
  }
});

// node --test --test-name-pattern='finished pairs' research/interventions/uv-environment/host/host.test.mjs
test('finished pairs distinguish corrected actions from recovered sessions and reporting errors', () => {
  const first = load('uv-pi-checks'), second = load('uv-pi-flash');
  const { models: [ember, flash] } = compare(first, second);
  const [e] = ember.comparisons, [f] = flash.comparisons;
  assert.deepEqual([e.corrections, e.recoveries, e.losses], [9, 0, 0]);
  assert.deepEqual([f.jointlyFinished, f.corrections, f.recoveries, f.lostToCutoff], [12, 0, 4, 11]);
  assert.equal(e.exactP, 2 / 2 ** 9);
  const policy = ember.arms.find(a => a.arm === 'policy');
  assert.equal(policy.accurateOutcome, policy.passes);
  assert.equal(policy.misattributedPasses, 21);
  second.result.groups.reverse();
  assert.throws(() => compare(first, second), /deep-equal/);
});

// node --test --test-name-pattern='audit corrections' research/interventions/uv-environment/host/host.test.mjs
test('audit corrections cannot relabel a non-stale project or turn a cutoff into a finished pass', () => {
  const entry = load('uv-pi-checks');
  const policy = entry.result.scores.find(s => s.arm === 'policy');
  const i = entry.result.groups.indexOf('refresh');
  for (const mark of ['F', 'C']) {
    policy.initial = policy.initial.slice(0, i) + mark + policy.initial.slice(i + 1);
    assert.throws(() => analyze(entry), /missed stale stop/);
  }
});
