// The witness check in Pi. A local model server stands in for the witness models. Reviews and second looks
// run in the session's process, so its scripted providers answer them. No request leaves this machine.
// One case: node --test --test-name-pattern='<name>' test/witness.test.mjs
import './clear-settings.mjs';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { once } from 'node:events';
import {
  existsSync, linkSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, symlinkSync, unlinkSync, utimesSync, writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, dirname, join, parse } from 'node:path';
import test from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { loadHostPi } from '../demo/run-demo.mjs';
import { createUsageCounter } from '../src/adapters/pi/in-process-session.mjs';
import {
  classifyProbe, findWitnesses, isolatedEnv, parseWitnessReply, probeDestination, replayWitnesses, resolveProbeFile, searchShell,
} from '../src/adapters/pi/witness.mjs';
import { startStub } from './model-stub.mjs';
import { answerNpmRoot } from './npm-root.mjs';

const EXTENSION = fileURLToPath(new URL('../extensions/modulator.ts', import.meta.url));
const { piAgent, piAi } = await loadHostPi();
const skip = process.platform === 'win32' && 'the stand-in is a POSIX script';
const TOOLS = ['read', 'bash', 'write', 'grep', 'find', 'ls'];
// The providers and models of the local server.
const PROVIDERS = {
  other: ['one', 'extra'], third: ['two'], mine: ['one', 'two'], shared: ['one'], pi: ['one'], evil: ['one'],
};

const TASK = 'Write total(items). It returns the sum, and 0 for an empty list. A missing list throws a RangeError.';
const ORIGINAL = 'export const total = () => 0;\n';
const BUGGY = 'export const total = items => items.reduce((a, b) => a + b);\n';
const PARTIAL = 'export const total = items => items.reduce((a, b) => a + b, 1);\n';
const FIXED = 'export const total = items => items.reduce((a, b) => a + b, 0);\n';
const FIXED_ALL = "export const total = items => {\n  if (!items) throw new RangeError('no list');\n  return items.reduce((a, b) => a + b, 0);\n};\n";
const probeOf = body => `import assert from 'node:assert/strict';\nimport { total } from './src/total.mjs';\n${body}\n`;
const EMPTY = {
  file: 'empty.mjs', rel_dest: 'witness-empty.mjs', run_cmd: 'node witness-empty.mjs', section: '1.1 Sum',
  spec_quote: '0 for an empty list', summary: 'An empty list throws', code: probeOf('assert.equal(total([]), 0);'),
};
const MISSING = {
  file: 'missing.mjs', rel_dest: 'witness-missing.mjs', run_cmd: 'node witness-missing.mjs',
  spec_quote: 'A missing list throws a RangeError', summary: 'A missing list gives a TypeError', code: probeOf('assert.throws(() => total(), RangeError);'),
};
const PASSING = { ...EMPTY, file: 'sum.mjs', rel_dest: 'witness-sum.mjs', run_cmd: 'node witness-sum.mjs', code: probeOf('assert.equal(total([1, 2]), 3);') };

function makeProject(t) {
  const outer = realpathSync(mkdtempSync(join(tmpdir(), 'modulator-witness-')));
  t.after(() => rmSync(outer, { recursive: true, force: true }));
  const dir = join(outer, 'repo');
  const write = (path, text) => {
    mkdirSync(dirname(join(dir, path)), { recursive: true });
    writeFileSync(join(dir, path), text);
  };
  write('package.json', '{ "type": "module" }\n');
  write('.gitignore', 'node_modules\n.env\n');
  write('src/total.mjs', ORIGINAL);
  const git = (...args) => execFileSync('git', args, { cwd: dir, encoding: 'utf8' });
  git('init', '-q', '-b', 'main');
  git('config', 'user.email', 'test@example.invalid');
  git('config', 'user.name', 'Test');
  git('add', '.');
  git('commit', '-q', '-m', 'init');
  return { outer, dir, write, git, scratch: join(outer, 'scratch') };
}

/**
 * Script the other model. Each search takes the next of `searches`: it runs `commands`, then saves the
 * probes and names them, or gives `reply`, `fail` or `hang`. `launches` holds what each search was given.
 */
function scriptSearches(searches) {
  const launches = [];
  function answer(request) {
    if (!request.results.length) {
      const cwd = /<cwd>\n(.*)\n<\/cwd>/.exec(request.system)?.[1];
      launches.push({ ...request, cwd, source: cwd && readFileSync(join(cwd, 'src/total.mjs'), 'utf8') });
    }
    const launch = launches.at(-1);
    launch.results = request.results;
    const result = searches[Math.min(launches.length - 1, searches.length - 1)] ?? {};
    const command = result.commands?.[request.results.length];
    if (command) return { tool: 'bash', args: typeof command === 'string' ? { command } : command, tokens: 0 };
    if (result.hang) return { hang: true };
    if (result.fail) return { error: result.fail };
    let reply = result.reply;
    if (reply === undefined) {
      const dir = JSON.parse(/Save it in ("[^"]+")/.exec(request.prompt)[1]);
      const fill = text => text.replaceAll('{repo}', launch.cwd).replaceAll('{witness}', dir);
      reply = { witnesses: (result.probes ?? []).map(({ code, saveIn = '{witness}', ...probe }) => {
        if (code !== undefined) {
          const file = join(fill(saveIn), probe.file);
          mkdirSync(dirname(file), { recursive: true });
          writeFileSync(file, fill(code));
        }
        return { ...probe, file: fill(probe.file), run_cmd: fill(probe.run_cmd) };
      }) };
    }
    return { text: typeof reply === 'string' ? reply : JSON.stringify(reply), tokens: (result.spend ?? 0.01) * 1000 };
  }
  return { launches, answer };
}

/** A local server for the searches, named in the `models.json` of a new agent folder. */
async function installStub(t, ws, searches, apiKey) {
  const script = scriptSearches(searches);
  const stub = await startStub(script.answer);
  t.after(() => stub.close());
  const agentDir = join(ws.outer, 'agent');
  stub.writeModels(agentDir, PROVIDERS, apiKey);
  return { ...script, agentDir };
}

/** Run `run` with these variables. `undefined` removes one. */
async function withEnv(env, run) {
  const before = Object.keys(env).map(name => [name, process.env[name]]);
  const set = (name, value) => {
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
  };
  for (const [name, value] of Object.entries(env)) set(name, value);
  try {
    return await run();
  } finally {
    for (const [name, value] of before) set(name, value);
  }
}

/** Search once, without a Pi session. */
async function search(t, probes, { change = BUGGY, setup, env, commands, hang, apiKey, ...options } = {}) {
  const ws = makeProject(t);
  ws.write('src/total.mjs', change);
  setup?.(ws);
  const stub = await installStub(t, ws, [{ probes, commands, hang }], apiKey);
  const params = { root: ws.dir, scratchDir: ws.scratch, model: 'other/extra', task: TASK, ...options };
  const found = await withEnv({ PI_CODING_AGENT_DIR: stub.agentDir, ...env }, () => findWitnesses(params));
  return { ws, launches: stub.launches, params, found, replay: () => replayWitnesses(found, params) };
}

const filesIn = dir => existsSync(dir) ? readdirSync(dir, { recursive: true, withFileTypes: true }).filter(entry => !entry.isDirectory()).map(entry => entry.name) : [];

// ---------------- Probe files ----------------

test('a probe is found in its folder or in the copy, and never elsewhere on the machine', { skip }, async t => {
  const outer = realpathSync(mkdtempSync(join(tmpdir(), 'modulator-probe-')));
  t.after(() => rmSync(outer, { recursive: true, force: true }));
  const dirs = { witnessDir: join(outer, 'probes'), advRepo: join(outer, 'copy') };
  for (const path of ['probes/a.mjs', 'copy/test/b.mjs', 'secret.txt']) {
    mkdirSync(dirname(join(outer, path)), { recursive: true });
    writeFileSync(join(outer, path), path);
  }
  symlinkSync(join(outer, 'secret.txt'), join(outer, 'probes/link.mjs'));
  const find = (file, relDest) => resolveProbeFile({ file, relDest }, dirs);
  const a = join(outer, 'probes/a.mjs');
  const b = join(outer, 'copy/test/b.mjs');
  assert.equal(await find(a), a);
  assert.equal(await find('a.mjs'), a);
  assert.equal(await find('/tmp/elsewhere/a.mjs'), a, 'by its name');
  assert.equal(await find('test/b.mjs'), b);
  assert.equal(await find('gone.mjs', 'test/b.mjs'), b);
  for (const [file, relDest] of [
    [join(outer, 'secret.txt')], ['../secret.txt'], ['link.mjs'], ['gone.mjs', '../secret.txt'], ['/etc/hosts'], ['test'],
  ]) assert.equal(await find(file, relDest), null, `${file} ${relDest}`);
});

test('a probe cannot be placed outside the copy or in its Git files', { skip }, t => {
  const outer = realpathSync(mkdtempSync(join(tmpdir(), 'modulator-dest-')));
  t.after(() => rmSync(outer, { recursive: true, force: true }));
  const repo = join(outer, 'copy');
  mkdirSync(repo);
  symlinkSync(outer, join(repo, 'out'));
  assert.equal(probeDestination(repo, 'test/new/a_test.py'), join(repo, 'test/new/a_test.py'));
  for (const path of ['../a', 'test/../../a', 'a\\..\\..\\b', '/tmp/a', 'C:\\a', '.git/hooks/x', 'sub/.GIT/x', 'out/a', '.', 'a\0b']) {
    assert.equal(probeDestination(repo, path), null, path);
  }
});

// ---------------- Two signals ----------------

test('only a probe that ran and failed counts', () => {
  const status = (output, rest = {}) => classifyProbe({ code: 1, timedOut: false, output, ...rest });
  assert.equal(status('AssertionError: 1 !== 0'), 'failed');
  assert.equal(status('', { code: null }), 'failed', 'a crash');
  assert.equal(status('waiting', { timedOut: true, code: null }), 'timeout');
  assert.equal(status('   Compiling serde v1.0\n', { timedOut: true, code: null }), 'probe-invalid', 'it was still compiling');
  assert.equal(status('ok', { code: 0 }), 'passed');
  assert.equal(status('bash: Befehl nicht gefunden', { code: 127 }), 'probe-invalid');
  assert.equal(classifyProbe({ launchError: 'spawn bash ENOENT', output: '' }), 'probe-invalid');
  for (const output of [
    'SyntaxError: Unexpected token', 'Error [ERR_MODULE_NOT_FOUND]: x', "Error: Cannot find module 'x'",
    "E   ModuleNotFoundError: No module named 'x'", 'ImportError: cannot import name', 'IndentationError: unexpected indent',
    'Interrupted: 1 error during collection', '** (CompileError) x.exs:1', '** (UndefinedFunctionError) function A.b/0',
    'error: could not compile `x`', 'error[E0425]: cannot find value', 'x.go:3:8: cannot find package "y"',
    'FAIL\texample.com/x [build failed]', '# command-line-arguments\n./w.go:5:2: undefined: Foo', 'sh: foo: command not found',
  ]) assert.equal(status(output), 'probe-invalid', output);
});

test('the reply can have prose around its list, but must be a finished answer', () => {
  const reply = (text, stopReason = 'stop') => parseWitnessReply({ role: 'assistant', stopReason, content: [{ type: 'text', text }] });
  const listed = reply(`I used {braces}.\n\`\`\`json\n${JSON.stringify({ witnesses: [EMPTY, null, { file: 'x' }, MISSING, PASSING, EMPTY] }, null, 2)}\n\`\`\``);
  assert.deepEqual(listed.map(witness => witness.file), ['empty.mjs', 'missing.mjs', 'sum.mjs'], 'complete entries, three at most');
  assert.equal(listed[0].quote, EMPTY.spec_quote);
  assert.deepEqual(reply('{"witnesses": []}'), []);
  for (const text of ['All good.', '{"witnesses": "none"}', '{"witnesses": [']) assert.equal(reply(text), null, text);
  assert.equal(reply('{"witnesses": []}', 'length'), null);
});

// node --test --test-name-pattern='escapes that JSON does not allow' test/witness.test.mjs
test('a shell command in the reply can have escapes that JSON does not allow', () => {
  const text = String.raw`{"witnesses": [{"file": "a.mjs", "run_cmd": "COST=\$5 node a.mjs --match '\d+' \"x\""}]}`;
  assert.throws(() => JSON.parse(text));
  const [witness] = parseWitnessReply({ role: 'assistant', stopReason: 'stop', content: [{ type: 'text', text }] });
  assert.equal(witness.runCmd, String.raw`COST=\$5 node a.mjs --match '\d+' "x"`);
});

test('review test scope protects witness search and replay while allowing a focused probe', { skip }, async t => {
  const { found, launches, replay } = await search(t, [EMPTY], {
    commands: ['echo started > suite-started && npm test', 'test ! -e suite-started && echo clean'],
  });
  t.after(() => found.dispose());
  assert.match(launches[0].results[0], /full suite/);
  assert.match(launches[0].results[1], /clean/);
  assert.equal(found.witnesses.length, 1);
  found.witnesses[0].runCmd = 'npm test';
  assert.deepEqual(await replay(), { witnesses: [], invalid: 1 });
});

test('probes that pass, cannot load or replace a project file are dropped, and real failures stay', { skip }, async t => {
  const { ws, found, replay } = await search(t, [
    PASSING,
    { ...EMPTY, file: 'broken.mjs', rel_dest: 'broken.mjs', run_cmd: 'node broken.mjs', code: "import './missing-file.mjs';\n" },
    EMPTY,
  ]);
  assert.deepEqual(found.witnesses.map(witness => witness.file), ['empty.mjs']);
  assert.match(found.witnesses[0].run.output, /Reduce of empty array/);
  assert.equal(found.usage.spend_usd, 0.01);
  assert.equal(ws.git('status', '--porcelain'), ' M src/total.mjs\n');

  // The probe that the builder can reach is not what runs, and its own file at that path is not either.
  writeFileSync(found.witnesses[0].path, '');
  ws.write('witness-empty.mjs', '');
  assert.equal((await replay()).witnesses.length, 1);
  ws.write('src/total.mjs', FIXED);
  assert.deepEqual((await replay()).witnesses, []);
  assert.equal(readFileSync(join(ws.dir, 'witness-empty.mjs'), 'utf8'), '');
  found.dispose();
  assert.deepEqual(filesIn(ws.scratch), []);

  const { ws: other, found: none } = await search(t, [
    { ...EMPTY, rel_dest: '../escaped.mjs' },
    { ...EMPTY, file: 'total.mjs', rel_dest: 'src/total.mjs', run_cmd: 'node src/total.mjs', code: 'process.exit(1);\n' },
    { ...EMPTY, file: '/etc/hosts', code: undefined },
  ]);
  assert.deepEqual(none.witnesses, []);
  assert.deepEqual(filesIn(other.scratch), [], 'nothing stays behind');
});

test('replay cannot overwrite a file through a replaced probe or folder', { skip }, async t => {
  const { ws, found, replay } = await search(t, [EMPTY]);
  const { path } = found.witnesses[0];
  const target = join(ws.dir, 'src/total.mjs');
  for (const link of [symlinkSync, linkSync]) {
    unlinkSync(path);
    link(target, path);
    assert.equal((await replay()).witnesses.length, 1);
    assert.equal(readFileSync(target, 'utf8'), BUGGY);
  }
  renameSync(dirname(path), dirname(path) + '-old');
  symlinkSync(ws.dir, dirname(path));
  assert.match((await replay()).skipped, /probe folder changed/);
  assert.equal(existsSync(join(ws.dir, EMPTY.file)), false);
  found.dispose();
});

test('a probe saved only in the copy, or with the path of the copy in it, still runs', { skip }, async t => {
  const { found } = await search(t, [
    { ...EMPTY, file: 'nested.mjs', saveIn: '{repo}', rel_dest: '', run_cmd: 'cd {repo} && node nested.mjs' },
    { ...EMPTY, rel_dest: '', run_cmd: 'node {witness}/empty.mjs', code: "const { total } = await import(process.cwd() + '/src/total.mjs');\nconst at = '{repo}';\nif (total([]) !== 0) throw new Error(at);\n" },
  ]);
  assert.deepEqual(found.witnesses.map(witness => witness.relDest), ['nested.mjs', '']);
  assert.equal(found.witnesses[0].runCmd, 'cd . && node nested.mjs');
  assert.match(found.witnesses[1].code, /const at = '\.';/);
  found.dispose();
});

test('a long probe budget allows the command to report its actual failure', { skip }, async t => {
  const { found } = await search(t, [EMPTY], { probeTimeoutMs: 30 * 86_400_000 });
  t.after(() => found.dispose());
  assert.equal(found.witnesses[0].run.status, 'failed');
  assert.match(found.witnesses[0].run.output, /Reduce of empty array/);
});

test('a probe that hangs is a witness, and what it started is stopped', { skip }, async t => {
  const code = "import { spawn } from 'node:child_process';\nconst child = spawn('sleep', ['60'], { detached: true, stdio: 'inherit' });\nconsole.log('PID ' + child.pid);\nsetTimeout(() => {}, 60_000);\n";
  const { found } = await search(t, [{ ...EMPTY, code }], { probeTimeoutMs: 1500 });
  assert.equal(found.witnesses[0].run.status, 'timeout');
  const pid = Number(/PID (\d+)/.exec(found.witnesses[0].run.output)[1]);
  assert.throws(() => process.kill(pid, 0), { code: 'ESRCH' });
  found.dispose();
});

// ---------------- Isolation ----------------

// node --test --test-name-pattern='editable Python install' test/witness.test.mjs
test('an editable Python install in a copied virtual environment imports the copy, not the checkout', t => {
  const root = mkdtempSync(join(tmpdir(), 'witness-editable-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const checkout = join(parse(root).root, 'checkout');
  const copy = join(root, 'copy');
  for (const dir of [join(copy, 'src'), join(copy, 'packages', 'two', 'src'), join(copy, '.venv', 'bin'), join(copy, '.venv', 'lib', 'python3.12', 'site-packages')]) {
    mkdirSync(dir, { recursive: true });
  }
  const site = join(copy, '.venv', 'lib', 'python3.12', 'site-packages');
  writeFileSync(join(site, '_editable_impl_one.pth'), `${join(checkout, 'src')}\n`);
  // The top folder, a folder missing from the copy and a path outside the checkout are not named.
  writeFileSync(join(site, '_editable_impl_two.pth'), `${join(checkout, 'packages', 'two', 'src')}\n${checkout}\n${join(checkout, 'gone')}\n${join(root, 'elsewhere')}\nimport _virtualenv\n`);

  const originalVenv = join(checkout, '.venv');
  for (const activation of [`VIRTUAL_ENV='${originalVenv}'\nexport VIRTUAL_ENV`, `    export VIRTUAL_ENV=${originalVenv}`]) {
    writeFileSync(join(copy, '.venv', 'bin', 'activate'), activation + '\n');
    const env = isolatedEnv({ PYTHONPATH: '/kept' }, copy);
    assert.deepEqual(env.PYTHONPATH.split(delimiter), [join(copy, 'src'), join(copy, 'packages', 'two', 'src'), '/kept'], activation);
  }
  assert.equal(isolatedEnv({}, join(root, 'no-venv')).PYTHONPATH, undefined);
});

test('only the selected provider gets its own credentials and probes get none', () => {
  const env = { PGPASSWORD: 'db', MYSQL_PWD: 'db', GITHUB_TOKEN: 'unrelated', COPILOT_GITHUB_TOKEN: 'copilot',
    AZURE_CLIENT_SECRET: 'unrelated', OPENAI_API_KEY: 'unrelated', AZURE_OPENAI_API_KEY: 'azure' };
  const included = model => {
    const filtered = isolatedEnv(env, '/copy', model);
    return Object.keys(env).filter(name => name in filtered);
  };
  assert.deepEqual(included('github-copilot/one'), ['COPILOT_GITHUB_TOKEN']);
  assert.deepEqual(included('azure/one'), ['AZURE_OPENAI_API_KEY']);
  assert.deepEqual(included(null), []);
});

test('copies hold the changes and dependencies but no ignored secrets, and the checkout and its index stay as they were', { skip }, async t => {
  const usesDependency = { ...EMPTY, code: `import 'dep';\n${EMPTY.code}` };
  let index;
  const { ws, launches, found } = await search(t, [usesDependency], {
    commands: ['env; echo ---; ls -A'], apiKey: '$OTHER_API_KEY',
    env: {
      OTHER_API_KEY: 'needed', UNRELATED_TOKEN: 'hidden', DATABASE_URL: 'postgres://u:hidden@h/db', MODULATOR_STATE_DIR: '/state',
      PI_MODULATOR_AB_STAGE: 'control', GIT_AUTHOR_NAME: 'x',
    },
    setup(project) {
      project.write('node_modules/dep/index.js', 'export default 1;\n');
      project.write('node_modules/dep/package.json', '{ "type": "module" }\n');
      project.write('.env', 'SECRET=1\n');
      project.write('new file.txt', 'NEW\n');
      utimesSync(join(project.dir, 'package.json'), new Date(0), new Date(0)); // Touched, not changed.
      index = readFileSync(join(project.dir, '.git/index'));
    },
  });
  assert.equal(found.witnesses.length, 1);
  const [launch] = launches;
  const [variables, listed] = launch.results[0].split('\n---\n');
  const commandEnv = Object.fromEntries(variables.split('\n').map(line => [line.split('=', 1)[0], line.slice(line.indexOf('=') + 1)]));
  assert.ok(launch.cwd.startsWith(ws.scratch) && commandEnv.PWD === launch.cwd);
  assert.equal(launch.source, BUGGY);
  const files = listed.split('\n');
  assert.ok(files.includes('node_modules') && files.includes('new file.txt') && !files.includes('.env'));
  assert.equal(commandEnv.MODULATOR_REVIEW_DEPTH, '1');
  // The request carries the credential of the provider, and no command does.
  assert.equal(launch.authorization, 'Bearer needed');
  for (const name of ['OTHER_API_KEY', 'UNRELATED_TOKEN', 'DATABASE_URL', 'MODULATOR_STATE_DIR', 'PI_MODULATOR_AB_STAGE', 'GIT_AUTHOR_NAME']) {
    assert.equal(commandEnv[name], undefined, name);
  }
  assert.equal(isolatedEnv({ OTHER_API_KEY: 'x' }, '/copy').OTHER_API_KEY, undefined, 'a probe gets no credentials at all');
  assert.ok(index.equals(readFileSync(join(ws.dir, '.git/index'))));
  assert.equal(ws.git('status', '--porcelain'), ' M src/total.mjs\n?? "new file.txt"\n');
  assert.deepEqual(filesIn(join(ws.scratch, 'witness')), ['empty.mjs'], 'only the frozen probe stays');
  found.dispose();
});

// ---------------- Commands of a search ----------------

const alive = pid => {
  try { return process.kill(pid, 0); } catch { return false; }
};
/** Wait for a killed process to be gone from the table. */
async function ended(pid) {
  for (let i = 0; i < 100 && alive(pid); i += 1) await sleep(20);
  return !alive(pid);
}
const pidIn = (text, name) => Number(new RegExp(`${name} (\\d+)`).exec(text)[1]);
// One process stays in the group of its shell, one leaves it, and one keeps the output of its command open.
// The one that leaves is found by its environment, which macOS does not show for its own programs such as `sleep`.
const SERVERS = `sleep 60 > /dev/null 2>&1 & echo $! > group.pid; echo GROUP $!
node -e "const child = require('node:child_process').spawn(process.execPath, ['-e', 'setTimeout(() => {}, 60_000)'], { detached: true, stdio: 'ignore' }); child.unref(); console.log('APART', child.pid)"`;
const HELD = 'sleep 60 & echo HELD $!';

// node --test --test-name-pattern='live shell' test/witness.test.mjs
test('a live shell keeps background jobs reachable after reporting the command status', async t => {
  const { dir } = makeProject(t);
  // Exercise the Windows shell protocol on POSIX too. Use native PIDs even in Git Bash.
  const shell = searchShell(piAgent, dir, isolatedEnv(process.env, dir), { waitForJobs: true });
  t.after(() => shell.stop());
  const command = `node -e "require('fs').writeFileSync('server.pid', process.pid + ' ' + process.ppid); setTimeout(() => {}, 30000)" >/dev/null 2>&1 &
echo started >&2
exit 3`;
  const result = await shell.tool.execute('start', { command, timeout: 5 });
  assert.match(result.content[0].text, /started[^]*exited with code 3/);
  const file = join(dir, 'server.pid');
  for (let i = 0; i < 100 && !existsSync(file); i++) await sleep(20);
  const [server, parent] = readFileSync(file, 'utf8').split(' ').map(Number);
  assert.ok(parent > 1 && alive(server) && alive(parent));
  shell.stop();
  assert.ok(await ended(server));
});

// node --test --test-name-pattern='background processes' test/witness.test.mjs
test('background processes live from one command to the next and are gone when the search ends', { skip }, async t => {
  const { launches, found } = await search(t, [], {
    commands: [SERVERS, HELD, 'kill -0 "$(cat group.pid)" && echo STILL', { command: 'echo begun; sleep 60', timeout: 1 }, 'exit 3'],
  });
  assert.equal(found.skipped, undefined);
  const [servers, held, still, late, failed] = launches[0].results;
  assert.match(still, /STILL/);
  assert.match(late, /begun[^]*timed out after 1 seconds/);
  assert.match(failed, /exited with code 3/);
  for (const [text, name] of [[servers, 'GROUP'], [servers, 'APART'], [held, 'HELD']]) assert.ok(await ended(pidIn(text, name)), name);
});

test('an abort stops what the search started', { skip }, async t => {
  const ws = makeProject(t);
  ws.write('src/total.mjs', BUGGY);
  const stub = await installStub(t, ws, [{ commands: [SERVERS, 'sleep 60 & echo $! > running; wait'] }]);
  const cancel = new AbortController();
  let running = 0; // Abort while a command runs.
  const timer = setInterval(() => {
    const file = join(stub.launches[0]?.cwd ?? ws.outer, 'running');
    if (!existsSync(file)) return;
    running = Number(readFileSync(file, 'utf8'));
    if (running) cancel.abort();
  }, 20);
  t.after(() => clearInterval(timer));
  const found = await withEnv({ PI_CODING_AGENT_DIR: stub.agentDir }, () => findWitnesses({
    root: ws.dir, scratchDir: ws.scratch, model: 'other/extra', task: TASK, signal: cancel.signal,
  }));
  assert.equal(found.skipped, 'it was cancelled');
  const [servers] = stub.launches[0].results;
  for (const pid of [pidIn(servers, 'GROUP'), pidIn(servers, 'APART'), running]) assert.ok(await ended(pid));
  assert.deepEqual(filesIn(ws.scratch), []);
});

/** A folder with only these programs, so that a PATH can leave the others out. */
function programs(ws, names) {
  const bin = join(ws.outer, 'bin');
  mkdirSync(bin);
  for (const name of names) {
    const path = name === 'node' ? process.execPath : execFileSync('which', [name], { encoding: 'utf8' }).trim();
    symlinkSync(path, join(bin, name));
  }
  return bin;
}

// A macOS sandbox refuses `ps`, and a benchmark runs in one without `pi` on its PATH.
test('a search needs no `pi` on PATH, and stops a background command where `ps` cannot run', { skip }, async t => {
  const ws = makeProject(t);
  ws.write('src/total.mjs', BUGGY);
  const PATH = programs(ws, ['git', 'bash', 'sleep', 'node']);
  answerNpmRoot(PATH, piAgent);
  const stub = await installStub(t, ws, [{ commands: ['command -v pi || echo NONE', 'sleep 60 > /dev/null 2>&1 & echo GROUP $!'], probes: [EMPTY] }]);
  const found = await withEnv({ PI_CODING_AGENT_DIR: stub.agentDir, PATH }, () => findWitnesses({
    root: ws.dir, scratchDir: ws.scratch, model: 'other/extra', task: TASK,
  }));
  assert.equal(found.witnesses.length, 1, found.skipped);
  const [none, server] = stub.launches[0].results;
  assert.match(none, /NONE/);
  assert.ok(await ended(pidIn(server, 'GROUP')));
  found.dispose();
});

test('a search offers no tool that could start a file of the copy', { skip }, async t => {
  const { launches } = await search(t, []);
  assert.deepEqual(launches[0].tools, TOOLS);
  const relative = await search(t, [], { env: { PATH: `.${delimiter}${process.env.PATH}` } });
  assert.deepEqual(relative.launches[0].tools, ['read', 'bash', 'write', 'ls']);
});

// node --test --test-name-pattern='timeout survives' test/witness.test.mjs
test('a witness search timeout survives cancellation during shutdown', async t => {
  const ws = makeProject(t);
  ws.write('src/total.mjs', BUGGY);
  const parent = new AbortController();
  const guard = setTimeout(() => parent.abort(), 5000);
  t.after(() => clearTimeout(guard));
  const found = await findWitnesses({
    root: ws.dir, scratchDir: ws.scratch, model: 'other/extra', task: TASK, timeoutMs: 5, signal: parent.signal,
    async runSearch({ signal }) {
      await once(signal, 'abort');
      parent.abort();
      return {};
    },
  });
  assert.match(found.skipped, /more than 5 ms/);
  assert.deepEqual(filesIn(ws.scratch), []);
});

test('an exhausted search budget skips the witness request', async t => {
  const ws = makeProject(t);
  ws.write('src/total.mjs', BUGGY);
  const runSearch = t.mock.fn(async () => ({}));
  const found = await findWitnesses({
    root: ws.dir, scratchDir: ws.scratch, model: 'other/extra', task: TASK, timeoutMs: 0, runSearch,
  });
  assert.equal(runSearch.mock.callCount(), 0);
  assert.match(found.skipped, /time limit/);
});

test('a search that takes too long stops at its time limit', { skip }, async t => {
  const { found, ws } = await search(t, [], { hang: true, timeoutMs: 1500 });
  assert.match(found.skipped, /more than 1500 ms/);
  assert.deepEqual(filesIn(ws.scratch), []);
});

test('a message without a price leaves the cost of a search unknown', () => {
  const usage = createUsageCounter();
  assert.equal(usage.add({ usage: { input: 1, cost: { total: 0.5 } } }).spend_usd, 0.5);
  assert.equal(usage.add({ usage: { input: 1 } }).spend_usd, null);
});

test('a search that cannot run gives a reason and leaves no files', { skip }, async t => {
  const reason = async options => {
    const { ws, found } = await search(t, [EMPTY], options);
    assert.deepEqual(filesIn(ws.scratch), []);
    return found.skipped;
  };
  assert.match(await reason({ task: ' ' }), /no spec and no user message/);
  assert.match(await reason({ change: ORIGINAL }), /no change/);
  assert.match(await reason({ remainingMs: 0 }), /time limit/);
  assert.match(await reason({ signal: AbortSignal.abort() }), /cancelled/);
  assert.match(await reason({ task: 'x'.repeat(700_000) }), /too large/);
});

test('a large repository change is still checked by the witness adversary', { skip }, async t => {
  const { ws, found } = await search(t, [EMPTY], { setup: ws => ws.write('large.txt', 'x'.repeat(700_000)) });
  assert.equal(found.skipped, undefined);
  assert.equal(found.witnesses.length, 1);
  assert.equal(found.witnesses[0].run.status, 'failed');
  found.dispose();
  assert.deepEqual(filesIn(ws.scratch), []);
});

// ---------------- Pi sessions ----------------

const edit = content => () => piAi.fauxAssistantMessage([piAi.fauxToolCall('write', { path: 'src/total.mjs', content })], { stopReason: 'toolUse' });
const complete = (args = {}) => () => piAi.fauxAssistantMessage([
  piAi.fauxToolCall('modulator_complete_build', { summary: 'Done', ...args }),
], { stopReason: 'toolUse' });
const say = text => () => piAi.fauxAssistantMessage(text);

/** Run a Pi session with the real extension. */
async function build(t, {
  searches, reviews = [{ verdict: 'pass', findings: [] }], responses, prompts = [TASK], env = {}, flags = {}, config = {}, files = {}, argv = [], switchTo,
} = {}) {
  const ws = makeProject(t);
  for (const [path, text] of Object.entries(files)) ws.write(path, text);
  const stub = await installStub(t, ws, searches ?? []);
  const { agentDir } = stub;
  const userConfig = join(ws.outer, 'user-config.json');
  writeFileSync(userConfig, JSON.stringify({ witness_models: 'other/one', ...config }));
  const processArgv = process.argv;
  process.argv = [...processArgv, ...argv];
  try {
    return await withEnv({
      PI_CODING_AGENT_DIR: agentDir, MODULATOR_STATE_DIR: join(ws.outer, 'state'),
      MODULATOR_ROLE: 'build', MODULATOR_USER_CONFIG: userConfig, ...(typeof env === 'function' ? env(ws) : env),
    }, async () => {
      const ids = ['deepseek/deepseek-v3.2', switchTo].filter(Boolean);
      const faux = piAi.fauxProvider({ provider: 'openrouter', models: ids.map(id => ({ id, reasoning: true })) });
      const contexts = [];
      const checks = { reviews: [], looks: [] };
      let builder = null;
      // Requests of another session are a search by the build's own model, a review, or a second look,
      // which has no tools.
      const answer = (context, options, state, model) => {
        if (options.sessionId === builder.sessionId) {
          const respond = responses[contexts.push(structuredClone(context)) - 1];
          if (!respond) throw new Error('No more faux responses queued');
          return respond(context);
        }
        const { content } = context.messages.find(message => message.role === 'user');
        const prompt = typeof content === 'string' ? content : content.map(block => block.text ?? '').join('');
        if (prompt.includes('adversarial verification engineer')) {
          return piAi.fauxAssistantMessage(stub.answer({
            model: `${model.provider}/${model.id}`, thinking: options.reasoning, prompt, system: '', results: [],
          }).text);
        }
        const kind = context.messages.some(message => message.toolsAdded?.length) ? 'reviews' : 'looks';
        checks[kind].push(context);
        const reply = kind === 'looks' ? { requirements: [{ requirement: '0 for an empty list', why: 'No start value' }] }
          : reviews[Math.min(checks.reviews.length, reviews.length) - 1];
        return piAi.fauxAssistantMessage(JSON.stringify(reply));
      };
      const others = [['own', 'review'], ['looker', 'look']]
        .map(([provider, id]) => piAi.fauxProvider({ provider, models: [{ id, reasoning: true }] }));
      const modelRuntime = await piAgent.ModelRuntime.create({
        authPath: join(agentDir, 'auth.json'), modelsPath: join(agentDir, 'models.json'), allowModelNetwork: false,
      });
      for (const each of [faux, ...others]) {
        each.setResponses(Array(40).fill(answer));
        modelRuntime.registerNativeProvider(each.provider);
      }
      const resourceLoader = new piAgent.DefaultResourceLoader({
        cwd: ws.dir, agentDir, noExtensions: true, noSkills: true, additionalExtensionPaths: [EXTENSION],
      });
      await resourceLoader.reload();
      assert.deepEqual(resourceLoader.getExtensions().errors, []);
      const { session } = await piAgent.createAgentSession({
        cwd: ws.dir, agentDir, modelRuntime, resourceLoader, model: modelRuntime.getModel('openrouter', 'deepseek/deepseek-v3.2'),
        sessionManager: piAgent.SessionManager.inMemory(),
      });
      builder = session;
      for (const [name, value] of Object.entries(typeof flags === 'function' ? flags(ws) : flags)) {
        session.extensionRunner.setFlagValue(name, value);
      }
      const notices = [];
      const uiContext = { notify: message => notices.push(message), setStatus() {}, setWidget() {}, setWorkingMessage() {}, setTitle() {} };
      await session.bindExtensions({ uiContext });
      if (switchTo) await session.setModel(modelRuntime.getModel('openrouter', switchTo));
      const finishes = [];
      const reads = [];
      session.subscribe(({ type, message }) => {
        if (type !== 'message_end' || message.role !== 'toolResult') return;
        const result = { text: message.content.map(block => block.text ?? '').join('\n'), details: message.details ?? {} };
        if (message.toolName === 'modulator_complete_build') finishes.push(result);
        else if (message.toolName === 'read') reads.push(result.text);
      });
      for (const prompt of prompts) await session.prompt(prompt);
      const probes = () => filesIn(join(agentDir, 'modulator-v2-scratch')).filter(name => name.endsWith('.mjs'));
      return { ws, contexts, finishes, reads, notices, left: probes, searches: stub.launches, ...checks, status: ws.git('status', '--porcelain') };
    });
  } finally {
    process.argv = processArgv;
  }
}
const CLOSING = 'Verify each observation against the specification, fix any genuine defect, and leave code that already follows the specification as it is. Do not modify the witness files.';

test('a confirmed witness holds the build once, and the build ends when the frozen probe passes', { skip }, async t => {
  let path;
  const run = await build(t, {
    searches: [{ probes: [EMPTY] }],
    responses: [
      edit(BUGGY), complete(),
      context => {
        path = /saved outside the project as (\S+)/.exec(JSON.stringify(context.messages.at(-1)))[1];
        return piAi.fauxAssistantMessage([piAi.fauxToolCall('read', { path })], { stopReason: 'toolUse' });
      },
      edit(FIXED), complete(),
    ],
    flags: { 'modulator-witness': 'other/one:max' },
  });
  assert.deepEqual([run.searches.length, run.reviews.length], [1, 0], 'it replaces the review by the same model');
  const [launch] = run.searches;
  assert.deepEqual([launch.model, launch.thinking], ['other/one', 'high']);
  assert.deepEqual(launch.tools, TOOLS, 'no extension adds its own');
  assert.ok(launch.prompt.includes(TASK), 'without a spec it gets the user\'s messages');

  const [held, done] = run.finishes;
  assert.match(held.text, /^\[modulator witness\] /);
  for (const part of ['1.1 Sum', '0 for an empty list', 'An empty list throws', 'node witness-empty.mjs', 'assert.equal(total([]), 0);', 'Reduce of empty array']) {
    assert.ok(held.text.includes(part), part);
  }
  assert.ok(held.text.endsWith(CLOSING));
  assert.doesNotMatch(held.text, /must fix|blocking|needs-fix/i);
  assert.deepEqual([held.details.witness.model, held.details.witness.replay, held.details.witness.witnesses.length], ['other/one', false, 1]);
  assert.ok(run.reads[0].includes('total([])'), 'the agent can read the whole probe');
  assert.equal(done.details.ok, true, done.text);
  assert.deepEqual([run.notices, run.left(), run.status], [[], [], ' M src/total.mjs\n']);
});

test('a build without a confirmed witness is not interrupted', { skip }, async t => {
  for (const probes of [[], [PASSING], [{ ...EMPTY, code: 'import x from;\n' }]]) {
    const run = await build(t, { searches: [{ probes }], responses: [edit(FIXED), complete()] });
    assert.deepEqual([run.searches.length, run.reviews.length, run.finishes.length], [1, 0, 1]);
    assert.equal(run.finishes[0].details.ok, true, run.finishes[0].text);
    assert.deepEqual([run.notices, run.left(), run.status], [[], [], ' M src/total.mjs\n']);
  }
});

test('a partial repair is held once more with only what still fails, and never a third time', { skip }, async t => {
  const run = repair => build(t, {
    searches: [{ probes: [EMPTY, MISSING] }],
    responses: [edit(BUGGY), complete(), edit(FIXED), complete(), edit(repair), complete()],
  });
  const fixed = await run(FIXED_ALL);
  assert.equal(fixed.finishes.length, 3);
  const replay = fixed.finishes[1];
  assert.match(replay.text, /^\[modulator witness: replay\].*Still failing: 1 of 2\./);
  assert.ok(replay.text.includes('A missing list gives a TypeError') && !replay.text.includes('An empty list throws'));
  assert.ok(replay.text.endsWith(CLOSING));
  assert.equal(replay.details.witness.replay, true);
  assert.equal(fixed.finishes[2].details.ok, true, fixed.finishes[2].text);
  assert.deepEqual([fixed.searches.length, fixed.notices], [1, []]);

  const unfixed = await run(PARTIAL);
  assert.equal(unfixed.finishes[2].details.ok, true, 'the build is not trapped');
  assert.equal(unfixed.notices.length, 1);
  assert.match(unfixed.notices[0], /still fail.*An empty list throws \| A missing list/);
  assert.deepEqual(unfixed.left(), []);
});

test('an agent that keeps its code can finish at once, and the user learns what still fails', { skip }, async t => {
  const run = await build(t, { searches: [{ probes: [EMPTY] }], responses: [edit(BUGGY), complete(), complete()] });
  assert.equal(run.finishes[1].details.ok, true, run.finishes[1].text);
  assert.match(run.notices.join(), /These probes of other\/one still fail on the version checked.*An empty list throws/);
});

test('reports the first failure while the second witness still holds the build', { skip }, async t => {
  const run = await build(t, {
    flags: { 'modulator-witness': 'other/one,third/two' }, searches: [{ probes: [EMPTY] }, { probes: [MISSING] }],
    responses: [edit(BUGGY), complete(), complete(), edit(FIXED_ALL), complete()],
  });
  assert.equal(run.finishes[1].details.witness.model, 'third/two');
  assert.equal(run.finishes[2].details.ok, true);
  assert.equal(run.notices.length, 1);
  assert.match(run.notices[0], /other\/one still fail.*An empty list throws/);
  assert.doesNotMatch(run.notices[0], /agent finished/i);
});

test('a second model checks the repaired change without seeing the first model\'s probes', { skip }, async t => {
  const run = await build(t, {
    flags: { 'modulator-witness': 'other/one, third/two:low' }, searches: [{ probes: [EMPTY] }, { probes: [MISSING] }],
    responses: [edit(BUGGY), complete(), edit(FIXED), complete(), edit(FIXED_ALL), complete()],
  });
  assert.deepEqual(run.searches.map(launch => [launch.model, launch.thinking]).at(1), ['third/two', 'low']);
  assert.equal(run.searches.length, 2);
  assert.equal(run.searches[1].source, FIXED);
  assert.doesNotMatch(run.searches[1].prompt, /An empty list throws|witness-empty/);
  assert.match(run.finishes[1].text, /^\[modulator witness\] A separate verifier \(third\/two\)/);
  assert.equal(run.finishes[2].details.ok, true, run.finishes[2].text);
  assert.deepEqual([run.notices, run.left()], [[], []]);
});

test('the second model still checks after the first one finds nothing or fails', { skip }, async t => {
  for (const first of [{ probes: [] }, { fail: 'no access' }]) {
    const run = await build(t, {
      flags: { 'modulator-witness': 'other/one,third/two' }, searches: [first, { probes: [EMPTY] }],
      responses: [edit(BUGGY), complete(), edit(FIXED), complete()],
    });
    assert.match(run.finishes[0].text, /third\/two/);
    assert.equal(run.finishes[1].details.ok, true);
    assert.equal(run.notices.length, first.fail ? 1 : 0);
  }
});

for (const [name, search, flags, reason] of [
  ['refuses the request', { fail: 'no access' }, {}, /could not run the search: .*no access/],
  ['answers with prose', { reply: 'Looks fine.' }, {}, /no list of witnesses/],
]) {
  test(`a model that ${name} does not hold the build`, { skip }, async t => {
    const run = await build(t, { searches: [search], flags, responses: [edit(BUGGY), complete()] });
    assert.equal(run.finishes[0].details.ok, true, run.finishes[0].text);
    assert.equal(run.notices.length, 1);
    assert.match(run.notices[0], reason);
    assert.deepEqual(run.left(), []);
  });
}

function studyRows(run) {
  return readFileSync(join(run.ws.outer, 'state', 'ab-build.jsonl'), 'utf8').trim().split('\n').map(line => JSON.parse(line));
}

// node --test --test-name-pattern='inconclusive witness' test/witness.test.mjs
test('Pi reports inconclusive witness replays and holds only confirmed failures', { skip }, async t => {
  const alias = 'export { total as sum };\n';
  const empty = { ...EMPTY, code: EMPTY.code.replace('{ total }', '{ sum as total }') };
  const replay = (...responses) => build(t, {
    env: { PI_MODULATOR_AB_STAGE: 'build' }, searches: [{ probes: [empty, MISSING] }],
    responses: [edit(BUGGY + alias), complete(), ...responses],
  });
  const outcomes = run => ({
    counts: studyRows(run).filter(row => row.check === 'witness replay').map(row => [row.found, row.invalid]),
    warnings: run.notices.length,
  });

  const invalid = await replay(edit('export default () => 0;\n'), complete());
  const mixed = await replay(edit(FIXED), complete(), edit(FIXED_ALL + alias), complete());

  assert.equal(invalid.finishes[1].details.ok, true);
  assert.equal(mixed.finishes[1].details.witness.witnesses.length, 1);
  assert.equal(mixed.finishes[2].details.ok, true);
  assert.deepEqual(outcomes(invalid), { counts: [[0, 2]], warnings: 1 });
  assert.deepEqual(outcomes(mixed), { counts: [[1, 1], [0, 0]], warnings: 1 });
});

// node --test --test-name-pattern='witnesses that reach the spending limit' test/witness.test.mjs
test('witnesses that reach the spending limit are not delivered', { skip }, async t => {
  const limits = { schema_version: 'pathguided-modulator-config/v2', budgets: { parent_task_limits: { max_spend_usd: 0.5 } } };
  const run = await build(t, {
    env: { PI_MODULATOR_AB_STAGE: 'build' }, config: { witness_models: 'other/one,third/two:low' },
    files: { '.modulator/config.json': JSON.stringify(limits) }, searches: [{ probes: [EMPTY], spend: 0.6 }], responses: [edit(BUGGY), complete()],
  });
  assert.equal(run.finishes[0].details.ok, true);
  assert.match(run.notices.join(), /spending limit/);
  assert.deepEqual(run.left(), []);
  assert.equal(run.searches.length, 1);
  const checks = studyRows(run).filter(row => row.type === 'extra_check');
  assert.deepEqual(checks.map(row => [row.model, row.usage?.spend_usd, row.found, row.skipped]), [
    ['other/one', 0.6, 1, 'it reached the spending limit'],
    ['third/two', undefined, null, 'the spending limit was reached'],
  ]);
});

test('with its own review model the review runs first, and the witness check follows its pass or the repair', { skip }, async t => {
  const config = { review_model: 'own/review' };
  const passed = await build(t, { config, searches: [{ probes: [EMPTY] }], responses: [edit(BUGGY), complete(), edit(FIXED), complete()] });
  assert.deepEqual([passed.reviews.length, passed.searches.length], [2, 1]);
  assert.match(passed.finishes[0].text, /^\[modulator witness\]/);
  assert.equal(passed.finishes[1].details.ok, true, passed.finishes[1].text);

  const repaired = await build(t, {
    config, searches: [{ probes: [MISSING] }],
    reviews: [{ verdict: 'needs-fix', findings: [{ severity: 'HIGH', summary: 'An empty list throws' }] }, { verdict: 'pass', findings: [] }],
    responses: [edit(BUGGY), complete(), edit(FIXED), complete({ fixed_findings: [1] }), edit(FIXED_ALL), complete()],
  });
  assert.equal(repaired.reviews.length, 2);
  assert.equal(repaired.searches[0].source, FIXED);
  assert.match(repaired.finishes[1].text, /^\[modulator witness\]/);
  assert.equal(repaired.finishes[2].details.ok, true, repaired.finishes[2].text);
  assert.deepEqual(repaired.finishes[2].details.reportedFixes, [1]);
});

// node --test --test-name-pattern='log of a study' test/witness.test.mjs
test('the log of a study has the cost and outcome of each check by another model', { skip }, async t => {
  const run = await build(t, {
    env: { PI_MODULATOR_AB_STAGE: 'build' }, config: { review_model: 'own/review', second_look_model: 'looker/look' },
    searches: [{ probes: [EMPTY] }], responses: [edit(BUGGY), complete(), complete(), edit(FIXED), complete()],
  });
  const rows = studyRows(run);
  assert.deepEqual(rows.filter(row => row.type !== 'finish').map(row => [row.type, row.check, row.model, row.found, row.skipped]), [
    ['activated', undefined, undefined, undefined, undefined],
    ['review', undefined, undefined, undefined, undefined],
    ['extra_check', 'second look', 'looker/look', 1, null],
    ['extra_check', 'witness check', 'other/one', 1, null],
    ['review', undefined, undefined, undefined, undefined],
    ['extra_check', 'witness replay', null, 0, null],
  ]);
  const paid = rows.filter(row => row.type === 'extra_check').map(row => typeof row.usage?.spend_usd);
  assert.deepEqual(paid, ['number', 'number', 'undefined']);
});

// node --test --test-name-pattern='study log attributes' test/witness.test.mjs
test('the study log attributes a paid malformed reply and omits a duplicate witness', { skip }, async t => {
  const own = 'openrouter/deepseek/deepseek-v3.2';
  const run = await build(t, {
    env: { PI_MODULATOR_AB_STAGE: 'build' }, config: { witness_models: `self:low,${own}` },
    searches: [{ reply: 'Looks\nfine.\x07' }], responses: [edit(BUGGY), complete()],
  });
  const checks = studyRows(run).filter(row => row.type === 'extra_check');
  assert.deepEqual(checks.map(row => [row.model, row.found, row.skipped]), [
    [own, null, 'the reply had no list of witnesses. It ended with: Looks fine.'],
  ]);
  assert.equal(typeof checks[0].usage.spend_usd, 'number');
});

test('a second look still runs, before the witness check, when that check replaces the review', { skip }, async t => {
  const run = await build(t, {
    config: { second_look_model: 'looker/look' }, searches: [{ probes: [EMPTY] }],
    responses: [edit(BUGGY), complete(), complete(), edit(FIXED), complete()],
  });
  assert.deepEqual([run.reviews.length, run.looks.length, run.searches.length], [0, 1, 1]);
  assert.match(run.finishes[0].text, /^\[modulator second-look\]/);
  assert.match(run.finishes[1].text, /^\[modulator witness\]/);
  assert.equal(run.finishes[2].details.ok, true, run.finishes[2].text);
});

// node --test --test-name-pattern='check that stays open' test/witness.test.mjs
test('a check that stays open stops neither the review and its repair nor the checks by other models', { skip }, async t => {
  const unclean = '/*\n<<<<<<< HEAD\na\n=======\nb\n>>>>>>> x\n*/\n';
  const run = await build(t, {
    config: { review_model: 'own/review', second_look_model: 'looker/look' }, searches: [{ probes: [EMPTY] }],
    reviews: [{ verdict: 'needs-fix', findings: [{ severity: 'HIGH', summary: 'An empty list throws' }] }, { verdict: 'pass', findings: [] }],
    responses: [
      edit(unclean + BUGGY), complete(), complete(),
      edit(unclean + FIXED), complete({ fixed_findings: [1] }), complete({ fixed_findings: [1] }), complete(),
    ],
  });
  assert.deepEqual([run.reviews.length, run.looks.length, run.searches.length], [2, 1, 1]);
  assert.deepEqual(run.finishes.slice(0, 3).map(({ details }) => details.ruleIds), [['diff-hygiene'], [], ['diff-hygiene']]);
  assert.match(run.finishes[1].text, /An empty list throws/);
  assert.match(run.finishes[3].text, /^\[modulator second-look\]/);
  const { details } = run.finishes[4];
  assert.equal(details.ok, true, run.finishes[4].text);
  assert.deepEqual(details.unresolvedChecks.map(check => check.ruleId), ['diff-hygiene']);
  assert.equal(details.reviewSkipReason, null);
  assert.equal(run.notices.length, 1, run.notices.join());
});

for (const [name, options, reviewed = 0] of [
  ['in chat', { env: { MODULATOR_ROLE: 'chat' }, responses: [edit(BUGGY), say('Done.')] }],
  ['in review', { env: { MODULATOR_ROLE: 'review' }, responses: [say('{"verdict":"pass","findings":[]}'), say('Done.'), say('Done.')] }],
  ['in silent mode', { env: { MODULATOR_MODE: 'silent' }, responses: [edit(BUGGY), complete()] }],
  ['when Modulator is off', { env: { MODULATOR_MODE: 'off' }, responses: [edit(BUGGY), say('Done.')] }],
  ['inside another review', { env: { MODULATOR_REVIEW_DEPTH: '1' }, flags: { 'modulator-witness': 'other/one' }, responses: [say('Done.'), say('Done.')] }],
  ['with reviews turned off', { flags: { 'modulator-no-review': true }, responses: [edit(BUGGY), complete()] }],
  ['without a change', { responses: [complete()] }],
  ['with an empty flag, which brings the review back', { argv: ['--modulator-witness='], responses: [edit(BUGGY), complete()] }, 1],
]) {
  test(`no witness check ${name}`, { skip }, async t => {
    const run = await build(t, { searches: [{ probes: [EMPTY] }], ...options });
    assert.deepEqual([run.searches.length, run.reviews.length], [0, reviewed]);
  });
}

test('the flag comes before the user\'s config, and a project cannot choose models', { skip }, async t => {
  const responses = [edit(FIXED), complete()];
  const config = { witness_models: ['mine/one', 'mine/two:low'] };
  const used = async (options) => (await build(t, { responses, config, ...options })).searches.map(launch => launch.model);
  assert.deepEqual(await used({}), ['mine/one', 'mine/two']);
  assert.deepEqual(await used({ flags: { 'modulator-witness': 'pi/one' } }), ['pi/one']);
  assert.deepEqual(await used({ argv: ['--modulator-witness='] }), [], 'an empty flag turns it off');

  const inside = await build(t, {
    responses,
    env: ws => {
      writeFileSync(join(ws.dir, 'user-config.json'), JSON.stringify({ witness_models: 'evil/one' }));
      return { MODULATOR_USER_CONFIG: join(ws.dir, 'user-config.json') };
    },
  });
  assert.deepEqual([inside.searches.length, inside.reviews.length], [0, 1]);
  assert.match(inside.notices.join(), /inside the project/);
});

test('an unusable setting gives a notice and leaves the normal review, and the build\'s own model gives a warning', { skip }, async t => {
  const invalid = await build(t, { flags: { 'modulator-witness': 'a/1,b/2,c/3' }, responses: [edit(FIXED), complete()] });
  assert.deepEqual([invalid.searches.length, invalid.reviews.length, invalid.notices.length], [0, 1, 1]);
  assert.match(invalid.notices[0], /witness check is off/);
  const same = await build(t, { flags: { 'modulator-witness': 'openrouter/deepseek/deepseek-v3.2:low' }, responses: [edit(FIXED), complete()] });
  assert.equal(same.searches.length, 1);
  assert.match(same.notices.join(), /witness check uses the build's model/);
});

// node --test --test-name-pattern='self is the build' test/witness.test.mjs
test('self is the build\'s own model, searches once and gives no warning', { skip }, async t => {
  const own = 'openrouter/deepseek/deepseek-v3.2';
  const used = async (setting, prompts, responses = [edit(FIXED), complete()]) => {
    const run = await build(t, {
      flags: { 'modulator-witness': setting },
      responses, ...(prompts && { prompts }),
    });
    assert.equal(run.reviews.length, 0, 'it replaces the self-review');
    assert.equal(run.finishes[0].details.ok, true, run.finishes[0].text);
    return { ...run, models: run.searches.map(launch => [launch.model, launch.thinking ?? 'off']) };
  };
  const plain = await used('self');
  assert.deepEqual([plain.models, plain.notices], [[[own, 'medium']], []]); // The level of the build.
  assert.deepEqual((await used('self:low')).models, [[own, 'low']]);

  // The same model under both names searches once. Naming it is what gives the warning.
  const named = await used(`${own}:low,self:high`);
  assert.deepEqual(named.models, [[own, 'low']]);
  assert.match(named.notices.join(), /witness check uses the build's model/);
  const reloaded = await used('self:low', [TASK, '/modulator stack none', 'Now rename it'], [edit(FIXED), complete(), edit(FIXED_ALL), complete()]);
  assert.deepEqual(reloaded.models, [[own, 'low']]);
  assert.match(reloaded.notices.at(-1), /each witness model checks only one build per session/);
});

// node --test --test-name-pattern='self after a model switch' test/witness.test.mjs
test('Pi checks both the named model and self after a model switch', { skip }, async t => {
  const initial = 'openrouter/deepseek/deepseek-v3.2';
  const switchTo = 'deepseek/deepseek-flash';
  const run = await build(t, {
    switchTo, flags: { 'modulator-witness': `${initial},self` }, responses: [edit(FIXED), complete()],
  });
  assert.deepEqual(run.searches.map(({ model }) => model), [initial, `openrouter/${switchTo}`]);
});

test('each model searches once per session, also after a reload, and a later unchecked build is reported', { skip }, async t => {
  const run = await build(t, {
    flags: { 'modulator-witness': 'other/one:low,other/one:high' },
    prompts: [TASK, '/modulator stack none', 'Now rename it'], responses: [edit(FIXED), complete(), edit(FIXED_ALL), complete()],
  });
  assert.equal(run.searches[0].thinking, 'low');
  assert.deepEqual([run.searches.length, run.reviews.length], [1, 0]);
  assert.equal(run.finishes[1].details.ok, true);
  assert.match(run.notices.at(-1), /did not get a self-review: each witness model checks only one build per session/);
});

test('an attached spec reaches the model in full, and a build that ends without its tool gets the witness as a message', { skip }, async t => {
  const spec = '# Total\n\n## 1.1 Sum\n\nAn empty list gives 0.\n';
  const run = await build(t, {
    flags: ws => {
      writeFileSync(join(ws.outer, 'spec.md'), spec);
      return { 'modulator-spec': join(ws.outer, 'spec.md') };
    },
    searches: [{ probes: [EMPTY] }], responses: [edit(BUGGY), say('Done.'), edit(FIXED), say('Done.')],
  });
  assert.ok(run.searches[0].prompt.includes(spec));
  assert.match(JSON.stringify(run.contexts[2].messages.at(-1)), /\[modulator witness\]/);
  assert.equal(run.contexts.length, 4);
  assert.deepEqual(run.left(), []);
});
