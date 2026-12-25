import './clear-settings.mjs';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { loadUserConfig, parseWitnessModels, resolveWitnessModel, userConfigPath } from '../src/config/user-config.mjs';
import { loadRepoConfig } from '../src/packs/index.mjs';

// One case: node --test --test-name-pattern='<name>' test/user-config.test.mjs
function workspace(t) {
  const outer = realpathSync(mkdtempSync(join(tmpdir(), 'modulator-user-config-')));
  t.after(() => rmSync(outer, { recursive: true, force: true }));
  const checkout = join(outer, 'repo');
  mkdirSync(checkout);
  const write = (path, data) => {
    mkdirSync(dirname(join(outer, path)), { recursive: true });
    writeFileSync(join(outer, path), typeof data === 'string' ? data : JSON.stringify(data));
    return join(outer, path);
  };
  return { outer, checkout, write, load: env => loadUserConfig({ checkout, env }) };
}
const MODELS = { second_look_model: 'acme/extra:high', review_model: 'acme/review' };

test('the variable comes before XDG_CONFIG_HOME, which comes before HOME', t => {
  const ws = workspace(t);
  const HOME = join(ws.outer, 'home');
  const XDG_CONFIG_HOME = join(ws.outer, 'xdg');
  ws.write('home/.config/modulator/config.json', { review_model: 'from/home' });
  ws.write('xdg/modulator/config.json', { review_model: 'from/xdg' });
  const MODULATOR_USER_CONFIG = ws.write('own.json', { review_model: 'from/variable' });
  const model = env => ws.load(env).config.review_model;
  assert.equal(model({ HOME, XDG_CONFIG_HOME, MODULATOR_USER_CONFIG }), 'from/variable');
  assert.equal(model({ HOME, XDG_CONFIG_HOME }), 'from/xdg');
  assert.equal(model({ HOME }), 'from/home');
  // A relative folder would depend on the project that Pi runs in.
  assert.equal(model({ HOME, XDG_CONFIG_HOME: 'xdg' }), 'from/home');
  assert.equal(userConfigPath({ HOME, MODULATOR_USER_CONFIG: '' }), null);
  assert.deepEqual(ws.load({ HOME, MODULATOR_USER_CONFIG: '' }), { path: null, config: {}, warnings: [] });
});

test('a missing file is normal, unless the variable names it', t => {
  const ws = workspace(t);
  assert.deepEqual(ws.load({ HOME: ws.outer }).warnings, []);
  assert.match(ws.load({ MODULATOR_USER_CONFIG: join(ws.outer, 'typo.json') }).warnings[0], /does not exist/);
});

test('a file inside the project is ignored with a warning, also when a link hides where it is', { skip: process.platform === 'win32' }, t => {
  const ws = workspace(t);
  const inside = ws.write('repo/config/config.json', MODELS);
  const outside = ws.write('outside/config.json', MODELS);
  const links = {
    'link-into-project.json': inside, 'repo/link-out.json': outside, 'repo/folder-out': dirname(outside), 'folder-in': dirname(inside),
    'repo-alias': ws.checkout,
  };
  for (const [name, target] of Object.entries(links)) symlinkSync(target, join(ws.outer, name));
  for (const path of [
    'repo/config/config.json', 'link-into-project.json', 'repo/link-out.json', 'repo/folder-out/config.json',
    'folder-in/config.json', 'repo-alias/config/config.json',
  ]) {
    const { config, warnings } = ws.load({ MODULATOR_USER_CONFIG: join(ws.outer, path) });
    assert.deepEqual(config, {}, path);
    assert.match(warnings.join(), /inside the project/, path);
  }
  // A link between two places outside the project is how many people manage their dotfiles.
  symlinkSync(outside, join(ws.outer, 'dotfile.json'));
  assert.deepEqual(ws.load({ MODULATOR_USER_CONFIG: join(ws.outer, 'dotfile.json') }).config, MODELS);
});

test('unusable content gives a warning without quoting the file, and valid settings beside it still apply', t => {
  const ws = workspace(t);
  const load = data => ws.load({ MODULATOR_USER_CONFIG: ws.write('own.json', data) });
  for (const text of ['{"review_model": SECRET}', '[]', 'null', '"a/b"', '', ' '.repeat(70_000)]) {
    const { config, warnings } = load(text);
    assert.deepEqual([config, warnings.length], [{}, 1], text.slice(0, 30));
    assert.doesNotMatch(warnings[0], /SECRET/);
  }
  assert.equal(ws.load({ MODULATOR_USER_CONFIG: ws.outer }).warnings.length, 1, 'a folder');
  for (const value of [7, null, '', 'no-provider', 'a/b;touch x', '--model/x', 'a/$(x)', ['a/b']]) {
    const { config, warnings } = load({ ...MODELS, review_model: value });
    assert.deepEqual([config, warnings.length], [{ second_look_model: MODELS.second_look_model }, 1], JSON.stringify(value));
  }
  const extra = load({ ...MODELS, mode: 'off', __proto__: null });
  assert.deepEqual(extra.config, MODELS);
  assert.match(extra.warnings.join(), /"mode"/);
});

test('one or two witness models can be a string or an array', t => {
  const ws = workspace(t);
  const load = witness_models => ws.load({ MODULATOR_USER_CONFIG: ws.write('own.json', { ...MODELS, witness_models }) });
  for (const [value, models] of [
    ['a/one', ['a/one']], [' a/one:high , b/two ', ['a/one:high', 'b/two']], [['a/one'], ['a/one']], [['a/one', 'b/two:low'], ['a/one', 'b/two:low']],
  ]) assert.deepEqual([load(value).config.witness_models, load(value).warnings], [models, []], JSON.stringify(value));
  for (const value of ['', [], 'a/1,b/2,c/3', ['a/1', 'b/2', 'c/3'], 'a/one,', ['a/one', 7], ['a/1,b/2'], 'one', '--model/x', { a: 'a/one' }, null, 7]) {
    const { config, warnings } = load(value);
    assert.deepEqual([config, warnings.length], [MODELS, 1], JSON.stringify(value));
    assert.match(warnings[0], /"witness_models".*one or two/);
  }
  assert.equal(parseWitnessModels(undefined), null);
});

test('self is a witness name, also with a thinking level, and a model that is named twice stays once', t => {
  const ws = workspace(t);
  for (const [value, models] of [
    ['self', ['self']], ['self:high', ['self:high']], ['a/one,self', ['a/one', 'self']], [['self'], ['self']],
    ['self,self:high', ['self']], ['a/one:low, a/one:high', ['a/one:low']], ['a/one:free,a/one', ['a/one:free', 'a/one']],
  ]) {
    assert.deepEqual(parseWitnessModels(value), models, JSON.stringify(value));
    const { config, warnings } = ws.load({ MODULATOR_USER_CONFIG: ws.write('own.json', { witness_models: value }) });
    assert.deepEqual([config, warnings], [{ witness_models: models }, []], JSON.stringify(value));
  }
  for (const value of ['self/foo', 'self/foo:high', 'self:loud', 'self:', 'Self', 'a/one,self/foo', 'self,self,self']) {
    assert.equal(parseWitnessModels(value), null, value);
  }
  // Only a witness check knows a build model.
  assert.deepEqual(ws.load({ MODULATOR_USER_CONFIG: ws.write('own.json', { review_model: 'self', second_look_model: 'self' }) }).config, {});
});

test('self resolves to the model of the build, and its own thinking level comes first', () => {
  const build = 'gateway/~acme/one';
  assert.equal(resolveWitnessModel('self', build), build);
  assert.equal(resolveWitnessModel('self', build, 'low'), `${build}:low`);
  assert.equal(resolveWitnessModel('self:high', build, 'low'), `${build}:high`);
  assert.equal(resolveWitnessModel('other/one', build, 'low'), 'other/one');
  for (const unknown of [null, 'unknown-model']) assert.equal(resolveWitnessModel('self', unknown), null);
});

test('the project config cannot name a model', t => {
  const ws = workspace(t);
  ws.write('repo/.modulator/config.json', { schema_version: 'pathguided-modulator-config/v2', ...MODELS, witness_models: ['a/one'] });
  assert.deepEqual(ws.load({ HOME: ws.outer }).config, {});
  const { config, errors } = loadRepoConfig(ws.checkout);
  assert.ok(errors.length > 0 && !config?.review_model && !config?.second_look_model && !config?.witness_models);
});
