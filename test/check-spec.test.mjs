import './clear-settings.mjs';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, readlinkSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { connect } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import {
  buildAmbiguityPrompt,
  cmdCheckSpec,
  extractRepositoryContracts,
  formatSettledReadingsSection,
  parseAmbiguityList,
  prependSettledReadings,
  resolveSettledAnswers,
} from '../src/cli/check-spec.mjs';
import { runCli } from '../src/cli/modulator.mjs';
import { loadHostPi } from '../src/adapters/pi/host-pi.mjs';
import { startStub } from './model-stub.mjs';
import { answerNpmRoot } from './npm-root.mjs';

const { piAgent } = await loadHostPi();

function makeTempDir(t) {
  const dir = mkdtempSync(join(tmpdir(), 'modulator-check-spec-test-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function setEnv(t, variables) {
  for (const [name, value] of Object.entries(variables)) {
    const before = process.env[name];
    process.env[name] = value;
    t.after(() => {
      if (before === undefined) delete process.env[name];
      else process.env[name] = before;
    });
  }
}

/** A local model server named in Pi's `models.json`, with no `pi` on PATH. Returns what it was asked. */
async function installModels(t, dir, answer, providers, apiKey) {
  const stub = await startStub(answer);
  t.after(() => stub.close());
  stub.writeModels(join(dir, 'agent'), providers, apiKey);
  mkdirSync(join(dir, 'bin'));
  answerNpmRoot(join(dir, 'bin'), piAgent);
  // No `pi` to start. Windows keeps its PATH, which it needs to find Pi's library at all.
  const path = process.platform === 'win32' ? {} : { PATH: `${join(dir, 'bin')}:/usr/bin:/bin` };
  setEnv(t, { PI_CODING_AGENT_DIR: join(dir, 'agent'), ...path });
  return stub.requests;
}

test('parseAmbiguityList handles fenced JSON, thinking prefixes, deduplication, and maxItems cap', () => {
  const raw = `<think>checking spec</think>\n\`\`\`json\n${JSON.stringify({
    items: [
      {
        quote: 'Retries happen up to 3 times.',
        situation: 'Every attempt fails with 503.',
        reading_a: '3 total attempts (1 initial + 2 retries).',
        reading_b: '4 total attempts (1 initial + 3 retries).',
        model_default: 'b',
      },
      {
        quote: 'Retries happen up to 3 times.',
        situation: 'Duplicate quote should be dropped.',
        reading_a: 'dup a',
        reading_b: 'dup b',
        model_default: 'A',
      },
      {
        quote: 'Missing metadata defaults to empty.',
        situation: 'Payload omits metadata key.',
        reading_a: 'Store metadata as {}.',
        reading_b: 'Store metadata as null.',
        model_default: 'A',
      },
    ],
  })}\n\`\`\``;
  const items = parseAmbiguityList(raw, { maxItems: 2 });
  assert.equal(items.length, 2);
  assert.equal(items[0].index, 1);
  assert.equal(items[0].model_default, 'B');
  assert.equal(items[1].index, 2);
  assert.equal(items[1].model_default, 'A');
  assert.equal(parseAmbiguityList('not json at all'), null);
});

test('resolveSettledAnswers and prependSettledReadings apply author choices idempotently', () => {
  const items = [
    {
      index: 1,
      quote: 'Retries happen up to 3 times.',
      situation: 'Every attempt fails.',
      reading_a: '3 total attempts.',
      reading_b: '4 total attempts.',
      model_default: 'B',
    },
    {
      index: 2,
      quote: 'Reject unknown keys.',
      situation: 'Extra key in nested object.',
      reading_a: 'Reject only top-level unknown keys.',
      reading_b: 'Reject unknown keys recursively.',
      model_default: 'A',
    },
  ];
  const settled = resolveSettledAnswers(items, { '1': 'A', '2': 'Reject unknown keys at every nesting level.' });
  assert.equal(settled.length, 2);
  assert.equal(settled[0].selected, 'A');
  assert.equal(settled[0].reading, '3 total attempts.');
  assert.equal(settled[1].selected, 'custom');

  const spec = '# Widget Spec\n\nRetries happen up to 3 times.\n';
  const once = prependSettledReadings(spec, settled);
  assert.match(once, /^<!-- modulator:settled-readings:start -->\n## Settled readings/);
  assert.match(once, /3 total attempts\./);
  assert.match(once, /# Widget Spec/);

  const updated = prependSettledReadings(once, [settled[0]]);
  assert.equal((updated.match(/## Settled readings/g) ?? []).length, 1);
  assert.doesNotMatch(updated, /Reject unknown keys/);
  assert.equal(formatSettledReadingsSection([]), '');
  assert.match(buildAmbiguityPrompt(spec, { maxItems: 5 }), /at most 5 sentences/);
});

// node --test --test-name-pattern='requires saved items' test/check-spec.test.mjs
test('check-spec requires saved items before applying numbered answers or calling a model', async (t) => {
  const dir = makeTempDir(t);
  const spec = join(dir, 'spec.md');
  writeFileSync(spec, 'Retry up to three times.');
  let calls = 0;
  await assert.rejects(cmdCheckSpec([spec], { model: 'example/model', answers: join(dir, 'answers.json') }, {}, {
    env: {},
    runModel: async () => { calls++; return { items: [] }; },
  }), /--answers requires --items/);
  assert.equal(calls, 0);
});

// node --test --test-name-pattern='keeps private input' test/check-spec.test.mjs
test('check-spec keeps private input out of validation errors', async (t) => {
  const dir = makeTempDir(t);
  const spec = join(dir, 'spec.md');
  const items = join(dir, 'items.json');
  const bad = join(dir, 'invalid.json');
  writeFileSync(spec, 'Retry up to three times.');
  writeFileSync(items, '{"items":[]}');
  writeFileSync(bad, 'xSecret42');
  for (const args of [['--model', 'xSecret42'], ['--items', bad], ['--items', items, '--answers', bad]]) {
    let output = '';
    const code = await runCli(['check-spec', spec, ...args, '--json'], { stdout: text => { output += text; } });
    assert.equal(code, 1);
    assert.doesNotMatch(JSON.parse(output).error, /xSecret42/);
  }
});

// node --test --test-name-pattern='dangling output' test/check-spec.test.mjs
test('check-spec preserves a dangling output symlink unless forced', { skip: process.platform === 'win32' }, async (t) => {
  const dir = makeTempDir(t);
  const spec = join(dir, 'spec.md');
  const flags = { items: join(dir, 'items.json'), answers: join(dir, 'answers.json'), out: join(dir, 'copy.md') };
  writeFileSync(spec, 'Retry up to three times.');
  writeFileSync(flags.items, '{"items":[]}');
  writeFileSync(flags.answers, '{}');
  symlinkSync('missing.md', flags.out);
  const io = { stdout() {} };
  await assert.rejects(cmdCheckSpec([spec], flags, io), /already exists/);
  assert.equal(readlinkSync(flags.out), 'missing.md');
  await cmdCheckSpec([spec], { ...flags, force: true }, io);
  assert.equal(readFileSync(flags.out, 'utf8'), 'Retry up to three times.');
});

test('modulator check-spec asks the named provider once without tools and writes settled spec offline', async (t) => {
  const dir = makeTempDir(t);
  const specPath = join(dir, 'spec.md');
  writeFileSync(specPath, '# Outbox Spec\n\nCopy correlation_id from the event.\n');

  const reply = JSON.stringify({
    items: [{
      quote: 'Copy correlation_id from the event.',
      situation: 'Input has top-level correlation_id and payload.correlation_id.',
      reading_a: 'Read top-level input.correlation_id.',
      reading_b: 'Read nested input.payload.correlation_id.',
      model_default: 'A',
    }],
  });
  setEnv(t, { CHECK_SPEC_KEY: 'the-key-of-own' });
  // A literal ID matching the capped thinking suffix must not divert the request.
  const requests = await installModels(t, dir, () => ({ text: reply, tokens: 4 }), { own: ['gpt', 'gpt:high'] }, '$CHECK_SPEC_KEY');

  let stdout = '';
  let stderr = '';
  const code = await runCli(['check-spec', specPath, '--model', 'own/gpt:max', '--json'], {
    stdout: (s) => { stdout += s; },
    stderr: (s) => { stderr += s; },
  });
  assert.equal(code, 0, stderr || stdout);
  const res = JSON.parse(stdout);
  assert.equal(res.ok, true);
  assert.equal(res.items.length, 1);
  assert.equal(res.cost_usd, 0.004);

  assert.equal(requests.length, 1);
  assert.deepEqual([requests[0].model, requests[0].tools, requests[0].thinking], ['own/gpt', [], 'high'], 'max is lowered');
  assert.equal(requests[0].authorization, 'Bearer the-key-of-own');
  assert.match(requests[0].prompt, /Copy correlation_id from the event\./);

  // Offline settlement pass: apply --items + --answers -> --out without calling a model again.
  const itemsPath = join(dir, 'items.json');
  const answersPath = join(dir, 'answers.json');
  const outPath = join(dir, 'settled-spec.md');
  writeFileSync(itemsPath, stdout);
  writeFileSync(answersPath, JSON.stringify({ '1': 'B' }));

  stdout = '';
  stderr = '';
  const settleCode = await runCli(
    ['check-spec', specPath, '--items', itemsPath, '--answers', answersPath, '--out', outPath, '--json'],
    { stdout: (s) => { stdout += s; }, stderr: (s) => { stderr += s; } },
  );
  assert.equal(settleCode, 0, stderr || stdout);
  const settledRes = JSON.parse(stdout);
  assert.equal(settledRes.settled.length, 1);
  assert.equal(settledRes.out, outPath);
  const written = readFileSync(outPath, 'utf8');
  assert.match(written, /Read nested input\.payload\.correlation_id\./);
  assert.match(written, /# Outbox Spec/);

  // Refuses overwriting existing --out without --force.
  stderr = '';
  const overwriteCode = await runCli(
    ['check-spec', specPath, '--items', itemsPath, '--answers', answersPath, '--out', outPath],
    { stdout: () => {}, stderr: (s) => { stderr += s; } },
  );
  assert.equal(overwriteCode, 1);
  assert.match(stderr, /already exists/);

  // Refuses running nested inside a review or witness check.
  await assert.rejects(
    cmdCheckSpec([specPath], {}, { stdout: () => {}, stderr: () => {} }, { env: { MODULATOR_REVIEW_DEPTH: '1' } }),
    /cannot start check-spec/,
  );
});

// node --test --test-name-pattern='model failure' test/check-spec.test.mjs
test('check-spec reports a timeout, a model failure and a model of another provider', async (t) => {
  const dir = makeTempDir(t);
  const spec = join(dir, 'spec.md');
  writeFileSync(spec, 'Retry up to three times.');
  const requests = await installModels(t, dir, ({ model }) => model === 'own/slow' ? { hang: true } : { error: 'no access' },
    { own: ['slow', 'refused'], gateway: ['acme/demo'] });
  const error = async (...flags) => {
    let output = '';
    assert.equal(await runCli(['check-spec', spec, '--cwd', dir, '--json', ...flags], { stdout: text => { output += text; } }), 1);
    return JSON.parse(output).error;
  };
  assert.equal(await error('--model', 'own/slow', '--timeout-ms', '1500'), 'Spec check timed out after 1500ms.');
  assert.match(await error('--model', 'own/refused'), /no access/);
  const asked = requests.length;
  assert.match(await error('--model', 'acme/demo'), /acme/);
  assert.equal(requests.length, asked, 'another provider with a model of that name is not asked');
});

for (const source of ['HTTP_PROXY', 'the httpProxy setting of Pi']) test(`check-spec sends its request through the proxy that ${source} names`, async (t) => {
  const dir = makeTempDir(t);
  const spec = join(dir, 'spec.md');
  writeFileSync(spec, 'Retry up to three times.');
  const stub = await startStub(() => ({ text: '{"items":[]}' }));
  t.after(() => stub.close());
  // The host name never resolves, so only the proxy can deliver the request.
  stub.writeModels(join(dir, 'agent'), { own: ['model'] }, 'stub-key', 'http://model.invalid');

  const proxy = createServer();
  const tunnels = [];
  proxy.on('connect', (request, socket) => {
    tunnels.push(request.url);
    const server = connect(Number(new URL(stub.url).port), '127.0.0.1', () => {
      socket.write('HTTP/1.1 200 Connection Established\r\n\r\n');
      server.pipe(socket).pipe(server);
    });
    server.on('error', () => socket.destroy());
    socket.on('error', () => server.destroy());
    t.after(() => socket.destroy());
  });
  await new Promise(resolve => proxy.listen(0, '127.0.0.1', resolve));
  t.after(() => proxy.close());
  const url = `http://127.0.0.1:${proxy.address().port}`;
  const fromEnv = source === 'HTTP_PROXY';
  if (!fromEnv) writeFileSync(join(dir, 'agent', 'settings.json'), JSON.stringify({ httpProxy: url }));

  const { stdout } = await promisify(execFile)(process.execPath, [
    fileURLToPath(new URL('../src/cli/modulator.mjs', import.meta.url)), 'check-spec', spec, '--model', 'own/model', '--cwd', dir, '--json',
  ], { env: {
    HOME: dir, PATH: process.env.PATH, PI_CODING_AGENT_DIR: join(dir, 'agent'),
    ...(fromEnv ? { HTTP_PROXY: url } : {}),
  } });
  assert.equal(JSON.parse(stdout).ok, true);
  assert.deepEqual(tunnels, ['model.invalid:80']);
});

test('extractRepositoryContracts grounds check-spec prompts in existing repository exports and conventions', async (t) => {
  const dir = makeTempDir(t);
  mkdirSync(join(dir, 'src', 'errors'), { recursive: true });
  mkdirSync(join(dir, 'src', 'billing'), { recursive: true });
  writeFileSync(join(dir, 'src', 'errors', 'domain.mjs'), [
    '// @settled-convention: monetary amounts are stored in integer minor cents.',
    'export class QuotaExceededError extends Error {',
    '  constructor(accountId, limit) { super("quota"); }',
    '}',
  ].join('\n'));
  writeFileSync(join(dir, 'src', 'billing', 'ledger.mjs'), [
    'export const LEDGER_LIMITS = {',
    '  maxRetries: 3,',
    '  currency: "USD",',
    '};',
    'export function chargeAccount(accountId, amount) {',
    '  if (amount > 1000) throw new QuotaExceededError(accountId, 1000);',
    '  return { accountId, charged: amount, status: "ok" };',
    '}',
  ].join('\n'));
  const specText = '# Billing Quota Spec\n\nReject charges that exceed the account quota and return ledger status.\n';
  const contracts = extractRepositoryContracts(dir, specText);
  assert.match(contracts, /\[src\/errors\/domain\.mjs\]/);
  assert.match(contracts, /@settled-convention: monetary amounts/);
  assert.match(contracts, /export class QuotaExceededError extends Error \[constructor\(accountId, limit\)\]/);
  assert.match(contracts, /\[src\/billing\/ledger\.mjs\]/);
  assert.match(contracts, /throws QuotaExceededError; returns \{accountId, charged, status\}/);

  const prompt = buildAmbiguityPrompt(specText, { repositoryContracts: contracts });
  assert.match(prompt, /<repository_contracts>/);
  assert.match(prompt, /QuotaExceededError/);

  // Passes extracted contracts through cmdCheckSpec when --cwd is supplied.
  const specPath = join(dir, 'spec.md');
  writeFileSync(specPath, specText);
  let captured = '';
  await cmdCheckSpec([specPath], { cwd: dir, model: 'openai/gpt-5' }, { stdout: () => {} }, {
    env: {},
    runModel: async ({ repositoryContracts }) => {
      captured = repositoryContracts;
      return { items: [], usage: null };
    },
  });
  assert.match(captured, /QuotaExceededError/);
  assert.equal(extractRepositoryContracts(makeTempDir(t), specText), '');
});
