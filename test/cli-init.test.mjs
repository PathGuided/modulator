import './clear-settings.mjs';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, dirname, join } from 'node:path';
import test from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { resolveReviewConfig, resolveWitnessConfig } from '../src/adapters/claude-code/index.mjs';
import { resolveDshPluginConfig } from '../src/adapters/dsh/plugin.mjs';
import { SCHEMA_VERSIONS } from '../src/contracts/index.mjs';
import { runCli } from '../src/cli/modulator.mjs';
import { SHELLS, detectShell, findCommand } from '../src/cli/shell.mjs';
import { chooseWitness, modelFamily } from '../src/cli/witness-auto.mjs';
import { loadUserConfig } from '../src/config/user-config.mjs';
import { createRecordStore, loadRepoConfig } from '../src/packs/index.mjs';

// One case: node --test --test-name-pattern='<name>' test/cli-init.test.mjs
const CLI = fileURLToPath(new URL('../src/cli/modulator.mjs', import.meta.url));
const SECRET = 'sk-ant-do-not-print-0123456789';

function workspace(t, files = {}) {
  const outer = realpathSync(mkdtempSync(join(tmpdir(), 'modulator-init-')));
  t.after(() => rmSync(outer, { recursive: true, force: true }));
  const ws = { outer, repo: join(outer, 'repo'), home: join(outer, 'home'), bin: join(outer, 'bin'), state: join(outer, 'state') };
  for (const dir of [ws.repo, ws.home, ws.bin]) mkdirSync(dir);
  ws.config = join(ws.repo, '.modulator', 'config.json');
  const userConfigDir = process.platform === 'win32' ? join(ws.home, 'AppData', 'Roaming') : join(ws.home, '.config');
  ws.userConfig = join(userConfigDir, 'modulator', 'config.json');
  ws.write = (path, text) => {
    mkdirSync(dirname(join(outer, path)), { recursive: true });
    writeFileSync(join(outer, path), text);
  };
  for (const [path, text] of Object.entries(files)) ws.write(join('repo', path), text);
  // Running a fake harness leaves a file, so a test can tell that `init` only looked for it.
  ws.install = (...names) => {
    for (const name of names) {
      const path = join(ws.bin, process.platform === 'win32' ? `${name}.cmd` : name);
      writeFileSync(path, `#!/bin/sh\ntouch '${join(outer, 'harness-ran')}'\n`);
      chmodSync(path, 0o755);
    }
  };
  ws.run = (args, env = {}) => {
    // These fixtures parse or run POSIX commands. Shell selection is covered separately.
    const shell = args[0] === 'init' && !args.includes('--shell') ? ['--shell', 'posix'] : [];
    const { status, stdout, stderr } = spawnSync(process.execPath, [CLI, ...args, ...shell], {
      cwd: ws.repo, encoding: 'utf8',
      env: {
        ...(process.env.SystemRoot && { SystemRoot: process.env.SystemRoot }),
        HOME: ws.home, USERPROFILE: ws.home, PATH: ws.bin, MODULATOR_STATE_DIR: ws.state, ...env,
      },
    });
    return { code: status, stdout, stderr, json: () => JSON.parse(stdout) };
  };
  return ws;
}

for (const [name, files, stacks] of [
  ['TypeScript', { 'tsconfig.json': '{}' }, ['typescript-node']],
  ['Next.js', { 'package.json': '{"dependencies":{"next":"16.0.0","typescript":"6.0.0"}}' }, ['typescript-node', 'nextjs']],
  ['Python', { 'pyproject.toml': '[tool.pytest.ini_options]\n[tool.mypy]\n' }, ['python-pytest', 'python-mypy']],
  ['Go', { 'go.mod': 'module example.com/x\n' }, ['go']],
  ['Rust', { 'Cargo.toml': '[package]\nname = "x"\n' }, ['rust']],
  ['Elixir', { 'mix.exs': 'defmodule X do\nend\n' }, ['elixir']],
]) {
  test(`init detects the stacks and, with --stack, writes a list that loads the packs: ${name}`, t => {
    const ws = workspace(t, files);
    const { status, detected_stacks: detected } = ws.run(['init', '--json']).json();
    assert.deepEqual([status, detected.map(({ stack }) => stack), existsSync(ws.config)], ['not_needed', stacks, false]);
    assert.equal(ws.run(['init', '--stack', stacks.join(',')]).code, 0);
    const loaded = loadRepoConfig(ws.repo);
    assert.deepEqual(loaded.errors, []);
    assert.deepEqual(loaded.config, { schema_version: 'pathguided-modulator-config/v2', stacks });
    assert.equal(ws.run(['explain', '--json']).json().ok, true);
  });
}

test('init --stack none turns detection off', t => {
  const ws = workspace(t, { 'go.mod': 'module example.com/x\n' });
  assert.equal(ws.run(['init', '--stack', 'none']).code, 0);
  assert.deepEqual(loadRepoConfig(ws.repo).config.stacks, []);
});

test('after init, detection still finds a language that is added later', t => {
  const ws = workspace(t, { 'go.mod': 'module example.com/x\n' });
  assert.equal(ws.run(['init', '--mode', 'active']).code, 0);
  ws.write('repo/services/worker/Cargo.toml', '[package]\nname = "worker"\n');
  const { explain } = ws.run(['explain', '--json']).json();
  assert.deepEqual(explain.packs.map(({ detected_from: file }) => file).filter(Boolean).sort(), ['go.mod', 'services/worker/Cargo.toml']);

  // A list from an earlier version of init turns detection off, so init names what it leaves out.
  writeFileSync(ws.config, '{"stacks":["go"]}');
  assert.match(ws.run(['init', '--json']).json().notes.join(), /leaves out rust\./);
});

test('init previews without writing, repeats safely, and replaces a different config only with --force', t => {
  const ws = workspace(t, { 'tsconfig.json': '{}' });
  const args = ['init', '--stack', 'typescript-node', '--mode', 'active'];
  const preview = ws.run([...args, '--dry-run', '--json']).json();
  assert.equal(preview.status, 'preview');
  assert.equal(existsSync(dirname(ws.config)), false);

  assert.equal(ws.run([...args, '--json']).json().status, 'created');
  assert.deepEqual(JSON.parse(readFileSync(ws.config, 'utf8')), preview.config);
  assert.equal(ws.run([...args, '--json']).json().status, 'unchanged');

  const own = JSON.stringify({ mode: 'silent', disabled_rules: ['batch-calls'] });
  writeFileSync(ws.config, own);
  const kept = ws.run(['init', '--json']).json();
  assert.deepEqual([kept.status, kept.config.mode], ['kept', 'silent']);
  const refused = ws.run([...args, '--json']);
  assert.deepEqual([refused.code, refused.json().status], [1, 'refused']);
  assert.equal(ws.run([...args, '--dry-run', '--force']).code, 0);
  assert.equal(readFileSync(ws.config, 'utf8'), own);

  const forced = ws.run([...args, '--force', '--json']).json();
  assert.equal(forced.status, 'replaced');
  assert.ok(forced.notes.some(note => note.includes('disabled_rules')), 'names the setting it removed');
  assert.deepEqual(loadRepoConfig(ws.repo).config, preview.config);
});

test('init rejects invalid flags and writes nothing', async t => {
  const ws = workspace(t);
  const silent = { stdout() {}, stderr() {} };
  for (const args of [
    ['--bogus'], ['extra'], ['--mode', 'loud'], ['--mode', 'off', '--mode', 'active'], ['--state-dir', ws.state], ['--stack', 'golang'],
    ['--cwd', ws.repo, '--repo', ws.repo], ['--review-model', 'no-provider'], ['--review-model', 'a/b;touch x'], ['--second-look', 'a/$(x)'],
    ['--witness', 'no-provider'], ['--witness', 'a/b,'], ['--witness', 'a/b,c/$(x)'], ['--witness', 'a/b,c/d,e/f'],
    ['--witness', 'self/foo'], ['--witness', 'auto,a/b'], ['--witness', 'auto:high'], ['--write-user-config'],
    ['--shell', 'fish'], ['--opinions', 'test-first'], ['--opinions', 'test-fist', '--write-user-config'],
  ]) {
    // In this process, because a new one for each case takes seconds. The folder keeps a wrongly accepted flag out of the checkout.
    const folder = args.includes('--cwd') || args.includes('--repo') ? [] : ['--cwd', ws.repo];
    assert.equal(await runCli(['init', ...folder, ...args], silent), 2, args.join(' '));
  }
  assert.equal(await runCli(['init', '--cwd', join(ws.outer, 'missing')], silent), 1);
  assert.equal(existsSync(dirname(ws.config)), false);
});

test('init does not write through a link that leaves the project', { skip: process.platform === 'win32' }, t => {
  const ws = workspace(t);
  symlinkSync(ws.home, join(ws.repo, '.modulator'));
  assert.equal(ws.run(['init', '--force']).code, 1);
  assert.equal(existsSync(join(ws.home, 'config.json')), false);
});

test('init finds harnesses on PATH without running them', t => {
  const ws = workspace(t);
  assert.deepEqual(ws.run(['init', '--dry-run', '--json']).json().harnesses, []);
  assert.equal(ws.run(['init', '--dry-run']).code, 0);
  ws.install('pi', 'dsh', 'opencode', 'kilo', 'claude', 'codex', 'agy', 'omp', 'cursor', 'cline', 'strix', 'hermes');
  const ids = ws.run(['init', '--dry-run', '--json'], { PATH: ['', 'relative', ws.bin].join(delimiter) }).json().harnesses.map(({ id }) => id);
  assert.deepEqual(ids, ['pi', 'dsh', 'opencode', 'kilo', 'claude', 'codex', 'agy', 'omp', 'cursor', 'cline', 'strix', 'hermes', 'modulator-harness']);
  assert.equal(existsSync(join(ws.outer, 'harness-ran')), false);
});

test('the OpenCode command from init starts with the config that init wrote', t => {
  const ws = workspace(t, { 'tsconfig.json': '{}', 'go.mod': 'module example.com/x\n' });
  ws.install('opencode');
  assert.match(ws.run(['init', '--json']).json().harnesses[0].commands[0], /^MODULATOR_ROLE=build /, 'detected stacks need no variable');
  const [{ commands: [command] }] = ws.run(['init', '--json', '--stack', 'typescript-node,go']).json().harnesses;
  const [, rules] = /^OPENCODE_MODULATOR_DISABLE_RULES=(\S+) /.exec(command);
  for (const [adapter, without] of [['opencode', 1], ['opencode2', 0]]) {
    const explain = env => ws.run(['explain', '--adapter', adapter], env).code;
    assert.equal(explain({}), without, 'only OpenCode 1.x refuses these stacks without the variable');
    assert.equal(explain({ OPENCODE_MODULATOR_DISABLE_RULES: rules }), 0);
  }
});

test('the Kilo Code command from init starts with the config that init wrote', t => {
  const ws = workspace(t, { 'tsconfig.json': '{}' });
  ws.install('kilo');
  const [{ commands: [command], note }] = ws.run(['init', '--json', '--stack', 'typescript-node']).json().harnesses;
  const [, name, rules] = /^(\w+)=(\S+) /.exec(command);
  assert.equal(ws.run(['explain', '--adapter', 'kilo']).code, 1);
  assert.equal(ws.run(['explain', '--adapter', 'kilo'], { [name]: rules }).code, 0);
  assert.ok(existsSync(new URL(JSON.parse(/"plugin": \[(".*?")\]/.exec(note)[1]))));
});

test('init includes Kilo startup overrides for extra stacks at the checkout root', t => {
  const ws = workspace(t, {
    '.modulator/config.json': JSON.stringify({ extra_stacks: ['typescript-node'] }),
    'nested/tsconfig.json': '{}',
  });
  execFileSync('git', ['init', '-q', ws.repo]);
  ws.install('kilo');
  const PATH = [ws.bin, process.env.PATH].join(delimiter);
  const { harnesses } = ws.run(['init', '--cwd', join(ws.repo, 'nested'), '--json'], { PATH }).json();
  const [command] = harnesses.find(({ id }) => id === 'kilo').commands;
  const [, rules] = /^KILO_MODULATOR_DISABLE_RULES=(\S+) /.exec(command);
  assert.equal(ws.run(['explain', '--adapter', 'kilo']).code, 1);
  assert.equal(ws.run(['explain', '--adapter', 'kilo'], { KILO_MODULATOR_DISABLE_RULES: rules }).code, 0);
});

test('the dsh command from init creates a patch that names the plugin', { skip: process.platform === 'win32' }, t => {
  const ws = workspace(t);
  ws.install('dsh');
  const [{ commands: [command] }] = ws.run(['init', '--json']).json().harnesses;
  execFileSync('/bin/sh', ['-c', command], { env: { HOME: ws.home, PATH: dirname(process.execPath) } });
  const [, name] = /name: (".*")/.exec(readFileSync(join(ws.home, 'modulator-patch.yml'), 'utf8'));
  assert.ok(existsSync(JSON.parse(name)));
});

test('the omp command from init loads the extension that omp also finds in the package', t => {
  const ws = workspace(t);
  ws.install('omp');
  const [{ commands: [command] }] = ws.run(['init', '--json']).json().harnesses;
  const [, path] = / -e '?(.+?)'?$/.exec(command);
  const root = new URL('../', import.meta.url);
  const { omp } = JSON.parse(readFileSync(new URL('package.json', root), 'utf8'));
  assert.deepEqual(omp.extensions.map((entry) => fileURLToPath(new URL(entry, root))), [path]);
});

test('the agy command from init writes a plugin that runs the hook program for each event', { skip: process.platform === 'win32' }, t => {
  const ws = workspace(t);
  ws.install('agy');
  const [{ commands: [command] }] = ws.run(['init', '--json']).json().harnesses;
  execFileSync('/bin/sh', ['-c', command], { env: { HOME: ws.home, PATH: process.env.PATH } });
  const read = (name) => JSON.parse(readFileSync(join(ws.home, '.gemini/config/plugins/modulator', name), 'utf8'));
  assert.equal(read('plugin.json').name, 'modulator');
  const { modulator: events } = read('hooks.json');
  assert.deepEqual(Object.keys(events), ['SessionStart', 'PreInvocation', 'PreToolUse', 'PostToolUse', 'Stop']);
  const programs = Object.values(events).flat().flatMap((entry) => entry.hooks ?? [entry]).map((hook) => /^node '(.*)'$/.exec(hook.command)[1]);
  assert.ok(programs.length === 5 && programs.every(existsSync));
});

test('the Codex command from init saves hook settings that name the hook program for each event', { skip: process.platform === 'win32' }, t => {
  const ws = workspace(t);
  ws.install('codex');
  const [{ commands: [command] }] = ws.run(['init', '--json']).json().harnesses;
  execFileSync('/bin/sh', ['-c', command], { env: { HOME: ws.home, PATH: process.env.PATH } });
  const hooks = readFileSync(join(ws.home, 'modulator-codex.toml'), 'utf8');
  assert.deepEqual([...hooks.matchAll(/(\w+)=\[\{(?:matcher="[^"]*",)?hooks=/g)].map(([, event]) => event),
    ['SessionStart', 'UserPromptSubmit', 'PreToolUse', 'PostToolUse', 'Stop']);
  const programs = [...hooks.matchAll(/,command=("(?:[^"\\]|\\.)*")/g)].map(([, text]) => /^node '(.*)'$/.exec(JSON.parse(text))[1]);
  assert.ok(programs.length === 5 && programs.every(existsSync));

  const start = ws.run(['init', '--dry-run', '--json', '--review-model', 'openai/one', '--second-look', 'acme/two']).json().harnesses[0].commands[1];
  const env = Object.fromEntries(start.split(' codex -c')[0].split(' ').map(pair => pair.split('=')));
  const { review, secondLook } = resolveReviewConfig(env, { envPrefix: 'CODEX_MODULATOR', reviewer: 'codex' });
  assert.deepEqual([review.kind, review.model, secondLook.kind, secondLook.model], ['codex', 'one', 'pi', 'acme/two']);
});

// node --test --test-name-pattern='Claude Code' test/cli-init.test.mjs
test('the Claude Code commands from init create working hook settings and pass on the chosen reviewers', { skip: process.platform === 'win32' }, t => {
  const ws = workspace(t);
  ws.install('claude');
  const commands = (...args) => ws.run(['init', '--dry-run', '--json', ...args]).json().harnesses.find(h => h.id === 'claude').commands;
  execFileSync('/bin/sh', ['-c', commands()[0]], { env: { HOME: ws.home, PATH: dirname(process.execPath) } });
  const settings = JSON.parse(readFileSync(join(ws.home, 'modulator-claude.json'), 'utf8'));
  assert.equal(settings.env.CLAUDE_MODULATOR_ROLE, 'build');
  assert.ok(existsSync(settings.hooks.Stop[0].hooks[0].args[0]));

  for (const [args, review, secondLook] of [
    [[], null, null],
    [['--review-model', 'anthropic/one'], ['claude', 'one'], null],
    [['--second-look', 'acme/two'], null, ['pi', 'acme/two']],
    [['--review-model', 'acme/one', '--second-look', 'anthropic/two'], ['pi', 'acme/one'], ['claude', 'two']],
  ]) {
    const assignments = commands(...args)[1].split('claude --settings')[0].trim().split(' ').filter(Boolean);
    const config = resolveReviewConfig(Object.fromEntries(assignments.map(pair => pair.split('='))));
    const chosen = reviewer => reviewer && [reviewer.kind, reviewer.model];
    assert.deepEqual([chosen(config.review), chosen(config.secondLook)], [review, secondLook], args.join(' '));

    const { harnesses: [{ note }], notes } = ws.run(['init', '--dry-run', '--json', ...args]).json();
    assert.deepEqual(notes, [], 'the command uses each option');
    assert.equal(/Pi, which is not on PATH/.test(note), [review, secondLook].some(reviewer => reviewer?.[0] === 'pi'), note);
  }
});

// node --test --test-name-pattern='init routes dsh' test/cli-init.test.mjs
test('init routes dsh review and second look independently without Pi', t => {
  const ws = workspace(t);
  ws.install('dsh');
  for (const [args, expected] of [
    [['--review-model', 'acme/review'], ['acme/review', null]],
    [['--second-look', 'other/extra'], [null, 'other/extra']],
    [['--review-model', 'acme/review', '--second-look', 'other/extra'], ['acme/review', 'other/extra']],
  ]) {
    const { harnesses } = ws.run(['init', '--dry-run', '--json', ...args]).json();
    const command = harnesses.find(h => h.id === 'dsh').commands.at(-1);
    const assignments = command.split(' dsh ')[0].split(' ');
    const env = Object.fromEntries(assignments.map(pair => pair.split('=')));
    const { reviewModel, secondLook } = resolveDshPluginConfig({ cwd: ws.repo }, env);
    assert.deepEqual([reviewModel, secondLook], expected);
  }
});

test('init passes the chosen review model, second look and mode to the commands, never to the config', t => {
  const ws = workspace(t);
  ws.install('pi');
  for (const args of [
    ['--review-model', 'acme/review'],
    ['--second-look', 'acme/extra:high'],
    ['--review-model', 'acme/review', '--second-look', 'acme/extra:high'],
  ]) {
    const { harnesses, config } = ws.run(['init', '--dry-run', '--json', '--mode', 'silent', ...args]).json();
    const [pi, harness] = harnesses;
    assert.equal(pi.commands.at(-1), ['pi --modulator-role build', ...args].join(' ').replaceAll(' --review-', ' --modulator-review-').replaceAll(' --second-', ' --modulator-second-'));
    assert.ok(harness.commands[0].endsWith('--mode silent ' + args.join(' ')), harness.commands[0]);
    assert.deepEqual(Object.keys(config), ['schema_version', 'mode']);
  }
});

// node --test --test-name-pattern='init --witness' test/cli-init.test.mjs
test('init --witness gives Pi commands and a setting that Pi accepts, and keeps models out of the project config', t => {
  const ws = workspace(t);
  ws.install('pi', 'dsh', 'claude');
  for (const [value, models] of [['acme/one:high', ['acme/one:high']], ['acme/one, other/two', ['acme/one', 'other/two']]]) {
    const result = ws.run(['init', '--json', '--mode', 'active', '--witness', value]).json();
    const flag = `--modulator-role build --modulator-witness ${models.join(',')}`;
    assert.equal(result.harnesses[0].commands.at(-1), `pi ${flag}`);
    const [, extension] = /^pi -e '?(.+?)'? --modulator-role/.exec(result.witness.command);
    assert.ok(existsSync(extension) && result.witness.command.endsWith(flag), result.witness.command);
    assert.deepEqual(Object.keys(JSON.parse(readFileSync(ws.config, 'utf8'))), ['schema_version', 'mode']);

    const { path, status, settings } = result.user_config;
    assert.deepEqual([path, status, existsSync(path)], [ws.userConfig, 'not_written', false]);
    ws.write('pasted.json', JSON.stringify(settings));
    const loaded = loadUserConfig({ checkout: ws.repo, env: { MODULATOR_USER_CONFIG: join(ws.outer, 'pasted.json') } });
    assert.deepEqual([loaded.config, loaded.warnings], [{ witness_models: models }, []]);
    assert.ok(ws.run(['init', '--witness', value]).stdout.includes(JSON.stringify(settings)), 'the text output has the setting to paste');
  }
});

test('init --witness gives dsh, Claude Code and modulator-harness commands that their own settings accept', t => {
  const ws = workspace(t);
  ws.install('pi', 'dsh', 'opencode', 'claude');
  for (const [value, models] of [['acme/one:high', ['acme/one:high']], ['acme/one, other/two', ['acme/one', 'other/two']]]) {
    const { harnesses, notes } = ws.run(['init', '--dry-run', '--json', '--witness', value]).json();
    const commands = id => harnesses.find(harness => harness.id === id).commands;
    const env = (id, start) => Object.fromEntries(commands(id).at(-1).split(start)[0].trim().split(' ').map(pair => pair.split('=')));

    const dsh = env('dsh', ' dsh --profile');
    assert.equal(dsh.DSH_MODULATOR_WITNESS, models.join(','));
    assert.equal(resolveDshPluginConfig({ cwd: ws.repo }, dsh).witness, models.join(','));

    const claude = env('claude', ' claude --settings');
    assert.equal(claude.CLAUDE_MODULATOR_WITNESS, models.join(','));
    const resolved = resolveWitnessConfig(claude, { checkout: ws.repo });
    assert.deepEqual(resolved.warnings, []);
    assert.deepEqual(resolved.models.map(({ runner, model, thinking }) => [runner, thinking ? `${model}:${thinking}` : model]), models.map(model => ['pi', model]));

    const [build, review] = commands('modulator-harness');
    assert.ok(build.endsWith(` build ../spec.md --witness ${models.join(',')}`), build);
    assert.doesNotMatch(review, /--witness/, 'the harness refuses the flag for a review');
    assert.doesNotMatch(commands('opencode').join(), /acme/);
    assert.ok(notes.some(note => note.startsWith('OpenCode has no witness check')));
  }
});

test('init --witness says which Claude Code witnesses need Pi, and offers the dsh review switch only with a review', t => {
  const ws = workspace(t);
  ws.install('dsh', 'claude');
  const note = (id, ...args) => ws.run(['init', '--dry-run', '--json', '--witness', 'anthropic/one', ...args]).json().harnesses.find(h => h.id === id).note;
  assert.match(note('claude'), /anthropic\/one would run through Pi, which is not on PATH/);
  assert.doesNotMatch(note('dsh'), /fresh-self-review/);
  assert.match(note('dsh', '--review-model', 'acme/review'), /fresh-self-review/);
});

test('init --witness self runs in each harness without a second model', t => {
  const ws = workspace(t);
  ws.install('dsh', 'claude');
  const init = (...args) => ws.run(['init', '--json', '--witness', 'self:high', ...args]).json();
  const { harnesses, witness_auto: auto } = init();
  const [dsh, claude] = harnesses;
  assert.match(dsh.commands.at(-1), /DSH_MODULATOR_WITNESS=self:high /);
  assert.match(claude.commands.at(-1), /CLAUDE_MODULATOR_WITNESS=self:high /);
  assert.doesNotMatch(claude.note, /through Pi/, 'Claude Code checks itself');
  assert.doesNotMatch(dsh.note, /WITNESS_HOST/);
  assert.equal(auto, null);
  const saved = init('--write-user-config', '--opinions', 'test-first,minimal-changes');
  assert.deepEqual(JSON.parse(readFileSync(saved.user_config.path, 'utf8')), { witness_models: ['self:high'], opinions: ['test-first', 'minimal-changes'] });
  assert.doesNotMatch(saved.harnesses.flatMap(({ commands }) => commands).join(), /WITNESS|OPINIONS/, 'saved settings need no variable');
  assert.match(ws.run(['init', '--witness', 'self']).stdout, /a new session of the build's own model tries to break/);
});

// node --test --test-name-pattern='witness auto' test/cli-init.test.mjs
const key = { type: 'api_key', key: SECRET };
/** Write Pi's own files. Their folder is the one that `init` reads by default. */
function configurePi(ws, { auth = {}, models = {}, settings = {} }) {
  for (const [name, data] of Object.entries({ auth, models: { providers: models }, settings })) {
    ws.write(`home/.pi/agent/${name}.json`, JSON.stringify(data));
  }
  const env = { HOME: ws.home };
  return { env, choose: (catalog = null, more = {}, harnesses = ['pi']) => chooseWitness({ env: { ...env, ...more }, harnesses, loadCatalog: async () => catalog }) };
}
const pi = (provider, model) => ({ defaultProvider: provider, defaultModel: model });

test('witness auto chooses a configured model of another family than the build', async t => {
  const ws = workspace(t);
  for (const [name, { files, env, harnesses, model }] of Object.entries({
    'two direct providers': { files: { auth: { anthropic: key, deepseek: key }, settings: pi('deepseek', 'deepseek-flash') }, model: 'anthropic/claude-sonnet-5-5' },
    'the other way round': { files: { auth: { anthropic: key, deepseek: key }, settings: pi('anthropic', 'claude-opus-5-5') }, model: 'deepseek/deepseek-v4-pro' },
    'keys in the environment': { files: {}, env: { OPENAI_API_KEY: SECRET, DEEPSEEK_API_KEY: SECRET }, harnesses: ['dsh'], model: 'openai/gpt-6.2-sol' },
    'the same family from two providers': { files: { auth: { anthropic: key }, settings: pi('openrouter', 'anthropic/claude-sonnet-5.5') }, env: { OPENROUTER_API_KEY: SECRET }, model: 'openrouter/moonshotai/kimi-k2.7-code' },
    'one gateway with several families': { files: { auth: { openrouter: key }, settings: pi('openrouter', 'moonshotai/kimi-k3') }, model: 'openrouter/z-ai/glm-5.3' },
    'a provider that the user added': {
      files: { auth: { deepseek: key }, models: { own: { apiKey: SECRET, models: [{ id: 'deepseek-local' }, { id: 'mystery' }, { id: 'hy4-flash' }] } }, settings: pi('deepseek', 'deepseek-flash') },
      model: 'own/hy4-flash',
    },
  })) {
    const choice = await configurePi(ws, files).choose(null, env, harnesses);
    assert.deepEqual([choice.model, choice.fallback], [model, false], name);
    assert.notEqual(choice.family, choice.build_family, name);
    assert.ok(!JSON.stringify(choice).includes(SECRET), name);
  }
});

// node --test --test-name-pattern='witness auto respects' test/cli-init.test.mjs
test('witness auto respects the default Pi provider when no default model is set', async t => {
  const { choose } = configurePi(workspace(t), {
    auth: { anthropic: key, deepseek: key },
    settings: { defaultProvider: 'deepseek' },
  });
  const choice = await choose();
  assert.equal(choice.build_model, null);
  assert.equal(choice.build_family, 'DeepSeek');
  assert.equal(choice.family, 'Claude');
});

test('witness auto uses self when no usable model of another family is configured', async t => {
  const ws = workspace(t);
  for (const [name, { files, env, harnesses }] of Object.entries({
    'one provider': { files: { auth: { deepseek: key }, settings: pi('deepseek', 'deepseek-flash') } },
    'one family from two providers': { files: { auth: { openai: key, 'openai-codex': key }, settings: pi('openai', 'gpt-6-sol') } },
    'one provider and no default model': { files: { auth: { anthropic: key } } },
    'a second provider without a credential': { files: { auth: { deepseek: key }, models: { mistral: { models: [{ id: 'mistral-large-4' }] } }, settings: pi('deepseek', 'x') } },
    'an empty variable': { files: { auth: { deepseek: key }, settings: pi('deepseek', 'x') }, env: { OPENAI_API_KEY: '' } },
    'no provider': { files: {} },
    'no program that can run another provider': { files: { auth: { anthropic: key, deepseek: key } }, harnesses: ['claude'] },
  })) {
    const choice = await configurePi(ws, files).choose(null, env, harnesses);
    assert.deepEqual([choice.model, choice.fallback], ['self', true], name);
    assert.match(choice.reason, /build's own model checks the build\..* second model family/, name);
  }
});

// node --test --test-name-pattern='witness auto checks credential' test/cli-init.test.mjs
test('witness auto checks credential presence before choosing a different family', async t => {
  const ws = workspace(t);
  const { choose } = configurePi(ws, {
    settings: pi('deepseek', 'deepseek-flash'),
    auth: { anthropic: { type: 'api_key' }, google: { type: 'api_key', key: '$GOOGLE_KEY' } },
    models: { custom: { apiKey: '${CUSTOM_API_KEY}', models: [{ id: 'claude-local' }] } },
  });
  assert.equal((await choose()).model, 'self');
  const configured = await choose(null, { CUSTOM_API_KEY: SECRET });
  assert.equal(configured.model, 'custom/claude-local');
  assert.ok(!JSON.stringify(configured).includes(SECRET));
});

test('witness auto checks a name against the models of the installed Pi', async t => {
  const ws = workspace(t);
  const { choose } = configurePi(ws, { auth: { anthropic: key, mistral: key }, settings: pi('deepseek', 'deepseek-flash') });
  const pick = async catalog => {
    const { model, verified } = await choose(catalog);
    return [model, verified];
  };
  assert.deepEqual(await pick(['anthropic/claude-sonnet-5-5']), ['anthropic/claude-sonnet-5-5', true]);
  assert.deepEqual(await pick(['anthropic/claude-sonnet-9', 'anthropic/claude-sonnet-10-1', 'anthropic/claude-opus-11']), ['anthropic/claude-sonnet-10-1', true]);
  assert.deepEqual(await pick(['mistral/mistral-medium-latest']), ['mistral/mistral-medium-latest', true]);
  assert.deepEqual(await pick(['other/model']), ['self', null]);
  assert.deepEqual(await pick(null), ['anthropic/claude-sonnet-5-5', false]);
});

test('witness auto knows a family from the name of the model, not of its host', () => {
  for (const [reference, family] of [
    ['openrouter/anthropic/claude-sonnet-5', 'Claude'], ['groq/openai/gpt-oss-120b', 'GPT'], ['openai/o3', 'GPT'], ['mistral/zai-glm-5-3', 'GLM'],
    ['x/meta/muse-ember-1.1', 'Meta'], ['x/tencent/hy4-flash', 'Hy'], ['google/gemini-4-argon', 'Gemini'], ['x/qwen3.8-max', 'Qwen'], ['x/MiniMax-M3', 'MiniMax'],
    ['kimi-coding/k3', 'Kimi'], ['openrouter/stealth/space', null], ['openrouter/auto', null],
  ]) assert.equal(modelFamily(reference), family, reference);
});

test('init --witness auto saves and explains the choice, and never shows a credential', { skip: process.platform === 'win32' }, t => {
  const ws = workspace(t);
  ws.install('pi', 'claude');
  const env = { OPENROUTER_API_KEY: SECRET };
  const init = (...args) => {
    const result = ws.run(['init', '--witness', 'auto', ...args], env);
    assert.equal(result.code, 0, result.stderr);
    assert.ok(!`${result.stdout}${result.stderr}`.includes(SECRET));
    return result;
  };
  const saved = join(ws.home, '.config', 'modulator', 'config.json');
  // A credential in the place of a name must not be shown or saved either.
  configurePi(ws, {
    auth: { anthropic: key, deepseek: key, [SECRET]: key }, settings: pi('deepseek', 'deepseek-flash'),
    models: { own: { apiKey: SECRET, models: [{ id: SECRET }] }, [SECRET]: { apiKey: SECRET, models: [{ id: 'gpt-6' }] } },
  });
  const chosen = init('--json', '--write-user-config').json();
  assert.deepEqual(chosen.witness.models, ['anthropic/claude-sonnet-5-5']);
  const { model, fallback, family, build_model: build, build_family: buildFamily, reason } = chosen.witness_auto;
  assert.deepEqual([model, fallback, family, build, buildFamily], ['anthropic/claude-sonnet-5-5', false, 'Claude', 'deepseek/deepseek-flash', 'DeepSeek']);
  assert.match(reason, /Claude model, and builds use DeepSeek/);
  assert.equal(readFileSync(saved, 'utf8'), '{\n  "witness_models": [\n    "anthropic/claude-sonnet-5-5"\n  ]\n}\n');
  assert.match(init().stdout, /--witness auto chose anthropic\/claude-sonnet-5-5\. It is a Claude model/);

  configurePi(ws, { auth: { deepseek: key }, settings: pi('deepseek', 'deepseek-flash') });
  delete env.OPENROUTER_API_KEY;
  const only = init('--json', '--write-user-config').json();
  assert.deepEqual([only.witness.models, only.witness_auto.fallback], [['self'], true]);
  assert.deepEqual(loadUserConfig({ checkout: ws.repo, env: { MODULATOR_USER_CONFIG: saved } }).config, { witness_models: ['self'] });
  assert.match(init('--dry-run').stdout, /--witness auto chose self\. .*Add a second model family for a stronger check/);

  // A JSON parse error quotes the text around the mistake.
  for (const file of ['auth', 'models', 'settings']) ws.write(`home/.pi/agent/${file}.json`, `{"anthropic": ${SECRET}`);
  assert.equal(init('--json').json().witness_auto.model, 'self');
  assert.equal(existsSync(join(ws.outer, 'harness-ran')), false);
});

test('init --witness keeps the selected review and second look in the one-session command', t => {
  const ws = workspace(t);
  const { witness } = ws.run(['init', '--json', '--witness', 'acme/check', '--review-model', 'acme/review', '--second-look', 'acme/look']).json();
  const args = witness.command.split(' ');
  for (const [flag, model] of [['review-model', 'acme/review'], ['second-look', 'acme/look'], ['witness', 'acme/check']]) {
    assert.equal(args[args.indexOf(`--modulator-${flag}`) + 1], model, flag);
  }
});

test('init --write-user-config saves the models where Pi reads them and keeps other settings', t => {
  const ws = workspace(t);
  const path = ws.userConfig;
  const init = (...args) => {
    const result = ws.run(['init', '--json', '--write-user-config', ...args]);
    assert.equal(result.code, 0, result.stderr || result.stdout);
    return result.json().user_config;
  };
  assert.equal(init('--witness', 'acme/one', '--dry-run').status, 'preview');
  assert.equal(existsSync(dirname(dirname(path))), false);
  assert.equal(init('--witness', 'acme/one').status, 'created');
  assert.equal(init('--witness', 'acme/one').status, 'unchanged');

  const before = '\uFEFF{\r\n  "second_look_model": "acme/look", "mode": "silent", "mine": {"a":1}, "witness_models": ["acme/one"]\r\n}\r\n';
  writeFileSync(path, before);
  assert.equal(init('--witness', 'acme/two', '--dry-run').status, 'preview');
  assert.equal(readFileSync(path, 'utf8'), before);
  const updated = init('--witness', 'acme/two,other/three', '--review-model', 'acme/review');
  assert.deepEqual([updated.status, readFileSync(updated.backup_path, 'utf8')], ['updated', before]);
  assert.deepEqual(JSON.parse(readFileSync(path, 'utf8')), {
    second_look_model: 'acme/look', mode: 'silent', mine: { a: 1 }, witness_models: ['acme/two', 'other/three'], review_model: 'acme/review',
  });
});

test('init --write-user-config follows MODULATOR_USER_CONFIG and refuses a file that Pi would ignore or that it cannot keep', { skip: process.platform === 'win32' }, t => {
  const ws = workspace(t);
  const init = path => ws.run(['init', '--witness', 'acme/one', '--write-user-config'], { MODULATOR_USER_CONFIG: path });
  const refuses = (path, reason) => {
    const { code, stderr } = init(path);
    assert.equal(code, 1, path);
    assert.match(stderr, reason);
    assert.equal(existsSync(ws.config), false, 'nothing is written after a refusal');
  };
  execFileSync('git', ['init', '-q', ws.repo]);
  symlinkSync(ws.home, join(ws.repo, 'link'));
  refuses(join(ws.repo, 'mine.json'), /inside the project/);
  refuses(join(ws.repo, 'link', 'mine.json'), /inside the project/);
  refuses('', /MODULATOR_USER_CONFIG is empty/);
  ws.write('home/broken.json', `{"key": ${SECRET}`);
  refuses(join(ws.home, 'broken.json'), /not valid JSON/);
  assert.ok(!init(join(ws.home, 'broken.json')).stderr.includes(SECRET));
  ws.write('home/list.json', '[]');
  refuses(join(ws.home, 'list.json'), /not a JSON object/);
  symlinkSync(join(ws.home, 'list.json'), join(ws.home, 'linked.json'));
  refuses(join(ws.home, 'linked.json'), /symlinks/);

  const own = join(ws.home, 'own.json');
  assert.equal(init(own).code, 0);
  assert.deepEqual(JSON.parse(readFileSync(own, 'utf8')), { witness_models: ['acme/one'] });
  assert.equal(existsSync(join(ws.home, '.config')), false);
});

test('init --witness keeps the config of a project that is already set up, unless it is told to change it', t => {
  const own = JSON.stringify({ schema_version: 'pathguided-modulator-config/v2', mode: 'silent', disabled_rules: ['batch-calls'] });
  const ws = workspace(t, { '.modulator/config.json': own });
  const init = (...args) => ws.run(['init', '--json', '--witness', 'acme/one', ...args]).json();
  const kept = init('--write-user-config');
  assert.deepEqual([kept.status, kept.config.mode, kept.user_config.status], ['kept', 'silent', 'created']);
  assert.equal(init('--mode', 'active').status, 'refused');
  assert.equal(readFileSync(ws.config, 'utf8'), own);
  assert.equal(init('--force').status, 'replaced');
});

test('init reports Pi provider names and never a credential', t => {
  const ws = workspace(t);
  ws.install('pi');
  const init = (auth, models, ...args) => {
    ws.write('agent/auth.json', auth);
    ws.write('agent/models.json', models);
    const result = ws.run(['init', '--dry-run', ...args], { PI_CODING_AGENT_DIR: join(ws.outer, 'agent'), ACME_API_KEY: SECRET });
    assert.equal(result.code, 0);
    assert.ok(!`${result.stdout}${result.stderr}`.includes(SECRET));
    return result;
  };
  const auth = JSON.stringify({ anthropic: { type: 'api_key', key: SECRET }, [SECRET]: {} });
  const two = init(auth, JSON.stringify({ providers: { acme: { apiKey: SECRET } } }), '--json').json();
  assert.deepEqual(two.pi_providers, ['acme', 'anthropic']);
  assert.ok(two.notes.some(note => note.includes('--modulator-review-model')));

  const one = init(auth, '{}', '--json').json();
  assert.deepEqual([one.pi_providers, one.notes], [['anthropic'], []]);
  init(auth, '{}');
  // A JSON parse error quotes the text around the mistake.
  assert.deepEqual(init(`{"anthropic": ${SECRET}`, SECRET, '--json').json().pi_providers, []);
});

let recordNumber = 0;
/** A stored record. `at` is its minute, `total` the running session cost. */
function record({ session = 'build-1', rule, action = 'tell', target = 'output', event = 'tool_result', seq, turn = seq, at = seq,
  mode = 'active', role = 'build', phase = 'build', suppressed = null, status, response = 'none', obligation = null, artifact, total = null, replacedBy = null }) {
  return {
    schema_version: SCHEMA_VERSIONS.RECORD, record_id: `rec-${++recordNumber}`, session_id: session, phase, role, mode,
    opportunity: {
      event_type: event, turn, seq, rule_id: rule, pack_id: 'pathguided-universal', pack_layer: 'universal', pack_version: '2.0.0',
      engine_version: '2.0.0', model: 'acme/model', action_type: action, target, obligation_armed: Boolean(obligation), obligation_id: obligation,
    },
    decision: { status: suppressed ? 'suppressed' : 'selected', suppression_reason: suppressed },
    delivery: {
      status: status ?? (suppressed ? 'not_attempted' : mode === 'active' ? 'delivered' : 'proposed'), injected_bytes: 0,
      ...(status === 'failed' && { failure_reason: 'Stopped' }), ...(artifact && { stored_artifact_path: artifact }),
    },
    response: { status: response, ...(replacedBy && { detail: `Superseded by newer matching trigger at turn 2 (seq ${replacedBy}).` }) },
    cost: { direct: { injected_bytes: 0 }, total: total && { review_sessions: 0, retry_count: 0, ...total } },
    trace: { incomplete: false, redacted: false, replayable: true, timestamp: new Date(Date.UTC(2026, 0, 1, 0, at)).toISOString() },
  };
}
const hold = { action: 'refuse', target: 'finish', event: 'finish' };
const review = { rule: 'fresh-self-review', action: 'review', target: 'review', event: 'finish' };

function store(ws, records) {
  const sink = createRecordStore({ stateDir: ws.state, repoPath: ws.repo });
  for (const item of records) sink.write(item);
}

const BUILD = () => [
  record({ rule: 'environment-facts', event: 'start', target: 'start', seq: 0 }),
  record({ rule: 'recover-truncated-write', seq: 1, response: 'within_window', obligation: 'o1' }),
  record({ rule: 'recover-truncated-write', seq: 2, response: 'miss', obligation: 'o2' }),
  record({ rule: 'edit-mismatch', seq: 3, response: 'late_pass', obligation: 'o3' }),
  record({ rule: 'offload-large-output', action: 'change', seq: 4, artifact: '/tmp/x', total: { elapsed_ms: 60_000, spend_usd: 0.01 } }),
  record({ rule: 'shell-output-compact', action: 'change', seq: 5 }),
  record({ rule: 'batch-calls', seq: 6, suppressed: 'cooldown' }),
  // Two rules hold one finish. Only the first record is delivered. The first rule then holds a second finish.
  record({ rule: 'ts-typecheck-before-finish', ...hold, seq: 7, response: 'late_pass', obligation: 'ts' }),
  record({ rule: 'diff-hygiene', ...hold, seq: 7, suppressed: 'conflict_combined_finish_refusal', response: 'miss', obligation: 'diff' }),
  record({ rule: 'ts-typecheck-before-finish', ...hold, seq: 8, response: 'late_pass', obligation: 'ts' }),
  record({ rule: 'batch-calls', seq: 9, status: 'failed' }),
  // The packs were reloaded, so the turns and totals start again.
  record({ ...review, seq: 10, turn: 2, response: 'unknown', obligation: 'r1', total: { elapsed_ms: 30_000, spend_usd: 0.002 } }),
];

test('summary counts a held check as passed when a later edit replaced it and the newer check passed', t => {
  const ws = workspace(t);
  const rule = 'ts-typecheck-before-finish';
  store(ws, [
    record({ rule, ...hold, seq: 1, response: 'incomplete', obligation: 'a', replacedBy: 2 }),
    record({ rule, seq: 2, response: 'incomplete', suppressed: 'session_limit', obligation: 'b', replacedBy: 3 }),
    record({ rule, seq: 3, response: 'within_window', suppressed: 'session_limit', obligation: 'c' }),
    record({ rule, ...hold, seq: 4, response: 'incomplete', obligation: 'd', replacedBy: 5 }),
    record({ rule, seq: 5, response: 'miss', suppressed: 'session_limit', obligation: 'e' }),
  ]);
  const { checks, later_passed } = ws.run(['summary', '--json']).json().session.finish_holds;
  assert.deepEqual([checks, later_passed], [2, 1]);
});

test('summary counts what the latest session did', t => {
  const ws = workspace(t);
  store(ws, [...BUILD(), record({ session: 'older', rule: 'missing-path', seq: 0, at: -5 })]);
  const { session } = ws.run(['summary', '--json']).json();
  assert.equal(session.session_id, 'build-1');
  assert.deepEqual(session.finish_holds, {
    count: 2, rules: { 'ts-typecheck-before-finish': 2, 'diff-hygiene': 1 }, checks: 2, later_passed: 1,
  });
  assert.deepEqual(session.truncated_writes, { caught: 2, later_fixed: 1 });
  assert.deepEqual(session.failed_calls, { caught: 1, later_fixed: 1 });
  assert.deepEqual(session.outputs, { stored: 1, shortened: 1 });
  assert.deepEqual(session.skipped, { count: 1, reasons: { cooldown: 1 } });
  assert.deepEqual(session.other_actions, {});
  assert.equal(session.failed_deliveries, 1);
  assert.deepEqual([session.turns, session.elapsed_ms, session.spend_usd], [11, 90_000, 0.012]);
  // The record of a review that asked for fixes looks like that of a failed one.
  assert.deepEqual(session.reviews, { runs: 1, passed: 0, verdicts: null, blocking_findings: null });

  const text = ws.run(['summary']);
  assert.equal(text.code, 0);
  assert.ok(text.stdout.trimEnd().split('\n').length <= 8, text.stdout);
});

// node --test --test-name-pattern='summary shows the build' test/cli-init.test.mjs
test('summary shows the build and not the review that it started, but a review by the user counts', t => {
  const ws = workspace(t);
  const latest = () => ws.run(['summary', '--json']).json().session.session_id;
  store(ws, [record({ session: 'reviewer', rule: 'trace-callers', seq: 20, role: 'review', phase: 'isolated-review' })]);
  assert.equal(latest(), 'reviewer');
  store(ws, BUILD());
  assert.equal(latest(), 'build-1');
  store(ws, [record({ session: 'by-user', rule: 'trace-callers', seq: 30, role: 'review', phase: 'review-1' })]);
  assert.equal(latest(), 'by-user');
});

test('summary reads review verdicts and blocking findings from captured events', t => {
  const ws = workspace(t);
  store(ws, BUILD());
  const event = (seq, verdict, findings) => ({
    schema_version: SCHEMA_VERSIONS.EVENT, session_id: 'build-1', phase: 'review-1', role: 'review', turn: 2, seq, type: 'finish',
    finish_status: 'attempt', finish_kind: 'review_verdict', verdict, observations: {},
    review_result: { reviewer_session_id: 'reviewer-1', verdict, findings },
  });
  const finding = (id, severity) => ({ id, severity, summary: 'Missing check' });
  mkdirSync(join(ws.state, 'events'), { mode: 0o700 });
  writeFileSync(join(ws.state, 'events', 'build-1.events.jsonl'), [
    event(11, 'pass', []), // The same reviewer replaced this verdict.
    event(12, 'needs-fix', [finding('F1', 'blocking'), finding('F2', 'blocking'), finding('F3', 'advisory')]),
  ].map(item => `${JSON.stringify(item)}\n`).join(''), { mode: 0o600 });
  assert.deepEqual(ws.run(['summary', '--json']).json().session.reviews, {
    runs: 1, passed: 0, verdicts: [{ verdict: 'needs-fix', findings: 3, blocking: 2 }], blocking_findings: 2,
  });
});

test('summary separates a silent session from one that acted, and counts a second look', t => {
  const ws = workspace(t);
  store(ws, [
    record({ session: 'quiet', rule: 'ts-typecheck-before-finish', ...hold, seq: 1, mode: 'silent' }),
    record({ session: 'quiet', ...review, seq: 2, mode: 'silent' }),
    record({ session: 'mixed', rule: 'edit-mismatch', seq: 1, mode: 'silent' }),
    record({ session: 'mixed', ...review, seq: 2, response: 'within_window', obligation: 'r' }),
    record({ session: 'mixed', rule: 'batch-calls', seq: 3, phase: 'second-look' }),
  ]);
  const summary = id => ws.run(['summary', '--json', '--session', id]).json().session;
  const quiet = summary('quiet');
  assert.deepEqual([quiet.observed_only, quiet.finish_holds.count, quiet.reviews.runs], [true, 1, 0]);
  const mixed = summary('mixed');
  assert.deepEqual([mixed.observed_only, mixed.failed_calls.caught, mixed.reviews.passed, mixed.second_look_repairs], [false, 0, 1, 1]);
});

// The order and phases of these events are those of real Pi sessions. See the witness check in src/adapters/pi/pi-hooks.mjs.
// node --test --test-name-pattern='witness check held' test/cli-init.test.mjs
test('summary counts how often the witness check held the finish', t => {
  const ws = workspace(t);
  const summary = (session, records, steps) => {
    store(ws, records.map(item => record({ session, ...item })));
    if (steps) {
      mkdirSync(join(ws.state, 'events'), { recursive: true, mode: 0o700 });
      writeFileSync(join(ws.state, 'events', `${session}.events.jsonl`), steps.map(([phase, status], seq) => `${JSON.stringify({
        schema_version: SCHEMA_VERSIONS.EVENT, session_id: session, phase, role: phase.startsWith('review') ? 'review' : 'build', turn: 1, seq,
        ...(status ? { type: 'finish', finish_status: status, finish_kind: 'completion_tool' }
          : { type: 'tool_call', call_id: `c${seq}`, tool: 'write', input: {} }),
        observations: {},
      })}\n`).join(''), { mode: 0o600 });
    }
    const { witness } = ws.run(['summary', '--json', '--session', session]).json().session;
    return { ...witness, text: ws.run(['summary', '--session', session]).stdout };
  };
  const skippedReview = { ...review, suppressed: 'rule_disabled' };
  const start = [{ ...skippedReview, seq: 1 }];
  const later = [...start, { ...skippedReview, seq: 3, phase: 'witness' }];
  const facts = ({ held, finish_holds: holds, later_finished: finished }) => [held, holds, finished];

  const repaired = summary('repaired', later, [
    ['build'], ['build', 'attempt'], ['witness'], ['witness', 'attempt'], ['witness'], ['witness', 'attempt'], ['witness', 'accepted'],
  ]);
  assert.deepEqual(facts(repaired), [true, 2, true]);
  assert.match(repaired.text, /Witness: +finish held 2 times by reproduced counterexamples; the build later finished/);

  const steps = {
    reviewed: [[['build'], ['build', 'attempt'], ['review-1', 'attempt'], ['witness'], ['witness', 'cancelled']], [true, 1, false]],
    unchanged: [[['build'], ['build', 'attempt'], ['witness', 'attempt'], ['witness', 'accepted']], [true, 1, true]],
  };
  for (const [name, [events, expected]] of Object.entries(steps)) assert.deepEqual(facts(summary(name, later, events)), expected, name);

  // A stack check held the second attempt, not a witness.
  const ruleHold = { rule: 'ts-typecheck-before-finish', ...hold, seq: 3, phase: 'witness', obligation: 'ts' };
  assert.deepEqual(facts(summary('rule', [...start, ruleHold], [
    ['build'], ['build', 'attempt'], ['witness'], ['witness', 'attempt'], ['witness'], ['witness', 'attempt'], ['witness', 'accepted'],
  ])), [true, 1, true]);

  const clean = summary('clean', start, [['build'], ['build', 'attempt'], ['build', 'accepted']]);
  assert.deepEqual(facts(clean), [false, 0, null]);
  assert.doesNotMatch(clean.text, /Witness/);

  const uncaptured = summary('uncaptured', later);
  assert.deepEqual(facts(uncaptured), [true, null, null]);
  assert.match(uncaptured.text, /Witness: .*MODULATOR_CAPTURE_EVENTS=1/);
});

test('summary handles a file, an empty store, an unknown session and damaged records', t => {
  const ws = workspace(t);
  const empty = ws.run(['summary', '--json']);
  assert.deepEqual([empty.code, empty.json().session], [0, null]);
  assert.equal(ws.run(['summary', '--session', 'nobody']).code, 1);

  ws.write('export.jsonl', BUILD().map(item => `${JSON.stringify(item)}\n`).join(''));
  const file = join(ws.outer, 'export.jsonl');
  assert.equal(ws.run(['summary', '--file', file, '--json']).json().session.finish_holds.count, 2);
  assert.equal(ws.run(['summary', '--file', file, '--state-dir', ws.state]).code, 2);
  assert.equal(ws.run(['summary', '--file', join(ws.outer, 'missing.jsonl')]).code, 1);
  ws.write('export.jsonl', '{"session_id":"x"}\n');
  assert.equal(ws.run(['summary', '--file', file]).code, 1);
  assert.equal(ws.run(['summary', '--last']).code, 2);
});

test('the Cursor command from init adds hooks that start the hook program', { skip: process.platform === 'win32' }, t => {
  const ws = workspace(t);
  ws.install('cursor-agent');
  const [{ id, commands: [command] }] = ws.run(['init', '--json']).json().harnesses;
  assert.equal(id, 'cursor');
  execFileSync('/bin/sh', ['-c', command], { cwd: ws.home, env: { PATH: process.env.PATH } });
  const { hooks } = JSON.parse(readFileSync(join(ws.home, '.cursor/hooks.json'), 'utf8'));
  for (const [{ command: hook }] of Object.values(hooks)) {
    assert.equal(execFileSync('/bin/sh', ['-c', hook], { input: '{}', encoding: 'utf8' }), '{}\n');
  }
});

test('the Strix command from init starts a launcher that exists', t => {
  const ws = workspace(t);
  ws.install('strix');
  const [{ id, commands: [command] }] = ws.run(['init', '--json']).json().harnesses;
  assert.equal(id, 'strix');
  assert.ok(existsSync(/ python '?(.+launch\.py)'? --target/.exec(command)[1]));
});

test('the Cline command from init writes a file that loads the plugin', { skip: process.platform === 'win32' }, async t => {
  const ws = workspace(t);
  ws.install('cline');
  const [{ id, commands: [command] }] = ws.run(['init', '--json']).json().harnesses;
  assert.equal(id, 'cline');
  execFileSync('/bin/sh', ['-c', command], { cwd: ws.home, env: { PATH: process.env.PATH } });
  const { default: plugin } = await import(pathToFileURL(join(ws.home, '.cline/plugins/modulator.js')).href);
  assert.equal(typeof plugin.hooks.beforeTool, 'function');
});

test('the commands for each shell pass the same settings', () => {
  const args = ['acme/one,other/two:high', "it's", 'plain'];
  const code = (text) => `console.log(${text("/a'b $HOME")})`;
  assert.deepEqual(args.map(SHELLS.posix.quote), ['acme/one,other/two:high', `'it'\\''s'`, 'plain']);
  // An unquoted comma makes a list in PowerShell, and a program would get two arguments.
  assert.deepEqual(args.map(SHELLS.powershell.quote), [`'acme/one,other/two:high'`, `'it''s'`, 'plain']);
  assert.deepEqual(args.map(SHELLS.cmd.quote), ['"acme/one,other/two:high"', `"it's"`, 'plain']);
  const settings = { A: 'x,y', B: 'z' };
  assert.equal(SHELLS.posix.env(settings), 'A=x,y B=z ');
  assert.equal(SHELLS.powershell.env(settings), `$env:A='x,y'; $env:B='z'; `);
  assert.equal(SHELLS.cmd.env(settings), 'set "A=x,y" && set "B=z" && ');
  for (const { js } of [SHELLS.powershell, SHELLS.cmd]) {
    assert.equal(js.quote(code(js.string)), `"console.log('/a%27b %24HOME')"`, 'neither shell changes this text');
  }
});

test('Windows gets PowerShell commands, except in Git Bash', () => {
  assert.equal(detectShell({}, 'darwin'), 'posix');
  assert.equal(detectShell({}, 'win32'), 'powershell');
  assert.equal(detectShell({ MSYSTEM: 'MINGW64' }, 'win32'), 'posix');
  assert.equal(detectShell({ SHELL: 'C:\\Program Files\\Git\\bin\\bash.exe' }, 'win32'), 'posix');
});

test('on Windows, a program is found by the endings in PATHEXT and as a PowerShell script', () => {
  const files = ['C:\\npm\\pi.cmd', 'D:\\tools\\codex.exe', 'D:\\tools\\dsh.ps1', 'D:\\tools\\readme.txt'];
  const find = (name, env = {}) => findCommand(name, { Path: 'relative;C:\\npm;D:\\tools', ...env }, { platform: 'win32', isFile: (path) => files.includes(path) });
  assert.deepEqual(['pi', 'codex', 'dsh', 'readme'].map((name) => find(name)), [files[0], files[1], files[2], null]);
  assert.equal(find('pi', { PATHEXT: '.EXE' }), null);
});
