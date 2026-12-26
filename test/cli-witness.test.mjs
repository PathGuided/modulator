// `modulator witness`, with a stand-in for `pi` as the other models. No request leaves this machine.
// One case: node --test --test-name-pattern='<name>' test/cli-witness.test.mjs
import './clear-settings.mjs';
import assert from 'node:assert/strict';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, dirname, join } from 'node:path';
import { text } from 'node:stream/consumers';
import { describe, test } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { chooseStandaloneWitness } from '../src/cli/witness-auto.mjs';

const CLI = fileURLToPath(new URL('../src/cli/modulator.mjs', import.meta.url));
const skip = process.platform === 'win32' && 'the stand-in is a POSIX script';
const SECRET = 'sk-ant-do-not-print-0123456789';

const TASK = 'Write total(items). It returns the sum, and 0 for an empty list. A missing list throws a RangeError.';
const BUGGY = 'export const total = items => items.reduce((a, b) => a + b);\n';
const FIXED = 'export const total = items => items.reduce((a, b) => a + b, 0);\n';
const probeOf = body => `import assert from 'node:assert/strict';\nimport { total } from './src/total.mjs';\n${body}\n`;
const EMPTY = {
  file: 'empty.mjs', rel_dest: 'witness-empty.mjs', run_cmd: 'node witness-empty.mjs', section: '1.1 Sum',
  spec_quote: '0 for an empty list', summary: 'An empty list throws', code: probeOf('assert.equal(total([]), 0);'),
};
const MISSING = {
  ...EMPTY, file: 'missing.mjs', rel_dest: 'witness-missing.mjs', run_cmd: 'node witness-missing.mjs',
  spec_quote: 'A missing list throws a RangeError', summary: 'A missing list gives a TypeError', code: probeOf('assert.throws(() => total(), RangeError);'),
};
const PASSING = { ...EMPTY, file: 'sum.mjs', rel_dest: 'witness-sum.mjs', run_cmd: 'node witness-sum.mjs', code: probeOf('assert.equal(total([1, 2]), 3);') };

/** A repository with an uncommitted `change`, and a stand-in for `pi` that answers each search with the next of `searches`. */
function project(t, { change = BUGGY, searches = [{ probes: [] }] } = {}) {
  const outer = realpathSync(mkdtempSync(join(tmpdir(), 'modulator-cli-witness-')));
  t.after(() => rmSync(outer, { recursive: true, force: true }));
  const ws = { outer, dir: join(outer, 'repo'), home: join(outer, 'home'), tmp: join(outer, 'tmp') };
  const bin = join(outer, 'bin');
  for (const dir of [ws.home, ws.tmp, bin]) mkdirSync(dir);
  ws.write = (path, text) => {
    mkdirSync(dirname(join(outer, path)), { recursive: true });
    writeFileSync(join(outer, path), text);
    return join(outer, path);
  };
  ws.git = (...args) => execFileSync('git', args, { cwd: ws.dir, encoding: 'utf8' }).trim();
  ws.commit = message => {
    ws.git('add', '.');
    ws.git('-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', 'commit', '-q', '-m', message);
    return ws.git('rev-parse', 'HEAD');
  };
  ws.write('repo/package.json', '{ "type": "module" }\n');
  ws.write('repo/src/total.mjs', 'export const total = () => 0;\n');
  ws.git('init', '-q', '-b', 'main');
  ws.base = ws.commit('init');
  if (change) ws.write('repo/src/total.mjs', change);

  const log = join(outer, 'launches.jsonl');
  writeFileSync(join(bin, 'pi'), `#!${process.execPath}
const fs = require('node:fs');
const args = process.argv.slice(2);
const prompt = fs.readFileSync(0, 'utf8');
const count = fs.existsSync(${JSON.stringify(log)}) ? fs.readFileSync(${JSON.stringify(log)}, 'utf8').trim().split('\\n').length : 0;
fs.appendFileSync(${JSON.stringify(log)}, JSON.stringify({ prompt, model: args[args.indexOf('--model') + 1], pid: process.pid }) + '\\n');
const searches = ${JSON.stringify(searches)};
const result = searches[Math.min(count, searches.length - 1)];
const dir = JSON.parse(/Save it in ("[^"]+")/.exec(prompt)[1]);
const witnesses = (result.probes ?? []).map(({ code, ...probe }) => {
  fs.writeFileSync(dir + '/' + probe.file, code);
  return { ...probe, run_cmd: probe.run_cmd.replaceAll('{witness}', dir) };
});
if (result.stderr) console.error(result.stderr);
if (result.hang) setTimeout(() => {}, 30_000);
else console.log(JSON.stringify({ type: 'message_end', message: { role: 'assistant', stopReason: 'stop',
  usage: { input: 10, output: 5, ...(result.unpriced ? {} : { cost: { total: 0.01 } }) }, content: [{ type: 'text', text: JSON.stringify({ witnesses }) }] } }));
process.exitCode = result.exit ?? 0;
`, { mode: 0o755 });
  ws.launches = () => existsSync(log) ? readFileSync(log, 'utf8').trim().split('\n').map(JSON.parse) : [];
  ws.options = (env = {}, cwd = ws.dir) => ({
    cwd, encoding: 'utf8',
    env: { HOME: ws.home, TMPDIR: ws.tmp, PATH: [bin, dirname(process.execPath), process.env.PATH].join(delimiter), ...env },
  });
  ws.run = async (args, env, cwd) => {
    const child = spawn(process.execPath, [CLI, 'witness', ...args], { ...ws.options(env, cwd), stdio: ['ignore', 'pipe', 'pipe'] });
    ws.child = child;
    const [stdout, stderr, [code]] = await Promise.all([text(child.stdout), text(child.stderr), once(child, 'close')]);
    return { code, stdout, stderr, json: () => JSON.parse(stdout) };
  };
  /** Copies and probes that a run left behind. */
  ws.left = () => existsSync(join(ws.tmp, 'pi-modulator-witness')) ? readdirSync(join(ws.tmp, 'pi-modulator-witness')) : [];
  return ws;
}

const CHECK = ['--prompt', TASK, '--model', 'other/one'];

// Each case mostly waits for its own processes.
describe('modulator witness', { concurrency: 4 }, () => {

// ---------------- Results ----------------

test('a change without a confirmed violation passes', { skip }, async t => {
  const ws = project(t, { change: FIXED, searches: [{ probes: [PASSING] }] });
  const human = await ws.run(CHECK);
  assert.equal(human.code, 0, human.stderr);
  assert.match(human.stdout, /No specification violations found\./);
  assert.ok(human.stdout.includes(ws.dir) && human.stdout.includes(ws.base.slice(0, 7)) && human.stdout.includes('other/one') && human.stdout.includes('$0.0100'));

  const json = await ws.run([...CHECK, '--json']);
  assert.equal(json.code, 0);
  assert.equal(json.stderr, '');
  const { elapsed_ms: elapsed, checks: [{ elapsed_ms: searched, ...check }], ...result } = json.json();
  assert.ok(elapsed >= searched && searched > 0);
  assert.deepEqual(check, { model: 'other/one', status: 'pass', witnesses: 0, cost_usd: 0.01 });
  assert.deepEqual(result, { ok: true, status: 'pass', root: ws.dir, base_sha: ws.base, models: ['other/one'], witnesses: [], cost_usd: 0.01 });
  assert.deepEqual(ws.left(), []);
});

test('a confirmed violation fails, and the checkout and its index stay as they were', { skip }, async t => {
  const ws = project(t, { searches: [{ probes: [PASSING, EMPTY] }] });
  ws.write('repo/notes.txt', 'new\n');
  const state = () => [readFileSync(join(ws.dir, '.git/index')).toString('hex'), ws.git('--no-optional-locks', 'status', '--porcelain'), readdirSync(ws.dir)];
  const before = state();
  const human = await ws.run(CHECK, {}, join(ws.dir, 'src'));
  assert.equal(human.code, 1, human.stderr);
  for (const part of ['1 probe fails', 'An empty list throws (other/one)', 'Section: 1.1 Sum', '"0 for an empty list"', 'node witness-empty.mjs', 'Reduce of empty array', '--save-probes']) {
    assert.ok(human.stdout.includes(part), part);
  }

  const json = await ws.run([...CHECK, '--json']);
  assert.equal(json.code, 1);
  const result = json.json();
  assert.deepEqual([result.ok, result.status, result.checks[0].status, result.witnesses.length], [false, 'fail', 'fail', 1]);
  const { output, ...witness } = result.witnesses[0];
  assert.match(output, /Reduce of empty array/);
  assert.deepEqual(witness, {
    model: 'other/one', section: '1.1 Sum', quote: EMPTY.spec_quote, summary: EMPTY.summary, command: EMPTY.run_cmd,
    rel_dest: EMPTY.rel_dest, status: 'failed', exit_code: 1, code: EMPTY.code, saved_path: null,
  });
  assert.equal(Object.hasOwn(result, 'saved_probes'), false);
  assert.deepEqual(state(), before);
  assert.deepEqual(ws.left(), []);
});

test('without a change no model runs', { skip }, async t => {
  const ws = project(t, { change: null });
  const human = await ws.run(CHECK);
  assert.deepEqual([human.code, /No changes to check\./.test(human.stdout)], [0, true], human.stderr);
  const { ok, status, checks } = (await ws.run([...CHECK, '--json'])).json();
  assert.deepEqual([ok, status, checks], [true, 'no-change', []]);
  assert.deepEqual(ws.launches(), []);
});

test('--base checks the commits of a branch in a clean checkout', { skip }, async t => {
  const ws = project(t, { searches: [{ probes: [EMPTY] }] });
  ws.git('checkout', '-q', '-b', 'feature');
  ws.commit('change');
  assert.equal((await ws.run([...CHECK, '--json'])).json().status, 'no-change');
  const result = await ws.run([...CHECK, '--base', 'main', '--json']);
  assert.equal(result.code, 1, result.stderr);
  assert.equal(result.json().base_sha, ws.base);
});

test('two models each check the same change, and an identical probe is reported once', { skip }, async t => {
  const ws = project(t, { searches: [{ probes: [EMPTY] }, { probes: [EMPTY, MISSING] }] });
  const result = (await ws.run(['--prompt', TASK, '--model', 'other/one, third/two:high', '--json'])).json();
  assert.deepEqual(result.checks.map(({ model, witnesses }) => [model, witnesses]), [['other/one', 1], ['third/two:high', 2]]);
  assert.deepEqual(result.witnesses.map(({ model, summary }) => [model, summary]), [['other/one', EMPTY.summary], ['third/two:high', MISSING.summary]]);
  assert.deepEqual([ws.launches().map(({ model }) => model), result.cost_usd], [['other/one', 'third/two'], 0.02]);
});

test('a model that did not finish is an error, unless another one proved a violation', { skip }, async t => {
  const broken = { exit: 3, stderr: `no access with ${SECRET}` };
  for (const [searches, code, status] of [
    [[broken], 2, 'error'], [[broken, { probes: [] }], 2, 'error'], [[broken, { probes: [EMPTY] }], 1, 'fail'], [[{ probes: [EMPTY] }, broken], 1, 'fail'],
  ]) {
    const ws = project(t, { searches });
    const run = await ws.run(['--prompt', TASK, '--model', searches.length > 1 ? 'other/one,third/two' : 'other/one', '--json']);
    const result = run.json();
    assert.deepEqual([run.code, result.ok, result.status], [code, false, status]);
    assert.match(result.checks.find(check => check.status === 'skipped').reason, /Pi exited \(3\)/);
    assert.equal(Object.hasOwn(result, 'error'), status === 'error');
    assert.ok(!`${run.stdout}${run.stderr}`.includes(SECRET));
  }
  const ws = project(t, { searches: [broken] });
  const human = await ws.run(CHECK);
  assert.equal(human.code, 2);
  assert.match(human.stdout, /did not finish, so it is not a pass/);
  assert.match(human.stderr, /Pi exited \(3\)/);
});

test('a model without a price has no cost instead of a cost of zero', { skip }, async t => {
  const ws = project(t, { searches: [{ probes: [], unpriced: true }] });
  assert.equal((await ws.run([...CHECK, '--json'])).json().cost_usd, null);
  assert.doesNotMatch((await ws.run(CHECK)).stdout, /\$/);
});

test('the time limit and an interrupt stop the model and leave nothing behind', { skip }, async t => {
  const alive = pid => {
    try { return process.kill(pid, 0); } catch { return false; }
  };
  const slow = project(t, { searches: [{ hang: true }] });
  const late = await slow.run([...CHECK, '--timeout-ms', '3000', '--json']);
  assert.equal(late.code, 2);
  assert.match(late.json().error, /time limit|more than 3000 ms/);
  assert.deepEqual(slow.left(), []);

  const ws = project(t, { searches: [{ hang: true }] });
  const interrupted = ws.run([...CHECK, '--json']);
  for (let i = 0; i < 400 && !ws.launches().length; i += 1) await sleep(50);
  ws.child.kill('SIGINT');
  const { code, json } = await interrupted;
  assert.equal(code, 2);
  assert.match(json().error, /cancelled/);
  assert.equal(alive(ws.launches()[0].pid), false);
  assert.deepEqual(ws.left(), []);
});

// ---------------- Saved probes ----------------

test('--save-probes keeps the failing probes and never replaces a file', { skip }, async t => {
  const inFolder = { ...MISSING, rel_dest: '', run_cmd: 'node {witness}/missing.mjs', code: "const { total } = await import(process.cwd() + '/src/total.mjs');\ntry { total(); } catch (error) { if (!(error instanceof RangeError)) throw new Error('wrong error'); }\n" };
  const ws = project(t, { searches: [{ probes: [PASSING, EMPTY, inFolder] }] });
  const dir = join(ws.outer, 'saved/probes');
  const first = await ws.run([...CHECK, '--save-probes', dir, '--json']);
  assert.equal(first.code, 1, first.stderr);
  const { witnesses, saved_probes: saved } = first.json();
  assert.deepEqual(saved, [join(dir, 'empty.mjs'), join(dir, 'missing.mjs')]);
  assert.deepEqual(readdirSync(dir).sort(), ['empty.mjs', 'missing.mjs']);
  assert.equal(readFileSync(saved[0], 'utf8'), EMPTY.code);
  assert.equal(witnesses[1].command, `node ${saved[1]}`);
  assert.match(spawnSync('bash', ['-c', witnesses[1].command], ws.options()).stderr, /wrong error/, 'the reported command runs the saved probe');

  const again = await ws.run([...CHECK, '--save-probes', dir]);
  assert.equal(again.code, 1);
  assert.ok(again.stdout.includes(join(dir, 'empty-2.mjs')));
  assert.equal(readdirSync(dir).length, 4);
});

test('--save-probes refuses the checkout and a path that is not a writable folder', { skip }, async t => {
  const ws = project(t, { searches: [{ probes: [EMPTY] }] });
  const file = ws.write('file', '');
  for (const [dir, message] of [[join(ws.dir, 'probes'), /inside repository checkout/], [file, /Cannot save probes/], [join(file, 'sub'), /Cannot save probes/]]) {
    const run = await ws.run([...CHECK, '--save-probes', dir]);
    assert.equal(run.code, 2, dir);
    assert.match(run.stderr, message);
  }
  assert.equal(existsSync(join(ws.dir, 'probes')), false);
  assert.deepEqual(ws.launches(), []);
});

// ---------------- Input ----------------

test('a replayed probe cannot start another billed witness check', { skip }, async t => {
  const code = `import { spawnSync } from 'node:child_process';
const nested = spawnSync(process.execPath, ${JSON.stringify([CLI, 'witness', ...CHECK, '--json'])}, { encoding: 'utf8' });
console.log(nested.stdout);
process.exitCode = nested.status;`;
  const ws = project(t, { searches: [{ probes: [{ ...EMPTY, code }] }, { probes: [] }] });
  const run = await ws.run([...CHECK, '--json']);
  assert.equal(ws.launches().length, 1);
  const [probe] = run.json().witnesses;
  assert.equal(probe.exit_code, 2);
  assert.match(JSON.parse(probe.output).error, /cannot start another/);
});

test('the task is the prompt, the spec, or the prompt followed by the spec', { skip }, async t => {
  const ws = project(t);
  const spec = ws.write('spec.md', '# Spec\nReturn 0 for an empty list.\n');
  for (const args of [['--prompt', TASK], ['--spec', spec], ['--prompt', TASK, '--spec', '../spec.md']]) {
    assert.equal((await ws.run([...args, '--model', 'other/one'])).code, 0);
  }
  const tasks = ws.launches().map(({ prompt }) => /<task>\n([^]*)\n<\/task>/.exec(prompt)[1]);
  const file = readFileSync(spec, 'utf8');
  assert.deepEqual(tasks, [TASK, file, `${TASK}\n\n${file}`]);
});

test('input that cannot be checked is an error before any model runs', { skip }, async t => {
  const ws = project(t);
  const model = ['--model', 'other/one'];
  const plain = join(ws.outer, 'plain');
  mkdirSync(plain);
  const empty = join(ws.outer, 'empty');
  mkdirSync(empty);
  execFileSync('git', ['init', '-q'], { cwd: empty });
  for (const [args, message, env] of [
    [model, /--spec <path>, --prompt <text>/],
    [[...model, '--spec', 'missing.md'], /Cannot read the spec .*missing\.md: ENOENT/],
    [[...model, '--spec', ws.dir], /Cannot read the spec .*EISDIR/],
    [[...model, '--spec', ws.write('blank.md', '\n')], /is empty/],
    [[...CHECK, '--base', 'no-such-ref'], /--base does not name a commit/],
    [[...CHECK, '--base=--all'], /--base does not name a commit/],
    [[...CHECK, '--cwd', plain], /Not a Git checkout/],
    [[...CHECK, '--cwd', empty], /no commit/],
    [[...CHECK, '--cwd', join(ws.outer, 'gone')], /does not exist/],
    [[...CHECK, '--timeout-ms', '0'], /--timeout-ms/],
    [[...CHECK, '--timeout-ms', '1e10'], /--timeout-ms/],
    [['--prompt', TASK, '--model', 'self'], /--model names "self".*no build model/],
    [['--prompt', TASK, '--model', 'a/b,self:high'], /no build model/],
    [['--prompt', TASK, '--model', 'a/b,c/d,e/f'], /one or two/],
    [['--prompt', TASK, '--model', 'one'], /one or two/],
    [CHECK, /Unset GIT_DIR/, { GIT_DIR: join(ws.dir, '.git') }],
    [CHECK, /cannot start another/, { MODULATOR_REVIEW_DEPTH: '1' }],
    [CHECK, /cannot start another/, { PI_MODULATOR_REVIEW_DEPTH: '1' }],
    [CHECK, /cannot start another/, { MODULATOR_CLAUDE_REVIEW_DEPTH: '1' }],
    [CHECK, /cannot start another/, { DSH_MODULATOR_REVIEW_DEPTH: '1' }],
  ]) {
    const run = await ws.run([...args, '--json'], env);
    assert.equal(run.code, 2, args.join(' '));
    const { ok, status, error } = run.json();
    assert.deepEqual([ok, status], [false, 'error']);
    assert.match(error, message);
  }
  const human = await ws.run(model);
  assert.deepEqual([human.code, human.stdout], [2, '']);
  assert.match(human.stderr, /^Error: Pass --spec/);
  assert.equal((await ws.run([...CHECK, '--mode', 'active'])).code, 2, 'an option of another command');
  assert.deepEqual(ws.launches(), []);
});

// ---------------- Models ----------------

test('the model comes from the flag, then the variable, then the user config, then auto', { skip }, async t => {
  const ws = project(t);
  const saved = ws.write('home/.config/modulator/config.json', '{ "witness_models": ["saved/one", "saved/two"] }');
  // Pi's own files name the only provider with a credential.
  ws.write('home/.pi/agent/models.json', JSON.stringify({ providers: { own: { apiKey: SECRET, models: [{ id: 'mystery' }] } } }));
  const used = async (args, env) => {
    const run = await ws.run(['--prompt', TASK, ...args, '--json'], env);
    assert.equal(run.code, 0, run.stdout);
    assert.ok(!`${run.stdout}${run.stderr}`.includes(SECRET));
    return run.json().models;
  };
  assert.deepEqual(await used(['--model', 'flag/one'], { MODULATOR_WITNESS: 'env/one' }), ['flag/one']);
  assert.deepEqual(await used([], { MODULATOR_WITNESS: 'env/one,env/two' }), ['env/one', 'env/two']);
  assert.deepEqual(await used([], { MODULATOR_WITNESS: ' ' }), ['saved/one', 'saved/two']);
  assert.deepEqual(await used([], { MODULATOR_USER_CONFIG: ws.write('other.json', '{ "witness_models": "other/one" }') }), ['other/one']);
  assert.deepEqual(await used(['--model', 'auto']), ['own/mystery']);
  assert.deepEqual(await used([], { MODULATOR_WITNESS: 'auto' }), ['own/mystery']);
  assert.deepEqual(await used([], { MODULATOR_USER_CONFIG: '' }), ['own/mystery']);

  const launches = ws.launches().length;
  const refused = async (config, env, message) => {
    writeFileSync(saved, config);
    const run = await ws.run(['--prompt', TASK], env);
    assert.equal(run.code, 2);
    assert.match(run.stderr, message);
  };
  await refused('{ "witness_models": "self" }', {}, /witness_models in .*config\.json names "self".*--model auto/);
  await refused('{}', { MODULATOR_WITNESS: 'self' }, /MODULATOR_WITNESS names "self"/);
  await refused('{ "witness_modles": "a/b" }', {}, /unknown settings.*pass --model/);
  rmSync(join(ws.home, '.pi'), { recursive: true });
  await refused('{}', {}, /No provider with a credential.*Pass --model/);
  assert.equal(ws.launches().length, launches);
});

test('auto takes a model that Pi has, also when only one family is configured', async t => {
  const ws = project(t);
  const choose = (env, catalog = null) => chooseStandaloneWitness({ env: { HOME: ws.home, ...env }, loadCatalog: async () => catalog });
  assert.equal((await choose({ ANTHROPIC_API_KEY: SECRET })).model, 'anthropic/claude-sonnet-5-5');
  assert.equal((await choose({ ANTHROPIC_API_KEY: SECRET, MISTRAL_API_KEY: SECRET }, ['mistral/mistral-medium-latest'])).model, 'mistral/mistral-medium-latest');
  const none = await choose({ ANTHROPIC_API_KEY: SECRET }, ['other/model']);
  assert.equal(none.model, null);
  assert.match(none.reason, /anthropic/);
  assert.ok(!JSON.stringify(none).includes(SECRET));
});

});
