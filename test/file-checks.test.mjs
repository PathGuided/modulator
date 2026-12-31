// The `files_edited` and `command_passed_for_head` pair in the Pi adapter, with the pack from packs/README.md
// and with the bundled Rust, Go and Python packs. No test runs these tools: their results come from the test.
// Run one case: node --test --test-name-pattern='<name>' test/file-checks.test.mjs
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import test from 'node:test';
import { createPiAdapter, createPiHookController } from '../src/adapters/pi/index.mjs';
import { fileCheckRules } from '../src/adapters/stack-session.mjs';
import { computePackDigest, validateRulePack } from '../src/contracts/index.mjs';
import { createEngine } from '../src/core/index.mjs';
import { createDefaultRegistry } from '../src/detectors/index.mjs';
import { discoverPacks, loadBundledPacks } from '../src/packs/index.mjs';
import { replayTrace } from '../src/replay/index.mjs';

const README = readFileSync(new URL('../packs/README.md', import.meta.url), 'utf8');
const EXAMPLE = JSON.parse(/```json\r?\n([\s\S]*?)```/.exec(README)[1]);
const RULE = EXAMPLE.rules[0];
const registry = createDefaultRegistry();

function packWith({ when = {}, expect = {} } = {}) {
  const pack = structuredClone(EXAMPLE);
  const [rule] = pack.rules;
  Object.assign(rule.when.params, when);
  Object.assign(rule.expect.params, expect);
  pack.digest = computePackDigest(pack);
  return pack;
}

async function startSession(t, { params, files = {}, review = false, stackPacks, saved } = {}) {
  const outer = realpathSync(mkdtempSync(join(tmpdir(), 'file-checks-')));
  t.after(() => rmSync(outer, { recursive: true, force: true }));
  const cwd = join(outer, 'repo');
  const write = (path, text) => {
    mkdirSync(join(cwd, path, '..'), { recursive: true });
    writeFileSync(join(cwd, path), text);
  };
  const git = (...args) => execFileSync('git', args, { cwd, encoding: 'utf8' });
  mkdirSync(cwd);
  for (const [path, text] of Object.entries({ 'src/app.js': '1\n', 'notes.txt': '', ...files })) write(path, text);
  git('init', '-q');
  git('add', '.');
  git('-c', 'user.name=T', '-c', 'user.email=t@example.com', 'commit', '-qm', 'start');

  const pack = packWith(params);
  const packs = stackPacks ?? [pack];
  const reviews = [];
  const adapter = createPiAdapter({
    cwd, scratchDir: join(outer, 'scratch'), registry,
    reviewRunner: async () => { reviews.push('pass'); return { verdict: 'pass', findings: [] }; },
  });
  // The universal pack asks for the self-review. The other cases run faster without it.
  const universal = JSON.parse(readFileSync(new URL('../packs/universal/pack.json', import.meta.url), 'utf8'));
  const engine = createEngine({
    packs: [...(review ? [universal] : []), ...packs], approvedTeamDigests: [pack.digest], registry, capabilities: adapter.getCapabilities(), mode: 'active',
  });
  const events = [];
  const controller = createPiHookController({
    adapter, engine, cwd, role: 'build', mode: 'active', onEvent: event => events.push(event),
    observeTypeScript: packs.some(p => p.pack_id === 'pathguided-stack-typescript-node'),
    observeElixir: packs.some(p => p.pack_id === 'pathguided-stack-elixir'),
    fileRules: fileCheckRules(packs.flatMap(({ rules }) => rules.map(rule => ({ rule })))),
  });
  await controller.onSessionStart({ session_id: 'files', role: 'build' });
  if (saved) controller.restore(saved, saved.at(-1).turn);
  let id = 0;
  const call = async (toolName, input, { change, exitCode = 0, text = '', ...result } = {}) => {
    await controller.onTurnStart();
    const event = { toolName, toolCallId: `c${++id}`, input };
    await controller.onToolCall(event);
    change?.();
    await controller.onToolResult({ ...event, content: [{ type: 'text', text }], details: { exitCode }, isError: exitCode !== 0, ...result });
  };
  return {
    cwd, controller, engine, events, reviews, write, git, pack, capabilities: adapter.getCapabilities(),
    edit: (path, text) => call('edit', { path, edits: [] }, { change: () => write(path, text) }),
    bash: (command, result) => call('bash', { command }, result),
    finish: () => controller.onFinishAttempt({ finish_kind: 'completion_tool' }),
    isOpen: (id = packs[0].rules[0].id) => engine.getOpenObligations('files').some(o => o.rule_id === id),
    statuses: () => engine.getRecords().filter(r => r.opportunity.rule_id === packs[0].rules[0].id).map(r => r.response.status),
  };
}

test('the documented pack holds a finish until the command passes on the current files', async t => {
  const result = validateRulePack(packWith(), { registry, requireDetectorImpl: true });
  assert.deepEqual(result.errors, []);
  const s = await startSession(t);
  await s.edit('notes.txt', 'unrelated');
  assert.equal(s.isOpen(), false);

  await s.edit('src/app.js', '2\n');
  await s.bash('npm test', { exitCode: 1 });
  const refused = await s.finish();
  assert.equal(refused.refused, true);
  assert.deepEqual(refused.ruleIds, [RULE.id]);

  await s.bash('npm test');
  await s.edit('notes.txt', 'still unrelated');
  s.git('-c', 'user.name=T', '-c', 'user.email=t@example.com', 'commit', '-qam', 'work');
  await s.bash('git status');
  assert.equal(s.isOpen(), false, 'neither another file nor a commit reopens the check');
  assert.equal((await s.finish()).accepted, true);

  // The recorded events hold everything that the decisions need.
  const replayed = replayTrace({
    events: s.controller.getEmittedEvents(),
    engine: createEngine({ packs: [s.pack], approvedTeamDigests: [s.pack.digest], registry, capabilities: s.capabilities, mode: 'active' }),
  });
  const decisions = records => records.filter(r => r.opportunity.rule_id === RULE.id)
    .map(r => [r.opportunity.event_type, r.response.status, r.response.cleared_finish_gate]);
  assert.deepEqual(decisions(replayed.records), decisions(s.engine.getRecords()));
});

test('any change of a matching file after the check reopens it, and undoing the change closes it', async t => {
  const s = await startSession(t, { files: { 'src/old.js': 'old\n' } });
  const changes = {
    'a shell command': [() => s.write('src/app.js', '3\n'), () => s.write('src/app.js', '1\n')],
    'a new file': [() => s.write('src/new.js', ''), () => rmSync(join(s.cwd, 'src/new.js'))],
    'a deletion': [() => rmSync(join(s.cwd, 'src/old.js')), () => s.write('src/old.js', 'old\n')],
    'a rename': [
      () => renameSync(join(s.cwd, 'src/old.js'), join(s.cwd, 'src/moved.js')),
      () => renameSync(join(s.cwd, 'src/moved.js'), join(s.cwd, 'src/old.js')),
    ],
  };
  for (const [name, [change, undo]] of Object.entries(changes)) {
    await s.bash('./change', { change });
    assert.equal(s.isOpen(), true, name);
    await s.bash('npm test');
    assert.equal(s.isOpen(), false, name);
    await s.bash('./undo', { change: undo });
    assert.equal(s.isOpen(), false, `undoing ${name}`);
  }
  // Changed by a program that was still running after the last command.
  s.write('src/app.js', '4\n');
  assert.deepEqual((await s.finish()).ruleIds, [RULE.id]);
});

test('only a run that proves the command passed on these files closes the check', async t => {
  const s = await startSession(t, {
    params: { expect: { command_patterns: ['npm test*'], exclude_command_patterns: ['* --list*'] } },
  });
  let content = 1;
  const reopen = () => s.edit('src/app.js', `${++content} changed\n`);
  await reopen();
  for (const [command, result] of [
    ['npm test', { exitCode: 1 }],
    ['npm test', { exitCode: null, isError: true }],
    ['npm test', { timedOut: true }],
    ['npm test', { cancelled: true }],
    ['npm test', { change: () => s.write('src/app.js', `${++content} during the run\n`) }],
    ['npm run lint'],
    ['npm test -- --list'],
    ['npm test -- --help'],
    ['npm test -- $OPTIONS'],
    ['npm test || true'],
    ['npm test; echo done'],
    ['npm test | tail -5'],
    ['npm test &'],
    ['(npm test)'],
    ['echo "$(npm test)"'],
    ['echo npm test'],
    ['cd .. && npm test'],
  ]) {
    await s.bash(command, result);
    assert.equal(s.isOpen(), true, `${command} ${JSON.stringify(result ?? {})}`);
  }
  for (const command of [
    'npm test', 'npm test 2>&1', 'CI=1 timeout 60 npm test -- --bail', 'env CI=1 npm test', 'cd src && npm test',
    'npm ci && npm test && git status', 'set -o pipefail; npm test | tail -5',
  ]) {
    await reopen();
    await s.bash(command);
    assert.equal(s.isOpen(), false, command);
  }
  await s.bash('npm test', { exitCode: 1 });
  assert.equal(s.isOpen(), true, 'a failed rerun on the same files takes the pass back');
});

test('a monorepo rule accepts the command only in its own folder', async t => {
  const s = await startSession(t, {
    files: { 'api/a.js': '', 'web/w.js': '' },
    params: { when: { globs: ['api/**'] }, expect: { directory: 'api/' } },
  });
  await s.edit('web/w.js', '1');
  assert.equal(s.isOpen(), false);
  await s.edit('api/a.js', '1');
  for (const command of ['npm test', 'cd web && npm test', 'cd api && cd .. && npm test', 'cd api && cd "$X" && npm test']) {
    await s.bash(command);
    assert.equal(s.isOpen(), true, command);
  }
  await s.bash('cd api && npm test');
  assert.equal(s.isOpen(), false);
});

test('a check that cannot run here neither holds the finish nor skips the self-review', async t => {
  const missing = { expect: { command_patterns: ['no-such-tool-here check'] } };
  const cases = [
    ['not installed', missing, null, /no installed command for this check \(no-such-tool-here\)/],
    ['not found', {}, s => s.bash('npm test', { exitCode: 127 }), /`npm test` could not start/],
    ['too large', {}, null, /more than 16 MiB/, { 'src/big.js': '\0'.repeat(17 * 1024 * 1024) }],
  ];
  for (const [name, params, attempt, reason, files] of cases) {
    const s = await startSession(t, { params, files, review: true });
    await s.edit('src/app.js', '2\n');
    await attempt?.(s);
    assert.equal((await s.finish()).accepted, true, name);
    assert.deepEqual(s.reviews, ['pass'], name);
    assert.match(s.controller.getState().untrackedStacks[RULE.id], reason);
    assert.ok(s.statuses().every(status => status === 'unknown'), `${name} is never recorded as passed`);
  }
  // The command works after all, for example once its dependencies are installed.
  const s = await startSession(t);
  await s.edit('src/app.js', '2\n');
  await s.bash('npm test', { exitCode: 127 });
  await s.bash('npm test', { exitCode: 1 });
  assert.equal((await s.finish()).refused, true);
});

test('without file evidence the result is unknown, never a pass', () => {
  const [trigger, expected] = ['files_edited', 'command_passed_for_head'].map(name => registry.getDetector(name));
  const event = (observations, extra) => ({ type: 'tool_result', tool: 'bash', command: 'npm test', exit_code: 0, is_error: false, observations, ...extra });
  for (const observations of [undefined, {}, { facts: { files_000000000000_input_digest: 'sha256:other' } }]) {
    assert.deepEqual(expected.run(event(observations), { rule: RULE }), { matched: false, unknown: true });
  }
  // An event stream recorded before this rule existed still shows native edits.
  const edited = path => trigger.run(event({}, { tool: 'edit', path }), { rule: RULE }, RULE.when.params);
  assert.equal(edited('src/app.js').matched, true);
  assert.equal(edited('src/notes.md').matched, false);
});

test('validation explains a glob, command or pairing that can never work', () => {
  const problems = (pack) => validateRulePack(pack, { registry, requireDetectorImpl: true, verifyDigest: false }).errors.join('\n');
  for (const [glob, message] of [
    ['/src/**', /relative to the repository root/], ['./src/**', /relative to the repository root/],
    ['../other/**', /relative to the repository root/], ['src/**/*.{js,ts}', /list each alternative/], ['src/', /end the glob with "\/\*\*"/],
  ]) assert.match(problems(packWith({ when: { globs: [glob] } })), message, glob);
  for (const [pattern, message] of [
    ['*', /name a command/], ['cd api && npm test', /leave out "cd"/], ['timeout 60 npm test', /leave out "timeout"/],
    ['CI=1 npm test', /leave out "CI=1"/], ['npm test | tail', /without pipes/],
  ]) assert.match(problems(packWith({ expect: { command_patterns: [pattern] } })), message, pattern);
  assert.match(problems(packWith({ expect: { directory: '../api' } })), /name one folder/);
  assert.match(problems(packWith({ expect: { project_files: ['api/go.mod'] } })), /name a file without a folder/);

  const unpaired = packWith();
  unpaired.rules[0].when = { event: 'tool_result', role: 'build', tool: 'edit', detector: 'edit_applied' };
  assert.match(problems(unpaired), /needs "files_edited" as when\.detector/);
});

// ---------------- Bundled Rust, Go and Python packs ----------------

const bundled = (...stacks) => loadBundledPacks({ includeUniversal: false, stacks, registry }).packs.map(({ pack }) => pack);

/** Put empty programs with these names on PATH. Modulator only looks whether they exist. */
function installTools(t, ...names) {
  const dir = mkdtempSync(join(tmpdir(), 'tools-'));
  for (const name of names) writeFileSync(join(dir, name), '');
  const before = process.env.PATH;
  process.env.PATH = dir + delimiter + before;
  t.after(() => {
    process.env.PATH = before;
    rmSync(dir, { recursive: true, force: true });
  });
}

// A pipe hides the exit code, so these totals must show the result.
const PYTEST_PASSED = '===== 5 passed in 0.12s =====\n';

const COMMANDS = {
  rust: {
    files: { 'Cargo.toml': '', 'Cargo.lock': '', 'src/lib.rs': '', 'crates/a/Cargo.toml': '', 'crates/a/src/lib.rs': '' },
    source: 'src/lib.rs',
    accepted: ['cargo test', 'cargo test --no-run', 'cargo test --workspace', 'cargo check --all-targets', 'cargo check --workspace --all-targets', 'cargo clippy --workspace -- -D warnings',
      'cargo build 2>&1', 'RUST_BACKTRACE=1 cargo test -- --test-threads=1', 'make test'],
    rejected: ['cargo test -p a', 'cargo check --lib', 'cargo test --test api', 'cargo test --help', 'cargo fmt', 'cargo --version',
      'cd crates/a && cargo test', 'cargo test | tail -3', 'cargo test || true'],
  },
  go: {
    files: { 'go.mod': '', 'main.go': '', 'store/store.go': '' },
    source: 'store/store.go',
    accepted: ['go test ./...', 'go test -race -count=1 ./...', 'go vet ./...', 'go build ./...', 'go mod tidy && go test ./... -v'],
    rejected: ['go test', 'go test ./store', 'go test ./store/...', 'go build -n ./...', 'go run .', 'gofmt -l .', 'cd store && go test ./...'],
  },
  'python-pytest': {
    files: { 'pyproject.toml': '', 'app.py': '', 'tests/unit/test_app.py': '' },
    source: 'app.py',
    accepted: ['pytest', 'pytest -q tests/', 'python -m pytest -x', '.venv/bin/python -m pytest', 'uv run pytest', 'uv run --frozen pytest -q',
      'poetry run pytest --cov=app', 'source .venv/bin/activate && pytest', 'tox',
      'python -m pytest 2>&1 | tail -5', 'uv run pytest -q | tail -3',
      'pytest --cache-clear --setup-show -q -rsm',
      '.venv/bin/python3 -m pytest', 'python3.12 -X dev -m pytest -q', '/opt/venv/bin/pytest', 'uv run --with pytest-cov python -m pytest'],
    rejected: ['pytest --collect-only', 'pytest --co -q', 'pytest tests/unit', 'pytest tests/unit/test_app.py', 'pytest test_app.py::test_a',
      'uv run pytest -k app', 'pytest -m "not slow"', 'pytest --lf', 'python app.py', 'cd tests/unit && pytest', 'tox -e lint', 'pip install pytest',
      'python3.12 -m pytest -k app', 'uv run --directory tests pytest', 'uv run --project=tests pytest', 'uv run --package a pytest',
      'poetry -C tests run pytest', 'pdm run -p tests pytest',
      'pytest --cache-show', 'uv run pytest --funcargs', 'pytest --collectonly', 'pytest -V', 'pytest --pyargs app.tests',
      'pytest -q -munit', 'python -m pytest -qkslow', 'pytest @selection.txt'],
  },
  'python-mypy': {
    files: { 'mypy.ini': '', 'app.py': '' },
    source: 'app.py',
    accepted: ['mypy .', 'mypy src/app', 'uv run mypy', 'uv run --frozen mypy .', 'python3 -m mypy --strict .',
      'mypy -p app', 'mypy --install-types --non-interactive .', 'mypy --install-types --non-interactive --package=app',
      'uv run mypy --install-types --config-file mypy.ini src/app'],
    rejected: ['mypy --command "x=1"', 'python3 -m mypy -c1', 'mypy -mapp', 'mypy -h -v',
      'uv run --frozen mypy --command=x', 'mypy --install-types', 'mypy --shadow-file src replacement .',
      'mypy --install-types --config-file mypy.ini', 'python -m mypy --cache-dir cache --install-types --python-version 3.12',
      'mypy app.py', 'mypy -c "1"', 'mypy -m app', 'pip install mypy', 'mypy --version',
      'uv run --directory other mypy .', 'uv run --project=other mypy .', 'uv run --frozen echo mypy', 'uv run --with mypy pytest'],
  },
};

for (const [stack, { files, source, accepted, rejected }] of Object.entries(COMMANDS)) {
  test(`the ${stack} pack accepts a check of the whole project and nothing smaller`, async t => {
    installTools(t, 'cargo', 'go', 'pytest', 'mypy');
    const s = await startSession(t, { files, stackPacks: bundled(stack) });
    let content = 0;
    await s.edit(source, `# ${++content}\n`);
    assert.equal(s.isOpen(), true);
    for (const command of rejected) {
      await s.bash(command);
      assert.equal(s.isOpen(), true, command);
    }
    for (const command of accepted) {
      await s.bash(command, { text: PYTEST_PASSED });
      assert.equal(s.isOpen(), false, command);
      await s.edit(source, `# ${++content}\n`);
    }
  });
}

// node --test --test-name-pattern='cleanup' test/file-checks.test.mjs
test('a cleanup error preserves a Go pass while a failing test after cleanup revokes it', async t => {
  installTools(t, 'go');
  const { files, source } = COMMANDS.go;
  const s = await startSession(t, { files, stackPacks: bundled('go') });
  await s.edit(source, 'package store');
  await s.bash('go test ./...');
  assert.equal(s.isOpen(), false);
  for (const command of ['rm missing && go test ./...', 'go test ./... && rm missing']) {
    await s.bash(command, { exitCode: 1, text: 'rm: missing: No such file or directory' });
    assert.equal(s.isOpen(), false, command);
  }
  for (const command of ['rm -f missing && go test ./...', 'go test ./... && rm missing']) {
    await s.bash(command, { exitCode: 1, text: '--- FAIL: TestStore\nFAIL' });
    assert.equal(s.isOpen(), true, command);
    await s.bash('go test ./...');
    assert.equal(s.isOpen(), false);
  }
});

test('a passing pytest selection counts after leading cleanup', async t => {
  installTools(t, 'pytest');
  const { files, source } = COMMANDS['python-pytest'];
  const s = await startSession(t, { files, stackPacks: bundled('python-pytest') });
  await s.edit(source, '# changed');
  s.write('probe.py', '# probe');
  await s.bash('rm probe.py && pytest -k app', {
    change: () => rmSync(join(s.cwd, 'probe.py')), text: PYTEST_PASSED,
  });
  assert.equal(s.isOpen(), false);
});

for (const [stack, files, source, probe, command, prefix, verified] of [
  ['typescript-node', { 'api/package.json': '{"scripts":{"typecheck":"tsc --noEmit"}}', 'api/tsconfig.json': '{}' },
    'api/app.ts', 'probe.ts', 'npm run typecheck', 'ts', 'ts_typecheck_verified'],
  ['elixir', { 'api/mix.exs': '' }, 'api/lib/app.ex', 'probe.exs', 'mix test', 'elixir', 'elixir_check_verified'],
]) {
  test(`${stack} verifies the nested project after cleanup and retains the pass on cleanup failure`, async t => {
    installTools(t, 'mix', 'tsc');
    const s = await startSession(t, { files: { ...files, [source]: '' }, stackPacks: bundled(stack) });
    await s.edit(source, '1');
    s.write('api/' + probe, '2');
    await s.bash(`cd api && rm ${probe} && ${command}`, { change: () => rmSync(join(s.cwd, 'api', probe)) });
    const pass = s.events.at(-1).observations.facts;
    assert.equal(pass[verified], true);
    await s.bash(`cd api && rm missing && ${command}`, { exitCode: 1, text: 'rm: missing: No such file or directory' });
    const after = s.events.at(-1).observations.facts;
    assert.equal(after[prefix + '_last_verified_input_digest'], pass[prefix + '_input_digest']);
    assert.equal(after[verified], undefined);
  });
}

test('the pytest pack rejects the same options inline and in PYTEST_ADDOPTS', async t => {
  installTools(t, 'pytest');
  const { files, source } = COMMANDS['python-pytest'];
  const s = await startSession(t, { files, stackPacks: bundled('python-pytest') });
  await s.edit(source, 'x = 1\n');
  for (const option of ['--pyargs other.tests', '@selection.txt', '/tmp/test_scratch.py']) {
    for (const command of [`pytest ${option}`, `env PYTEST_ADDOPTS='-q ${option}' python -m pytest`]) {
      await s.bash(command, { text: PYTEST_PASSED });
      assert.equal(s.isOpen(), true, command);
    }
  }
  await s.bash('PYTEST_ADDOPTS="--junitxml #results.xml --pyargs other.tests" pytest', { text: PYTEST_PASSED });
  assert.equal(s.isOpen(), true, 'a filename in PYTEST_ADDOPTS cannot start a shell comment');
  await s.bash('PYTEST_ADDOPTS="-q -k basic" pytest', { text: PYTEST_PASSED });
  assert.equal(s.isOpen(), false);
});

test('a passing selection of pytest tests settles an edit without a full run', async t => {
  installTools(t, 'pytest');
  const { files, source } = COMMANDS['python-pytest'];
  const s = await startSession(t, { files, stackPacks: bundled('python-pytest') });
  let content = 0;
  const edit = () => s.edit(source, `# ${++content}\n`);
  const selected = 'pytest tests/unit/test_app.py';
  for (const command of [selected, 'python -m pytest -k app', 'pytest -m "not slow"', `${selected}::test_a 2>&1 | tail -3`]) {
    await edit();
    assert.equal(s.isOpen(), true);
    await s.bash(command, { text: PYTEST_PASSED });
    assert.equal(s.isOpen(), false, command);
  }
  await edit();
  await s.bash('pytest --collect-only', { text: '5 tests collected in 0.12s\n' });
  await s.bash('pytest tests/missing.py', { exitCode: 4, text: 'ERROR: file or directory not found\n' });
  await s.bash('python -m pytest -k app', { exitCode: 1, text: '/usr/bin/python: No module named pytest\n' });
  assert.equal(s.isOpen(), true);
  await s.bash(selected, { text: '1 passed in 0.00s\n' });
  assert.equal((await s.finish()).accepted, true, 'a rounded duration still proves a pass');
});

test('only the same pytest selection, a full run or another edit settles a failure', async t => {
  installTools(t, 'pytest');
  const { files, source } = COMMANDS['python-pytest'];
  const s = await startSession(t, { files, stackPacks: bundled('python-pytest') });
  const selected = 'pytest tests/unit/test_app.py';
  const passed = { text: PYTEST_PASSED };
  const failed = { exitCode: 1, text: 'FAILED tests/unit/test_app.py::test_a - AssertionError\n' };
  await s.edit(source, '# first\n');
  await s.bash(selected, failed);
  await s.bash('pytest -k other', passed);
  assert.equal(s.isOpen(), true, 'other tests');
  await s.bash(selected, passed);
  assert.equal(s.isOpen(), false, 'the same tests, for example after a fixture changed');

  await s.edit(source, '# second\n');
  await s.bash(selected, failed);
  await s.bash('pytest', failed);
  await s.bash(selected, passed);
  assert.equal(s.isOpen(), true, 'the full run can have failed elsewhere');
  await s.bash('pytest', passed);
  assert.equal(s.isOpen(), false);

  await s.edit(source, '# third\n');
  await s.bash('pytest', failed);
  await s.edit(source, '# fourth\n');
  await s.bash('pytest -k other', passed);
  assert.equal(s.isOpen(), false);
});

// node --test --test-name-pattern='pytest finish refusal' test/file-checks.test.mjs
for (const [failure, command, recovery] of [
  ['selection', 'pytest -k parser', /each failed selection.*same pytest arguments.*or pass the whole suite/i],
  ['full run', 'pytest', /failed full run.*requires a full pass/i],
]) {
  test(`pytest finish refusal explains a failed ${failure} after other tests pass`, async t => {
    installTools(t, 'pytest');
    const { files, source } = COMMANDS['python-pytest'];
    const s = await startSession(t, { files, stackPacks: bundled('python-pytest') });
    await s.edit(source, '# changed\n');
    await s.bash(command, { exitCode: 1, text: '1 failed in 0.12s\n' });
    await s.bash('pytest -k other', { text: PYTEST_PASSED });

    const { refused, reason } = await s.finish();
    assert.equal(refused, true);
    assert.match(reason, recovery);
    assert.match(reason, /otherwise, run the whole suite only if the user asks/i);
    assert.doesNotMatch(reason, /no passing test run|whole suite is not needed/i);
  });
}

// node --test --test-name-pattern='pytest wrapper' test/file-checks.test.mjs
test('a failed pytest wrapper still needs a full pass after a failed selection', async t => {
  installTools(t, 'pytest', 'make', 'tox');
  const { files, source } = COMMANDS['python-pytest'];
  const stackPacks = bundled('python-pytest');
  const first = await startSession(t, { files, stackPacks });
  const selected = 'pytest -k parser';
  await first.edit(source, 'one');
  await first.bash(selected, { exitCode: 1 });
  await first.bash('make test', { exitCode: 1 });
  await first.bash(selected, { text: PYTEST_PASSED });
  assert.ok(first.isOpen());

  const resumed = await startSession(t, { files: { ...files, [source]: 'one' }, stackPacks, saved: first.events });
  await resumed.bash(selected, { text: PYTEST_PASSED });
  assert.ok(resumed.isOpen());
  await resumed.bash('tox', { text: PYTEST_PASSED });
  assert.equal(resumed.isOpen(), false);
});

// node --test --test-name-pattern='pytest resume' test/file-checks.test.mjs
test('pytest resume keeps each failed selection until its own rerun passes', async t => {
  installTools(t, 'pytest');
  const { files, source } = COMMANDS['python-pytest'];
  const stackPacks = bundled('python-pytest');
  const first = await startSession(t, { files, stackPacks });
  await first.edit(source, 'one');
  await first.bash('pytest -k parser', { exitCode: 1 });
  await first.bash('pytest tests/test_app.py', { exitCode: 1 });
  const edited = { ...files, [source]: 'one' };
  const resumed = await startSession(t, { files: edited, stackPacks, saved: first.events });
  await resumed.bash('python -m pytest -k parser', { text: PYTEST_PASSED });
  assert.ok(resumed.isOpen(), 'the app tests still need to pass');
  const again = await startSession(t, { files: edited, stackPacks, saved: resumed.events });
  await again.bash('pytest -k parser', { text: PYTEST_PASSED });
  assert.ok(again.isOpen());
  await again.bash('pytest tests/test_app.py', { text: PYTEST_PASSED });
  assert.equal(again.isOpen(), false);
});

test('a pytest selection counts only for its own project and its own totals', async t => {
  installTools(t, 'pytest');
  const files = { 'pytest.ini': '', 'app.py': '', 'test_app.py': '', 'child/pytest.ini': '', 'child/test_child.py': '' };
  const s = await startSession(t, { files, stackPacks: bundled('python-pytest') });
  await s.edit('app.py', '# first\n');
  await s.bash('pytest --collect-only && pytest /tmp/test_scratch.py', { text: '2 tests collected in 0.02s\n' + PYTEST_PASSED });
  assert.equal(s.isOpen(), true, 'only the outside run passed tests');
  for (const path of ['child/test_child.py', 'child/', '~/test_scratch.py']) {
    await s.bash(`pytest ${path}`, { text: PYTEST_PASSED });
    assert.equal(s.isOpen(), true, path);
  }
  await s.bash('pytest test_app.py', { text: PYTEST_PASSED });
  assert.equal(s.isOpen(), false);
});

test('several stacks in one repository share one refusal, and an edit concerns only its own stack', async t => {
  installTools(t, 'go', 'pytest', 'mypy');
  const s = await startSession(t, {
    files: { ...COMMANDS.go.files, ...COMMANDS['python-pytest'].files, 'notes.md': '' },
    stackPacks: bundled('go', 'python-pytest', 'python-mypy'), review: true,
  });
  await s.edit('app.py', '1\n');
  await s.bash('pytest');
  assert.equal(s.isOpen(), false, 'a Python edit does not ask for a Go check');
  await s.edit('main.go', '1\n');
  const refused = await s.finish();
  assert.deepEqual(refused.ruleIds.toSorted(), ['go-check-before-finish', 'python-mypy-before-finish']);
  assert.equal((await s.finish()).accepted, true, 'the refusal limit applies');
});

// After the first command failed on the same files, `all` replaces it and `some` does not.
const AFTER_FAILED_TESTS = {
  rust: {
    all: ['cargo test', 'cargo test --workspace --features a', 'cargo test -j 4 -- --test-threads 1 --nocapture', 'cargo nextest run',
      'cargo nextest run --retries 2', 'cargo build && cargo test', 'make test'],
    some: ['cargo build', 'cargo clippy -- -D warnings', 'cargo test --no-run', 'cargo test other_test', 'cargo test --release other_test',
      'cargo test -- other_test', 'cargo test -- --skip slow', 'cargo test -- --ignored', 'cargo nextest run other_test'],
  },
  go: {
    all: ['go test ./...', 'go test -race -count=1 ./... -v', 'go test -short ./...', 'make test'],
    some: ['go build ./...', 'go vet ./...', 'go test -run TestOther ./...', "go test ./... -run='^$'", 'go test -skip TestSlow ./...',
      'go test -list . ./...'],
  },
  'python-pytest': {
    all: ['pytest', ...COMMANDS['python-pytest'].accepted, 'python3 -m pytest', 'uv run python -m pytest', 'pdm run pytest',
      'pipenv run pytest', 'venv/bin/pytest', 'uv run tox', 'make test'],
    some: [],
  },
  // Mypy runs no tests, so its latest run decides.
  'python-mypy': { all: ['mypy .', ...COMMANDS['python-mypy'].accepted], some: [] },
};

for (const [stack, { all, some }] of Object.entries(AFTER_FAILED_TESTS)) {
  test(`after a failure, the ${stack} pack accepts every full run and no selection`, async t => {
    installTools(t, 'cargo', 'go', 'pytest', 'mypy');
    const { files, source } = COMMANDS[stack];
    const s = await startSession(t, { files, stackPacks: bundled(stack) });
    await s.edit(source, '1\n');
    const check = async (command, open) => {
      await s.bash(command, { text: PYTEST_PASSED });
      assert.equal(s.isOpen(), open, command);
    };
    for (const command of all) {
      await s.bash(all[0], { exitCode: 1 });
      await check(command, false);
    }
    await s.bash(all[0], { exitCode: 1 });
    for (const command of some) await check(command, true);
  });
}

test('restoring files with failed Go tests still requires a full pass on those files', async t => {
  installTools(t, 'go');
  const s = await startSession(t, { files: COMMANDS.go.files, stackPacks: bundled('go') });
  await s.edit('main.go', 'A');
  await s.bash('go test ./...', { exitCode: 1 });
  await s.edit('main.go', 'B');
  await s.bash('go test ./...');
  await s.edit('main.go', 'A');
  await s.bash('go build ./...');
  assert.equal(s.isOpen(), true);
  await s.bash('go test ./...');
  assert.equal(s.isOpen(), false);
});

test('team rules keep trailing slashes in exact patterns and exclusions', async t => {
  installTools(t, 'pytest');
  const expect = { command_patterns: ['pytest tests/', 'pytest tests/unit*'], exclude_command_patterns: ['pytest tests/unit/'] };
  const s = await startSession(t, { params: { expect } });
  await s.edit('src/app.js', '2');
  await s.bash('python -m pytest tests/unit/');
  assert.equal(s.isOpen(), true);
  await s.bash('pytest tests/');
  assert.equal(s.isOpen(), false);
});

test('a team pattern for pytest accepts every launcher, and a pattern for one launcher only that one', async t => {
  installTools(t, 'pytest', 'uv');
  for (const [params, accepted, rejected] of [
    [{ command_patterns: ['pytest -munit'] }, ['python -m pytest -munit'], ['pytest -mint']],
    [{ command_patterns: ['pytest*'], exclude_command_patterns: ['pytest* -k*'] }, ['.venv/bin/python3 -m pytest -q'], ['uv run pytest -k app']],
    [{ command_patterns: ['pytest'], exclude_command_patterns: ['uv run*'] }, ['python -m pytest'], ['uv run pytest']],
    [{ command_patterns: ['uv run pytest'] }, ['uv run pytest'], ['pytest', 'python -m pytest', 'poetry run pytest', 'uv run --directory api pytest']],
  ]) {
    const s = await startSession(t, { params: { expect: params } });
    await s.edit('src/app.js', '2\n');
    for (const command of rejected) {
      await s.bash(command);
      assert.equal(s.isOpen(), true, command);
    }
    for (const command of accepted) {
      await s.bash(command);
      assert.equal(s.isOpen(), false, command);
    }
  }
});

test('a team rule accepts any command but a known build or lint after its tests failed', async t => {
  const s = await startSession(t, { params: { expect: { command_patterns: ['npm *', 'make *', 'uv run *'] } } });
  await s.edit('src/app.js', '2\n');
  for (const [command, open] of [['make verify', false], ['npm run test:lint', false], ['npm run lint', true], ['npm run build', true],
    ['uv run ruff check .', true]]) {
    await s.bash('npm test', { exitCode: 1 });
    await s.bash(command);
    assert.equal(s.isOpen(), open, command);
  }
});

test('a project whose tool is missing, or that has no tests, keeps its finish and its review', async t => {
  // The finish check of the same pack, for a tool that no computer has.
  const without = (stack, tool) => bundled(stack).map((pack) => {
    const check = { ...pack, rules: pack.rules.filter(({ expect }) => expect) };
    const changed = JSON.parse(JSON.stringify(check).replaceAll(tool, 'absent-tool'));
    return { ...changed, digest: computePackDigest(changed) };
  });
  installTools(t, 'python3', 'uv', 'make', 'pytest');
  const python = COMMANDS['python-pytest'].files;
  const cases = [
    ['Cargo is not installed', without('rust', 'cargo'), COMMANDS.rust, null],
    ['only programs that could run pytest are installed', without('python-pytest', 'pytest'), COMMANDS['python-pytest'], null],
    ['the module is missing', bundled('python-pytest'), COMMANDS['python-pytest'],
      ['python3 -m pytest', { exitCode: 1, text: '/usr/bin/python3: No module named pytest' }]],
    ['there are no tests', bundled('python-pytest'), COMMANDS['python-pytest'],
      ['pytest', { exitCode: 5, text: '\n============ no tests ran in 0.01s ============\n' }]],
  ];
  for (const [name, stackPacks, { files, source }, attempt] of cases) {
    const s = await startSession(t, { files, stackPacks, review: true });
    await s.edit(source, '1\n');
    if (attempt) await s.bash(...attempt);
    assert.equal((await s.finish()).accepted, true, name);
    assert.deepEqual(s.reviews, ['pass'], name);
    assert.ok(s.statuses().every(status => status === 'unknown'), name);
  }
  // The lockfile shows that `uv run` is how this project runs the tool.
  const s = await startSession(t, { files: { ...python, 'uv.lock': '' }, stackPacks: without('python-pytest', 'pytest') });
  await s.edit('app.py', '1\n');
  assert.equal((await s.finish()).refused, true);
});

// node --test --test-name-pattern='sibling|multi-root' test/file-checks.test.mjs
const projects = {
  go: { files: { 'go.mod': 'module app', 'main.go': '' }, source: 'main.go', check: 'go test ./...' },
  rust: { files: { 'Cargo.toml': '[package]', 'Cargo.lock': '', 'src/lib.rs': '' }, source: 'src/lib.rs', check: 'cargo test' },
  'python-pytest': { files: { 'pytest.ini': '', 'app.py': '' }, source: 'app.py', check: 'pytest' },
  'python-mypy': { files: { 'mypy.ini': '', 'app.py': '' }, source: 'app.py', check: 'mypy .' },
  elixir: { files: { 'mix.exs': '', 'lib/app.ex': '' }, source: 'lib/app.ex', check: 'mix test' },
  'typescript-node': { files: { 'tsconfig.json': '{}', 'src/app.ts': '' }, source: 'src/app.ts', check: 'tsc --noEmit' },
};
const nested = (folder, files) => Object.fromEntries(Object.entries(files).map(([name, body]) => [folder + '/' + name, body]));

for (const [stack, { files, source, check }] of Object.entries(projects)) {
  test(`the ${stack} pack rejects a passing sibling check`, async t => {
    installTools(t, 'go', 'cargo', 'pytest', 'mypy', 'tsc');
    const s = await startSession(t, {
      files: { ...nested('a', files), ...nested('b', files) },
      stackPacks: bundled(stack),
    });
    const id = stack === 'elixir' ? 'elixir-compile-and-test-before-finish' : undefined;
    await s.edit('a/' + source, 'changed');
    assert.ok(s.isOpen(id));
    if (stack === 'go') await s.bash('cd a && go test -C ../b ./...');
    if (stack === 'python-mypy') await s.bash('cd a && mypy ../b');
    await s.bash('cd b && ' + check);
    assert.ok(s.isOpen(id), 'sibling command cannot close the obligation');
    assert.equal((await s.finish()).refused, true);
    await s.bash('cd a && ' + check);
    assert.equal(s.isOpen(id), false, 'a passing check of the edited project counts');
    if (stack === 'elixir') {
      await s.bash('cd b && mix test', { exitCode: 1 });
      assert.equal(s.isOpen(id), false, 'a sibling failure cannot revoke this project’s pass');
    }
  });
}

test('multi-root Python edits use the checker configured in the owning project', async t => {
  installTools(t, 'pytest', 'mypy');
  const s = await startSession(t, {
    files: {
      'a/pyproject.toml': '[dependency-groups]\ndev = ["mypy"]\n[tool.pytest.ini_options]', 'a/app.py': '',
      'b/pyproject.toml': '[tool.mypy]', 'b/app.py': '',
      'a/plain/pyproject.toml': '[project]\ndescription = """\n[tool.mypy]\n"""\n[tool.ruff.lint.isort]\nknown-third-party = ["pytest"]',
      'a/plain/other.py': '',
    },
    stackPacks: bundled('python-pytest', 'python-mypy'),
  });
  await s.edit('a/plain/other.py', 'unrelated');
  assert.equal(s.isOpen('python-pytest-before-finish'), false);
  assert.equal(s.isOpen('python-mypy-before-finish'), false);
  await s.edit('a/app.py', 'changed');
  assert.ok(s.isOpen('python-pytest-before-finish'));
  assert.equal(s.isOpen('python-mypy-before-finish'), false);
  await s.bash('cd a && pytest');
  await s.edit('b/app.py', 'changed');
  assert.equal(s.isOpen('python-pytest-before-finish'), false);
  assert.ok(s.isOpen('python-mypy-before-finish'));
  await s.bash('cd b && mypy .');
  assert.equal((await s.finish()).accepted, true);
});

test('multi-root checks accumulate only on the same inputs and failures stay with their owner', async t => {
  installTools(t, 'go');
  const files = projects.go.files;
  const s = await startSession(t, {
    files: { ...nested('a', files), ...nested('b', files) },
    stackPacks: bundled('go'),
  });
  await s.edit('a/main.go', 'one');
  await s.edit('b/main.go', 'two');
  await s.bash('cd a && go test ./...', { exitCode: 1 });
  await s.bash('cd b && go test ./...');
  await s.bash('cd a && go build ./...');
  assert.ok(s.isOpen(), 'another project cannot clear a test failure');
  await s.bash('cd a && go test ./...');
  assert.equal(s.isOpen(), false);
  await s.edit('a/main.go', 'three');
  await s.bash('cd a && go test ./...');
  assert.ok(s.isOpen(), 'earlier partial checks went stale');
  await s.bash('cd b && go test ./...');
  assert.equal(s.isOpen(), false);
});

test('multi-root checks preserve the edited project after a session is restored', async t => {
  installTools(t, 'go');
  const files = { ...nested('a', projects.go.files), ...nested('b', projects.go.files) };
  const stackPacks = bundled('go');
  const first = await startSession(t, { files, stackPacks });
  await first.edit('a/main.go', 'changed');
  const resumed = await startSession(t, { files: { ...files, 'a/main.go': 'changed' }, stackPacks, saved: first.events });
  await resumed.bash('cd b && go test ./...');
  assert.ok(resumed.isOpen());
  await resumed.bash('cd a && go test ./...');
  assert.equal(resumed.isOpen(), false);
});

// node --test --test-name-pattern='resume keeps failed' test/file-checks.test.mjs
test('multi-root resume keeps failed Go tests with the edited module until a full pass', async t => {
  installTools(t, 'go');
  const stackPacks = bundled('go');
  const files = { ...nested('a', projects.go.files), ...nested('b', projects.go.files) };
  const first = await startSession(t, { files, stackPacks });
  await first.edit('a/main.go', 'one');
  await first.edit('b/main.go', 'two');
  await first.bash('cd a && go test ./...', { exitCode: 1 });
  const edited = { ...files, 'a/main.go': 'one', 'b/main.go': 'two' };
  const resumed = await startSession(t, { files: edited, stackPacks, saved: first.events });
  await resumed.bash('cd b && go test ./...');
  await resumed.bash('cd a && go build ./...');
  assert.ok(resumed.isOpen(), 'neither a sibling test nor a build replaces the failed tests');
  await resumed.bash('cd a && go test -run TestOne ./...');
  assert.ok(resumed.isOpen(), 'a filtered run still leaves failed tests unresolved');
  await resumed.bash('cd a && go test ./...');
  assert.equal(resumed.isOpen(), false);

  await resumed.bash('cd b && go test ./...', { exitCode: 1 });
  const again = await startSession(t, { files: edited, stackPacks, saved: resumed.events });
  await again.bash('cd b && go test ./...');
  await again.bash('cd a && go build ./...');
  assert.equal(again.isOpen(), false, 'the second resume retains the recovery in a');
});

test('resume keeps failed Rust tests only on the inputs that failed', async t => {
  installTools(t, 'cargo');
  const stackPacks = bundled('rust');
  const { files, source } = projects.rust;
  const first = await startSession(t, { files, stackPacks });
  await first.edit(source, 'one');
  await first.bash('cargo test', { exitCode: 1 });
  await first.edit(source, 'two');
  const resumed = await startSession(t, { files: { ...files, [source]: 'two' }, stackPacks, saved: first.events });
  await resumed.bash('cargo check');
  assert.equal(resumed.isOpen(), false, 'the failed test belongs to the previous revision');
  await resumed.edit(source, 'one');
  await resumed.bash('cargo check');
  assert.ok(resumed.isOpen(), 'restoring the earlier inputs restores their failed test');
  await resumed.bash('cargo test');
  assert.equal(resumed.isOpen(), false);
});

test('resume keeps failed tests for a team check without project ownership', async t => {
  const params = { expect: { command_patterns: ['npm *'] } };
  const first = await startSession(t, { params });
  await first.edit('src/app.js', 'two');
  await first.bash('npm test', { exitCode: 1 });
  const resumed = await startSession(t, { files: { 'src/app.js': 'two' }, params, saved: first.events });
  await resumed.edit('src/app.js', 'a'.repeat(17 * 1024 * 1024));
  assert.match(resumed.controller.getState().untrackedStacks[RULE.id], /more than 16 MiB/);
  await resumed.edit('src/app.js', 'two');
  await resumed.bash('npm test', { exitCode: 127, text: 'npm: command not found' });
  assert.ok(resumed.isOpen(), 'a missing launcher cannot excuse a known failure');
  await resumed.bash('npm run lint');
  assert.ok(resumed.isOpen());
  await resumed.bash('npm test');
  assert.equal(resumed.isOpen(), false);
});

test('multi-root checks keep a shared Cargo lock and standard Mix umbrella together', async t => {
  installTools(t, 'cargo');
  for (const [stack, files, source, check, id] of [
    ['rust', { 'Cargo.toml': '[workspace]\nmembers = ["crates/a"]', 'Cargo.lock': '',
      'crates/a/Cargo.toml': '[package]', 'crates/a/src/lib.rs': '' }, 'crates/a/src/lib.rs', 'cargo test --workspace'],
    ['elixir', { 'mix.exs': 'def project, do: [apps_path: "apps"]', 'apps/a/mix.exs': '', 'apps/a/lib/app.ex': '' },
      'apps/a/lib/app.ex', 'mix test', 'elixir-compile-and-test-before-finish'],
  ]) {
    const s = await startSession(t, { files, stackPacks: bundled(stack) });
    await s.edit(source, 'changed');
    assert.ok(s.isOpen(id));
    await s.bash(check);
    assert.equal(s.isOpen(id), false);
  }
});

test('a sibling with no tests before the first edit cannot excuse the edited project', async t => {
  installTools(t, 'pytest');
  const s = await startSession(t, {
    files: { 'a/pytest.ini': '', 'b/pytest.ini': '', 'b/app.py': '', 'b/test_app.py': 'def test_app(): pass' },
    stackPacks: bundled('python-pytest'),
  });
  await s.bash('cd a && pytest', { exitCode: 5, text: 'no tests ran in 0.01s' });
  await s.edit('b/app.py', 'value = 1');
  assert.equal((await s.finish()).refused, true);
  await s.bash('cd b && pytest');
  assert.equal((await s.finish()).accepted, true);
});

test('a missing checker in one sibling cannot excuse another project', async t => {
  installTools(t, 'pytest');
  const s = await startSession(t, {
    files: { ...nested('a', projects['python-pytest'].files), ...nested('b', projects['python-pytest'].files) },
    stackPacks: bundled('python-pytest'),
  });
  await s.edit('a/app.py', 'changed');
  await s.edit('b/app.py', 'changed');
  await s.bash('cd a && pytest', { exitCode: 5, text: 'no tests ran in 0.01s' });
  assert.equal((await s.finish()).refused, true);
  await s.bash('cd b && pytest');
  assert.equal((await s.finish()).accepted, true);
  assert.equal(s.statuses().includes('within_window'), false, 'an unavailable test suite is never a green check');
});

test('multi-root removal leaves no impossible check, and a rename checks the new module', async t => {
  installTools(t, 'go');
  const files = { ...nested('a', projects.go.files), ...nested('b', projects.go.files) };
  const stackPacks = bundled('go');
  const removed = await startSession(t, { files, stackPacks });
  await removed.bash('./delete', { change: () => rmSync(join(removed.cwd, 'a'), { recursive: true }) });
  await removed.bash('cd b && go test ./...');
  assert.equal((await removed.finish()).accepted, true);
  assert.ok(removed.statuses().every(status => status === 'unknown'));

  const renamed = await startSession(t, { files, stackPacks });
  await renamed.bash('./move', { change: () => renameSync(join(renamed.cwd, 'a'), join(renamed.cwd, 'c')) });
  await renamed.bash('cd b && go test ./...');
  assert.ok(renamed.isOpen());
  await renamed.bash('cd c && go test ./...');
  assert.equal(renamed.isOpen(), false);
});

test('multi-root partial passes need fresh evidence on resume', async t => {
  installTools(t, 'go');
  const files = { ...nested('a', projects.go.files), ...nested('b', projects.go.files) };
  const stackPacks = bundled('go');
  const first = await startSession(t, { files, stackPacks });
  await first.edit('a/main.go', 'one');
  await first.edit('b/main.go', 'two');
  await first.bash('cd a && go test ./...');
  const resumed = await startSession(t, {
    files: { ...files, 'a/main.go': 'one', 'b/main.go': 'two' }, stackPacks, saved: first.events,
  });
  await resumed.bash('cd b && go test ./...');
  assert.ok(resumed.isOpen());
  await resumed.bash('cd a && go test ./...');
  assert.equal(resumed.isOpen(), false);
});

// node --test --test-name-pattern='Flutter' test/file-checks.test.mjs
const flutterFiles = {
  'pubspec.yaml': 'name: app\ndependencies:\n  flutter:\n    sdk: flutter\n',
  'lib/app.dart': 'class App {}',
  'test/app_test.dart': 'void main() {}',
};
const analyzed = { text: 'Analyzing app...\nNo issues found! (ran in 1.4s)\n' };
const tested = { text: '00:01 +1: runs a test\r00:01 +2: All tests passed!\n' };

test('Flutter strict requires package-wide evidence in each owning folder and respects ancestor FVM pins', async t => {
  installTools(t, 'flutter', 'fvm');
  const s = await startSession(t, {
    stackPacks: bundled('flutter-strict'),
    files: {
      ...flutterFiles, ...nested('apps/mobile', flutterFiles), ...nested('other', flutterFiles),
      'apps/.fvmrc': '{"flutter":"3.29.1"}',
    },
  });
  const automatic = discoverPacks({ repoPath: s.cwd, registry, detectStacks: true, includeUniversal: false });
  assert.ok(automatic.ok, automatic.errors.join('\n'));
  assert.equal(automatic.packs.some(p => p.pack_id === 'pathguided-stack-flutter-strict'), false);
  s.write('../outside/pubspec.yaml', flutterFiles['pubspec.yaml']);
  await s.edit('apps/mobile/lib/app.dart', 'class Mobile {}');
  for (const wrong of [
    'flutter analyze', 'cd apps/mobile && flutter analyze', 'cd other && flutter analyze',
    'cd ../outside && flutter analyze', 'cd ../outside && fvm flutter analyze',
    'cd apps/mobile/lib && fvm flutter analyze', 'cd apps/mobile; fvm flutter analyze',
    'cd apps/mobile && fvm flutter analyze --help', 'cd apps/mobile && fvm flutter analyze ../other',
    'cd apps/mobile && source env/bin/activate && fvm flutter analyze',
    'cd apps/mobile && fvm flutter analyze | cat', 'cd apps/mobile && fvm flutter analyze && echo ok',
  ]) {
    await s.bash(wrong, analyzed);
    assert.ok(s.isOpen(), wrong);
  }
  assert.equal((await s.finish()).refused, true);
  await s.bash('cd apps/mobile && fvm flutter analyze --no-pub', analyzed);
  assert.equal(s.isOpen(), false);
  await s.edit('lib/app.dart', 'class Root {}');
  await s.bash('flutter test --no-pub', tested);
  assert.ok(s.isOpen(), 'partial passes require the same inputs');
  await s.bash('cd apps/mobile && fvm flutter test', tested);
  assert.equal((await s.finish()).accepted, true);
  const replayed = replayTrace({
    events: s.controller.getEmittedEvents(),
    engine: createEngine({ packs: bundled('flutter-strict'), registry, capabilities: s.capabilities, mode: 'active' }),
  });
  assert.deepEqual(replayed.records.map(r => r.response.status), s.statuses());
});

test('Flutter strict excludes non-Flutter owners and support-only changes, then invalidates a stale pass', async t => {
  installTools(t, 'flutter', 'fvm');
  const s = await startSession(t, {
    stackPacks: bundled('flutter-strict'),
    files: {
      ...flutterFiles, 'lib/plain/pubspec.yaml': 'name: plain\n',
      'lib/broken/pubspec.yaml': 'flutter: { sdk: flutter }',
    },
  });
  for (const path of [
    'test/app_test.dart', 'lib/plain/lib/child.dart', 'lib/broken/lib/child.dart', 'pubspec_overrides.yaml',
    'lib/app.g.dart', 'lib/generated/messages.dart', 'example/lib/main.dart', 'bin/lib/tool.dart',
  ]) {
    await s.edit(path, 'updated');
    assert.equal(s.isOpen(), false, path);
  }
  await s.edit('lib/app.dart', 'new');
  await s.bash('flutter analyze', analyzed);
  assert.equal(s.isOpen(), false);
  await s.edit('test/app_test.dart', 'further change');
  assert.ok(s.isOpen(), 'a changed test invalidates the old pass');
  await s.bash('flutter test', tested);
  assert.equal(s.isOpen(), false);
  await s.edit('pubspec_overrides.yaml', 'dependency_overrides: {}');
  assert.ok(s.isOpen(), 'a change to dependency overrides invalidates the pass');
  await s.bash('flutter analyze', analyzed);
  assert.equal(s.isOpen(), false);
  await s.edit('.fvmrc', '{"flutter":"3.29.1"}');
  await s.bash('flutter analyze', analyzed);
  assert.ok(s.isOpen(), 'the previous SDK no longer qualifies');
  await s.bash('fvm flutter analyze', analyzed);
  assert.equal(s.isOpen(), false);
  await s.edit('lib/app.dart', flutterFiles['lib/app.dart']);
  assert.equal((await s.finish()).accepted, true, 'production edits were undone');
});

test('Flutter strict rejects empty, interrupted, failed, filtered and stale test runs', async t => {
  installTools(t, 'flutter');
  const s = await startSession(t, { stackPacks: bundled('flutter-strict'), files: flutterFiles });
  await s.edit('lib/app.dart', 'changed');
  for (const [command, result] of [
    ['flutter analyze', {}], ['flutter test', {}],
    ['flutter test', { text: '00:00 +0 ~3: All tests passed!' }],
    ['flutter test', { exitCode: 1, text: 'No tests ran.' }],
    ['flutter test -h', tested], ['flutter test test/app_test.dart', tested],
    ['flutter test --name foo', tested], ['flutter test --version', tested],
    ['flutter test', { ...tested, timedOut: true }], ['flutter test', { ...tested, cancelled: true }],
    ['flutter test', { ...tested, change: () => s.write('lib/app.dart', 'concurrent') }],
  ]) {
    await s.bash(command, result);
    assert.ok(s.isOpen(), command);
  }
  await s.bash('flutter analyze', analyzed);
  assert.equal(s.isOpen(), false);
  await s.bash('flutter test', { exitCode: 1, text: '00:01 +1 -1: Some tests failed.' });
  await s.bash('flutter analyze', analyzed);
  assert.ok(s.isOpen(), 'an analysis cannot clear a failing test suite');
  await s.bash('flutter test', tested);
  assert.equal(s.isOpen(), false);
  await s.edit('lib/app.dart', 'new input');
  assert.equal((await s.finish()).refused, true);
});

test('Flutter strict cannot turn a missing launcher into a pass or excuse a runnable sibling', async t => {
  installTools(t, 'flutter', 'fvm');
  const s = await startSession(t, {
    stackPacks: bundled('flutter-strict'),
    files: { ...flutterFiles, ...nested('app', flutterFiles), 'app/.fvmrc': '{"flutter":"stable"}' },
  });
  await s.edit('lib/app.dart', 'changed');
  await s.edit('app/lib/app.dart', 'changed');
  await s.bash('cd app && fvm flutter analyze', { exitCode: 127, text: 'fvm: command not found' });
  assert.equal((await s.finish()).refused, true);
  await s.bash('flutter analyze', analyzed);
  assert.equal((await s.finish()).accepted, true);
  assert.ok(s.statuses().includes('unknown'));
  assert.equal(s.statuses().includes('within_window'), false);
});

test('Flutter strict reports an absent pinned launcher as unverifiable even with system Flutter available', async t => {
  // Restrict PATH to the installed Git tool directory and our temporary
  // Flutter stub. An actual FVM installation on the host cannot affect this test.
  const gitTools = execFileSync('git', ['--exec-path'], { encoding: 'utf8' }).trim();
  const s = await startSession(t, {
    stackPacks: bundled('flutter-strict'), files: { ...flutterFiles, '.fvmrc': '{"flutter":"stable"}' },
  });
  installTools(t, 'flutter');
  process.env.PATH = process.env.PATH.split(delimiter)[0] + delimiter + gitTools;
  await s.edit('lib/app.dart', 'updated');
  assert.equal((await s.finish()).accepted, true);
  assert.match(s.controller.getState().untrackedStacks['flutter-check-before-finish'], /no installed Flutter launcher/);
  assert.ok(s.statuses().every(status => status === 'unknown'));
});

test('Flutter strict distinguishes a failed test dependency from an absent Flutter launcher', async t => {
  installTools(t, 'flutter');
  const s = await startSession(t, { stackPacks: bundled('flutter-strict'), files: flutterFiles });
  await s.edit('lib/app.dart', 'changed');
  await s.bash('flutter analyze', {
    exitCode: 127, text: 'flutter: command not found', change: () => s.write('lib/app.dart', 'later'),
  });
  assert.equal((await s.finish()).refused, true, 'a stale launcher report cannot excuse the new input');
  await s.bash('flutter analyze', analyzed);
  await s.bash('flutter test', { exitCode: 1, text: 'Command not found: helper\n00:02 +1 -1: Some tests failed.' });
  assert.equal((await s.finish()).refused, true);
  await s.bash('flutter analyze', analyzed);
  assert.ok(s.isOpen(), 'a child command failure is still a failed suite');
  await s.bash('flutter test', tested);
  assert.equal(s.isOpen(), false);
  await s.bash('flutter test', { exitCode: 127, text: 'helper: command not found' });
  assert.ok(s.isOpen(), 'a missing helper cannot excuse a failed test');
  await s.bash('flutter test', tested);
  await s.bash('flutter test', { exitCode: 1, text: 'No tests ran.\n00:03 +0 -1: Some tests failed.' });
  assert.ok(s.isOpen(), 'an intermediate empty message cannot hide the failing summary');
  await s.bash('flutter test', tested);
  await s.bash('flutter test', { exitCode: 1, text: 'Error: Failed to load suite.\nNo tests ran.' });
  assert.ok(s.isOpen(), 'a failure to load tests is not an empty suite');
});

test('Flutter strict requires rerunning a failed analysis on unchanged inputs', async t => {
  installTools(t, 'flutter');
  const s = await startSession(t, { stackPacks: bundled('flutter-strict'), files: flutterFiles });
  await s.edit('lib/app.dart', 'changed');
  await s.bash('flutter analyze', { exitCode: 1, text: '1 issue found.' });
  await s.bash('flutter test', { exitCode: 127, text: 'flutter: command not found' });
  assert.equal((await s.finish()).refused, true);
  await s.bash('flutter test', tested);
  assert.ok(s.isOpen());
  await s.bash('flutter analyze', analyzed);
  assert.equal(s.isOpen(), false);
});

test('Flutter strict keeps a package checkable after staging deletion of its last library source', async t => {
  installTools(t, 'flutter');
  const s = await startSession(t, { stackPacks: bundled('flutter-strict'), files: flutterFiles });
  await s.bash('git rm lib/app.dart', { change: () => s.git('rm', 'lib/app.dart') });
  assert.equal((await s.finish()).refused, true);
  await s.bash('flutter analyze', analyzed);
  assert.equal((await s.finish()).accepted, true);
  assert.ok(s.statuses().includes('within_window'));
});

// node --test --test-name-pattern='Flutter resume' test/file-checks.test.mjs
test('Flutter resume preserves the failed check kind on unchanged inputs', async t => {
  installTools(t, 'flutter');
  const stackPacks = bundled('flutter-strict');
  const first = await startSession(t, { stackPacks, files: flutterFiles });
  await first.edit('lib/app.dart', 'changed');
  await first.bash('flutter analyze', { exitCode: 1, text: '1 issue found.' });
  const files = { ...flutterFiles, 'lib/app.dart': 'changed' };
  const resumed = await startSession(t, { stackPacks, files, saved: first.events });
  await resumed.bash('flutter test', tested);
  assert.ok(resumed.isOpen(), 'the analysis still needs to pass');
  await resumed.bash('flutter analyze', analyzed);
  assert.equal(resumed.isOpen(), false);
});

test('Flutter resume retains a staged deletion until the source is restored', async t => {
  installTools(t, 'flutter');
  const stackPacks = bundled('flutter-strict');
  const first = await startSession(t, { stackPacks, files: flutterFiles });
  await first.bash('git rm lib/app.dart', { change: () => first.git('rm', 'lib/app.dart') });
  const files = { ...flutterFiles };
  delete files['lib/app.dart'];
  const resumed = await startSession(t, { stackPacks, files, saved: first.events });
  assert.equal((await resumed.finish()).refused, true);
  await resumed.edit('test/app_test.dart', 'updated');
  await resumed.edit('lib/app.dart', flutterFiles['lib/app.dart']);
  assert.equal(resumed.isOpen(), false, 'a test edit alone needs no check');
  const restored = await startSession(t, {
    stackPacks, files: { ...flutterFiles, 'test/app_test.dart': 'updated' }, saved: resumed.events,
  });
  assert.equal(restored.isOpen(), false, 'resuming again keeps the original production baseline');
});

// node --test --test-name-pattern='all seven stack checks' test/file-checks.test.mjs
test('all seven stack checks survive a shared finish attempt and clear independently', async t => {
  installTools(t, 'go', 'cargo', 'pytest', 'mypy', 'tsc', 'mix', 'flutter');
  const stackPacks = bundled(...Object.keys(projects), 'flutter', 'flutter-strict');
  const checks = [
    ['ts-typecheck-before-finish', 'tsc --noEmit'],
    ['elixir-compile-and-test-before-finish', 'cd console && mix test'],
    ['go-check-before-finish', 'cd api && go test ./...'],
    ['rust-check-before-finish', 'cd core && cargo test --workspace'],
    ['python-pytest-before-finish', 'cd worker && pytest', { text: PYTEST_PASSED }],
    ['python-mypy-before-finish', 'cd worker && mypy .'],
    ['flutter-check-before-finish', 'cd mobile && flutter analyze', analyzed],
  ];
  const s = await startSession(t, {
    stackPacks, review: true,
    files: {
      ...projects['typescript-node'].files,
      ...nested('console', projects.elixir.files),
      ...nested('api', projects.go.files),
      ...nested('core', projects.rust.files),
      ...nested('mobile', flutterFiles),
      ...nested('worker', { 'pyproject.toml': '[tool.mypy]\n[tool.pytest.ini_options]', 'app.py': '' }),
    },
  });
  const ids = checks.map(([id]) => id);
  const pending = () => ids.filter(id => s.isOpen(id));
  const found = discoverPacks({ registry, repoPath: s.cwd, detectStacks: true, includeUniversal: false });
  assert.ok(found.ok, found.errors.join('\n'));
  const automatic = found.packs.flatMap(({ pack }) => pack.rules.filter(rule => rule.if_ignored?.refuse).map(rule => rule.id));
  assert.deepEqual(automatic.toSorted(), ids.filter(id => id !== 'flutter-check-before-finish').toSorted());
  await s.edit('notes.txt', 'No source change');
  assert.deepEqual(pending(), []);
  for (const file of ['src/app.ts', 'console/lib/app.ex', 'api/main.go', 'core/src/lib.rs', 'worker/app.py', 'mobile/lib/app.dart']) {
    await s.edit(file, 'changed');
  }
  assert.deepEqual(pending(), ids);
  await s.bash('cd worker && pytest --cache-show');
  await s.bash('cd api && go test ./...', { exitCode: 1 });
  await s.bash('cd api && go build ./...');
  const refusal = await s.finish();
  assert.equal(refusal.refused, true);
  assert.deepEqual(refusal.ruleIds.toSorted(), ids.toSorted());
  for (const id of ids) assert.ok(refusal.reason.includes(id), id);
  assert.deepEqual(s.reviews, [], 'the outstanding checks precede review');
  for (const [index, [, command, result]] of checks.entries()) {
    await s.bash(command, result);
    assert.deepEqual(pending(), ids.slice(index + 1), command);
  }
  await s.edit('worker/app.py', 'revised');
  assert.deepEqual(pending(), ['python-pytest-before-finish', 'python-mypy-before-finish']);
  await s.bash('cd worker && mypy .');
  await s.bash('cd worker && pytest', { text: PYTEST_PASSED });
  assert.equal((await s.finish()).accepted, true);
  assert.deepEqual(s.reviews, ['pass']);
});
