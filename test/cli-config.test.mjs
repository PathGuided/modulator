import './clear-settings.mjs';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { cmdConfig } from '../src/cli/config.mjs';

// One case: node --test --test-name-pattern='<name>' test/cli-config.test.mjs
function workspace(t, { user, project } = {}) {
  const outer = realpathSync(mkdtempSync(join(tmpdir(), 'modulator-config-')));
  t.after(() => rmSync(outer, { recursive: true, force: true }));
  const repo = join(outer, 'repo');
  mkdirSync(repo);
  execFileSync('git', ['init', '-q', repo]);
  const path = join(outer, 'config', 'mine.json');
  const write = (file, value) => {
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, typeof value === 'string' ? value : JSON.stringify(value));
  };
  if (user !== undefined) write(path, user);
  if (project !== undefined) write(join(repo, '.modulator', 'config.json'), project);
  const run = (args, { flags = {}, env = {} } = {}) => {
    let stdout = '';
    const code = cmdConfig(args, { repo, json: true, ...flags }, { stdout: (text) => { stdout += text; }, stderr() {} }, { HOME: outer, MODULATOR_USER_CONFIG: path, ...env });
    return { code, ...(stdout && JSON.parse(stdout)) };
  };
  return { outer, repo, path, write, run, read: () => JSON.parse(readFileSync(path, 'utf8')) };
}

test('set creates the file, keeps other settings and saves the previous version', (t) => {
  const { run, read, path } = workspace(t);
  assert.equal(run(['set', 'opinions', 'functional-js, minimal-changes']).status, 'created');
  assert.equal(run(['set', 'witness_models', 'self:low']).status, 'updated');
  assert.equal(run(['set', 'disabled_rules', 'batch-calls,fisheye-read']).status, 'updated');
  const all = { opinions: ['functional-js', 'minimal-changes'], witness_models: ['self:low'], disabled_rules: ['batch-calls', 'fisheye-read'] };
  assert.deepEqual(read(), all);
  assert.equal(run(['set', 'witness_models', 'self:low']).status, 'unchanged');

  const own = `\uFEFF${JSON.stringify({ ...all, mine: 1 })}`;
  writeFileSync(path, own);
  const removed = run(['unset', 'opinions']);
  assert.deepEqual(read(), { witness_models: all.witness_models, disabled_rules: all.disabled_rules, mine: 1 });
  assert.equal(readFileSync(removed.backup_path, 'utf8'), own);
  run(['unset', 'mine']);
  assert.equal(Object.hasOwn(read(), 'mine'), false, 'a setting that is not known can be removed');
  assert.equal(run(['unset', 'mode']).status, 'unchanged');
});

test('set refuses what a session would leave out, suggests a name and writes nothing', (t) => {
  const { run, path } = workspace(t);
  for (const [key, value, reason] of [
    ['opinions', 'functonal-js', /opinion packs are .*Did you mean functional-js\?/],
    ['opinions', 'test-first,nope', /opinion packs are/],
    ['opinions', '', /config unset opinions/],
    ['review_model', 'opus', /provider\/model/],
    ['witness_models', 'a/b,c/d,e/f', /one or two/],
    ['mode', 'loud', /active, silent or off/],
    ['disabled_rules', 'spend-ceiling', /reserved safety/],
    ['disabled_rules', 'batch-call', /Did you mean batch-calls\?/],
    ['disabled_rules', 'fisheye-reed', /Did you mean fisheye-read\?/],
    ['reviewmodel', 'a/b', /Did you mean review_model\?/],
    ['constructor', 'a', /Unknown setting/],
  ]) assert.throws(() => run(['set', key, value]), reason, `${key} ${value}`);
  assert.throws(() => run(['unset', 'opinion']), /Did you mean opinions\?/);
  assert.equal(existsSync(path), false);
});

test('a rule of the team pack is known, and --force saves a rule of another project', (t) => {
  const { repo, run, write, read } = workspace(t);
  write(join(repo, '.modulator', 'pack.json'), { rules: [{ id: 'team-rule' }] });
  run(['set', 'disabled_rules', 'team-rule']);
  assert.throws(() => run(['set', 'disabled_rules', 'other-team-rule-name']), /--force/);
  run(['set', 'disabled_rules', 'other-team-rule-name'], { flags: { force: true } });
  assert.deepEqual(read(), { disabled_rules: ['other-team-rule-name'] });
  assert.throws(() => run(['set', 'disabled_rules', 'spend-ceiling'], { flags: { force: true } }), /reserved safety/);
});

test('a file inside the project is refused, but not because the home folder is the current folder', (t) => {
  const { outer, repo, run } = workspace(t);
  const inside = join(repo, 'mine.json');
  assert.throws(() => run(['set', 'mode', 'silent'], { env: { MODULATOR_USER_CONFIG: inside } }), /inside the project/);
  assert.throws(() => run(['init'], { env: { MODULATOR_USER_CONFIG: inside } }), /inside the project/);
  assert.equal(existsSync(inside), false);
  assert.throws(() => run(['set', 'mode', 'silent'], { env: { MODULATOR_USER_CONFIG: '' } }), /turns the user config off/);
  assert.equal(run(['set', 'mode', 'silent'], { flags: { repo: outer } }).status, 'created');
});

test('show names the source of each setting, and validate reports problems of both files', (t) => {
  const { path, repo, run, write } = workspace(t, {
    user: { mode: 'silent', opinions: ['test-first'], review_model: 'acme/one', disabled_rules: ['batch-calls', 'gone-rule-of-old'] },
    project: { mode: 'active', stacks: ['go'], disabled_rules: ['edit-mismatch'] },
  });
  const { settings } = run(['show']);
  const project = '.modulator/config.json';
  assert.deepEqual(settings, {
    mode: { value: 'active', source: project },
    role: { value: 'chat', source: 'default' },
    preset: { value: 'default', source: 'default' },
    notices: { value: 'on', source: 'default' },
    capture_events: { value: 'off', source: 'default' },
    review_shell: { value: 'off', source: 'default' },
    model_profiles: { value: null, source: 'default' },
    behavioral_profiles: { value: null, source: 'default' },
    opinions: { value: ['test-first'], source: path },
    review_model: { value: 'acme/one', source: path },
    second_look_model: { value: null },
    witness_models: { value: [] },
    spec_verifier: { value: null, source: 'default' },
    spec_verifier_model: { value: null, source: 'default' },
    disabled_rules: { value: ['edit-mismatch', 'batch-calls', 'gone-rule-of-old'], source: { 'edit-mismatch': project, 'batch-calls': path, 'gone-rule-of-old': path } },
    stacks: { value: ['go'], source: project },
  });
  assert.match(run(['show'], { flags: { adapter: 'cursor' } }).notes.join(), /"review_model"/);

  const valid = run(['validate']);
  assert.deepEqual([valid.code, valid.problems, valid.notes.length], [0, [], 1]);
  write(path, { opinions: ['nope'], extra: 1 });
  write(join(repo, project), { mode: 'loud' });
  const bad = run(['validate']);
  assert.equal(bad.code, 1);
  for (const problem of [/"opinions"/, /"extra"/, /mode/]) assert.ok(bad.problems.some((text) => problem.test(text)), String(problem));
});

test('set saves event capture, profiles, preset and spec verifier, and refuses values a session would ignore', (t) => {
  const { run, read } = workspace(t);
  run(['set', 'capture_events', 'on']);
  run(['set', 'review_shell', 'on']);
  run(['set', 'preset', 'quiet']);
  run(['set', 'spec_verifier', 'intake']);
  run(['set', 'spec_verifier_model', 'self:low']);
  run(['set', 'behavioral_profiles', '/private/traits.json']);
  run(['set', 'model_profiles', '{"file": "/private/profiles.json", "context": "exact"}']);
  assert.deepEqual(read(), {
    capture_events: 'on',
    review_shell: 'on',
    preset: 'quiet',
    spec_verifier: 'intake',
    spec_verifier_model: 'self:low',
    behavioral_profiles: '/private/traits.json',
    model_profiles: { file: '/private/profiles.json', context: 'exact' },
  });
  for (const [key, value] of [
    ['capture_events', '1'],
    ['review_shell', 'true'],
    ['preset', 'loud'],
    ['spec_verifier', 'bogus'],
    ['spec_verifier_model', 'bad-model'],
    ['behavioral_profiles', 'traits.json'],
    ['model_profiles', '/private/profiles.json'],
    ['model_profiles', '{"file": "profiles.json", "context": "exact"}'],
  ]) {
    assert.throws(() => run(['set', key, value]), new RegExp(key));
  }
});

test('init writes settings that load without a warning and leaves an existing file alone', (t) => {
  const { run, read } = workspace(t);
  assert.equal(run(['init']).status, 'created');
  assert.deepEqual(run(['validate']).problems, []);
  run(['set', 'mode', 'silent']);
  assert.equal(run(['init']).status, 'unchanged');
  assert.equal(read().mode, 'silent');
});

test('show uses checkout config and includes extra stacks for checkout-root adapters', (t) => {
  const { repo, run, write } = workspace(t, {
    project: { mode: 'off', stacks: ['go'], extra_stacks: ['rust'], disabled_rules: ['batch-calls'] },
  });
  const nested = join(repo, 'nested');
  write(join(nested, 'tsconfig.json'), {});
  const project = '.modulator/config.json';
  const { settings } = run(['show'], { flags: { repo: nested, adapter: 'codex' } });
  assert.deepEqual(settings.mode, { value: 'off', source: project });
  assert.deepEqual(settings.disabled_rules.value, ['batch-calls']);
  assert.deepEqual(settings.stacks, { value: ['go', 'rust'], source: project });

  const { settings: pi } = run(['show'], { flags: { repo: nested, adapter: 'pi' } });
  assert.equal(pi.mode.value, 'active');
  assert.deepEqual(pi.stacks, { value: ['typescript-node'], source: 'automatic detection' });
});
