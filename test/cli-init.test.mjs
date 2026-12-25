import './clear-settings.mjs';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, dirname, join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { resolveReviewConfig } from '../src/adapters/claude-code/index.mjs';
import { resolveDshPluginConfig } from '../src/adapters/dsh/plugin.mjs';
import { SCHEMA_VERSIONS } from '../src/contracts/index.mjs';
import { runCli } from '../src/cli/modulator.mjs';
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
    const { status, stdout, stderr } = spawnSync(process.execPath, [CLI, ...args], {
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
  test(`init writes a config that the loader accepts and that loads the packs: ${name}`, t => {
    const ws = workspace(t, files);
    assert.equal(ws.run(['init']).code, 0);
    const loaded = loadRepoConfig(ws.repo);
    assert.deepEqual(loaded.errors, []);
    assert.deepEqual(loaded.config, { schema_version: 'pathguided-modulator-config/v2', stacks, mode: 'active' });
    assert.equal(ws.run(['explain', '--json']).json().ok, true);
  });
}

test('init leaves stacks out of an empty project, so detection still finds one added later', t => {
  const ws = workspace(t);
  assert.equal(ws.run(['init']).code, 0);
  assert.equal(Object.hasOwn(loadRepoConfig(ws.repo).config, 'stacks'), false);
  ws.write('repo/go.mod', 'module example.com/x\n');
  const { explain } = ws.run(['explain', '--json']).json();
  assert.ok(explain.packs.some(({ detected_from: file }) => file === 'go.mod'));
});

test('init previews without writing, repeats safely, and replaces a different config only with --force', t => {
  const ws = workspace(t, { 'tsconfig.json': '{}' });
  const preview = ws.run(['init', '--dry-run', '--json']).json();
  assert.equal(preview.status, 'preview');
  assert.equal(existsSync(dirname(ws.config)), false);

  assert.equal(ws.run(['init', '--json']).json().status, 'created');
  assert.deepEqual(JSON.parse(readFileSync(ws.config, 'utf8')), preview.config);
  assert.equal(ws.run(['init', '--json']).json().status, 'unchanged');

  const own = JSON.stringify({ mode: 'silent', disabled_rules: ['batch-calls'] });
  writeFileSync(ws.config, own);
  const refused = ws.run(['init', '--json']);
  assert.deepEqual([refused.code, refused.json().status], [1, 'refused']);
  assert.equal(ws.run(['init', '--dry-run', '--force']).code, 0);
  assert.equal(readFileSync(ws.config, 'utf8'), own);

  const forced = ws.run(['init', '--force', '--json']).json();
  assert.equal(forced.status, 'replaced');
  assert.ok(forced.notes.some(note => note.includes('disabled_rules')), 'names the setting it removed');
  assert.deepEqual(loadRepoConfig(ws.repo).config, preview.config);
});

test('init rejects invalid flags and writes nothing', async t => {
  const ws = workspace(t);
  const silent = { stdout() {}, stderr() {} };
  for (const args of [
    ['--bogus'], ['extra'], ['--mode', 'loud'], ['--mode', 'off', '--mode', 'active'], ['--state-dir', ws.state], ['--stack', 'go'],
    ['--cwd', ws.repo, '--repo', ws.repo], ['--review-model', 'no-provider'], ['--review-model', 'a/b;touch x'], ['--second-look', 'a/$(x)'],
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
  ws.install('pi', 'dsh', 'opencode', 'claude');
  const ids = ws.run(['init', '--dry-run', '--json'], { PATH: ['', 'relative', ws.bin].join(delimiter) }).json().harnesses.map(({ id }) => id);
  assert.deepEqual(ids, ['pi', 'dsh', 'opencode', 'claude', 'modulator-harness']);
  assert.equal(existsSync(join(ws.outer, 'harness-ran')), false);
});

test('the OpenCode command from init starts with the config that init wrote', t => {
  const ws = workspace(t, { 'tsconfig.json': '{}', 'go.mod': 'module example.com/x\n' });
  ws.install('opencode');
  const [{ commands: [command] }] = ws.run(['init', '--json']).json().harnesses;
  const [, rules] = /^OPENCODE_MODULATOR_DISABLE_RULES=(\S+) /.exec(command);
  for (const adapter of ['opencode', 'opencode2']) {
    const explain = env => ws.run(['explain', '--adapter', adapter], env).code;
    assert.equal(explain({}), 1, 'OpenCode refuses these stacks without the variable');
    assert.equal(explain({ OPENCODE_MODULATOR_DISABLE_RULES: rules }), 0);
  }
});

test('the dsh command from init creates a patch that names the plugin', { skip: process.platform === 'win32' }, t => {
  const ws = workspace(t);
  ws.install('dsh');
  const [{ commands: [command] }] = ws.run(['init', '--json']).json().harnesses;
  execFileSync('/bin/sh', ['-c', command], { env: { HOME: ws.home } });
  const [, name] = /name: (".*")/.exec(readFileSync(join(ws.home, 'modulator-patch.yml'), 'utf8'));
  assert.ok(existsSync(JSON.parse(name)));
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
  mode = 'active', role = 'build', phase = 'build', suppressed = null, status, response = 'none', obligation = null, artifact, total = null }) {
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
    response: { status: response },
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
