// OpenCode 2.x plugin tests. They run offline against a stand-in for the 2.x plugin context.
// The live test at the end needs an OpenCode 2.x binary:
//   OPENCODE2_LIVE_ADAPTER=1 OPENCODE2_BIN=/path/to/opencode node --test test/opencode-v2-adapter.test.mjs
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import plugin, { PiModulatorPlugin } from '../src/adapters/opencode/index.mjs';
import tui from '../src/adapters/opencode/tui.mjs';
import { computePackDigest } from '../src/contracts/index.mjs';
import { createTrustStore } from '../src/packs/index.mjs';
import { createOpenCode2Host } from '../scripts/stand-in-hosts.mjs';
import {
  createMockOpenAiServer,
  writeSseTextResponse,
  writeSseToolCallResponse,
} from '../scripts/opencode-probes.mjs';

const REPO_ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)));

function makeRepo(t) {
  const dir = mkdtempSync(join(tmpdir(), 'modulator-oc2-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const repo = join(dir, 'repo');
  mkdirSync(repo);
  execFileSync('git', ['init', '--quiet', repo]);
  writeFileSync(join(repo, 'a.txt'), 'hello\n');
  return { dir, repo, stateDir: join(dir, 'state') };
}

function writeTeamPack(repo, rules) {
  const pack = {
    ...JSON.parse(readFileSync(join(REPO_ROOT, 'packs/universal/pack.json'), 'utf8')),
    pack_id: 'team-rules',
    layer: 'team',
    rules: rules.map((rule) => ({ pack: 'team', description: rule.id, ...rule })),
  };
  pack.digest = computePackDigest(pack);
  mkdirSync(join(repo, '.modulator'), { recursive: true });
  writeFileSync(join(repo, '.modulator', 'pack.json'), JSON.stringify(pack));
  return pack;
}

function readRecords(stateDir) {
  const dir = join(stateDir, 'records');
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { recursive: true })
    .filter((name) => String(name).endsWith('.jsonl'))
    .flatMap((name) => readFileSync(join(dir, String(name)), 'utf8').trim().split('\n').map((line) => JSON.parse(line)));
}

/** Start the plugin the way OpenCode 2.x does, and run its hooks the way 2.6.7 runs them. */
async function startPlugin(t, { repo, stateDir, userConfig = '' }, options = {}, host = {}) {
  for (const name of Object.keys(process.env).filter((key) => /MODULATOR_/i.test(key))) {
    const value = process.env[name];
    delete process.env[name];
    t.after(() => { process.env[name] = value; });
  }
  process.env.MODULATOR_USER_CONFIG = userConfig; // Not the developer's own.
  t.mock.method(process.stderr, 'write', () => true);
  return createOpenCode2Host({ directory: repo, options: { stateDir, role: 'build', ...options }, ...host });
}

const lines = (count) => Array.from({ length: count }, (_, i) => `line ${i}`).join('\n');
const ROOT_REFUSAL = /Scope this lookup to a directory inside the repository/;

test('one default export serves OpenCode 1.x through server() and 2.x through setup()', () => {
  assert.equal(plugin.id, 'modulator');
  assert.equal(plugin.server, PiModulatorPlugin);
  assert.equal(typeof plugin.setup, 'function');
});

test('OpenCode 2.x: rules add start facts, refuse a call, and add notes to failed calls', async (t) => {
  const files = makeRepo(t);
  const host = await startPlugin(t, files);
  const first = await host.step();
  assert.equal(first.system.length, 2);
  assert.match(first.system[1].text, /node v/);
  // The same text on each request keeps the provider's prompt cache valid.
  assert.deepEqual((await host.step()).system, first.system);

  await assert.rejects(host.call('glob', { pattern: '*', path: '/' }), ROOT_REFUSAL);
  // 2.x names the file inside the message, so a long path must not hide the rest of it.
  const path = 'src/' + 'long-directory-name/'.repeat(5) + 'a.txt';
  mkdirSync(dirname(join(files.repo, path)), { recursive: true });
  writeFileSync(join(files.repo, path), 'current text\n');
  assert.match(
    await host.call('edit', { path, oldString: 'old text' }, new Error(`Could not find oldString in ${path}. It must match exactly.`)),
    /did not match the file[\s\S]*current text/,
  );
  assert.match(await host.call('read', { path: 'gone.txt' }, new Error('File not found: gone.txt')), /Nearby entries: .*a\.txt/);
});

test('OpenCode 2.x: a refused activation blocks requests and calls with its reason', async (t) => {
  // This version may not have the finish hook, and OpenCode does not report an unknown hook.
  const files = makeRepo(t);
  const pack = writeTeamPack(files.repo, [
    { id: 'team-finish', when: { event: 'finish', role: 'build', detector: 'always' }, do: { refuse: 'Run the check.' } },
  ]);
  createTrustStore({ stateDir: files.stateDir }).approve({ repoPath: files.repo, packId: pack.pack_id, digest: pack.digest });
  const { callbacks } = await startPlugin(t, files, {}, { version: '2.6.6' });
  // OpenCode shows the user an error from `context`. It only logs an error that setup() throws.
  for (const name of ['session.context', 'session.title', 'tool.execute.before']) {
    assert.throws(() => callbacks.get(name)({}), /activation failed closed[\s\S]*team-finish/, name);
  }
  assert.equal(callbacks.has('tool.execute.after'), false);
});

test('OpenCode 2.x: the user, not a subagent, is told which rules are off', async (t) => {
  const host = await startPlugin(t, makeRepo(t));
  const [message] = (await host.firstStep()).messages;
  assert.match(message.description, /OpenCode 2 cannot run these rules, so they are off: fresh-self-review.*--adapter opencode2/);
  assert.doesNotMatch(message.description, /shell-output-compact|diff-hygiene/);
  assert.doesNotMatch(message.text, /fresh-self-review/);
  assert.deepEqual((await host.firstStep()).messages, []);
  assert.deepEqual((await host.firstStep('child')).messages, []);
});

function makeTypeScriptRepo(t) {
  const files = makeRepo(t);
  writeFileSync(join(files.repo, 'tsconfig.json'), '{ "compilerOptions": { "strict": true } }');
  writeFileSync(join(files.repo, 'package.json'), '{ "devDependencies": { "typescript": "^5.9.0" } }');
  writeFileSync(join(files.repo, 'a.ts'), 'export const a = 1;\n');
  const git = (...args) => execFileSync('git', ['-C', files.repo, '-c', 'user.name=T', '-c', 'user.email=t@example.invalid', ...args]);
  git('add', '.');
  git('commit', '--quiet', '-m', 'base');
  return files;
}

const TYPECHECK = { command: 'npx tsc --noEmit' };
const exits = (exit) => ({ content: [{ type: 'text', text: '' }], metadata: { status: 'completed', exit } });
const TYPES_OPEN = /\[ts-typecheck-before-finish\]/;

test('OpenCode 2.x: a build keeps working until its type check passes on the last edit', async (t) => {
  const files = makeTypeScriptRepo(t);
  const host = await startPlugin(t, files, { stacks: ['typescript-node'] });
  const edit = async (text) => {
    writeFileSync(join(files.repo, 'a.ts'), text);
    await host.call('edit', { path: 'a.ts' });
  };
  await host.step();
  assert.equal(await host.idle(), undefined);

  await edit('export const a: string = 1;\n');
  assert.match(await host.idle(), TYPES_OPEN);
  await edit('export const a: string = 2;\n');
  await host.call('shell', TYPECHECK, exits(2));
  assert.match(await host.idle(), TYPES_OPEN);
  await edit('export const a: string = "1";\n');
  await host.call('shell', TYPECHECK, exits(0));
  assert.equal(await host.idle(), undefined);
  const finishes = readRecords(files.stateDir).filter((r) => r.opportunity?.rule_id === 'ts-typecheck-before-finish');
  assert.ok(finishes.some((r) => r.delivery.status === 'delivered'));
  await host.cleanup();
});

test('OpenCode 2.x: the limit on held turns lets the session end, and the user learns what is open', async (t) => {
  const files = makeTypeScriptRepo(t);
  const host = await startPlugin(t, files, { stacks: ['typescript-node'] });
  await host.step();
  await host.firstStep();
  writeFileSync(join(files.repo, 'a.ts'), 'export const a: string = 1;\n');
  await host.call('edit', { path: 'a.ts' });
  let held = 0;
  while (held < 10 && await host.idle()) held += 1;
  assert.ok(held > 0 && held < 10, `held ${held} times`);
  assert.match((await host.firstStep()).messages[0].description, /ts-typecheck-before-finish/);
  assert.deepEqual((await host.firstStep()).messages, []);
  await host.cleanup();
});

test('OpenCode 2.x: a delegated check clears the parent only when it passes on the latest edit', async (t) => {
  const files = makeTypeScriptRepo(t);
  const host = await startPlugin(t, files, { stacks: ['typescript-node'] });
  await host.step();
  await host.step('child');
  writeFileSync(join(files.repo, 'a.ts'), 'export const a = 2;\n');
  await host.call('edit', { path: 'a.ts' });
  await host.call('shell', TYPECHECK, exits(0), false, 'child-1', 'child');
  assert.equal(await host.idle('child'), undefined);
  assert.equal(await host.idle(), undefined);

  await host.step();
  await host.step('child');
  writeFileSync(join(files.repo, 'a.ts'), 'export const a: string = 2;\n');
  await host.call('edit', { path: 'a.ts' });
  await host.call('shell', TYPECHECK, exits(2), false, 'child-2', 'child');
  assert.match(await host.idle(), TYPES_OPEN);
  await host.cleanup();
});

test('OpenCode 2.x: the build command turns on the checks for that session and its subagents, from then on', async (t) => {
  const files = makeTypeScriptRepo(t);
  const host = await startPlugin(t, files, { role: 'chat' });
  const edit = async (sessionID, value) => {
    writeFileSync(join(files.repo, 'a.ts'), `export const a = ${value};\n`);
    await host.call('write', { path: 'a.ts', content: '' }, 'ok', false, undefined, sessionID);
  };
  await host.step();
  await edit('ses', 2);
  assert.equal(await host.idle(), undefined);

  const prompt = await host.command('modulator-build', 'spec.md and more');
  assert.match(prompt.text, /^# Modulator Build[\s\S]*\n\nspec\.md and more$/);
  assert.equal(prompt.sessionID, 'ses');
  // The edit from before the command is not part of the build.
  await host.step();
  assert.equal(await host.idle(), undefined);
  await edit('ses', 3);
  assert.match(await host.idle(), TYPES_OPEN);
  await host.call('shell', TYPECHECK, exits(0));
  assert.equal(await host.idle(), undefined);

  await host.step('child');
  await edit('child', 4);
  await host.idle('child'); // The session that started it answers for its checks.
  assert.match(await host.idle(), TYPES_OPEN);
  await host.step('other');
  await edit('other', 5);
  assert.equal(await host.idle('other'), undefined);
});

test('OpenCode 2.x: a reused subagent follows its parent into build mode', async (t) => {
  const files = makeTypeScriptRepo(t);
  const host = await startPlugin(t, files, { role: 'chat' });
  t.after(() => host.cleanup());

  await host.step();
  await host.step('child');
  writeFileSync(join(files.repo, 'a.ts'), 'export const a = 2;\n');
  await host.call('write', { path: 'a.ts', content: '' }, 'ok', false, undefined, 'child');
  await host.idle('child');

  await host.command('modulator-build', 'spec.md');
  await host.step();
  await host.step('child');
  await host.idle('child');
  assert.equal(await host.idle(), undefined);

  writeFileSync(join(files.repo, 'a.ts'), 'export const a = 3;\n');
  await host.call('write', { path: 'a.ts', content: '' }, 'ok', false, undefined, 'child');
  await host.idle('child');
  assert.match(await host.idle(), TYPES_OPEN);
});

test('OpenCode 2.x: lines go to the terminal UI part only, and not in silent mode', async (t) => {
  const files = makeTypeScriptRepo(t);
  const host = await startPlugin(t, files, { role: 'chat' });
  const told = () => host.lines.splice(0);
  await host.command('modulator-build', 'x');
  assert.equal(told().length, 1);
  const { system } = await host.step();
  assert.equal(told().length, 0);
  await assert.rejects(host.call('glob', { pattern: '*', path: '/' }), ROOT_REFUSAL);
  const [{ sessionID, text }, ...more] = told();
  assert.deepEqual([sessionID, more.length], ['ses', 0]);

  writeFileSync(join(files.repo, 'a.ts'), 'export const a = 2;\n');
  const note = await host.call('write', { path: 'a.ts', content: '' });
  told();
  const held = await host.idle();
  assert.equal(told().length, 1);
  await host.call('shell', TYPECHECK, exits(0));
  told();
  assert.equal(await host.idle(), undefined);
  assert.equal(told().length, 1);
  assert.equal(await host.idle(), undefined);
  assert.equal(told().length, 0);

  // A turn that ends at the limit with an open check did not pass it.
  writeFileSync(join(files.repo, 'a.ts'), 'export const a = 3;\n');
  await host.call('write', { path: 'a.ts', content: '' });
  told();
  let holds = 0;
  while (await host.idle()) holds += 1;
  assert.ok(holds > 0);
  assert.equal(told().length, holds);
  const prefix = text.split(' ', 2).join(' ');
  for (const seen of [JSON.stringify(system), note, held]) assert.ok(!seen.includes(prefix), seen);

  const silent = await startPlugin(t, makeTypeScriptRepo(t), { role: 'chat', mode: 'silent' });
  await silent.command('modulator-build', 'x');
  await silent.step();
  await silent.call('glob', { pattern: '*', path: '/' });
  assert.deepEqual(silent.lines, []);
});

test('OpenCode 2.x: the role of the user config holds a finish', async (t) => {
  const files = makeTypeScriptRepo(t);
  const userConfig = join(files.repo, '..', 'own.json');
  writeFileSync(userConfig, '{"role":"build"}');
  const host = await startPlugin(t, { ...files, userConfig }, { role: undefined });
  await host.step();
  writeFileSync(join(files.repo, 'a.ts'), 'export const a = 2;\n');
  await host.call('write', { path: 'a.ts', content: '' });
  assert.match(await host.idle(), TYPES_OPEN);
});

test('OpenCode 2.x: a build whose check cannot run is told that nothing checked it', async (t) => {
  const files = makeTypeScriptRepo(t);
  writeFileSync(join(files.repo, 'package.json'), '{}'); // Neither installs nor lists a compiler.
  const host = await startPlugin(t, files, { role: 'chat' });
  await host.command('modulator-build', 'x');
  await host.step();
  writeFileSync(join(files.repo, 'a.ts'), 'export const a = 2;\n');
  await host.call('write', { path: 'a.ts', content: '' });
  host.lines.length = 0;
  assert.equal(await host.idle(), undefined);
  assert.deepEqual(host.lines.map(({ text }) => /finish not checked/.test(text)), [true]);
});

// node --test --test-name-pattern='defers trust' test/opencode-v2-adapter.test.mjs
test('OpenCode 2.x defers trust records until a command starts checks', async t => {
  const files = makeRepo(t);
  writeTeamPack(files.repo, [
    { id: 'note', when: { event: 'start', role: 'build', detector: 'always' }, do: { tell: 'team note' } },
  ]);
  const host = await startPlugin(t, files, { role: 'chat' });
  await host.step();
  assert.deepEqual(readRecords(files.stateDir), []);
  await host.command('modulator-build', 'spec.md');
  await host.step();
  await host.step();
  assert.equal(readRecords(files.stateDir).filter(r => r.decision.suppression_reason === 'unapproved_pack').length, 1);
});

test('OpenCode 2.x: a session without the build command stays completely dormant with zero notices or holds', async (t) => {
  const files = makeTypeScriptRepo(t);
  const host = await startPlugin(t, files, { role: 'chat' });
  await host.step();
  assert.equal(host.lines.length, 0);
  await host.call('write', { path: 'notes.md', content: '' });
  await host.call('write', { path: 'a.ts', content: '' }, new Error('refused'));
  for (const sessionID of ['ses', 'child']) await host.call('write', { path: 'a.ts', content: '' }, 'ok', false, undefined, sessionID);
  assert.equal(host.lines.length, 0);
  assert.equal(await host.idle(), undefined);
});

test('OpenCode 2.x: the terminal UI part shows the lines of the session on the screen', () => {
  let receive;
  const toasts = [];
  tui.setup({
    client: { rpc: () => ({ events: { on: (name, callback) => { receive = callback; } } }) },
    data: { session: { root: (id) => (id === 'child' ? 'ses' : id) } },
    ui: { toast: { show: ({ message }) => toasts.push(message) }, router: { current: () => ({ type: 'session', sessionID: 'ses' }) } },
  });
  for (const [sessionID, text] of [['ses', 'one'], ['other', 'two'], ['child', 'three']]) receive({ data: { sessionID, text } });
  assert.deepEqual(toasts, ['one', 'one\nthree']);
});

test('OpenCode 2.x: silent mode records a passing typecheck without holding the turn', async (t) => {
  const files = makeTypeScriptRepo(t);
  const host = await startPlugin(t, files, { mode: 'silent', stacks: ['typescript-node'] });
  await host.step();
  writeFileSync(join(files.repo, 'a.ts'), 'export const a = 2;\n');
  await host.call('edit', { path: 'a.ts' });
  await host.call('shell', TYPECHECK, exits(0));
  assert.equal(await host.idle(), undefined);
  await host.cleanup();
  const records = readRecords(files.stateDir).filter((r) => r.opportunity?.rule_id === 'ts-typecheck-before-finish');
  assert.equal(records.at(-1)?.response.status, 'within_window');
});

test('OpenCode 2.x: the parent, not the subagent, answers for the edits of a subagent', async (t) => {
  const files = makeTypeScriptRepo(t);
  const host = await startPlugin(t, files, { stacks: ['typescript-node'] });
  await host.step();
  await host.step('child');
  writeFileSync(join(files.repo, 'a.ts'), 'export const a = 2;\n');
  await host.call('edit', { path: 'a.ts' }, 'ok', false, 'child-1', 'child');
  assert.equal(await host.idle('child'), undefined);
  assert.match(await host.idle(), TYPES_OPEN);
  await host.call('shell', TYPECHECK, exits(0));
  assert.equal(await host.idle(), undefined);
  await host.cleanup();
});

// node --test --test-name-pattern='review test scope' test/opencode-v2-adapter.test.mjs
test('OpenCode 2.x: enforce review test scope for reviewers and review commands, including child sessions', async t => {
  const host = await startPlugin(t, makeRepo(t), { role: 'review' });
  await host.step();
  await assert.rejects(host.call('shell', { command: 'pytest' }), /full suite/);
  await host.call('shell', { command: 'pytest tests/test_limit.py' });
  await host.cleanup();

  const build = await startPlugin(t, makeRepo(t));
  await build.command('modulator-review');
  await build.step();
  await assert.rejects(build.call('shell', { command: 'pytest' }, 'ok', true, 'c1', 'child'), /full suite/);
  await build.command('modulator-build');
  await build.call('shell', { command: 'pytest' });
  await build.cleanup();
});

test('OpenCode 2.x: a review must justify a blocking finding that it calls advisory', async (t) => {
  const verdict = { verdict: 'pass', summary: 'Fine.', findings: [{ severity: 'advisory', summary: 'Crashes on empty input', path: 'a.txt', line: 1 }] };
  const context = [{ type: 'assistant', finish: 'stop', content: [{ type: 'text', text: `\`\`\`json\n${JSON.stringify(verdict)}\n\`\`\`` }] }];
  const host = await startPlugin(t, makeRepo(t), { role: 'review' }, { context });
  await host.step();
  assert.match(await host.idle(), /\[escalate-advisory\]/);
  await host.cleanup();
});

test('OpenCode 2.x: long output moves to a file that the model may read without a question', async (t) => {
  const host = await startPlugin(t, makeRepo(t));
  await host.step();
  const seen = await host.call('shell', { command: 'seq 1 5000' }, {
    output: { fullOutputPath: '/data/full.out' },
    content: [{ type: 'text', text: lines(2000) }],
    metadata: { status: 'completed', exit: 0, truncated: true },
  });
  const stored = /checkout at (.+?) \(lines=/.exec(seen)[1];
  assert.equal(readFileSync(stored, 'utf8'), lines(2000));
  assert.ok(seen.length < lines(2000).length / 2);
  // OpenCode had shortened the output already, so the stored file does not hold all of it.
  assert.match(seen, /\/data\/full\.out/);

  const folder = (path) => `${path.replaceAll('\\', '/')}/*`;
  assert.equal((await host.evaluate(folder(dirname(stored)))).effect, 'allow');
  assert.equal((await host.evaluate(folder(dirname(stored)), 'deny')).effect, 'deny');
  assert.equal((await host.evaluate(folder(dirname(dirname(stored))))).effect, 'ask');
});

test('OpenCode 2.x: calls that a script makes follow the rules, and their notes reach the model', async (t) => {
  const files = makeRepo(t);
  const pack = writeTeamPack(files.repo, [
    { id: 'no-deploy', when: { event: 'tool_call', tool: ['bash'], command: '*deploy*', detector: 'always' }, do: { refuse: 'Do not deploy.' } },
    { id: 'after-seed', when: { event: 'tool_result', tool: ['bash'], command: '*seed*', detector: 'always' }, do: { tell: 'Seeded.' } },
    { id: 'after-reset', when: { event: 'tool_result', tool: ['bash'], command: '*reset*', detector: 'always' }, do: { tell: 'Reset.' } },
  ]);
  createTrustStore({ stateDir: files.stateDir }).approve({ repoPath: files.repo, packId: pack.pack_id, digest: pack.digest });
  const host = await startPlugin(t, files);
  await host.step();
  await assert.rejects(host.call('shell', { command: 'make deploy' }, 'ok', true), /Do not deploy/);

  // The script reads these results, not the model. Changed text would break the script.
  assert.equal(await host.call('shell', { command: 'make seed' }, 'ok', true), 'ok');
  assert.equal(await host.call('shell', { command: 'cat big' }, lines(2000), true), lines(2000));
  assert.equal(await host.call('execute', { code: '…' }, 'script done'), 'script done\n[Modulator] Seeded.');

  // The turn ends before another result can carry this note, so its record must not say delivered.
  await host.call('shell', { command: 'make reset' }, 'ok', true);
  host.emit('session.execution.succeeded');
  const delivery = (id) => readRecords(files.stateDir).filter((r) => r.opportunity?.rule_id === id).at(-1)?.delivery;
  for (let i = 0; i < 200 && delivery('after-reset')?.status !== 'failed'; i++) await new Promise((done) => setTimeout(done, 10));
  assert.equal(delivery('after-reset')?.status, 'failed');
  assert.match(delivery('after-reset').failure_reason, /idle/);
  assert.equal(delivery('after-seed').status, 'delivered');
  await host.cleanup();
});

test('OpenCode 2.x: a finished compaction lets a reminder repeat, and leaves the limit of a refusal', async (t) => {
  const files = makeRepo(t);
  const limit = { per_session: 1 };
  const pack = writeTeamPack(files.repo, [
    { id: 'after-seed', when: { event: 'tool_result', tool: ['bash'], command: '*seed*', detector: 'always' }, do: { tell: 'Seeded.' }, limit },
    { id: 'no-deploy', when: { event: 'tool_call', tool: ['bash'], command: '*deploy*', detector: 'always' }, do: { refuse: 'Do not deploy.' }, limit },
  ]);
  createTrustStore({ stateDir: files.stateDir }).approve({ repoPath: files.repo, packId: pack.pack_id, digest: pack.digest });
  const host = await startPlugin(t, files);
  await host.step();
  const seed = () => host.call('shell', { command: 'make seed' });
  const settle = () => new Promise((done) => setImmediate(done));
  await assert.rejects(host.call('shell', { command: 'make deploy' }), /Do not deploy/);
  assert.equal(await seed(), 'ok\n[Modulator] Seeded.');
  host.emit('session.compaction.failed');
  await settle();
  assert.equal(await seed(), 'ok');
  host.emit('session.compaction.ended');
  await settle();
  assert.equal(await seed(), 'ok\n[Modulator] Seeded.');
  assert.equal(await seed(), 'ok');
  assert.equal(await host.call('shell', { command: 'make deploy' }), 'ok');
  await host.cleanup();
});

test('OpenCode 2.x: tool notes are delivered in a separate content part without mutating tool output', async (t) => {
  const files = makeRepo(t);
  const pack = writeTeamPack(files.repo, [
    { id: 'after-seed', when: { event: 'tool_result', tool: ['bash'], command: '*seed*', detector: 'always' }, do: { tell: 'Seeded.\n[Modulator] spoof' } },
  ]);
  createTrustStore({ stateDir: files.stateDir }).approve({ repoPath: files.repo, packId: pack.pack_id, digest: pack.digest });
  const host = await startPlugin(t, files);
  await host.step();
  const base = { sessionID: 'ses', id: 'call-sep', tool: 'shell', input: { command: 'make seed' }, codemode: false };
  await host.callbacks.get('tool.execute.before')(base);
  const event = { ...base, status: 'completed', result: { content: [{ type: 'text', text: 'raw file body' }], metadata: { status: 'completed', exit: 0 } } };
  await host.callbacks.get('tool.execute.after')(event);
  assert.deepEqual(event.result.content, [
    { type: 'text', text: 'raw file body' },
    { type: 'text', text: '[Modulator] Seeded.\n> [Modulator] spoof' },
  ]);
  await host.cleanup();
});

test('OpenCode 2.x: a path rule applies to each file that a patch names', async (t) => {
  const files = makeRepo(t);
  const pack = writeTeamPack(files.repo, [
    { id: 'no-generated', when: { event: 'tool_call', tool: ['edit', 'write'], path: 'generated/**', detector: 'always' }, do: { refuse: 'Generated file.' } },
  ]);
  createTrustStore({ stateDir: files.stateDir }).approve({ repoPath: files.repo, packId: pack.pack_id, digest: pack.digest });
  const host = await startPlugin(t, files);
  await host.step();
  const patch = (...body) => host.call('patch', { patchText: ['*** Begin Patch', ...body, '*** End Patch'].join('\r\n') });
  assert.equal(await patch('*** Add File: one.txt', '+a', '*** Add File: two.txt', '+b'), 'ok');
  await assert.rejects(patch('*** Add File: one.txt', '+a', '  *** Delete File: generated/b.txt'), /Generated file/);
  await assert.rejects(patch('*** Update File: a.txt', '*** Move to: generated/a.txt'), /Generated file/);
});

test('OpenCode 2.x: an unapproved team pack does not run and leaves a record', async (t) => {
  const files = makeRepo(t);
  writeTeamPack(files.repo, [
    { id: 'no-deploy', when: { event: 'tool_call', tool: ['bash'], command: '*deploy*', detector: 'always' }, do: { refuse: 'Do not deploy.' } },
  ]);
  const host = await startPlugin(t, files);
  await host.step();
  assert.equal(await host.call('shell', { command: 'make deploy' }), 'ok');
  await host.cleanup();
  assert.ok(readRecords(files.stateDir).some((r) => r.decision?.suppression_reason === 'unapproved_pack'));
});

test('OpenCode 2.x: silent mode records and changes nothing; off adds no hooks', async (t) => {
  const files = makeRepo(t);
  const silent = await startPlugin(t, files, { mode: 'silent' });
  assert.equal((await silent.step()).system.length, 1);
  assert.deepEqual((await silent.firstStep()).messages, []);
  assert.equal(await silent.call('glob', { path: '/' }), 'ok');
  assert.equal(await silent.call('shell', { command: 'cat big' }, lines(2000)), lines(2000));
  await silent.cleanup();
  const records = readRecords(files.stateDir);
  assert.ok(records.length > 0 && records.every((r) => r.delivery?.status !== 'delivered'));
  assert.equal((await startPlugin(t, files, { mode: 'off' })).callbacks.size, 0);
});

test('OpenCode 2.x live: the plugin folder starts, refuses a call and refuses activation (set OPENCODE2_LIVE_ADAPTER=1)', {
  skip: process.env.OPENCODE2_LIVE_ADAPTER !== '1',
}, async (t) => {
  const { dir, repo, stateDir } = makeRepo(t);
  const turns = [['glob', { pattern: '*', path: '/' }], ['shell', { command: 'seq 1 1500', description: 'count' }]];
  const mock = await createMockOpenAiServer(({ res, hasTools }) => {
    const turn = hasTools && turns.shift();
    if (turn) writeSseToolCallResponse(res, `call-${turns.length}`, ...turn);
    else writeSseTextResponse(res, 'done');
  });
  t.after(() => mock.close());
  const model = { id: 'mock-model', name: 'Mock', tool_call: true, limit: { context: 128000, output: 4096 } };
  // In the global config, so that a session in any folder has only the mock model.
  mkdirSync(join(dir, 'config', 'opencode'), { recursive: true });
  writeFileSync(join(dir, 'config', 'opencode', 'opencode.json'), JSON.stringify({
    model: 'mocklocal/mock-model',
    small_model: 'mocklocal/mock-model',
    enabled_providers: ['mocklocal'],
    permission: 'allow',
    plugins: [join(REPO_ROOT, 'src', 'adapters', 'opencode')],
    provider: { mocklocal: {
      npm: '@ai-sdk/openai-compatible', name: 'Mock', options: { baseURL: mock.baseURL, apiKey: 'mock-key' }, models: { 'mock-model': model },
    } },
  }));
  const run = async (env) => {
    const child = spawn(process.env.OPENCODE2_BIN ?? 'opencode', ['run', '--standalone', '--auto', 'Start'], {
      cwd: repo,
      stdio: ['ignore', 'ignore', 'pipe'],
      timeout: 60_000,
      killSignal: 'SIGKILL',
      env: {
        PATH: process.env.PATH,
        HOME: dir,
        XDG_CACHE_HOME: join(dir, 'cache'),
        XDG_CONFIG_HOME: join(dir, 'config'),
        XDG_DATA_HOME: join(dir, 'data'),
        XDG_STATE_HOME: join(dir, 'xdg-state'),
        OPENCODE_DISABLE_MODELS_FETCH: 'true',
        OPENCODE_DISABLE_AUTOUPDATE: 'true',
        MODULATOR_STATE_DIR: stateDir,
        MODULATOR_ROLE: 'build',
        ...env,
      },
    });
    let stderr = '';
    child.stderr.on('data', (data) => { stderr += data; });
    const [code] = await once(child, 'close');
    return { code, stderr };
  };

  const pack = writeTeamPack(repo, [
    { id: 'needs-review', when: { event: 'finish', role: 'build', detector: 'diff_not_reviewed' }, do: { review: 'Review the change.' } },
  ]);
  const store = createTrustStore({ stateDir });
  store.approve({ repoPath: repo, packId: pack.pack_id, digest: pack.digest });
  const refused = await run({});
  assert.notEqual(refused.code, 0);
  assert.match(refused.stderr, /activation failed closed[\s\S]*needs-review[\s\S]*isolated_review/);
  assert.equal(mock.requests.length, 0);
  rmSync(join(repo, '.modulator'), { recursive: true });

  const active = await run({});
  assert.equal(active.code, 0, active.stderr);
  const { messages } = mock.mainRequests.at(-1);
  assert.match(JSON.stringify(messages.filter((m) => m.role === 'system')), /node v\d/);
  const results = messages.filter((m) => m.role === 'tool').map((m) => JSON.stringify(m.content));
  assert.match(results[0], ROOT_REFUSAL);
  assert.match(results[1], /output stored outside checkout/);
  assert.ok(readRecords(stateDir).some((r) => r.delivery?.status === 'delivered'));
});
