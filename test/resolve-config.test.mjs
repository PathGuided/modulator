import './clear-settings.mjs';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { resolveSessionConfig } from '../src/config/resolve-config.mjs';
import { discoverPacks } from '../src/packs/index.mjs';

// One case: node --test --test-name-pattern='<name>' test/resolve-config.test.mjs
function workspace(t, { repo, user } = {}) {
  const outer = realpathSync(mkdtempSync(join(tmpdir(), 'modulator-resolve-config-')));
  t.after(() => rmSync(outer, { recursive: true, force: true }));
  const cwd = join(outer, 'repo');
  mkdirSync(join(cwd, '.modulator'), { recursive: true });
  if (repo) writeFileSync(join(cwd, '.modulator', 'config.json'), JSON.stringify(repo));
  const path = join(outer, 'user.json');
  if (user) writeFileSync(path, JSON.stringify(user));
  const resolve = ({ env, ...options } = {}) => resolveSessionConfig({
    adapterId: 'pi', cwd, env: { MODULATOR_USER_CONFIG: user ? path : '', ...env }, ...options,
  });
  return { cwd, path, resolve };
}

test('a flag comes before the host variable, then the shared one, then the files', t => {
  const { path, resolve } = workspace(t, { user: { opinions: ['test-first'], review_model: 'user/one', mode: 'silent' } });
  const levels = [
    [{}, path, ['test-first'], 'user/one', 'silent'],
    [{ MODULATOR_OPINIONS: 'functional-js', MODULATOR_REVIEW_MODEL: 'shared/one', MODULATOR_MODE: 'off' }, 'MODULATOR_', ['functional-js'], 'shared/one', 'off'],
    [{ PI_MODULATOR_OPINIONS: 'functional-ui', PI_MODULATOR_REVIEW_MODEL: 'host/one', PI_MODULATOR_MODE: 'active' }, 'PI_MODULATOR_', ['functional-ui'], 'host/one', 'active'],
  ];
  const env = {};
  for (const [more, source, opinions, review, mode] of levels) {
    Object.assign(env, more);
    const config = resolve({ env });
    assert.deepEqual([config.opinions, config.models.review, config.mode], [opinions, review, mode]);
    for (const from of [config.sources.opinions, config.sources.models.review, config.sources.mode]) assert.ok(from.startsWith(source), from);
  }
  const flags = resolve({ env, cliFlags: { opinions: 'minimal-changes', review: 'flag/one', mode: 'shadow' } });
  assert.deepEqual([flags.opinions, flags.models.review, flags.mode, flags.sources.mode], [['minimal-changes'], 'flag/one', 'silent', 'command line']);
});

test('an empty variable turns saved opinions and models off for one session', t => {
  const { resolve } = workspace(t, { user: { opinions: ['test-first'], witness_models: ['a/one', 'b/two'] } });
  assert.equal(resolve().models.witness, 'a/one,b/two');
  const off = resolve({ env: { PI_MODULATOR_OPINIONS: '', MODULATOR_WITNESS: '' } });
  assert.deepEqual([off.opinions, off.models.witness], [[], null]);
  assert.deepEqual(resolve({ env: { MODULATOR_USER_CONFIG: '' } }).opinions, []);
  assert.deepEqual(resolve({ useUserConfig: false }).opinions, []);
});

test('the mode of the project comes before the one of the user, and a mode that does not exist is an error', t => {
  const { resolve } = workspace(t, { repo: { mode: 'silent' }, user: { mode: 'off' } });
  assert.deepEqual([resolve().mode, resolve().sources.mode], ['silent', '.modulator/config.json']);
  assert.equal(resolve({ env: { MODULATOR_MODE: 'active' } }).mode, 'active');
  assert.equal(resolve({ env: { MODULATOR_MODE: '' } }).mode, 'silent');
  assert.throws(() => resolve({ env: { MODULATOR_MODE: 'loud' } }), /"loud" from MODULATOR_MODE/);
});

test('the saved role applies unless a flag or variable chooses one, and a project cannot set it', t => {
  const { path, resolve } = workspace(t, { user: { role: 'build' } });
  assert.deepEqual([resolve().role, resolve().sources.role], ['build', path]);
  assert.equal(resolve({ env: { MODULATOR_ROLE: '' } }).role, 'build');
  for (const options of [{ env: { MODULATOR_ROLE: 'chat' } }, { cliFlags: { role: 'chat' } }, { useUserConfig: false }]) {
    assert.equal(resolve(options).role, 'chat', JSON.stringify(options));
  }
  assert.equal(workspace(t, { repo: { role: 'build' } }).resolve().role, 'chat');
});

test('disabled rules of every source add up, and each names the first source that has it', t => {
  const { path, resolve } = workspace(t, { repo: { disabled_rules: ['a-rule', 'constructor'] }, user: { disabled_rules: ['a-rule', 'b-rule'] } });
  const config = resolve({
    cliFlags: { disabledRules: ['a-rule', 'flag-rule'] },
    env: { PI_MODULATOR_DISABLE_RULES: 'b-rule,host-rule', MODULATOR_DISABLE_RULES: 'host-rule,shared-rule' },
  });
  assert.deepEqual(config.disabledRules, ['a-rule', 'constructor', 'b-rule', 'flag-rule', 'host-rule', 'shared-rule']);
  assert.deepEqual(config.disabledRules.map(config.disabledRulesSource),
    ['.modulator/config.json', '.modulator/config.json', path, 'command line', 'PI_MODULATOR_DISABLE_RULES', 'MODULATOR_DISABLE_RULES']);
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

test('the project can only name stacks, a mode, rules and budgets', t => {
  const { resolve } = workspace(t, { repo: { stacks: ['go'], budgets: { retries: { max_review_depth: 1 } } } });
  const { stacks, sources, budgets } = resolve();
  assert.deepEqual([stacks, sources.stacks, budgets], [null, '.modulator/config.json', { retries: { max_review_depth: 1 } }]);
  assert.deepEqual(resolve({ env: { MODULATOR_STACK: 'none' } }).stacks, []);
});
