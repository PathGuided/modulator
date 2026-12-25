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
import { loadBundledPacks } from '../src/packs/index.mjs';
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

async function startSession(t, { params, files = {}, review = false, stackPacks } = {}) {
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
  const controller = createPiHookController({
    adapter, engine, cwd, role: 'build', mode: 'active', observeTypeScript: false, observeElixir: false,
    fileRules: fileCheckRules(packs.flatMap(({ rules }) => rules.map(rule => ({ rule })))),
  });
  await controller.onSessionStart({ session_id: 'files', role: 'build' });
  let id = 0;
  const call = async (toolName, input, { change, exitCode = 0, text = '', ...result } = {}) => {
    await controller.onTurnStart();
    const event = { toolName, toolCallId: `c${++id}`, input };
    await controller.onToolCall(event);
    change?.();
    await controller.onToolResult({ ...event, content: [{ type: 'text', text }], details: { exitCode }, isError: exitCode !== 0, ...result });
  };
  return {
    cwd, controller, engine, reviews, write, git, pack, capabilities: adapter.getCapabilities(),
    edit: (path, text) => call('edit', { path, edits: [] }, { change: () => write(path, text) }),
    bash: (command, result) => call('bash', { command }, result),
    finish: () => controller.onFinishAttempt({ finish_kind: 'completion_tool' }),
    isOpen: () => engine.getOpenObligations('files').some(o => o.rule_id === packs[0].rules[0].id),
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
    accepted: ['cargo test', 'cargo test --no-run', 'cargo check --all-targets', 'cargo clippy --workspace -- -D warnings',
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
      '.venv/bin/python3 -m pytest', 'python3.12 -X dev -m pytest -q', '/opt/venv/bin/pytest', 'uv run --with pytest-cov python -m pytest'],
    rejected: ['pytest --collect-only', 'pytest --co -q', 'pytest tests/unit', 'pytest tests/unit/test_app.py', 'pytest test_app.py::test_a',
      'uv run pytest -k app', 'pytest -m "not slow"', 'pytest --lf', 'python app.py', 'cd tests/unit && pytest', 'tox -e lint', 'pip install pytest',
      'python3.12 -m pytest -k app', 'uv run --directory tests pytest', 'uv run --project=tests pytest', 'uv run --package a pytest',
      'poetry -C tests run pytest', 'pdm run -p tests pytest'],
  },
  'python-mypy': {
    files: { 'mypy.ini': '', 'app.py': '' },
    source: 'app.py',
    accepted: ['mypy .', 'mypy src/app', 'uv run mypy', 'uv run --frozen mypy .', 'python3 -m mypy --strict .'],
    rejected: ['mypy app.py', 'mypy -c "1"', 'mypy -m app', 'pip install mypy', 'mypy --version',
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
  // The same pack for a tool that no computer has.
  const without = (stack, tool) => bundled(stack).map((pack) => {
    const changed = JSON.parse(JSON.stringify(pack).replaceAll(tool, 'absent-tool'));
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
