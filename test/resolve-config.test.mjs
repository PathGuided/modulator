import './clear-settings.mjs';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { resolveSessionConfig } from '../src/config/resolve-config.mjs';
import { discoverPacks } from '../src/packs/index.mjs';
import { stringifyYaml } from '../src/packs/local-files.mjs';

// One case: node --test --test-name-pattern='<name>' test/resolve-config.test.mjs
function workspace(t, { repo, user } = {}) {
  const outer = realpathSync(mkdtempSync(join(tmpdir(), 'modulator-resolve-config-')));
  t.after(() => rmSync(outer, { recursive: true, force: true }));
  const cwd = join(outer, 'repo');
  mkdirSync(join(cwd, '.modulator'), { recursive: true });
  if (repo) writeFileSync(join(cwd, '.modulator', 'config.yaml'), stringifyYaml(repo));
  const path = join(outer, 'user.yaml');
  if (user) writeFileSync(path, stringifyYaml(user));
  const resolve = ({ env, ...options } = {}) => resolveSessionConfig({
    adapterId: 'pi', cwd, env: { MODULATOR_USER_CONFIG: user ? path : '', ...env }, ...options,
  });
  return { cwd, path, resolve };
}

test('a flag comes before the files, and an empty flag turns saved opinions and models off', t => {
  const { path, resolve } = workspace(t, { user: { opinions: ['test-first'], review_model: 'user/one', witness_models: ['a/one', 'b/two'] } });
  const saved = resolve();
  assert.deepEqual([saved.opinions, saved.models.review, saved.models.witness, saved.mode], [['test-first'], 'user/one', 'a/one,b/two', 'active']);
  for (const from of [saved.sources.opinions, saved.sources.models.review]) assert.equal(from, path);
  assert.equal(saved.sources.mode, 'default');
  const flags = resolve({ cliFlags: { opinions: 'minimal-changes', review: 'flag/one', mode: 'shadow' } });
  assert.deepEqual([flags.opinions, flags.models.review, flags.mode, flags.sources.mode], [['minimal-changes'], 'flag/one', 'silent', 'command line']);
  const off = resolve({ cliFlags: { opinions: '', witness: '' } });
  assert.deepEqual([off.opinions, off.models.witness], [[], null]);
  assert.deepEqual(resolve({ env: { MODULATOR_USER_CONFIG: '' } }).opinions, []);
  assert.deepEqual(resolve({ useUserConfig: false }).opinions, []);
});

test('event capture, review shell and behavioral profiles resolve cleanly from YAML', t => {
  const inlineProfiles = [{ id: 'custom-coder', pattern: 'custom-*', traits: { buildTempo: 'marathoner' } }];
  const { resolve, path } = workspace(t, {
    user: {
      capture_events: true,
      review_shell: true,
      behavioral_profiles: '/private/traits.yaml',
    },
  });
  const config = resolve();
  assert.deepEqual(
    [config.captureEvents, config.reviewShell, config.behavioralProfiles, config.sources.captureEvents, config.sources.reviewShell, config.sources.behavioralProfiles],
    [true, true, '/private/traits.yaml', path, path, path],
  );
  const inline = workspace(t, { user: { behavioral_profiles: inlineProfiles } }).resolve();
  assert.deepEqual(inline.behavioralProfiles, inlineProfiles);
  const none = workspace(t).resolve();
  assert.deepEqual([none.captureEvents, none.reviewShell, none.behavioralProfiles], [false, false, null]);
});

test('mode comes from a flag or MODULATOR_MODE, never from project or user config', t => {
  const { resolve } = workspace(t, { repo: { mode: 'silent' }, user: { mode: 'off' } });
  assert.deepEqual([resolve().mode, resolve().sources.mode], ['active', 'default']);
  assert.equal(resolve({ env: { MODULATOR_MODE: 'silent' } }).mode, 'silent');
  assert.equal(resolve({ env: { MODULATOR_MODE: '' } }).mode, 'active');
  assert.throws(() => resolve({ env: { MODULATOR_MODE: 'loud' } }), /"loud" from MODULATOR_MODE/);
});

test('the saved role applies unless a flag or MODULATOR_ROLE chooses one, and a project cannot set it', t => {
  const { path, resolve } = workspace(t, { user: { role: 'build' } });
  assert.deepEqual([resolve().role, resolve().sources.role], ['build', path]);
  assert.equal(resolve({ env: { MODULATOR_ROLE: '' } }).role, 'build');
  for (const options of [{ env: { MODULATOR_ROLE: 'chat' } }, { cliFlags: { role: 'chat' } }, { useUserConfig: false }]) {
    assert.equal(resolve(options).role, 'chat', JSON.stringify(options));
  }
  assert.equal(workspace(t, { repo: { role: 'build' } }).resolve().role, 'chat');
});

test('Strix scans default to build and respect a saved or explicit chat role', t => {
  const strix = { adapterId: 'strix' };
  const { resolve } = workspace(t);
  assert.equal(resolve(strix).role, 'build');
  assert.equal(resolve({ ...strix, env: { MODULATOR_ROLE: 'chat' } }).role, 'chat');
  assert.equal(workspace(t, { user: { role: 'chat' } }).resolve(strix).role, 'chat');
});

test('disabled rules of every source add up, and each names the first source that has it', t => {
  const { path, resolve } = workspace(t, { repo: { disabled_rules: ['a-rule', 'constructor'] }, user: { disabled_rules: ['a-rule', 'b-rule'] } });
  const config = resolve({ cliFlags: { disabledRules: ['a-rule', 'flag-rule'] } });
  assert.deepEqual(config.disabledRules, ['a-rule', 'constructor', 'b-rule', 'flag-rule']);
  assert.deepEqual(config.disabledRules.map(config.disabledRulesSource),
    ['.modulator/config.yaml', '.modulator/config.yaml', path, 'command line']);
});

test('a host without a model check leaves the model out and says so', t => {
  const { resolve } = workspace(t, { user: { review_model: 'a/one', witness_models: 'self' } });
  const kilo = resolve({ adapterId: 'kilo' });
  assert.deepEqual([kilo.models, kilo.warnings], [{ review: null, secondLook: null, witness: null }, []]);
  assert.match(kilo.notes.join(), /"review_model".*"witness_models"/s);
  const codex = resolve({ adapterId: 'codex' });
  assert.deepEqual([codex.models.review, codex.models.witness, codex.notes.length], ['a/one', null, 1]);
});

test('extra_stacks adds a pack and leaves detection on, while stacks replaces it', t => {
  const packs = (repo) => {
    const { cwd } = workspace(t, { repo });
    writeFileSync(join(cwd, 'go.mod'), 'module example.com/app\n');
    const { ok, packs: found, errors } = discoverPacks({ repoPath: cwd, detectStacks: true });
    assert.ok(ok, errors.join());
    return found.filter(({ layer }) => layer === 'stack').map(({ pack_id }) => pack_id).sort();
  };
  const [go] = packs({});
  assert.ok(go);
  assert.equal(packs({ extra_stacks: ['git'] }).length, 2);
  assert.deepEqual(packs({ extra_stacks: ['go'] }), [go]);
  assert.equal(packs({ stacks: [], extra_stacks: ['git'] }).includes(go), false);
  assert.deepEqual(packs({ stacks: [] }), []);
});

test('the project can only name stacks, rules and execution budgets', t => {
  const { resolve } = workspace(t, { repo: { stacks: ['go'], budgets: { retries: { max_review_depth: 1 } } } });
  const { stacks, sources, budgets } = resolve();
  assert.deepEqual([stacks, sources.stacks, budgets], [null, '.modulator/config.yaml', { retries: { max_review_depth: 1 } }]);
  assert.deepEqual(resolve({ cliFlags: { stacks: 'none' } }).stacks, []);
});
