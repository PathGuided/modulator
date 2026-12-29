import './clear-settings.mjs';
import assert from 'node:assert/strict';
import { linkSync, mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, win32 } from 'node:path';
import test from 'node:test';
import { listOpinions, loadUserConfig, parseWitnessModels, resolveNotices, resolveWitnessModel, userConfigPath } from '../src/config/user-config.mjs';
import { defaultStateDir, loadRepoConfig } from '../src/packs/index.mjs';
import { checkStoreFile, isInsideCanonical, renameWithRetry, stringifyYaml } from '../src/packs/local-files.mjs';

// One case: node --test --test-name-pattern='<name>' test/user-config.test.mjs
function workspace(t) {
  const outer = realpathSync(mkdtempSync(join(tmpdir(), 'modulator-user-config-')));
  t.after(() => rmSync(outer, { recursive: true, force: true }));
  const checkout = join(outer, 'repo');
  mkdirSync(checkout);
  const write = (path, data) => {
    mkdirSync(dirname(join(outer, path)), { recursive: true });
    writeFileSync(join(outer, path), typeof data === 'string' ? data : stringifyYaml(data));
    return join(outer, path);
  };
  return { outer, checkout, write, load: env => loadUserConfig({ checkout, env }) };
}
const MODELS = { second_look_model: 'acme/extra:high', review_model: 'acme/review' };

test('the variable comes before XDG_CONFIG_HOME, which comes before HOME, and YAML comes before legacy JSON', t => {
  const ws = workspace(t);
  const HOME = join(ws.outer, 'home');
  const XDG_CONFIG_HOME = join(ws.outer, 'xdg');
  ws.write('home/.config/modulator/config.json', JSON.stringify({ review_model: 'from/home-json' }));
  assert.equal(ws.load({ HOME }).config.review_model, 'from/home-json');
  ws.write('home/.config/modulator/config.yaml', { review_model: 'from/home' });
  ws.write('xdg/modulator/config.yaml', { review_model: 'from/xdg' });
  const MODULATOR_USER_CONFIG = ws.write('own.yaml', { review_model: 'from/variable' });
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
  const extra = load({ ...MODELS, stacks: ['go'], __proto__: null });
  assert.deepEqual(extra.config, MODELS);
  assert.match(extra.warnings.join(), /"stacks"/);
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

test('the project config cannot name a model or an opinion', t => {
  const ws = workspace(t);
  ws.write('repo/.modulator/config.yaml', {
    ...MODELS,
    role: 'build',
    notices: false,
    capture_events: true,
    review_shell: true,
    witness_models: ['a/one'],
    opinions: ['test-first'],
    behavioral_profiles: '/private/traits.yaml',
    model_profiles: { file: '/private/models.json', context: 'exact' },
  });
  assert.deepEqual(ws.load({ HOME: ws.outer }).config, {});
  const { config, errors } = loadRepoConfig(ws.checkout);
  assert.equal(config, null);
  for (const key of ['role', 'notices', 'capture_events', 'review_shell', 'review_model', 'second_look_model', 'witness_models', 'opinions', 'behavioral_profiles', 'model_profiles']) {
    assert.ok(errors.some(error => error.includes(`cannot set "${key}"`)), key);
  }
  ws.write('repo/.modulator/config.yaml', { stacks: ['go'] });
  assert.deepEqual(loadRepoConfig(ws.checkout).config, { stacks: ['go'] });
});

test('opinions, rules and settings are read from YAML, and what cannot be used is left out with a reason', t => {
  const ws = workspace(t);
  const load = data => ws.load({ MODULATOR_USER_CONFIG: ws.write('own.yaml', data) });
  const all = {
    schema_version: 'pathguided-modulator-user-config/v2',
    role: 'build',
    notices: false,
    capture_events: true,
    review_shell: true,
    opinions: ['functional-js', 'minimal-changes'],
    disabled_rules: ['batch-calls', 'fisheye-read'],
    behavioral_profiles: '/private/traits.yaml',
  };
  const { schema_version, ...settings } = all;
  assert.deepEqual([load(all).config, load(all).warnings], [settings, []]);
  assert.deepEqual(load({ notices: 'off', capture_events: 'on', review_shell: 'off' }).config, {
    notices: false, capture_events: true, review_shell: false,
  });
  assert.deepEqual(load({ opinions: 'functional-js, test-first' }).config, { opinions: ['functional-js', 'test-first'] });
  assert.deepEqual(load({ behavioral_profiles: { file: '/private/traits.yaml' } }).config, { behavioral_profiles: '/private/traits.yaml' });
  const inlineProfiles = [{ id: 'custom-model', pattern: 'custom-*', traits: { buildTempo: 'marathoner' } }];
  assert.deepEqual(load({ behavioral_profiles: inlineProfiles }).config, { behavioral_profiles: inlineProfiles });

  const secret = 'sk-ant-do-not-print-0123456789';
  const typo = load({ opinions: ['functonal-js', 'test-first', secret] });
  assert.deepEqual(typo.config, { opinions: ['test-first'] });
  assert.ok(!typo.warnings.join().includes(secret));
  assert.match(typo.warnings.join(), /invalid entries.*the opinion packs are .*functional-js/);
  // A reserved ID would stop every session, so it is dropped here.
  const rules = load({ disabled_rules: ['spend-ceiling', 'batch-calls'] });
  assert.deepEqual([rules.config, rules.warnings.length], [{ disabled_rules: ['batch-calls'] }, 1]);
  for (const data of [
    { mode: 'silent' }, { preset: 'quiet' }, { spec_verifier: 'intake' }, { spec_verifier_model: 'self:low' },
    { role: 'review' }, { notices: 'quiet' }, { capture_events: '1' }, { review_shell: 'loud' },
    { behavioral_profiles: 'relative.yaml' }, { behavioral_profiles: [{ id: 'bad', pattern: 'x*', traits: { buildTempo: 'warp' } }] },
    { opinions: 7 }, { disabled_rules: { a: 1 } },
  ]) {
    assert.deepEqual([load(data).config, load(data).warnings.length], [{}, 1], JSON.stringify(data));
  }
  assert.ok(listOpinions().includes('defensive-boundaries'));
});

test('the lines about what Modulator does are on unless the user config turns them off', t => {
  const ws = workspace(t);
  const choice = notices => {
    const path = ws.write('own.yaml', notices !== undefined ? { notices } : {});
    return resolveNotices(ws.load({ MODULATOR_USER_CONFIG: path })).value;
  };
  assert.deepEqual([choice(), choice(true), choice(false), choice('on'), choice('off')], ['on', 'on', 'off', 'on', 'off']);
});

test('a byte order mark and Windows line endings do not matter', t => {
  const ws = workspace(t);
  const text = '\uFEFF# user config\r\nreview_model: acme/review\r\n';
  const { config, warnings } = ws.load({ MODULATOR_USER_CONFIG: ws.write('own.yaml', text) });
  assert.deepEqual([config, warnings], [{ review_model: 'acme/review' }, []]);
  ws.write('repo/.modulator/config.yaml', '\uFEFFstacks:\r\n  - go\r\n');
  assert.deepEqual(loadRepoConfig(ws.checkout).config, { stacks: ['go'] });
});

test('Windows uses APPDATA, and an existing file in .config while APPDATA has none', () => {
  const env = { APPDATA: 'C:\\Users\\dev\\AppData\\Roaming', USERPROFILE: 'C:\\Users\\dev' };
  const native = `${env.APPDATA}\\modulator\\config.yaml`;
  const dotfile = 'C:\\Users\\dev\\.config\\modulator\\config.yaml';
  const legacyJson = `${env.APPDATA}\\modulator\\config.json`;
  const path = (extra, ...files) => userConfigPath({ ...env, ...extra }, { platform: 'win32', exists: file => files.includes(file) });
  assert.equal(path({}), native);
  assert.equal(path({}, legacyJson), legacyJson);
  assert.equal(path({}, dotfile), dotfile);
  assert.equal(path({}, dotfile, native), native);
  assert.equal(path({ APPDATA: 'relative' }), native);
  assert.equal(path({ XDG_CONFIG_HOME: 'D:\\xdg' }, dotfile), 'D:\\xdg\\modulator\\config.yaml');
  assert.equal(path({ MODULATOR_USER_CONFIG: 'D:/own.yaml' }, dotfile), 'D:\\own.yaml');
  assert.equal(path({ MODULATOR_USER_CONFIG: '' }, dotfile), null);
  for (const platform of ['darwin', 'linux']) {
    assert.equal(userConfigPath({ HOME: '/home/dev', APPDATA: '/roaming' }, { platform }), '/home/dev/.config/modulator/config.yaml');
  }
});

test('the project boundary holds for Windows paths in another case, on another drive or with a long-path prefix', () => {
  const inside = (candidate, parent) => isInsideCanonical(candidate, parent, win32);
  for (const [candidate, parent] of [
    ['c:\\users\\dev\\REPO\\config.json', 'C:\\Users\\dev\\repo'], ['C:/Users/dev/repo/a/config.json', 'C:\\Users\\dev\\repo'],
    ['\\\\?\\C:\\repo\\config.json', 'c:\\repo'], ['C:\\repo\\config.json', '\\\\?\\C:\\repo'],
    ['\\\\?\\UNC\\server\\share\\repo\\config.json', '\\\\server\\share\\repo'],
  ]) assert.equal(inside(candidate, parent), true, candidate);
  for (const [candidate, parent] of [
    ['D:\\config\\modulator\\config.json', 'C:\\repo'], ['C:\\repo-two\\config.json', 'C:\\repo'], ['C:\\', 'C:\\repo'],
  ]) assert.equal(inside(candidate, parent), false, candidate);
});

test('on Windows a junction into the project does not hide the file', { skip: process.platform !== 'win32' }, t => {
  const ws = workspace(t);
  ws.write('repo/config/config.json', MODELS);
  symlinkSync(join(ws.checkout, 'config'), join(ws.outer, 'junction'), 'junction');
  const { config, warnings } = ws.load({ MODULATOR_USER_CONFIG: join(ws.outer, 'junction', 'config.json') });
  assert.deepEqual(config, {});
  assert.match(warnings.join(), /inside the project/);
});

test('a rename that Windows refuses for a moment is tried again, and other failures are not', () => {
  const attempt = (platform, code, failures) => {
    let calls = 0;
    const rename = () => {
      calls += 1;
      if (calls <= failures) throw Object.assign(new Error(code), { code });
    };
    try {
      renameWithRetry('from', 'to', { platform, rename });
    } catch (error) {
      return [error.code, calls];
    }
    return ['ok', calls];
  };
  assert.deepEqual(attempt('win32', 'EPERM', 2), ['ok', 3]);
  assert.deepEqual(attempt('win32', 'EBUSY', 9), ['EBUSY', 4]);
  assert.deepEqual(attempt('win32', 'ENOENT', 1), ['ENOENT', 1]);
  assert.deepEqual(attempt('linux', 'EPERM', 1), ['EPERM', 1]);
});

test('a store file must be one regular file without other names', t => {
  const ws = workspace(t);
  const file = ws.write('store.json', '{}');
  assert.ok(checkStoreFile(file).isFile());
  assert.equal(checkStoreFile(join(ws.outer, 'missing.json')), undefined);
  assert.throws(() => checkStoreFile(ws.checkout), /regular storage file/);
  linkSync(file, join(ws.outer, 'second-name.json'));
  assert.throws(() => checkStoreFile(file), /regular storage file/);
});

test('the state folder is in LOCALAPPDATA on Windows, unless an earlier version filled another one', () => {
  const env = { LOCALAPPDATA: 'C:\\Users\\dev\\AppData\\Local' };
  const native = `${env.LOCALAPPDATA}\\modulator`;
  const earlier = 'C:\\Users\\dev\\.local\\state\\modulator';
  const dir = (extra, ...dirs) => defaultStateDir({
    env: { ...env, ...extra }, platform: 'win32', home: 'C:\\Users\\dev', exists: path => dirs.includes(path),
  });
  assert.equal(dir({}), native);
  assert.equal(dir({}, earlier), earlier);
  assert.equal(dir({}, earlier, native), native);
  assert.equal(dir({ LOCALAPPDATA: undefined }), earlier);
  assert.equal(dir({ XDG_STATE_HOME: 'D:\\state' }, earlier), 'D:\\state\\modulator');
  const linux = (...dirs) => defaultStateDir({ env, platform: 'linux', home: '/home/dev', exists: path => dirs.includes(path) });
  assert.equal(linux(), '/home/dev/.local/state/modulator');
  assert.equal(linux('/home/dev/.local/state/pi-modulator'), '/home/dev/.local/state/pi-modulator');
});
