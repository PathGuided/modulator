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
import { computePackDigest } from '../src/contracts/index.mjs';
import { createTrustStore } from '../src/packs/index.mjs';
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
async function startPlugin(t, { repo, stateDir }, options = {}) {
  for (const name of Object.keys(process.env).filter((key) => /MODULATOR_/i.test(key))) {
    const value = process.env[name];
    delete process.env[name];
    t.after(() => { process.env[name] = value; });
  }
  t.mock.method(process.stderr, 'write', () => true);
  const callbacks = new Map();
  const hook = (domain) => async (name, callback) => { callbacks.set(`${domain}.${name}`, callback); };
  const events = [];
  let wake = () => {};
  const cleanup = await plugin.setup({
    location: { directory: repo },
    options: { stateDir, role: 'build', ...options },
    session: { hook: hook('session'), get: async ({ sessionID }) => ({ parentID: sessionID === 'child' ? 'ses' : undefined }) },
    tool: { hook: hook('tool') },
    permission: { hook: hook('permission') },
    event: {
      async *subscribe({ signal }) {
        signal.addEventListener('abort', () => wake());
        while (!signal.aborted) {
          if (events.length === 0) await new Promise((done) => { wake = done; });
          else yield events.shift();
        }
      },
    },
  });
  const run = async (name, event) => {
    await callbacks.get(name)?.(event);
    return event;
  };
  let calls = 0;
  return {
    callbacks,
    cleanup,
    emit(type, sessionID = 'ses') {
      events.push({ type, data: { sessionID } });
      wake();
    },
    step: (sessionID = 'ses') => run('session.context', {
      sessionID, model: { providerID: 'mock', id: 'mock-model' }, system: [{ type: 'text', text: 'BASE' }],
    }),
    firstStep: (sessionID = 'ses') => run('session.experimental.step', { sessionID, first: true, messages: [] }),
    evaluate: (resource, effect = 'ask') =>
      run('permission.evaluate', { action: 'external_directory', resources: [resource], effect }),
    /** Returns what the model reads, or throws the refusal. `result` is a text, a full result or an Error. */
    async call(tool, input, result = 'ok', codemode = false) {
      const base = { sessionID: 'ses', id: `call-${++calls}`, tool, input, codemode };
      await run('tool.execute.before', base);
      const event = result instanceof Error
        ? { ...base, status: 'error', error: result }
        : { ...base, status: 'completed', result: typeof result === 'string' ? { content: [{ type: 'text', text: result }] } : result };
      await run('tool.execute.after', event);
      return result instanceof Error ? event.error.message : event.result.content.map((part) => part.text).join('\n');
    },
  };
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
  const { callbacks } = await startPlugin(t, makeRepo(t), { stacks: ['typescript-node'] });
  // OpenCode shows the user an error from `context`. It only logs an error that setup() throws.
  for (const name of ['session.context', 'session.title', 'tool.execute.before']) {
    assert.throws(() => callbacks.get(name)({}), /activation failed closed[\s\S]*ts-typecheck-before-finish/, name);
  }
  assert.equal(callbacks.has('tool.execute.after'), false);
});

test('OpenCode 2.x: the user, not a subagent, is told which rules are off', async (t) => {
  const host = await startPlugin(t, makeRepo(t));
  const [message] = (await host.firstStep()).messages;
  assert.match(message.description, /OpenCode 2 cannot run these rules, so they are off: diff-hygiene, .*--adapter opencode2/);
  assert.doesNotMatch(message.description, /shell-output-compact/);
  assert.doesNotMatch(message.text, /diff-hygiene/);
  assert.deepEqual((await host.firstStep()).messages, []);
  assert.deepEqual((await host.firstStep('child')).messages, []);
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
  assert.equal(await host.call('execute', { code: '…' }, 'script done'), 'script done\n\nSeeded.');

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

  const refused = await run({ MODULATOR_STACK: 'typescript-node' });
  assert.notEqual(refused.code, 0);
  assert.match(refused.stderr, /activation failed closed[\s\S]*ts-typecheck-before-finish/);
  assert.equal(mock.requests.length, 0);

  const active = await run({});
  assert.equal(active.code, 0, active.stderr);
  const { messages } = mock.mainRequests.at(-1);
  assert.match(JSON.stringify(messages.filter((m) => m.role === 'system')), /node v\d/);
  const results = messages.filter((m) => m.role === 'tool').map((m) => JSON.stringify(m.content));
  assert.match(results[0], ROOT_REFUSAL);
  assert.match(results[1], /output stored outside checkout/);
  assert.ok(readRecords(stateDir).some((r) => r.delivery?.status === 'delivered'));
});
