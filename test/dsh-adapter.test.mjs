import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import test, { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  CONTRACT_ERROR_CODES,
  SCHEMA_VERSIONS,
  assertImplementsAdapter,
  computePackDigest,
  createMemoryRecordSink,
  validateAdapterCapabilities,
  validateRecord,
  validateRulePacksForActivation,
} from '../src/contracts/index.mjs';
import { createEngine } from '../src/core/index.mjs';
import { createDefaultRegistry } from '../src/detectors/index.mjs';
import { createTrustStore } from '../src/packs/index.mjs';
import {
  DSH_COMPATIBLE_DISABLED_RULES,
  DSH_MESSAGE_SOURCE_KIND,
  DSH_VERIFIED_HEADLESS_CAPABILITIES,
  apply as applyCordisPlugin,
  attachDshModulator,
  buildDshAdapterCapabilities,
  captureDirectoryListing,
  captureFileExcerpt,
  captureGitObservation,
  createDshAdapter,
  createDshUserMessage,
  extractPathFromInput,
  extractTestRunObservation,
  isPathOutsideCheckout,
  normalizeDshToolName,
  resolveDshPluginConfig,
} from '../src/adapters/dsh/index.mjs';
import { createCordisMock } from '../scripts/stand-in-hosts.mjs';
import {
  normalizeWindowsStoredPathInMessage,
  storeAndReference,
} from '../src/transforms/store-and-reference.mjs';
import {
  checkPrefixStability,
  classifyDshSupervisedOutcome,
  PINNED_DSH_VERSION,
  createMockOpenAiServer,
  extractMessageText,
  installDisposableDsh,
  normalizeRequestsForSilentComparison,
  parseJsonLines,
  resolveDshInstall,
  writeSseTextResponse,
  writeSseToolCallResponse,
} from '../scripts/dsh-probes.mjs';

const REPO_ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)));
const PLUGIN_MODULE_PATH = resolve(REPO_ROOT, 'src/adapters/dsh/plugin.mjs');

// A finished build would start a review process. `dsh-review.test.mjs` covers that.
const WITHOUT_REVIEW = [...DSH_COMPATIBLE_DISABLED_RULES, 'fresh-self-review'];

const WITH_COMPILER = { devDependencies: { typescript: '^5.9.0' } };

function makeTempWorkspace(prefix = 'dsh-adapter-test-', manifest = {}) {
  const outer = mkdtempSync(join(tmpdir(), prefix));
  const repoDir = join(outer, 'repo');
  const stateDir = join(outer, 'state');
  const scratchDir = join(outer, 'scratch');
  mkdirSync(repoDir, { recursive: true });
  mkdirSync(stateDir, { recursive: true });
  mkdirSync(scratchDir, { recursive: true });

  const files = {
    'package.json': `${JSON.stringify({ name: 'dsh-fixture', type: 'module', scripts: { typecheck: 'tsc --noEmit' }, ...manifest })}\n`,
    'src/app.ts': 'export function greet(name: string): string {\n  return `hello ${name}`;\n}\n',
    'sample.txt': 'line one\nline two\nline three\n',
  };
  for (const [rel, body] of Object.entries(files)) {
    mkdirSync(join(repoDir, rel, '..'), { recursive: true });
    writeFileSync(join(repoDir, rel), body, 'utf8');
  }

  execFileSync('git', ['init', '-q', '-b', 'main'], { cwd: repoDir });
  execFileSync('git', ['config', 'user.email', 'test@example.invalid'], { cwd: repoDir });
  execFileSync('git', ['config', 'user.name', 'Test'], { cwd: repoDir });
  execFileSync('git', ['add', '.'], { cwd: repoDir });
  execFileSync('git', ['commit', '-q', '-m', 'init'], { cwd: repoDir });

  return {
    outer,
    repoDir,
    stateDir,
    scratchDir,
    cleanup() {
      rmSync(outer, { recursive: true, force: true });
    },
  };
}

function makePack(packId, layer, rules, extra = {}) {
  const base = {
    schema_version: SCHEMA_VERSIONS.RULE_PACK,
    pack_id: packId,
    layer,
    version: '2.0.0',
    owner: 'pathguided-test',
    ...extra,
    rules,
  };
  return { ...base, digest: computePackDigest(base) };
}

// `dsh` cannot change tool input.
const WIDEN_READ_RULE = {
  id: 'widen-small-read-test',
  pack: 'stack',
  when: { event: 'tool_call', role: 'build', tool: ['read'], detector: 'always' },
  do: { change: 'widen_small_read' },
};

describe('DeepSeek Harness (dsh) v2 Adapter & Cordis Plugin (offline)', () => {
  it('conforms to assertImplementsAdapter and validateAdapterCapabilities with truthful headless flags', (t) => {
    const ws = makeTempWorkspace();
    t.after(() => ws.cleanup());

    const caps = buildDshAdapterCapabilities();
    const check = validateAdapterCapabilities(caps);
    assert.equal(check.ok, true, check.errors.join('\n'));
    assert.deepEqual(caps.capabilities, DSH_VERIFIED_HEADLESS_CAPABILITIES);
    assert.equal(caps.capabilities.tell, true);
    assert.equal(caps.capabilities.change_input, false);
    assert.equal(caps.capabilities.change_output, true);
    assert.equal(caps.capabilities.refuse_call, true);
    assert.equal(caps.capabilities.refuse_finish, true);
    assert.equal(caps.capabilities.isolated_review, true);
    assert.equal(caps.capabilities.cancel_observation, false);
    assert.equal(caps.storage.artifact_dir_outside_checkout, true);
    assert.equal(caps.storage.local_records_default, true);
    assert.equal(caps.budgets.retries.max_review_passes_per_session, 2);
    assert.equal(caps.budgets.retries.max_review_depth, 1);

    // Guarantee 2 fail-closed: refuses attempts to falsely enable unsupported dsh flags.
    for (const flag of ['change_input', 'cancel_observation']) {
      assert.throws(
        () => buildDshAdapterCapabilities({ capabilities: { [flag]: true } }),
        new RegExp(`unsupported capability "${flag}"`),
      );
    }

    const adapter = createDshAdapter({
      cwd: ws.repoDir,
      scratchDir: ws.scratchDir,
      registry: createDefaultRegistry(),
    });
    assert.equal(assertImplementsAdapter(adapter), true);
    assert.deepEqual(adapter.getCapabilities().capabilities, DSH_VERIFIED_HEADLESS_CAPABILITIES);
  });

  it('constructs format-v4 user messages with producer-owned source.kind and rejects "plugin"', () => {
    const msg = createDshUserMessage('Verify before finishing.');
    assert.equal(msg.role, 'user');
    assert.equal(typeof msg.id, 'string');
    assert.ok(msg.id.length > 0);
    assert.deepEqual(msg.content, [{ type: 'text', text: 'Verify before finishing.' }]);
    assert.equal(msg.source.kind, DSH_MESSAGE_SOURCE_KIND);
    assert.notEqual(msg.source.kind, 'plugin');

    assert.throws(() => createDshUserMessage('x', { kind: 'plugin' }), /producer-owned source\.kind/);
    assert.throws(() => createDshUserMessage('x', { kind: '' }), /producer-owned source\.kind/);
  });

  it('fails closed on requested rules that need a missing capability, and activates the bundled defaults without them', async (t) => {
    const ws = makeTempWorkspace();
    t.after(() => ws.cleanup());
    const registry = createDefaultRegistry();
    const caps = buildDshAdapterCapabilities();

    // 1. A pack the caller asked for MUST fail closed when `dsh` cannot run one of its rules.
    const extraPacks = [makePack('needs-input', 'stack', [WIDEN_READ_RULE])];
    const cordis1 = createCordisMock({ cwd: ws.repoDir });
    const rejected = attachDshModulator(cordis1.ctx, {
      cwd: ws.repoDir,
      stateDir: ws.stateDir,
      role: 'build',
      mode: 'active',
      strictActivation: false,
      extraPacks,
      env: {},
    });
    assert.equal(rejected.ok, false);
    assert.equal(rejected.active, false);
    assert.equal(cordis1.sections.length, 0);
    assert.equal(cordis1.guards.length, 0);
    assert.ok(
      rejected.issues.some(
        (i) => i.code === CONTRACT_ERROR_CODES.UNSUPPORTED_CAPABILITY && i.rule_id === 'widen-small-read-test',
      ),
      `Expected UNSUPPORTED_CAPABILITY for widen-small-read-test, got: ${JSON.stringify(rejected.issues)}`,
    );

    // Strict mode (default for attachDshModulator) throws on fail-closed rejection.
    assert.throws(
      () =>
        attachDshModulator(createCordisMock({ cwd: ws.repoDir }).ctx, {
          cwd: ws.repoDir,
          stateDir: ws.stateDir,
          role: 'build',
          extraPacks,
          env: {},
        }),
      /change_input/,
    );

    // In the host, the user's session continues without Modulator, and the user is told why.
    const cordisBarrier = createCordisMock({ cwd: ws.repoDir });
    const barrierRes = applyCordisPlugin(cordisBarrier.ctx, {
      cwd: ws.repoDir,
      stateDir: ws.stateDir,
      role: 'build',
      extraPacks,
      env: {},
    });
    assert.equal(barrierRes.ok, false);
    const barrierAgent = cordisBarrier.makeAgent('sess-barrier');
    const stderr = t.mock.method(process.stderr, 'write', () => true);
    await cordisBarrier.emitSerial('agent/created', { agent: barrierAgent });
    assert.equal((await cordisBarrier.preStep(barrierAgent)).kind, 'continue');
    assert.equal(cordisBarrier.guards[0]({ name: 'read', arguments: {}, agent: barrierAgent }), undefined);
    const told = stderr.mock.calls.map(({ arguments: [text] }) => text);
    stderr.mock.restore();
    assert.equal(told.length, 1);
    assert.match(told[0], /change_input/);

    // 2. Any rule requiring `change_input` fails activation cleanly.
    const inputTransformPack = makePack('input-change-test', 'stack', [WIDEN_READ_RULE]);
    const capRes = validateRulePacksForActivation([inputTransformPack], {
      registry,
      capabilities: caps,
    });
    assert.equal(capRes.ok, false);
    assert.deepEqual(capRes.activeRules, []);
    assert.ok(
      capRes.issues.some(
        (i) => i.code === CONTRACT_ERROR_CODES.UNSUPPORTED_CAPABILITY && i.rule_id === 'widen-small-read-test',
      ),
    );

    // Direct adapter.applyDecision on change_input also fails closed.
    const adapter = createDshAdapter({
      cwd: ws.repoDir,
      scratchDir: ws.scratchDir,
      registry,
    });
    const fakeInputEvent = {
      schema_version: SCHEMA_VERSIONS.EVENT,
      session_id: 's1',
      phase: 'build-1',
      role: 'build',
      turn: 1,
      seq: 1,
      type: 'tool_call',
      call_id: 'c1',
      tool: 'read',
      input: { file_path: 'sample.txt', limit: 10 },
    };
    const inputOutcomes = adapter.applyDecision(
      {
        mode: 'active',
        actions: [
          {
            record_id: 'r1',
            rule_id: 'widen-small-read-test',
            action_type: 'change',
            target: 'input',
            transform: 'widen_small_read',
          },
        ],
      },
      fakeInputEvent,
    );
    assert.equal(inputOutcomes[0].status, 'failed');
    assert.match(inputOutcomes[0].failure_reason, /change_input/);

    // 3. Without any list, 18/23 universal rules activate. The plugin turns off the time-limit rules
    // because `dsh` already limits bash commands.
    // `inspect-diff` and `verify-after-edit` are off by default.
    const cordis2 = createCordisMock({ cwd: ws.repoDir });
    const activated = attachDshModulator(cordis2.ctx, {
      cwd: ws.repoDir,
      stateDir: ws.stateDir,
      role: 'build',
      mode: 'active',
      env: {},
    });
    assert.equal(activated.ok, true);
    assert.equal(activated.active, true);
    assert.equal(activated.resolution.activeRules.length, 18);
    assert.equal(
      activated.resolution.activeRules.some((r) => r.rule.id === 'fresh-self-review'),
      true,
    );
    activated.dispose();
  });

  it('continues a session with invalid settings, and rejects in-checkout stores from a nested directory', async (t) => {
    const ws = makeTempWorkspace();
    t.after(() => ws.cleanup());
    const cwd = join(ws.repoDir, 'src');
    const options = { cwd, stateDir: ws.stateDir, env: {}, disabledRules: WITHOUT_REVIEW };
    const cordis = createCordisMock({ cwd });
    const failed = applyCordisPlugin(cordis.ctx, { ...options, mode: 'silnet' });
    assert.equal(failed.ok, false);
    assert.match(failed.errors.join(), /MODULATOR_MODE/);
    assert.equal((await cordis.preStep(cordis.makeAgent('bad-config'))).kind, 'continue');
    assert.throws(() => resolveDshPluginConfig({ role: 'bulid' }, {}), /MODULATOR_ROLE/);
    for (const key of ['recordsDir', 'trustStorePath', 'scratchDir']) {
      assert.throws(() => attachDshModulator(createCordisMock({ cwd }).ctx, {
        ...options, [key]: join(ws.repoDir, 'sibling', key),
      }), /outside repository checkout/);
    }
  });

  // node --test --test-name-pattern='records folder' test/dsh-adapter.test.mjs
  it('keeps its rules and warns once when the records folder cannot be written', async (t) => {
    const ws = makeTempWorkspace();
    t.after(() => ws.cleanup());
    // A file where a folder is needed fails on every platform and for every user.
    const recordsDir = join(ws.stateDir, 'records');
    writeFileSync(recordsDir, '');
    const options = { cwd: ws.repoDir, stateDir: ws.stateDir, role: 'build', env: {} };
    const stderr = t.mock.method(process.stderr, 'write', () => true);

    const cordis = createCordisMock({ cwd: ws.repoDir });
    attachDshModulator(cordis.ctx, { ...options, disabledRules: WITHOUT_REVIEW });
    for (const id of ['parent', 'child']) {
      const agent = cordis.makeAgent(id);
      assert.equal((await cordis.preStep(agent)).kind, 'continue');
      const run = (callId, name, args) => cordis.invokeTool({
        agent, callId, name, args,
        execute: async () => ({ content: [{ type: 'text', text: 'ok' }], isError: false }),
      });
      assert.equal((await run('allowed', 'bash', { command: 'git diff' })).executed, true);
      assert.equal((await run('refused', 'glob', { pattern: '*', path: '/' })).executed, false);
    }
    const warnings = stderr.mock.calls.map(({ arguments: [text] }) => text).filter((text) => !text.startsWith('Modulator · '));
    assert.equal(warnings.length, 1, warnings.join(''));
    assert.ok(warnings[0].includes(`records are not being saved in ${recordsDir} (`), warnings[0]);

    assert.throws(() => attachDshModulator(createCordisMock({ cwd: ws.repoDir }).ctx, {
      ...options, extraPacks: [makePack('needs-input', 'stack', [WIDEN_READ_RULE])],
    }), /change_input/);
  });

  it('records only confirmed completed turns and respects downstream output blocks', async (t) => {
    const ws = makeTempWorkspace();
    t.after(() => ws.cleanup());
    const cordis = createCordisMock({ cwd: ws.repoDir });
    const handle = attachDshModulator(cordis.ctx, {
      cwd: ws.repoDir, stateDir: ws.stateDir, role: 'build', captureEvents: true,
      disabledRules: WITHOUT_REVIEW, env: {},
    });
    const agent = cordis.makeAgent('host-outcome');
    await cordis.preStep(agent);
    const blocked = { kind: 'block', reason: 'redacted by host policy' };
    cordis.ctx.on('tools/post-execute', async () => blocked);
    const output = await cordis.invokeTool({
      agent, callId: 'hidden', name: 'read', args: { file_path: 'sample.txt' },
      execute: async () => ({ content: [{ type: 'text', text: 'private output' }], isError: false }),
    });
    assert.deepEqual(output.postDecision, blocked);
    assert.ok(!JSON.stringify(handle.getEmittedEvents()).includes('private output'));

    const accepted = () => handle.getEmittedEvents().filter(e => e.finish_status === 'accepted').length;
    for (const kind of ['max-tokens', 'aborted', 'completed']) {
      await cordis.preStep(agent);
      await cordis.turnStopping(agent);
      assert.equal(accepted(), 0);
      const terminal = { type: 'turn/end', data: { reason: { kind } } };
      cordis.emitSessionEvent(agent, terminal);
      cordis.emitSessionEvent(agent, terminal);
      assert.equal(accepted(), kind === 'completed' ? 1 : 0);
    }
    handle.dispose();
    assert.deepEqual(handle.getEmittedEvents(), []);
  });

  it('enforces active vs silent zero-mutation equivalence and visible off mode', async (t) => {
    const ws = makeTempWorkspace();
    t.after(() => ws.cleanup());

    // Visible `off` mode registers zero hooks and zero sections.
    const cordisOff = createCordisMock({ cwd: ws.repoDir });
    const offHandle = attachDshModulator(cordisOff.ctx, {
      cwd: ws.repoDir,
      stateDir: ws.stateDir,
      role: 'build',
      mode: 'off',
      env: {},
    });
    assert.equal(offHandle.ok, true);
    assert.equal(offHandle.active, false);
    assert.equal(offHandle.mode, 'off');
    assert.equal(cordisOff.sections.length, 0);
    assert.equal(cordisOff.guards.length, 0);

    // Silent mode evaluates all rules, persists `proposed` / `injected_bytes: 0`, and mutates NOTHING.
    const silentStateDir = join(ws.outer, 'state-silent');
    mkdirSync(silentStateDir, { recursive: true });
    const cordisSilent = createCordisMock({ cwd: ws.repoDir });
    const silentHandle = attachDshModulator(cordisSilent.ctx, {
      cwd: ws.repoDir,
      stateDir: silentStateDir,
      role: 'build',
      mode: 'silent',
      stacks: ['typescript-node'],
      disabledRules: WITHOUT_REVIEW,
      env: {},
    });
    assert.equal(silentHandle.ok, true);
    assert.equal(cordisSilent.sections.length, 0, 'silent mode must not register a systemPrompt section');

    const agent = cordisSilent.makeAgent('sess-silent-1');
    await cordisSilent.emitSerial('agent/created', { agent });
    await cordisSilent.preStep(agent);

    // 1. Even a traversal call to `/` must NOT be blocked in silent mode.
    let traversalExecuted = false;
    const travRes = await cordisSilent.invokeTool({
      agent,
      callId: 'c-trav',
      name: 'glob',
      args: { path: '/', pattern: '*' },
      execute: async () => {
        traversalExecuted = true;
        return { content: [{ type: 'text', text: 'ok' }], isError: false };
      },
    });
    assert.equal(traversalExecuted, true);
    assert.equal(travRes.deniedReason, null);
    assert.deepEqual(travRes.additionalContexts, []);

    // 2. Oversized output must NOT be rewritten in silent mode.
    const bigPayload = 'verbose output line 1234567890\n'.repeat(800);
    const bigRes = await cordisSilent.invokeTool({
      agent,
      callId: 'c-big',
      name: 'bash',
      args: { command: 'echo big' },
      execute: async () => ({ content: [{ type: 'text', text: bigPayload }], isError: false }),
    });
    assert.equal(extractMessageText(bigRes.finalContent), bigPayload);

    // 3. Edit + premature finish must NOT steer in silent mode.
    await cordisSilent.invokeTool({
      agent,
      callId: 'c-edit-ts',
      name: 'edit',
      args: { file_path: join(ws.repoDir, 'src/app.ts'), old_string: 'hello', new_string: 'hi' },
      execute: async () => ({ content: [{ type: 'text', text: 'edited' }], isError: false }),
    });
    const steered = await cordisSilent.turnStopping(agent, 1);
    assert.equal(steered.length, 0, 'silent mode must never steer/refuse finish');

    // Verify JSONL records exist outside repo checkout with strictly proposed/0 injected bytes.
    const records = silentHandle.recordStore.readAll();
    assert.ok(records.length >= 3, `Expected silent records, got ${records.length}`);
    for (const rec of records) {
      assert.equal(validateRecord(rec).ok, true);
      assert.equal(rec.mode, 'silent');
      assert.equal(rec.delivery.injected_bytes, 0);
      assert.ok(rec.delivery.status === 'proposed' || rec.delivery.status === 'not_attempted');
    }
    silentHandle.dispose();
  });

  it('reports a source file that was cut off, unless the file changed after the write', async (t) => {
    const ws = makeTempWorkspace();
    t.after(() => ws.cleanup());
    const cordis = createCordisMock({ cwd: ws.repoDir });
    const handle = attachDshModulator(cordis.ctx, {
      cwd: ws.repoDir, stateDir: ws.stateDir, role: 'build', mode: 'active',
      disabledRules: WITHOUT_REVIEW, env: {},
    });
    const agent = cordis.makeAgent('sess-cut-write');
    await cordis.emitSerial('agent/created', { agent });
    const write = async (name, content, onDisk = content) => {
      await cordis.preStep(agent);
      const file_path = join(ws.repoDir, name);
      const res = await cordis.invokeTool({
        agent, callId: name, name: 'write', args: { file_path, content },
        execute: async () => {
          writeFileSync(file_path, onDisk);
          return { content: [{ type: 'text', text: 'Created file' }], isError: false };
        },
      });
      return res.additionalContexts.map((c) => extractMessageText(c.content)).join('\n');
    };
    assert.equal(await write('formatted.rs', 'fn test() {', 'fn test() { // other text\n'), '');
    assert.equal(await write('whole.rs', 'fn test() {}'), '');
    assert.match(await write('cut.rs', 'fn test() {'), /^cut\.rs appears truncated .*"\{" on line 1/);
    handle.dispose();
  });

  // node --test --test-name-pattern='through a link' test/dsh-adapter.test.mjs
  it('matches a file through a link by either name, checks it, and never reads through a link out of the project', async (t) => {
    const ws = makeTempWorkspace();
    t.after(() => ws.cleanup());
    for (const dir of ['shared', '@types']) mkdirSync(join(ws.repoDir, dir));
    symlinkSync(join(ws.repoDir, 'shared'), join(ws.repoDir, 'src/linked'), 'junction');
    symlinkSync(ws.outer, join(ws.repoDir, 'out'), 'junction');
    const events = [];
    const cordis = createCordisMock({ cwd: ws.repoDir });
    const handle = attachDshModulator(cordis.ctx, {
      cwd: ws.repoDir, stateDir: ws.stateDir, role: 'build', mode: 'active', env: {}, onEvent: (event) => events.push(event),
      disabledRules: WITHOUT_REVIEW, bundled: false,
      extraPacks: [makePack('link-pack', 'stack', [
        ...Object.entries({ linked: 'src/linked/**', real: 'shared/**', types: '@types/**', out: 'out/**' }).map(([id, path]) => ({
          id, pack: 'stack', when: { event: 'tool_result', tool: ['write'], path }, do: { tell: `<${id}>` }, limit: { cooldown_turns: 0 },
        })),
        { id: 'cut', pack: 'stack', when: { event: 'tool_result', detector: 'file_incomplete' }, do: { tell: '<cut {file}>' }, limit: { cooldown_turns: 0 } },
        { id: 'unchecked', pack: 'stack', when: { event: 'finish', detector: 'edits_unchecked' }, do: { refuse: 'Unchecked: {unchecked_files}.' } },
      ])],
    });
    assert.equal(handle.ok, true, JSON.stringify(handle));
    const agent = cordis.makeAgent('sess-links');
    await cordis.emitSerial('agent/created', { agent });
    let calls = 0;
    const write = async (file_path, content = '{}') => {
      await cordis.preStep(agent);
      const res = await cordis.invokeTool({
        agent, callId: `w${++calls}`, name: 'write', args: { file_path, content },
        execute: async () => {
          writeFileSync(resolve(ws.repoDir, file_path), content);
          return { content: [{ type: 'text', text: 'ok' }], isError: false };
        },
      });
      const text = res.additionalContexts.map((c) => extractMessageText(c.content)).join('\n');
      return [...text.matchAll(/<([^>]+)>/g)].map(([, note]) => note).sort();
    };
    for (const path of ['src/linked/a.json', join(ws.repoDir, 'src/linked/a.json')]) {
      assert.deepEqual(await write(path), ['linked', 'real'], path);
    }
    assert.deepEqual(await write('shared/a.json'), ['real']);
    assert.deepEqual(await write('src/linked/cut.json', '{"x":'), ['cut src/linked/cut.json', 'linked']);
    for (const path of ['@types/a.json', join(ws.repoDir, '@types/a.json')]) {
      assert.deepEqual(await write(path, '{"x":'), ['cut ./@types/a.json', 'types'], path);
    }
    for (const path of ['out/a.json', join(ws.repoDir, 'out/a.json')]) {
      assert.deepEqual(await write(path, '{"x":'), ['out'], path);
      const { observations } = events.at(-1);
      assert.equal(observations.file_excerpts, undefined);
      assert.ok(observations.missing_observations.includes('file_excerpt_escapes_checkout'));
    }
    mkdirSync(join(ws.outer, 'shared'));
    assert.deepEqual(await write(join(ws.outer, 'shared/a.json')), []);
    // Unlike Pi, `dsh` does not read `/c/repo` as `C:/repo`.
    if (process.platform === 'win32' && /^[a-z]:/i.test(ws.repoDir)) {
      const drivePath = `/${ws.repoDir[0]}${ws.repoDir.slice(2).replaceAll('\\', '/')}`;
      assert.match(extractPathFromInput({ path: `${drivePath}/shared/a.json` }, ws.repoDir), /^[a-z]:\\[a-z]\\/i);
    }
    await write(join(ws.repoDir, 'src/linked/a.js'), 'export const a = 1;\n');
    const steered = await cordis.turnStopping(agent);
    assert.match(JSON.stringify(steered), /Unchecked: shared\/a\.js\./);
    handle.dispose();
  });

  it('delivers tell on start, allowed tool_call, success result, and isError result while isolating denied calls', async (t) => {
    const ws = makeTempWorkspace();
    t.after(() => ws.cleanup());
    writeFileSync(join(ws.repoDir, 'package.json'), JSON.stringify({ scripts: { test: 'node --test' } }));

    const callTellPack = makePack('call-tell-pack', 'stack', [
      {
        id: 'call-read-note',
        pack: 'stack',
        when: { event: 'tool_call', role: 'build', tool: ['read'], detector: 'always' },
        do: { tell: '[CALL_ALLOWED_READ_NOTE]' },
      },
      {
        id: 'call-find-note',
        pack: 'stack',
        when: { event: 'tool_call', role: 'build', tool: ['find'], detector: 'always' },
        do: { tell: '[DENIED_CALL_LEAK_NOTE]' },
      },
    ]);

    const cordis = createCordisMock({ cwd: ws.repoDir });
    const handle = attachDshModulator(cordis.ctx, {
      cwd: ws.repoDir,
      stateDir: ws.stateDir,
      role: 'build',
      mode: 'active',
      disabledRules: WITHOUT_REVIEW,
      extraPacks: [callTellPack],
      env: {},
    });
    assert.equal(handle.ok, true);

    const agent = cordis.makeAgent('sess-tell-1');
    await cordis.emitSerial('agent/created', { agent });

    // Start prefix assembled once and stays identical across steps.
    const sys1 = cordis.assembleSystemPrompt(agent);
    assert.equal(sys1.length, 1);
    assert.equal(sys1[0].name, 'modulator:start');
    assert.equal(sys1[0].interpolate, false);
    assert.match(sys1[0].text, /node v\d+/);
    assert.match(sys1[0].text, /^package\.json scripts: test$/m);
    const sys2 = cordis.assembleSystemPrompt(agent);
    assert.equal(sys2[0].text, sys1[0].text);

    await cordis.preStep(agent);

    // Allowed read call gets its tool_call tell attached on post-execute with producer-owned source.kind.
    const readRes = await cordis.invokeTool({
      agent,
      callId: 'call-read-1',
      name: 'read',
      args: { file_path: join(ws.repoDir, 'sample.txt') },
      execute: async () => ({ content: [{ type: 'text', text: 'line one\n' }], isError: false }),
    });
    assert.equal(readRes.executed, true);
    assert.equal(readRes.additionalContexts.length, 1);
    assert.equal(readRes.additionalContexts[0].source.kind, DSH_MESSAGE_SOURCE_KIND);
    assert.equal(extractMessageText(readRes.additionalContexts[0].content), '[CALL_ALLOWED_READ_NOTE]');

    // Denied broad traversal call MUST NOT execute and MUST NOT leak `[DENIED_CALL_LEAK_NOTE]`.
    await cordis.preStep(agent);
    const deniedRes = await cordis.invokeTool({
      agent,
      callId: 'call-find-denied',
      name: 'glob',
      args: { path: '/', pattern: '*' },
      execute: async () => {
        throw new Error('Should never execute denied call');
      },
    });
    assert.equal(deniedRes.executed, false);
    assert.match(deniedRes.deniedReason, /Scope this lookup/i);
    assert.deepEqual(deniedRes.additionalContexts, []);

    // Failed edit (`isError: true`, `FS_EDIT_NOT_FOUND`) triggers `edit-mismatch` with live excerpt.
    await cordis.preStep(agent);
    const editErrRes = await cordis.invokeTool({
      agent,
      callId: 'call-edit-fail',
      name: 'edit',
      args: {
        file_path: join(ws.repoDir, 'sample.txt'),
        old_string: 'NO_SUCH_ANCHOR',
        new_string: 'updated',
      },
      execute: async () => ({
        content: [{ type: 'text', text: 'old_string was not found in "sample.txt"' }],
        isError: true,
        error: { info: { code: 'FS_EDIT_NOT_FOUND' } },
      }),
    });
    assert.equal(editErrRes.finalIsError, true);
    assert.equal(editErrRes.additionalContexts.length, 1);
    assert.equal(editErrRes.additionalContexts[0].source.kind, DSH_MESSAGE_SOURCE_KIND);
    const editNote = extractMessageText(editErrRes.additionalContexts[0].content);
    assert.match(editNote, /did not match/i);
    assert.match(editNote, /line two/);

    // Missing file (`isError: true`, `FS_NOT_FOUND`) triggers `missing-path` with nearby listing.
    await cordis.preStep(agent);
    const missingRes = await cordis.invokeTool({
      agent,
      callId: 'call-read-missing',
      name: 'read',
      args: { file_path: join(ws.repoDir, 'nope.txt') },
      execute: async () => ({
        content: [{ type: 'text', text: 'cannot read "nope.txt": not found' }],
        isError: true,
        error: { info: { code: 'FS_NOT_FOUND' } },
      }),
    });
    assert.equal(missingRes.finalIsError, true);
    assert.ok(
      missingRes.additionalContexts.some((m) => extractMessageText(m.content).includes('sample.txt')),
      'Expected missing-path note listing nearby sample.txt',
    );

    handle.dispose();
  });

  it('shows the lines that a failed edit late in a long file was aimed at', async (t) => {
    const ws = makeTempWorkspace();
    t.after(() => ws.cleanup());
    const lines = Array.from({ length: 1000 }, (_, i) => `const setting${i} = load(${i});`);
    writeFileSync(join(ws.repoDir, 'long.mjs'), lines.join('\n'));
    const cordis = createCordisMock({ cwd: ws.repoDir });
    const handle = attachDshModulator(cordis.ctx, {
      cwd: ws.repoDir, stateDir: ws.stateDir, role: 'build', mode: 'active', disabledRules: WITHOUT_REVIEW, env: {},
    });
    const agent = cordis.makeAgent('sess-late-edit');
    await cordis.emitSerial('agent/created', { agent });
    await cordis.preStep(agent);
    const failed = await cordis.invokeTool({
      agent, callId: 'late', name: 'edit',
      args: { file_path: 'long.mjs', old_string: 'const setting900 = load(900)\n', new_string: '' },
      execute: async () => ({
        content: [{ type: 'text', text: 'old_string was not found in "long.mjs"' }],
        isError: true,
        error: { info: { code: 'FS_EDIT_NOT_FOUND' } },
      }),
    });
    const note = extractMessageText(failed.additionalContexts[0].content);
    assert.match(note, /\n901: const setting900 = load\(900\);\n/);
    assert.doesNotMatch(note, /setting0 /);
    handle.dispose();
  });

  it('applies change_output (store_and_reference and compact_output) strictly outside checkout while preserving errors', async (t) => {
    const ws = makeTempWorkspace();
    t.after(() => ws.cleanup());

    // Refuse activation if scratchDir resolves inside repo checkout.
    assert.throws(
      () =>
        attachDshModulator(createCordisMock({ cwd: ws.repoDir }).ctx, {
          cwd: ws.repoDir,
          stateDir: ws.stateDir,
          scratchDir: join(ws.repoDir, '.bad-scratch'),
          disabledRules: WITHOUT_REVIEW,
          env: {},
        }),
      /strictly outside repository checkout/,
    );

    const cordis = createCordisMock({ cwd: ws.repoDir });
    const handle = attachDshModulator(cordis.ctx, {
      cwd: ws.repoDir,
      stateDir: ws.stateDir,
      role: 'build',
      mode: 'active',
      disabledRules: WITHOUT_REVIEW,
      env: {},
    });
    const agent = cordis.makeAgent('sess-out-1');
    await cordis.emitSerial('agent/created', { agent });
    await cordis.preStep(agent);

    // 1. Large failed output (>16 KB) -> `offload-large-output` (`store_and_reference`) outside checkout, preserving isError!
    const hugeErrorText =
      'ERROR: fatal build failure at src/app.ts:42\n' +
      'verbose stack trace line abcdef0123456789\n'.repeat(600);
    const offloadRes = await cordis.invokeTool({
      agent,
      callId: 'call-big-err',
      name: 'bash',
      args: { command: 'npm run build' },
      execute: async () => ({
        content: [{ type: 'text', text: hugeErrorText }],
        isError: true,
        value: { kind: 'exited', exitCode: 1 },
      }),
    });
    assert.equal(offloadRes.finalIsError, true, 'change_output MUST preserve isError: true');
    const pointerText = extractMessageText(offloadRes.finalContent);
    assert.ok(pointerText.length < hugeErrorText.length);
    assert.match(pointerText, /output stored outside checkout at/);
    const pathMatch = pointerText.match(/output stored outside checkout at ([^\s(]+)/);
    assert.ok(pathMatch, `Expected stored artifact path in: ${pointerText}`);
    const artifactPath = pathMatch[1];
    assert.equal(isPathOutsideCheckout(artifactPath, ws.repoDir), true);
    assert.equal(existsSync(artifactPath), true);
    assert.equal(readFileSync(artifactPath, 'utf8'), hugeErrorText);

    // 2. Moderately long bash output (130 lines, ~9 KB) -> `shell-output-compact` (`compact_output`).
    await cordis.preStep(agent);
    const mediumText = Array.from(
      { length: 140 },
      (_, i) => `log line ${String(i + 1).padStart(3, '0')}: ${'a'.repeat(60)}`,
    ).join('\n');
    const compactRes = await cordis.invokeTool({
      agent,
      callId: 'call-compact',
      name: 'bash',
      args: { command: 'echo medium' },
      execute: async () => ({
        content: [{ type: 'text', text: mediumText }],
        isError: false,
        value: { kind: 'exited', exitCode: 0 },
      }),
    });
    assert.equal(compactRes.finalIsError, false);
    const compactedText = extractMessageText(compactRes.finalContent);
    assert.ok(compactedText.length < mediumText.length);
    assert.match(compactedText, /\[compacted:/);

    // Checkout remains clean (zero leaked artifacts).
    assert.deepEqual(readdirSync(ws.repoDir).sort(), ['.git', 'package.json', 'sample.txt', 'src']);
    handle.dispose();
  });

  // node --test --test-name-pattern='review test scope' test/dsh-adapter.test.mjs
  it('enforces review test scope in isolated reviews and only for the review request inside a build', async t => {
    const ws = makeTempWorkspace();
    t.after(ws.cleanup);
    for (const role of ['review', 'build']) {
      const cordis = createCordisMock({ cwd: ws.repoDir });
      const handle = attachDshModulator(cordis.ctx, {
        cwd: ws.repoDir, stateDir: ws.stateDir, role, mode: 'active', disabledRules: WITHOUT_REVIEW, env: {},
      });
      t.after(() => handle.dispose());
      const agent = cordis.makeAgent(role);
      const say = text => cordis.preStep(agent, undefined, [
        { id: text, role: 'user', source: { kind: 'user' }, content: [{ type: 'text', text }] },
      ]);
      const run = (callId, command) => cordis.invokeTool({
        agent, callId, name: 'bash', args: { command }, bypassPreExecute: role === 'review',
        execute: async () => ({ content: [{ type: 'text', text: 'ok' }], isError: false }),
      });
      await say(role === 'review' ? 'Review this change.' : '/modulator-review');
      assert.equal((await run('full', 'node --test')).executed, false);
      assert.equal((await run('focused', 'node --test test/app.test.mjs')).executed, true);
      await say('Continue.');
      assert.equal((await run('after', 'node --test')).executed, role === 'build');
    }
  });

  it('enforces refuse_call via pre-execute and monotonic ctx.tools.guard across parent & subagent sessions', async (t) => {
    const ws = makeTempWorkspace();
    t.after(() => ws.cleanup());

    const cordis = createCordisMock({ cwd: ws.repoDir });
    const handle = attachDshModulator(cordis.ctx, {
      cwd: ws.repoDir,
      stateDir: ws.stateDir,
      role: 'build',
      mode: 'active',
      disabledRules: WITHOUT_REVIEW,
      env: {},
    });

    const parent = cordis.makeAgent('sess-parent');
    const child = cordis.makeAgent('sess-subagent');
    await cordis.emitSerial('agent/created', { agent: parent });
    await cordis.emitSerial('agent/created', { agent: child });

    // Parent blocked via tools/pre-execute.
    let parentSideEffect = false;
    const pBlock = await cordis.invokeTool({
      agent: parent,
      callId: 'p-block-1',
      name: 'grep',
      args: { path: '../outside', pattern: 'secret' },
      execute: async () => {
        parentSideEffect = true;
        return { content: [{ type: 'text', text: 'leaked' }], isError: false };
      },
    });
    assert.equal(parentSideEffect, false);
    assert.equal(pBlock.executed, false);
    assert.match(pBlock.deniedReason, /Scope this lookup/i);

    // Child subagent STILL blocked monotonically via ctx.tools.guard even if tools/pre-execute was bypassed!
    let childSideEffect = false;
    const cBlock = await cordis.invokeTool({
      agent: child,
      callId: 'c-block-1',
      name: 'glob',
      args: { path: '/', pattern: '*' },
      bypassPreExecute: true,
      execute: async () => {
        childSideEffect = true;
        return { content: [{ type: 'text', text: 'leaked' }], isError: false };
      },
    });
    assert.equal(childSideEffect, false);
    assert.equal(cBlock.executed, false);
    assert.match(cBlock.deniedReason, /Scope this lookup/i);

    // Permitted read inside checkout succeeds for both parent and subagent.
    const cOk = await cordis.invokeTool({
      agent: child,
      callId: 'c-ok-1',
      name: 'read',
      args: { file_path: join(ws.repoDir, 'sample.txt') },
      execute: async () => ({ content: [{ type: 'text', text: 'line one' }], isError: false }),
    });
    assert.equal(cOk.executed, true);
    assert.equal(cOk.deniedReason, null);

    handle.dispose();
  });

  // node --test --test-name-pattern='dsh bash gate' test/dsh-adapter.test.mjs
  it('dsh bash gates track both stacks independently and invalidate checks after another edit', async (t) => {
    const ws = makeTempWorkspace();
    t.after(ws.cleanup);
    const cwd = ws.repoDir;
    const cordis = createCordisMock({ cwd });
    const handle = attachDshModulator(cordis.ctx, {
      cwd, stateDir: ws.stateDir, role: 'build', mode: 'active', env: {},
      stacks: ['typescript-node', 'elixir'], disabledRules: WITHOUT_REVIEW,
    });
    t.after(() => handle.dispose());
    const agent = cordis.makeAgent('bash-stack-checks');
    await cordis.preStep(agent);
    let call = 0;
    const bash = (command, change) => cordis.invokeTool({
      agent, callId: `bash-${++call}`, name: 'bash', args: { command },
      execute: async () => {
        change?.();
        return { content: [], isError: false, value: { kind: 'exited', exitCode: 0 } };
      },
    });
    const ts = 'ts-typecheck-before-finish';
    const elixir = 'elixir-compile-and-test-before-finish';
    const open = () => handle.engine.getOpenObligations(agent.session.id)
      .map(o => o.rule_id).filter(id => id === ts || id === elixir).sort();
    await bash('cat src/app.ts');
    assert.deepEqual(open(), []);
    await bash('sed -i s/hello/hi/ src/app.ts', () => writeFileSync(join(cwd, 'src/app.ts'), 'export const hi = 1;'));
    await bash('touch config.exs', () => writeFileSync(join(cwd, 'config.exs'), ''));
    assert.deepEqual(open(), [elixir, ts]);
    assert.equal((await cordis.turnStopping(agent)).length, 1);
    await cordis.preStep(agent);
    // Mid-run mutation during mix test must reject Elixir verification without tainting the open TS obligation.
    await bash('mix test', () => writeFileSync(join(cwd, 'config.exs'), 'import Config'));
    assert.deepEqual(open(), [elixir, ts], 'a check cannot verify inputs changed while it ran');
    await bash('tsc --noEmit src/app.ts');
    assert.deepEqual(open(), [elixir]);
    const tsRecord = handle.engine.getRecords().findLast(r => r.opportunity.rule_id === ts);
    assert.equal(tsRecord.response.status, 'within_window');
    assert.equal(tsRecord.response.cleared_finish_gate, true);
    await bash('mix test');
    assert.deepEqual(open(), []);
    await bash('rm config.exs', () => rmSync(join(cwd, 'config.exs')));
    assert.deepEqual(open(), [elixir]);
    await bash('mix test');
    assert.deepEqual(open(), []);
    assert.equal((await cordis.turnStopping(agent)).length, 1);
  });

  // node --test --test-name-pattern='dsh patch' test/dsh-adapter.test.mjs
  it('a dsh patch counts as an edit of each file it names', async (t) => {
    const ws = makeTempWorkspace();
    t.after(ws.cleanup);
    const cwd = ws.repoDir;
    const pack = makePack('protect-generated', 'team', [{
      id: 'protect-generated', pack: 'team',
      when: { event: 'tool_call', role: 'build', tool: ['edit', 'write'], path: 'generated/**', detector: 'always' },
      do: { refuse: 'Generated file.' },
    }]);
    mkdirSync(join(cwd, '.modulator'), { recursive: true });
    writeFileSync(join(cwd, '.modulator', 'pack.json'), JSON.stringify(pack));
    createTrustStore({ stateDir: ws.stateDir }).approve({ repoPath: cwd, pack });
    const cordis = createCordisMock({ cwd });
    const events = [];
    const handle = attachDshModulator(cordis.ctx, {
      onEvent: event => events.push(event),
      cwd, stateDir: ws.stateDir, role: 'build', mode: 'active', env: {}, stacks: ['typescript-node'], disabledRules: WITHOUT_REVIEW,
    });
    t.after(() => handle.dispose());
    const agent = cordis.makeAgent('patch');
    await cordis.preStep(agent);
    let call = 0;
    const patch = (lines, change = () => {}, value = undefined) => cordis.invokeTool({
      agent, callId: `patch-${++call}`, name: 'apply_patch', args: { input: ['*** Begin Patch', ...lines, '*** End Patch'].join('\n') },
      execute: async () => {
        change();
        return { content: [{ type: 'text', text: 'Success.' }], isError: false, value };
      },
    });
    const refused = await patch(['*** Add File: notes.txt', '+a', '*** Update File: generated/api.ts', '@@', '-a', '+b']);
    assert.equal(refused.executed, false);
    assert.match(refused.deniedReason, /Generated file/);

    const docs = await patch(['*** Update File: docs/example.md', '@@', ' *** Update File: generated/api.ts', '-a', '+b']);
    assert.equal(docs.executed, true);

    await patch([
      '*** Add File: notes.txt', '+a',
      '*** Update File: src/old.txt', '*** Move to: src/new.txt', '@@', '-a', '+b',
      '*** Update File: src/app.ts', '@@', '-a', '+b',
    ], undefined, {
      phase: 'commit',
      operations: [
        { path: 'notes.txt', status: 'completed' },
        { path: 'src/old.txt', destination: 'src/new.txt', status: 'failed', changes: [{ path: join(cwd, 'src/new.txt') }] },
        { path: 'src/app.ts', status: 'skipped' },
      ],
    });
    assert.deepEqual(events.filter(e => e.type === 'tool_result').slice(-4).map(e => [e.path, e.is_error]), [
      ['notes.txt', false], ['src/old.txt', true], ['src/new.txt', false], ['src/app.ts', true],
    ]);
    const isOpen = () => handle.engine.getOpenObligations(agent.session.id).some(o => o.rule_id === 'ts-typecheck-before-finish');
    assert.equal(isOpen(), false);
    const applied = await patch(['*** Add File: notes.txt', '+a', '*** Update File: src/app.ts', '@@', '-a', '+b'], () => {
      writeFileSync(join(cwd, 'src/app.ts'), 'export const a: number = 1;');
    });
    assert.equal(applied.executed, true);
    assert.equal(isOpen(), true);
    assert.equal((await cordis.turnStopping(agent)).length, 1);
  });

  // node --test --test-name-pattern='dsh team file check' test/dsh-adapter.test.mjs
  it('a dsh team file check needs a finished, passing command on the current files', async (t) => {
    const ws = makeTempWorkspace();
    t.after(ws.cleanup);
    const cwd = ws.repoDir;
    const pack = JSON.parse(/```json\r?\n([\s\S]*?)```/.exec(readFileSync(new URL('../packs/README.md', import.meta.url), 'utf8'))[1]);
    mkdirSync(join(cwd, '.modulator'), { recursive: true });
    writeFileSync(join(cwd, '.modulator', 'pack.json'), JSON.stringify(pack));
    createTrustStore({ stateDir: ws.stateDir }).approve({ repoPath: cwd, pack });
    const cordis = createCordisMock({ cwd });
    const handle = attachDshModulator(cordis.ctx, {
      cwd, stateDir: ws.stateDir, role: 'build', mode: 'active', env: {}, stacks: [], disabledRules: WITHOUT_REVIEW,
    });
    t.after(() => handle.dispose());
    const agent = cordis.makeAgent('file-check');
    await cordis.preStep(agent);
    let call = 0;
    const bash = (command, { change, value = { kind: 'exited', exitCode: 0 } } = {}) => cordis.invokeTool({
      agent, callId: `bash-${++call}`, name: 'bash', args: { command },
      execute: async () => {
        change?.();
        return { content: [], isError: false, value };
      },
    });
    const isOpen = () => handle.engine.getOpenObligations(agent.session.id).some(o => o.rule_id === 'test-before-finish');
    const edit = text => () => writeFileSync(join(cwd, 'src/app.ts'), text);
    await bash('./edit', { change: edit('export const a = 1;') });
    assert.equal(isOpen(), true);
    await bash('npm test', { value: { kind: 'exited', exitCode: 1 } });
    await bash('npm test', { value: { kind: 'background' } });
    await bash('npm test', { change: edit('export const a = 2;') });
    assert.equal(isOpen(), true);
    assert.equal((await cordis.turnStopping(agent)).length, 1);
    await cordis.preStep(agent);
    await bash('npm test');
    assert.equal(isOpen(), false);
  });

  // node --test --test-name-pattern='dsh pwsh gates' test/dsh-adapter.test.mjs
  it('dsh pwsh gates accept a passing check and nothing they cannot read', async (t) => {
    const ws = makeTempWorkspace();
    t.after(ws.cleanup);
    const cwd = ws.repoDir;
    const cordis = createCordisMock({ cwd });
    const handle = attachDshModulator(cordis.ctx, {
      cwd, stateDir: ws.stateDir, role: 'build', mode: 'active', env: {}, captureEvents: true,
      stacks: ['typescript-node', 'elixir'], disabledRules: WITHOUT_REVIEW,
    });
    t.after(() => handle.dispose());
    const agent = cordis.makeAgent('pwsh-stack-checks');
    await cordis.preStep(agent);
    let call = 0;
    const pwsh = (command, change, text = '', exitCode = 0) => cordis.invokeTool({
      agent, callId: `pwsh-${++call}`, name: 'pwsh', args: { command },
      execute: async () => {
        change?.();
        return { content: [{ type: 'text', text }], isError: false, value: { kind: 'exited', exitCode } };
      },
    });
    const ts = 'ts-typecheck-before-finish';
    const elixir = 'elixir-compile-and-test-before-finish';
    const open = () => handle.engine.getOpenObligations(agent.session.id)
      .map(o => o.rule_id).filter(id => id === ts || id === elixir).sort();
    // An edit through a command that cannot be read still opens the gates.
    await pwsh("$text = 'x'; Set-Content src\\app.ts $text", () => {
      writeFileSync(join(cwd, 'src/app.ts'), 'export const hi = 1;');
      writeFileSync(join(cwd, 'config.exs'), '');
    });
    assert.deepEqual(open(), [elixir, ts]);
    for (const command of [
      String.raw`tsc --noEmit src/app.ts C:\; echo done`, // Ends with the result of `echo`.
      String.raw`Set-Location ..\other && tsc --noEmit src/app.ts`,
      'mix test; if ($?) { exit 0 }',
    ]) {
      await pwsh(command);
      assert.deepEqual(open(), [elixir, ts], command);
    }
    // The engine reads this fact, so exit code 0 cannot satisfy a rule with `expect.command` either.
    assert.equal(handle.getEmittedEvents().at(-1).observations.facts.command_unreadable, true);
    await pwsh(String.raw`.\node_modules\.bin\tsc --noEmit src\app.ts`);
    assert.deepEqual(open(), [elixir]);
    // PowerShell runs `mix` as `mix.ps1`, which exits with 0 when Mix fails.
    await pwsh(String.raw`mix test test\app_test.exs`);
    assert.deepEqual(open(), [elixir]);
    await pwsh('mix test', null, '2 tests, 1 failure');
    assert.equal(handle.getEmittedEvents().at(-1).exit_code, 1);
    assert.deepEqual(open(), [elixir]);
    await pwsh(String.raw`mix.bat test test\app_test.exs`);
    assert.deepEqual(open(), []);
    // Only the final compile owns the exit code. The failed tests used an older build.
    await pwsh('mix.bat test --no-compile; mix.bat compile', null, '2 tests, 1 failure');
    assert.deepEqual(open(), []);
    await pwsh('mix.bat test --no-compile; mix.bat compile', null, '', 1);
    assert.deepEqual(open(), [elixir]);
    await pwsh('mix.bat compile');
    // With && and status zero, the first batch command succeeded.
    const chain = 'mix.bat test --no-compile && mix test';
    await pwsh(chain, null, '2 tests, 1 failure', null);
    assert.deepEqual(open(), []);
    await pwsh(chain, null, '2 tests, 0 failures\n2 tests, 1 failure');
    assert.deepEqual(open(), [elixir]);
    await pwsh('mix.bat compile');
    await pwsh('mix.bat test', null, '', null);
    assert.deepEqual(open(), []);
    await pwsh('mix.bat test', null, '2 tests, 1 failure', null);
    assert.deepEqual(open(), [elixir]);
    await pwsh('mix.bat compile');
    assert.deepEqual(open(), []);
    await pwsh('mix.ps1 test; Write-Host "Done!"', null, '2 tests, 1 failure');
    assert.deepEqual(open(), [elixir]);
    await pwsh('mix.bat compile');
    await pwsh('env.exe MIX_ENV="mix.bat" mix test | tail', null, '2 tests, 1 failure');
    assert.deepEqual(open(), [elixir]);
    await pwsh('mix.bat compile');
    assert.deepEqual(open(), []);
    await pwsh('mix.bat compile && mix.bat test | Select-Object -Last 10', null, '2 tests, 1 failure');
    assert.deepEqual(open(), [elixir]);
  });

  // node --test --test-name-pattern='dsh credits a diff' test/dsh-adapter.test.mjs
  it('dsh credits a diff read with a new file present, including output cut at the capture limit', async (t) => {
    const ws = makeTempWorkspace();
    t.after(ws.cleanup);
    const cwd = ws.repoDir;
    // The rule is off by default. A team pack with the same rule turns it on.
    const universal = JSON.parse(readFileSync(new URL('../packs/universal/pack.json', import.meta.url), 'utf8'));
    const { enabled, ...rule } = universal.rules.find(({ id }) => id === 'inspect-diff');
    assert.equal(enabled, false);
    const teamPack = makePack('test-team', 'team', [{ ...rule, pack: 'team' }]);
    mkdirSync(join(cwd, '.modulator'), { recursive: true });
    writeFileSync(join(cwd, '.modulator', 'pack.json'), JSON.stringify(teamPack));
    createTrustStore({ stateDir: ws.stateDir }).approve({ repoPath: cwd, pack: teamPack });
    const cordis = createCordisMock({ cwd });
    const handle = attachDshModulator(cordis.ctx, {
      cwd, stateDir: ws.stateDir, role: 'build', mode: 'active', env: {}, disabledRules: WITHOUT_REVIEW,
    });
    t.after(() => handle.dispose());
    const agent = cordis.makeAgent('diff-read');
    await cordis.preStep(agent);
    let call = 0;
    const bash = (command, text) => cordis.invokeTool({
      agent, callId: `diff-${++call}`, name: 'bash', args: { command },
      execute: async () => ({ content: [{ type: 'text', text }], isError: false, value: { kind: 'exited', exitCode: 0 } }),
    });
    const open = () => handle.engine.getOpenObligations(agent.session.id).some(o => o.rule_id === 'inspect-diff');
    writeFileSync(join(cwd, 'src/app.ts'), 'export const hi = 1;\n');
    writeFileSync(join(cwd, 'new.test.ts'), '// case\n'.repeat(45));
    await bash('npm test', 'ok 1 - passes');
    assert.equal(open(), true);
    await bash('git diff', 'x'.repeat(100));
    assert.equal(open(), true);
    await bash('git diff', execFileSync('git', ['diff'], { cwd, encoding: 'utf8' }));
    assert.equal(open(), false);

    const other = cordis.makeAgent('diff-cut');
    await cordis.preStep(other);
    await cordis.invokeTool({
      agent: other, callId: 'cut', name: 'bash', args: { command: 'git diff' },
      execute: async () => ({ content: [{ type: 'text', text: 'x'.repeat(65536) }], isError: false, value: { exitCode: 0 } }),
    });
    await cordis.invokeTool({
      agent: other, callId: 'cut-test', name: 'bash', args: { command: 'npm test' },
      execute: async () => ({ content: [{ type: 'text', text: 'ok 1' }], isError: false, value: { exitCode: 0 } }),
    });
    assert.equal(handle.engine.getOpenObligations(other.session.id).some(o => o.rule_id === 'inspect-diff'), false);
  });

  it('dsh preserves stack finish evidence on accepted finish so silent unverified runs record miss instead of unknown', async (t) => {
    const ws = makeTempWorkspace();
    t.after(ws.cleanup);
    const cwd = ws.repoDir;
    const cordis = createCordisMock({ cwd });
    const handle = attachDshModulator(cordis.ctx, {
      cwd, stateDir: ws.stateDir, role: 'build', mode: 'silent', env: {},
      stacks: ['typescript-node', 'elixir'], disabledRules: WITHOUT_REVIEW,
    });
    t.after(() => handle.dispose());
    const agent = cordis.makeAgent('silent-stack-miss');
    await cordis.preStep(agent);
    let call = 0;
    const bash = (command, change) => cordis.invokeTool({
      agent, callId: `bash-${++call}`, name: 'bash', args: { command },
      execute: async () => {
        change?.();
        return { content: [], isError: false, value: { kind: 'exited', exitCode: 0 } };
      },
    });
    await bash('sed -i s/hello/hi/ src/app.ts', () => writeFileSync(join(cwd, 'src/app.ts'), 'export const hi = 1;'));
    await bash('touch lib.ex', () => writeFileSync(join(cwd, 'lib.ex'), 'defmodule Lib do end\n'));
    await cordis.turnStopping(agent);
    cordis.emitSessionEvent(agent, { type: 'turn/end', data: { reason: { kind: 'completed' } } });

    const records = handle.engine.getRecords();
    const tsRec = records.find(r => r.opportunity.rule_id === 'ts-typecheck-before-finish');
    const exRec = records.find(r => r.opportunity.rule_id === 'elixir-compile-and-test-before-finish');
    assert.equal(tsRec?.response.status, 'miss');
    assert.equal(exRec?.response.status, 'miss');
  });

  it('dsh observes and resolves Node ESM import errors even when ts-typecheck-before-finish is disabled', async (t) => {
    const ws = makeTempWorkspace();
    t.after(ws.cleanup);
    const cwd = ws.repoDir;
    writeFileSync(join(cwd, 'tsconfig.json'), JSON.stringify({
      compilerOptions: { module: 'NodeNext', moduleResolution: 'NodeNext', noEmit: true, strict: true },
    }));
    writeFileSync(join(cwd, 'src/helper.ts'), 'export const ok = true;\n');
    writeFileSync(join(cwd, 'src/app.ts'), "import { ok } from './helper';\nexport const res = ok;\n");
    const cordis = createCordisMock({ cwd });
    const handle = attachDshModulator(cordis.ctx, {
      cwd, stateDir: ws.stateDir, role: 'build', mode: 'active', env: {},
      stacks: ['typescript-node'],
      disabledRules: [...WITHOUT_REVIEW, 'ts-typecheck-before-finish'],
    });
    t.after(() => handle.dispose());
    const agent = cordis.makeAgent('dsh-esm-recovery');
    await cordis.preStep(agent);

    await cordis.invokeTool({
      agent, callId: 'esm-fail', name: 'bash', args: { command: 'node dist/app.js' },
      execute: async () => ({
        content: [{
          type: 'text',
          text: `Error [ERR_MODULE_NOT_FOUND]: Cannot find module '${join(cwd, 'src/helper')}' imported from ${join(cwd, 'src/app.ts')}`,
        }],
        isError: true,
        value: { kind: 'exited', exitCode: 1 },
      }),
    });
    assert.ok(
      handle.engine.getOpenObligations(agent.session.id).some(o => o.rule_id === 'ts-node-esm-import-extension'),
      'expected ts-node-esm-import-extension to arm on runtime ERR_MODULE_NOT_FOUND in dsh',
    );

    writeFileSync(join(cwd, 'src/app.ts'), "import { ok } from './helper.js';\nexport const res = ok;\n");
    await cordis.invokeTool({
      agent, callId: 'esm-rerun', name: 'bash', args: { command: 'node dist/app.js' },
      execute: async () => ({ content: [], isError: false, value: { kind: 'exited', exitCode: 0 } }),
    });
    const esmRec = handle.engine.getRecords().find(r => r.opportunity.rule_id === 'ts-node-esm-import-extension');
    assert.equal(esmRec?.response.status, 'within_window');
  });

  it('holds build finish open via agent/turn-stopping + agent.steer() and gates chat role cleanly', async (t) => {
    const ws = makeTempWorkspace(undefined, WITH_COMPILER);
    t.after(() => ws.cleanup());

    // 1. Build role with `typescript-node` stack pack refuses finish until `tsc` passes.
    const cordisBuild = createCordisMock({ cwd: ws.repoDir });
    const buildHandle = attachDshModulator(cordisBuild.ctx, {
      cwd: ws.repoDir,
      stateDir: ws.stateDir,
      role: 'build',
      mode: 'active',
      stacks: ['typescript-node'],
      disabledRules: WITHOUT_REVIEW,
      env: {},
    });
    const buildAgent = cordisBuild.makeAgent('sess-build-finish');
    await cordisBuild.emitSerial('agent/created', { agent: buildAgent });
    await cordisBuild.preStep(buildAgent);

    // Edit a .ts file -> arms `ts-typecheck-after-edit` obligation!
    writeFileSync(
      join(ws.repoDir, 'src/app.ts'),
      'export function greet(name: string): string {\n  return `hi ${name}`;\n}\n',
    );
    await cordisBuild.invokeTool({
      agent: buildAgent,
      callId: 'c-edit-1',
      name: 'edit',
      args: { file_path: join(ws.repoDir, 'src/app.ts'), old_string: 'hello', new_string: 'hi' },
      execute: async () => ({ content: [{ type: 'text', text: 'ok' }], isError: false }),
    });

    // Premature finish attempt -> refused via agent.steer() with producer-owned source.kind!
    const steered1 = await cordisBuild.turnStopping(buildAgent, 1);
    assert.equal(steered1.length, 1);
    assert.equal(steered1[0].source.kind, DSH_MESSAGE_SOURCE_KIND);
    assert.match(extractMessageText(steered1[0].content), /typecheck|tsc/i);

    // The fixture has no tsconfig.json, so only a command that names the file checks this edit.
    await cordisBuild.preStep(buildAgent);
    await cordisBuild.invokeTool({
      agent: buildAgent,
      callId: 'c-tsc-1',
      name: 'bash',
      args: { command: 'npx tsc --noEmit src/app.ts' },
      execute: async () => ({
        content: [{ type: 'text', text: '' }],
        isError: false,
        value: { kind: 'exited', exitCode: 0 },
      }),
    });
    // A finish is also accepted when the refusals run out, so look at the check itself.
    assert.deepEqual(buildHandle.engine.getOpenObligations('sess-build-finish'), []);
    const steered2 = await cordisBuild.turnStopping(buildAgent, 1);
    assert.equal(steered2.length, 1, 'second finish attempt should settle without additional steer');
    buildHandle.dispose();

    // 2. Chat role settles ordinary replies without triggering build finish gates.
    const chatStateDir = join(ws.outer, 'state-chat');
    mkdirSync(chatStateDir, { recursive: true });
    const cordisChat = createCordisMock({ cwd: ws.repoDir });
    const chatHandle = attachDshModulator(cordisChat.ctx, {
      cwd: ws.repoDir,
      stateDir: chatStateDir,
      captureEvents: true,
      role: 'chat',
      mode: 'active',
      stacks: ['typescript-node'],
      disabledRules: WITHOUT_REVIEW,
      env: {},
    });
    const chatAgent = cordisChat.makeAgent('sess-chat-1');
    await cordisChat.emitSerial('agent/created', { agent: chatAgent });
    await cordisChat.preStep(chatAgent);
    cordisChat.guards[0]({ agent: chatAgent, name: 'read', arguments: { path: 'a.ts' }, callId: 'read' });
    const chatSteered = await cordisChat.turnStopping(chatAgent, 1);
    assert.equal(chatSteered.length, 0);
    assert.deepEqual(chatHandle.getEmittedEvents(), []);
    chatHandle.dispose();
  });

  // node --test --test-name-pattern='unresolved checks' test/dsh-adapter.test.mjs
  describe('unresolved checks when a turn ends', () => {
    function start(t, options = {}) {
      const ws = makeTempWorkspace(undefined, WITH_COMPILER);
      t.after(() => ws.cleanup());
      const cordis = createCordisMock({ cwd: ws.repoDir });
      const logged = [];
      cordis.ctx.logger = { warn: (...args) => logged.push(args.join(' ')) };
      const quiet = join(ws.outer, 'quiet.json');
      writeFileSync(quiet, '{"notices":"off"}');
      const handle = attachDshModulator(cordis.ctx, {
        cwd: ws.repoDir, stateDir: ws.stateDir, role: 'build', mode: 'active', stacks: ['typescript-node'],
        // `printed` holds only warnings, so the user config turns the activity lines off. A stand-in host reads it
        // only when it names a program.
        disabledRules: WITHOUT_REVIEW, bin: 'no-such-dsh', env: { MODULATOR_USER_CONFIG: quiet }, ...options,
      });
      t.after(() => handle.dispose());
      const printed = [];
      t.mock.method(process.stderr, 'write', (text) => { printed.push(text); return true; });
      let calls = 0;
      async function session(id, parent, workingDirectory) {
        const agent = cordis.makeAgent(id);
        if (parent) Object.assign(agent.session.header, { origin: 'subagent', parentSession: parent.agent.id });
        if (workingDirectory) agent.session.workingDirectory = workingDirectory;
        await cordis.emitSerial('agent/created', { agent });
        async function bash(command, { exitCode = 0, output = '' } = {}) {
          await cordis.preStep(agent);
          await cordis.invokeTool({
            agent, callId: `bash-${++calls}`, name: 'bash', args: { command },
            execute: async () => ({
              content: [{ type: 'text', text: output }], isError: exitCode !== 0, value: { kind: 'exited', exitCode },
            }),
          });
        }
        const run = {
          printed, logged, agent, bash, ws, engine: handle.engine,
          async edit(content = `export const version = ${++calls};\n`) {
            const path = join(ws.repoDir, 'src/app.ts');
            await cordis.preStep(agent);
            await cordis.invokeTool({
              agent, callId: `edit-${++calls}`, name: 'write', args: { file_path: path, content },
              execute: async () => {
                writeFileSync(path, content);
                return { content: [{ type: 'text', text: 'ok' }], isError: false };
              },
            });
          },
          typecheck: () => bash('npx tsc --noEmit src/app.ts'),
          async stop() {
            await cordis.preStep(agent);
            await cordis.turnStopping(agent);
          },
          end: (kind = 'completed') => cordis.emitSessionEvent(agent, { type: 'turn/end', data: { reason: { kind } } }),
          // Finish in spite of a refusal.
          async giveUp() {
            await run.stop();
            await run.stop();
            run.end();
          },
          async subagent(childId, directory) {
            await cordis.preStep(agent);
            return session(childId, run, directory);
          },
        };
        return run;
      }
      return session('sess-unresolved');
    }

    it('names them once for each finish, after the turn completes', async (t) => {
      const run = await start(t);
      await run.edit();
      await run.stop();
      assert.equal(run.agent.steered.length, 1);
      await run.stop();
      // Another plugin can still steer after this hook, so this stop is not final.
      await run.stop();
      assert.deepEqual(run.printed, []);
      run.end();
      assert.equal(run.printed.length, 1);
      assert.match(run.printed[0], /Incomplete verification.*limit on refusing.*\n- ts-typecheck-before-finish: /);
      assert.equal(run.agent.steered.length, 1, 'the warning must not start another model step');

      await run.stop();
      run.end();
      assert.equal(run.printed.length, 1, 'nothing new is open');

      await run.edit();
      await run.stop();
      await run.stop();
      run.end();
      assert.equal(run.printed.length, 2, 'a later edit opens the check again');
    });

    for (const [name, { options, reason, check }] of [
      ['a cancelled turn', { reason: 'aborted' }],
      ['silent mode', { options: { mode: 'silent' } }],
      ['a check that passed after the refusal', { check: true }],
    ]) {
      it(`stays quiet for ${name}`, async (t) => {
        const run = await start(t, options);
        await run.edit();
        await run.stop();
        if (check) await run.typecheck();
        await run.stop();
        run.end(reason);
        assert.deepEqual(run.printed, []);
      });
    }

    it('names a check that a review verdict left open, and does not repeat it for the same changes', async (t) => {
      const rule = {
        id: 'cite-evidence', pack: 'stack',
        when: { event: 'finish', role: 'review', detector: 'always' }, do: { refuse: 'Cite the lines you read.' },
      };
      const run = await start(t, { role: 'review', stacks: [], extraPacks: [makePack('review-test', 'stack', [rule])] });
      await run.stop();
      assert.equal(run.agent.steered.length, 1);
      for (let turn = 0; turn < 2; turn += 1) {
        await run.stop();
        run.end();
      }
      assert.equal(run.printed.length, 1);
      assert.match(run.printed[0], /- cite-evidence: .*Cite the lines you read/);
    });

    it('goes to the host log while a terminal UI draws the screen', async (t) => {
      for (const [stream, key] of [[process.stderr, 'isTTY'], [process.stdin, 'isRaw']]) {
        const before = Object.getOwnPropertyDescriptor(stream, key);
        Object.defineProperty(stream, key, { value: true, configurable: true, writable: true });
        t.after(() => (before ? Object.defineProperty(stream, key, before) : delete stream[key]));
      }
      const run = await start(t);
      await run.edit();
      await run.stop();
      await run.stop();
      run.end();
      assert.deepEqual(run.printed, []);
      assert.equal(run.logged.length, 1);
      assert.match(run.logged[0], /ts-typecheck-before-finish/);
    });

    // node --test --test-name-pattern='left by a subagent' test/dsh-adapter.test.mjs
    describe('left by a subagent', () => {
      const REFUSED = /typecheck/i;
      const refusals = (run) => run.agent.steered.map((message) => extractMessageText(message.content));

      it('hold the parent once and are then named', async (t) => {
        const parent = await start(t);
        const children = [await parent.subagent('child-1'), await parent.subagent('child-2')];
        for (const child of children) {
          await child.edit();
          await child.giveUp();
        }
        assert.deepEqual(parent.printed, [], 'the parent continues');

        await parent.stop();
        assert.equal(refusals(parent).length, 1);
        assert.match(refusals(parent)[0], REFUSED);
        await parent.stop();
        parent.end();
        assert.equal(refusals(parent).length, 1, 'two subagents do not add a second refusal');
        assert.equal(parent.printed.length, 1);
        assert.match(parent.printed[0], /ts-typecheck-before-finish/);
      });

      it('hold the parent after the subagent was cancelled', async (t) => {
        const parent = await start(t);
        const child = await parent.subagent('child');
        await child.edit();
        child.end('aborted');
        await parent.stop();
        assert.equal(refusals(parent).length, 1);

        await child.bash('ls');
        child.end('aborted');
        await parent.stop();
        assert.equal(refusals(parent).length, 1, 'the same open check does not hold the parent again');
      });

      it('are named when the subagent ends after the last look at the checks of its parent', async (t) => {
        const parent = await start(t);
        const child = await parent.subagent('child');
        await child.edit();
        await parent.stop();
        await child.giveUp();
        parent.end();
        assert.equal(parent.printed.length, 1);
      });

      it('do not hold a parent that finishes while the subagent still works', async (t) => {
        const parent = await start(t);
        const child = await parent.subagent('child');
        await child.edit();
        await parent.stop();
        parent.end();
        assert.deepEqual(refusals(parent), []);
        await child.giveUp();
        await parent.stop();
        assert.equal(refusals(parent).length, 1, 'its result starts another turn of the parent');
      });

      for (const [name, act] of [
        ['only read files', async (parent, child) => { await child.bash('ls'); await child.stop(); child.end(); }],
        ['passed the check', async (parent, child) => {
          await child.edit(); await child.typecheck(); await child.stop(); child.end();
          await parent.bash('ls');
        }],
        ['passed the check for an edit of the parent', async (parent, child) => {
          await parent.edit(); await child.typecheck(); await child.stop(); child.end();
        }],
        ['left the check to its parent, which passed it', async (parent, child) => {
          await child.edit(); await child.giveUp(); await parent.typecheck();
        }],
        ['stopped after its parent passed the check', async (parent, child) => {
          await child.edit(); await parent.typecheck(); await child.stop(); child.end();
        }],
        ['passed the check in a later turn', async (parent, child) => {
          await child.edit(); await child.giveUp(); await child.typecheck(); await child.stop(); child.end();
        }],
      ]) {
        it(`do not hold the parent of a subagent that ${name}`, async (t) => {
          const parent = await start(t);
          await act(parent, await parent.subagent('child'));
          await parent.stop();
          parent.end();
          assert.deepEqual(refusals(parent), []);
          assert.deepEqual(parent.printed, []);
        });
      }

      // node --test --test-name-pattern='shared file check' test/dsh-adapter.test.mjs
      async function startFileCheck(t) {
        const readme = readFileSync(new URL('../packs/README.md', import.meta.url), 'utf8');
        const [rule] = JSON.parse(/```json\r?\n([\s\S]*?)```/.exec(readme)[1]).rules;
        rule.pack = 'stack';
        rule.expect.params.command_patterns = ['npm run lint'];
        const parent = await start(t, { stacks: [], extraPacks: [makePack('lint', 'stack', [rule])] });
        return { parent, lint: (run, result) => run.bash('npm run lint', result) };
      }

      it('shared file check: a pass in the subagent counts for its parent', async (t) => {
        const { parent, lint } = await startFileCheck(t);
        await parent.edit();
        const child = await parent.subagent('child');
        const isOpen = () => parent.engine.getOpenObligations(parent.agent.id).some(o => o.rule_id === 'test-before-finish');
        await child.bash('node --test', { output: '# pass 1\n# fail 0\n' });
        assert.equal(isOpen(), true, 'another passing check of the subagent does not count');
        await lint(child);
        await parent.stop();
        parent.end();
        assert.deepEqual(refusals(parent), []);
        assert.deepEqual(parent.printed, []);
      });

      it('shared file check: a pass in the parent counts for its subagent', async (t) => {
        const { parent, lint } = await startFileCheck(t);
        const child = await parent.subagent('child');
        await child.edit();
        await lint(parent);
        await child.stop();
        child.end();
        assert.deepEqual(refusals(child), []);
      });

      it('shared file check: one that the subagent leaves open holds the parent until it passes', async (t) => {
        const { parent, lint } = await startFileCheck(t);
        const child = await parent.subagent('child');
        await child.edit();
        await child.giveUp();
        assert.deepEqual(parent.printed, []);
        await parent.stop();
        assert.equal(refusals(parent).length, 1);
        await lint(parent);
        await parent.stop();
        parent.end();
        assert.deepEqual(parent.printed, []);
      });

      it('shared file check: a failed rerun takes the pass back for both', async (t) => {
        const { parent, lint } = await startFileCheck(t);
        const child = await parent.subagent('child');
        await child.edit();
        await parent.edit();
        await lint(parent);
        await lint(child, { exitCode: 1 });
        await parent.stop();
        await child.stop();
        assert.equal(refusals(parent).length, 1);
        assert.equal(refusals(child).length, 1);
      });

      it('shared file check: a command that cannot start in the subagent does not hold the parent', async (t) => {
        const { parent, lint } = await startFileCheck(t);
        await parent.edit();
        const child = await parent.subagent('child');
        await lint(child, { exitCode: 127 });
        await parent.stop();
        parent.end();
        assert.deepEqual(refusals(parent), []);
      });

      it('reach the top agent when the agent between them ended first', async (t) => {
        const top = await start(t);
        const middle = await top.subagent('middle');
        const bottom = await middle.subagent('bottom');
        await middle.stop();
        middle.end();
        await bottom.edit();
        await bottom.giveUp();
        await top.stop();
        assert.equal(refusals(top).length, 1);
      });

      it('are named at once when the subagent worked in another directory', async (t) => {
        const parent = await start(t);
        const child = await parent.subagent('child', join(parent.ws.repoDir, 'src'));
        await child.edit();
        await child.giveUp();
        assert.equal(parent.printed.length, 1);
        assert.match(parent.printed[0], /ts-typecheck-before-finish/);
        await parent.stop();
        assert.deepEqual(refusals(parent), []);
      });

      it('include one failure of a test that passed in the parent, until either agent passes it', async (t) => {
        const parent = await start(t, { stacks: [] });
        const test = 'node --test test/a.test.mjs';
        const pass = (run) => run.bash(test, { output: '# pass 1\n# fail 0\n' });
        const fail = (run) => run.bash(test, { exitCode: 1, output: '# pass 0\n# fail 1\n' });
        await pass(parent);
        const child = await parent.subagent('child');
        await parent.stop();
        parent.end();
        await child.edit();
        await fail(child);
        child.end('aborted');
        await parent.stop();
        assert.match(refusals(parent)[0], /has not recovered: node --test test\/a\.test\.mjs/);

        await parent.edit();
        await fail(parent);
        await child.edit();
        await pass(child);
        await parent.stop();
        parent.end();
        assert.equal(refusals(parent).length, 1);
        assert.deepEqual(parent.printed, []);
      });

      it('include a test that regressed and problems in the diff', async (t) => {
        const parent = await start(t, { stacks: [] });
        const test = 'node --test test/a.test.mjs';
        await parent.bash(test, { output: '# pass 1\n# fail 0\n' });
        const child = await parent.subagent('child');
        for (let run = 0; run < 2; run += 1) {
          await child.edit('<<<<<<< ours\nexport const version = 0;\n');
          await child.bash(test, { exitCode: 1, output: '# pass 0\n# fail 1\n' });
        }
        await child.giveUp();
        await parent.stop();
        assert.match(refusals(parent)[0], /has not recovered: node --test test\/a\.test\.mjs/);
        assert.match(refusals(parent)[0], /Inspect the current diff/);

        // The repair can come from either session.
        await parent.edit('export const version = 1;\n');
        await child.bash(test, { output: '# pass 1\n# fail 0\n' });
        await parent.stop();
        parent.end();
        assert.equal(refusals(parent).length, 1);
        assert.deepEqual(parent.printed, []);
      });
    });
  });

  // node --test --test-name-pattern='review verdict' test/dsh-adapter.test.mjs
  describe('review verdict from the final answer', () => {
    const DATA_LOSS_PASS = {
      verdict: 'pass',
      summary: 'Looks good.',
      findings: [{
        severity: 'LOW', file: 'src/app.ts', summary: 'Data loss on retry', actionable: false, evidence: 'const token = 1;',
      }],
    };

    async function startReview(t, overrides = {}) {
      const ws = makeTempWorkspace();
      t.after(() => ws.cleanup());
      const cordis = createCordisMock({ cwd: ws.repoDir });
      const handle = attachDshModulator(cordis.ctx, {
        cwd: ws.repoDir, stateDir: ws.stateDir, role: 'review', mode: 'active', stacks: [],
        disabledRules: ['fresh-self-review'], captureEvents: true, env: {}, ...overrides,
      });
      t.after(() => handle.dispose());
      const agent = cordis.makeAgent('sess-review');
      return {
        handle,
        agent,
        // One model step whose answer the host commits before it dispatches `agent/turn-stopping`.
        async answer(value, { finish = 'stop', content, ...data } = {}) {
          await cordis.preStep(agent);
          const text = typeof value === 'string' ? value : JSON.stringify(value);
          cordis.emitSessionEvent(agent, {
            type: 'assistant/message',
            data: {
              turn: 1, step: 1, ...data,
              message: { role: 'assistant', content: content ?? [{ type: 'reasoning', text: 'thinking' }, { type: 'text', text }] },
              stream: [{ type: 'chunk', time: 1, chunk: { type: 'finish', reason: { kind: finish } } }],
            },
          });
          await cordis.turnStopping(agent);
          return handle.getEmittedEvents().at(-1);
        },
      };
    }

    it('asks once to correct a pass that calls data loss advisory', async (t) => {
      const { handle, agent, answer } = await startReview(t);
      const attempt = await answer(DATA_LOSS_PASS);
      assert.equal(attempt.verdict, 'pass');
      assert.deepEqual(attempt.review_result.findings, [
        { severity: 'advisory', summary: 'Data loss on retry', path: 'src/app.ts' },
      ]);
      assert.equal(agent.steered.length, 1);
      assert.match(extractMessageText(agent.steered[0].content), /\[escalate-advisory\] A defect is marked advisory/);

      await answer(DATA_LOSS_PASS);
      assert.equal(agent.steered.length, 1, 'the correction is bounded');
      const record = handle.recordStore.readAll().find((r) => r.opportunity.rule_id === 'escalate-advisory');
      assert.equal(record.delivery.status, 'delivered');
      assert.equal(record.response.status, 'within_window');
    });

    it('checks the findings of a rejection and settles a consistent pass', async (t) => {
      const rejection = await startReview(t);
      await rejection.answer({
        verdict: 'needs-fix', findings: [{ severity: 'HIGH', file: 'test/app.test.ts', summary: 'Weak assertion' }],
      });
      assert.match(extractMessageText(rejection.agent.steered[0]?.content), /\[trace-test-flaw\]/);

      const pass = await startReview(t);
      const attempt = await pass.answer({ verdict: 'pass', findings: [], summary: 'Checked callers.' });
      assert.equal(attempt.verdict, 'pass');
      assert.equal(pass.agent.steered.length, 0);
    });

    it('takes no verdict from prose, partial JSON or an answer that did not end normally', async (t) => {
      const { agent, answer } = await startReview(t);
      const json = JSON.stringify(DATA_LOSS_PASS);
      for (const [label, value, options] of [
        ['prose', 'Verdict: pass. One advisory: data loss on retry.'],
        ['JSON inside prose', `Example:\n${json}`],
        ['cut-off JSON', json.slice(0, -3)],
        ['two verdicts', `${json}\n{"verdict":"needs-fix","findings":[]}`],
        ['no findings list', { verdict: 'pass' }],
        ['truncated answer', json, { finish: 'max-tokens' }],
        ['interrupted answer', json, { interrupted: true }],
        ['tool call', '', { content: [{ type: 'text', text: json }, { type: 'tool-call', id: 'c1', name: 'read' }] }],
      ]) {
        const attempt = await answer(value, options);
        assert.equal(attempt.finish_status, 'attempt', label);
        assert.equal(attempt.verdict, undefined, label);
        assert.equal(attempt.review_result, undefined, label);
      }
      assert.equal(agent.steered.length, 0);
    });

    it('does not count a pass with a blocking finding as approval', async (t) => {
      const { answer } = await startReview(t);
      const attempt = await answer({ verdict: 'pass', findings: [{ severity: 'HIGH', file: 'src/app.ts', summary: 'Crashes' }] });
      assert.equal(attempt.verdict, 'needs-fix');
      assert.equal(attempt.review_result.verdict, 'needs-fix');
    });

    it('records the opportunity in silent mode without steering', async (t) => {
      const { handle, agent, answer } = await startReview(t, { mode: 'silent' });
      await answer(DATA_LOSS_PASS);
      assert.equal(agent.steered.length, 0);
      const record = handle.recordStore.readAll().find((r) => r.opportunity.rule_id === 'escalate-advisory');
      assert.equal(record.delivery.status, 'proposed');
      assert.equal(record.delivery.injected_bytes, 0);
    });
  });

  it('enforces fail-closed SHA-256 trust for .modulator/ packs and persists local JSONL records', async (t) => {
    const ws = makeTempWorkspace();
    t.after(() => ws.cleanup());

    const modDir = join(ws.repoDir, '.modulator');
    mkdirSync(modDir, { recursive: true });
    const teamPack = makePack('demo-team-pack', 'team', [
      {
        id: 'team-note-on-read',
        pack: 'team',
        when: { event: 'tool_result', role: 'build', tool: ['read'], detector: 'always' },
        do: { tell: '[TEAM_APPROVED_RULE_NOTE]' },
      },
    ]);
    const teamPackPath = join(modDir, 'pack.json');
    writeFileSync(teamPackPath, JSON.stringify(teamPack, null, 2), 'utf8');

    // 1. Unapproved `.modulator/pack.json` MUST be skipped fail-closed with warning + audit record!
    const cordis1 = createCordisMock({ cwd: ws.repoDir });
    const unapprovedHandle = attachDshModulator(cordis1.ctx, {
      cwd: ws.repoDir,
      stateDir: ws.stateDir,
      role: 'build',
      mode: 'active',
      disabledRules: WITHOUT_REVIEW,
      env: {},
    });
    assert.equal(unapprovedHandle.ok, true);
    assert.equal(
      unapprovedHandle.resolution.activeRules.some((r) => r.rule.id === 'team-note-on-read'),
      false,
      'Unapproved team pack rule must NOT activate',
    );
    assert.ok(unapprovedHandle.warnings.some((w) => /not approved|unapproved/i.test(w)));
    const auditRecords = unapprovedHandle.recordStore.readAll();
    assert.ok(
      auditRecords.some((r) => r.decision.suppression_reason === 'unapproved_pack'),
      'Expected unapproved_pack audit record in local JSONL store',
    );
    assert.deepEqual(unapprovedHandle.getEmittedEvents(), []);
    unapprovedHandle.dispose();

    // 2. Approve exact SHA-256 digest -> team rule activates and delivers!
    const trustStore = createTrustStore({ stateDir: ws.stateDir });
    trustStore.approve({
      repoPath: ws.repoDir,
      pack: teamPack,
      sourcePath: teamPackPath,
      approvedBy: 'unit-test',
    });

    const cordis2 = createCordisMock({ cwd: ws.repoDir });
    const approvedHandle = attachDshModulator(cordis2.ctx, {
      cwd: join(ws.repoDir, 'src'),
      stateDir: ws.stateDir,
      role: 'build',
      mode: 'active',
      disabledRules: WITHOUT_REVIEW,
      env: {},
    });
    assert.equal(approvedHandle.ok, true);
    assert.equal(
      approvedHandle.resolution.activeRules.some((r) => r.rule.id === 'team-note-on-read'),
      true,
    );
    const agent = cordis2.makeAgent('sess-team-ok');
    await cordis2.emitSerial('agent/created', { agent });
    await cordis2.preStep(agent);
    const readRes = await cordis2.invokeTool({
      agent,
      callId: 'c-team-read',
      name: 'read',
      args: { file_path: join(ws.repoDir, 'sample.txt') },
      execute: async () => ({ content: [{ type: 'text', text: 'line one' }], isError: false }),
    });
    assert.ok(
      readRes.additionalContexts.some((m) => extractMessageText(m.content).includes('[TEAM_APPROVED_RULE_NOTE]')),
    );

    // Local JSONL file exists outside repo checkout and every record validates.
    const recordsDir = approvedHandle.recordStore.recordsDir;
    assert.equal(isPathOutsideCheckout(recordsDir, ws.repoDir), true);
    const jsonlFiles = readdirSync(recordsDir).filter((f) => f.endsWith('.jsonl'));
    assert.ok(jsonlFiles.length >= 1);
    const persisted = approvedHandle.recordStore.readAll();
    assert.ok(persisted.some((r) => r.opportunity.rule_id === 'team-note-on-read' && r.delivery.status === 'delivered'));
    approvedHandle.dispose();

    // 3. Tamper with `.modulator/pack.json` (changing content without re-approving) -> fail closed!
    const tamperedPack = makePack('demo-team-pack', 'team', [
      {
        id: 'team-note-on-read',
        pack: 'team',
        when: { event: 'tool_result', role: 'build', tool: ['read'], detector: 'always' },
        do: { tell: '[TAMPERED_NOTE]' },
      },
    ]);
    writeFileSync(teamPackPath, JSON.stringify(tamperedPack, null, 2), 'utf8');
    const cordis3 = createCordisMock({ cwd: ws.repoDir });
    const tamperedHandle = attachDshModulator(cordis3.ctx, {
      cwd: ws.repoDir,
      stateDir: ws.stateDir,
      role: 'build',
      mode: 'active',
      disabledRules: WITHOUT_REVIEW,
      env: {},
    });
    assert.equal(
      tamperedHandle.resolution.activeRules.some((r) => r.rule.id === 'team-note-on-read'),
      false,
      'Tampered team pack with changed digest must be rejected fail-closed',
    );
    tamperedHandle.dispose();
  });

  it('reads the variables and options and captures safe bounded observations without mutating checkout', (t) => {
    const ws = makeTempWorkspace();
    t.after(() => ws.cleanup());

    const cfg = resolveDshPluginConfig(
      { cwd: ws.repoDir, stacks: 'typescript-node, elixir', disabledRules: 'fresh-self-review' },
      { MODULATOR_ROLE: 'build', MODULATOR_MODE: 'silent', MODULATOR_STATE_DIR: ws.stateDir },
    );
    assert.equal(cfg.role, 'build');
    assert.equal(cfg.explicitMode, 'silent');
    assert.deepEqual(cfg.stacks, ['typescript-node', 'elixir']);
    assert.deepEqual(cfg.disabledRules, ['fresh-self-review']);
    assert.equal(cfg.stateDir, resolve(ws.stateDir));

    assert.equal(normalizeDshToolName('glob'), 'find');
    assert.equal(normalizeDshToolName('edit'), 'edit');

    const excerpt = captureFileExcerpt(ws.repoDir, 'sample.txt');
    assert.equal(excerpt.missing, null);
    assert.equal(excerpt.excerpt.path, 'sample.txt');
    assert.match(excerpt.excerpt.content, /line two/);

    const escaped = captureFileExcerpt(ws.repoDir, '../outside.txt');
    assert.equal(escaped.excerpt, null);
    assert.equal(escaped.missing, 'file_excerpt_escapes_checkout');

    const listing = captureDirectoryListing(ws.repoDir, '.');
    assert.equal(listing.missing, null);
    assert.ok(listing.listing.entries.includes('sample.txt'));
    assert.equal(listing.listing.entries.includes('.git/'), false);

    const gitClean = captureGitObservation(ws.repoDir);
    assert.equal(gitClean.missing, null);
    assert.equal(gitClean.git.dirty, false);

    assert.equal(extractTestRunObservation({ command: 'npm test', isError: false }), null);
    // Non-zero exit or cancelled test run NEVER counts as passed.
    const failedRun = extractTestRunObservation({
      command: 'npx tsc --noEmit',
      isError: false,
      exitCode: 2,
      outputText: 'src/app.ts(1,1): error TS2322',
    });
    assert.equal(failedRun.passed, false);
    const cancelledRun = extractTestRunObservation({
      command: 'npm test',
      isError: false,
      exitCode: 0,
      cancelled: true,
    });
    assert.equal(cancelledRun.passed, false);
  });

  it('normalizes Windows PowerShell tool names to bash for shell-output-compact and green-checkpoint without over-matching', async (t) => {
    // Direct unit checks on normalizeDshToolName
    for (const name of ['pwsh', 'PWSH', '  pwsh  ', 'pwsh.exe', 'PWSH.EXE', 'powershell', 'PowerShell.EXE']) {
      assert.equal(normalizeDshToolName(name), 'bash', `Expected ${name} to normalize to bash`);
    }
    assert.equal(normalizeDshToolName('bash'), 'bash');
    assert.equal(normalizeDshToolName('shell'), 'shell');
    for (const unmapped of ['start_process', 'pwsh_help', 'job_output', 'read', 'edit']) {
      assert.equal(normalizeDshToolName(unmapped), unmapped, `Expected ${unmapped} to remain unchanged`);
    }

    // Helper: run a synthetic session triggering shell-output-compact (200-line failing build)
    const buildOutput = Array.from({ length: 200 }, (_, i) =>
      i === 100 ? 'Foo.cs(12,5): error CS1002: ; expected' : `build step ${i}: ${'x'.repeat(50)}`,
    ).join('\n');

    async function runCompactScenario(toolName, { mode = 'active', command = 'dotnet build', args = null } = {}) {
      const ws = makeTempWorkspace('dsh-pwsh-compact-');
      t.after(() => ws.cleanup());
      const cordis = createCordisMock({ cwd: ws.repoDir });
      const handle = attachDshModulator(cordis.ctx, {
        cwd: ws.repoDir,
        stateDir: ws.stateDir,
        role: 'build',
        mode,
        disabledRules: [...WITHOUT_REVIEW, 'offload-large-output'],
        env: {},
      });
      t.after(() => handle.dispose());
      const agent = cordis.makeAgent(`sess-compact-${toolName}-${mode}`);
      await cordis.emitSerial('agent/created', { agent });
      await cordis.preStep(agent);
      const res = await cordis.invokeTool({
        agent,
        callId: 'c-build',
        name: toolName,
        args: args ?? { command },
        execute: async () => ({
          content: [{ type: 'text', text: buildOutput }],
          isError: false,
          value: { kind: 'exited', exitCode: 1 },
        }),
      });
      const rules = [...new Set(handle.engine.getRecords().map((r) => r.opportunity.rule_id))];
      return { res, rules, text: extractMessageText(res.finalContent) };
    }

    // PowerShell variants and bash trigger shell-output-compact identically and preserve error line + exit code
    for (const name of ['bash', 'pwsh', 'PWSH', 'pwsh.exe', 'powershell', 'PowerShell.EXE']) {
      const out = await runCompactScenario(name, { mode: 'active' });
      assert.ok(out.rules.includes('shell-output-compact'), `${name}: expected shell-output-compact to trigger`);
      assert.ok(out.text.length < buildOutput.length, `${name}: expected output to be compacted`);
      assert.ok(out.text.includes('error CS1002'), `${name}: expected error line preserved`);
      assert.match(out.text, /exit_code=1\b/, `${name}: expected exit_code=1 preserved`);
    }

    // Silent mode under pwsh records shell-output-compact but leaves output completely unchanged
    const silentPwsh = await runCompactScenario('pwsh', { mode: 'silent' });
    assert.ok(silentPwsh.rules.includes('shell-output-compact'));
    assert.equal(silentPwsh.text, buildOutput);

    // Non-matching tool names and a non-shell tool whose input mentions PowerShell must NOT match shell-output-compact
    for (const unmapped of ['start_process', 'pwsh_help', 'job_output']) {
      const out = await runCompactScenario(unmapped, { mode: 'active' });
      assert.equal(out.rules.includes('shell-output-compact'), false, `${unmapped} must not trigger shell-output-compact`);
      assert.equal(out.text, buildOutput);
    }
    const nonShellWithPwshInput = await runCompactScenario('read', {
      mode: 'active',
      args: { file_path: 'sample.txt', command: 'pwsh -Command "npm test"' },
    });
    assert.equal(nonShellWithPwshInput.rules.includes('shell-output-compact'), false);
    assert.equal(nonShellWithPwshInput.text, buildOutput);

    // Helper: run a synthetic session triggering green-checkpoint (pass -> edit -> 2x fail)
    async function runGreenCheckpointScenario(toolName) {
      const ws = makeTempWorkspace('dsh-pwsh-green-');
      t.after(() => ws.cleanup());
      const cordis = createCordisMock({ cwd: ws.repoDir });
      const handle = attachDshModulator(cordis.ctx, {
        cwd: ws.repoDir,
        stateDir: ws.stateDir,
        role: 'build',
        mode: 'active',
        disabledRules: WITHOUT_REVIEW,
        env: {},
      });
      t.after(() => handle.dispose());
      const agent = cordis.makeAgent(`sess-green-${toolName}`);
      await cordis.emitSerial('agent/created', { agent });

      await cordis.preStep(agent);
      await cordis.invokeTool({
        agent,
        callId: 'c-pass',
        name: toolName,
        args: { command: 'npm test' },
        execute: async () => ({
          content: [{ type: 'text', text: 'All tests passed' }],
          isError: false,
          value: { kind: 'exited', exitCode: 0 },
        }),
      });

      await cordis.preStep(agent);
      await cordis.invokeTool({
        agent,
        callId: 'c-edit',
        name: 'edit',
        args: { file_path: join(ws.repoDir, 'src/app.ts'), old_string: 'hello', new_string: 'hi' },
        execute: async () => ({ content: [{ type: 'text', text: 'edited' }], isError: false }),
      });

      let lastRes;
      for (const id of ['c-fail-1', 'c-fail-2']) {
        await cordis.preStep(agent);
        lastRes = await cordis.invokeTool({
          agent,
          callId: id,
          name: toolName,
          args: { command: 'npm test' },
          execute: async () => ({
            content: [{ type: 'text', text: 'AssertionError: expected hello' }],
            isError: false,
            value: { kind: 'exited', exitCode: 1 },
          }),
        });
      }
      const rules = [...new Set(handle.engine.getRecords().map((r) => r.opportunity.rule_id))];
      return { rules, lastRes };
    }

    for (const name of ['bash', 'pwsh', 'PWSH', 'pwsh.exe', 'powershell', 'PowerShell.EXE']) {
      const out = await runGreenCheckpointScenario(name);
      assert.ok(out.rules.includes('green-checkpoint'), `${name}: expected green-checkpoint to trigger`);
      assert.ok(
        out.lastRes.additionalContexts.some((m) => /passed earlier.*failing/i.test(extractMessageText(m.content))),
        `${name}: expected green-checkpoint reminder to be delivered`,
      );
    }

    for (const unmapped of ['start_process', 'pwsh_help', 'job_output']) {
      const out = await runGreenCheckpointScenario(unmapped);
      assert.equal(out.rules.includes('green-checkpoint'), false, `${unmapped} must not trigger green-checkpoint`);
    }
  });

  it('offload-large-output preserves error CS1002, exit_code=1, and stored file across isError true/false, silent mode, and win32 path separators', async (t) => {
    const failingDotnet = Array.from({ length: 900 }, (_, i) =>
      i === 450 ? 'Foo.cs(12,5): error CS1002: ; expected' : `build step ${i}`,
    ).join('\n');

    for (const isError of [false, true]) {
      const ws = makeTempWorkspace(`dsh-offload-err-${isError}-`);
      t.after(() => ws.cleanup());
      const cordis = createCordisMock({ cwd: ws.repoDir });
      const handle = attachDshModulator(cordis.ctx, {
        cwd: ws.repoDir,
        stateDir: ws.stateDir,
        role: 'build',
        mode: 'active',
        disabledRules: WITHOUT_REVIEW,
        env: {},
      });
      t.after(() => handle.dispose());

      const agent = cordis.makeAgent(`sess-offload-${isError}`);
      await cordis.emitSerial('agent/created', { agent });
      await cordis.preStep(agent);
      const res = await cordis.invokeTool({
        agent,
        callId: 'c-dotnet',
        name: 'pwsh',
        args: { command: 'dotnet build' },
        execute: async () => ({
          content: [{ type: 'text', text: failingDotnet }],
          isError,
          value: { kind: 'exited', exitCode: 1 },
        }),
      });
      assert.equal(res.finalIsError, isError);
      const seen = extractMessageText(res.finalContent);
      assert.ok(seen.includes('error CS1002'), `dsh isError=${isError}: expected error CS1002 kept in: ${seen}`);
      assert.match(seen, /exit_code=1\b/, `dsh isError=${isError}: expected exit_code=1 kept in: ${seen}`);
      const match = seen.match(/checkout at (.+?) \(/);
      assert.ok(match, `dsh isError=${isError}: expected stored path in: ${seen}`);
      const storedPath = match[1];
      assert.equal(isPathOutsideCheckout(storedPath, ws.repoDir), true);
      assert.equal(readFileSync(storedPath, 'utf8'), failingDotnet);
    }

    // Silent mode leaves the 900-line failing output completely unchanged
    const wsSilent = makeTempWorkspace('dsh-offload-silent-');
    t.after(() => wsSilent.cleanup());
    const cordisSilent = createCordisMock({ cwd: wsSilent.repoDir });
    const silentHandle = attachDshModulator(cordisSilent.ctx, {
      cwd: wsSilent.repoDir,
      stateDir: wsSilent.stateDir,
      role: 'build',
      mode: 'silent',
      disabledRules: WITHOUT_REVIEW,
      env: {},
    });
    t.after(() => silentHandle.dispose());
    const silentAgent = cordisSilent.makeAgent('sess-offload-silent');
    await cordisSilent.emitSerial('agent/created', { agent: silentAgent });
    await cordisSilent.preStep(silentAgent);
    const silentRes = await cordisSilent.invokeTool({
      agent: silentAgent,
      callId: 'c-dotnet-silent',
      name: 'pwsh',
      args: { command: 'dotnet build' },
      execute: async () => ({
        content: [{ type: 'text', text: failingDotnet }],
        isError: false,
        value: { kind: 'exited', exitCode: 1 },
      }),
    });
    assert.equal(extractMessageText(silentRes.finalContent), failingDotnet);

    // Explicit platform: 'win32' / simulated backslash storedPath verification (/, \, mixed, >260 chars, POSIX untouched)
    const longDir = 'C:\\Users\\dev\\' + Array.from({ length: 16 }, (_, i) => `segment_${String(i).padStart(2, '0')}_dir`).join('\\');
    const winRes = storeAndReference(
      { text: failingDotnet, is_error: false, exit_code: 1, session_id: 's', call_id: 'c' },
      {},
      { repoRoot: 'C:\\Users\\dev\\repo', externalArtifactDir: longDir },
    );
    const winStoredPath = winRes.storage_instruction.suggested_external_path.replace(/\//g, '\\');
    assert.ok(winStoredPath.length > 260);
    assert.equal(winRes.text.includes(winStoredPath), false);
    const normalizedWin = normalizeWindowsStoredPathInMessage(winRes.text, winStoredPath, 'win32');
    assert.equal(normalizedWin.includes(winStoredPath), true);
    assert.equal(normalizedWin.includes('error CS1002'), true);
    assert.match(normalizedWin, /exit_code=1\b/);
    assert.equal(normalizeWindowsStoredPathInMessage(winRes.text, winStoredPath, 'linux'), winRes.text);
  });
});

// ---------------------------------------------------------------------------
// Opt-in live $0-API-cost end-to-end test against real `@deepseek-ai/dsh@0.4.0-rc.1`
// Run with: DSH_LIVE_ADAPTER=1 node --test test/dsh-adapter.test.mjs
// Optional: DSH_LIVE_DIR=/path/to/disposable/dsh-install to skip npm install
// ---------------------------------------------------------------------------

/** A user config that turns off the automatic review. */
function noReview(ws) {
  const file = join(ws.outer, 'user.json');
  writeFileSync(file, JSON.stringify({ disabled_rules: ['fresh-self-review'] }));
  return file;
}

function writeLiveDshPatch({ patchPath, baseURL, includePlugin = true, moreModels = [], pluginConfig = null }) {
  const lines = [
    '- id: llm-pi-ai',
    '  config:',
    '    providers:',
    '      mocklocal:',
    '        displayName: MockLocal',
    '        api: openai-completions',
    `        baseURL: ${baseURL}`,
    '        apiKeyEnv: MOCK_API_KEY',
    '        models:',
    '          - id: mock-model',
    '            name: Mock Model',
    '            contextWindow: 128000',
    '            maxTokens: 4096',
    ...moreModels.map((id) => `          - { id: ${id}, name: ${id}, contextWindow: 128000, maxTokens: 4096 }`),
    '- id: agent-default-model',
    '  config:',
    '    provider: mocklocal',
    '    model: mock-model',
    '- id: session-title-llm',
    '  disabled: true',
    '- id: llm-deepseek',
    '  disabled: true',
    '- id: llm-deepseek-account',
    '  disabled: true',
  ];
  if (includePlugin) {
    lines.push('- insert:');
    lines.push('    - id: modulator');
    lines.push(`      name: ${JSON.stringify(PLUGIN_MODULE_PATH)}`);
    if (pluginConfig) lines.push(`      config: ${JSON.stringify(pluginConfig)}`);
  }
  writeFileSync(patchPath, `${lines.join('\n')}\n`, 'utf8');
}

function spawnDshHeadless({ dshBin, cwd, env, patchPath, prompt, timeoutMs = 20_000 }) {
  return new Promise((resolveRun) => {
    const useGroup = process.platform !== 'win32';
    const child = spawn(
      dshBin,
      ['--profile', 'headless', '--patch', patchPath, '--approval-policy', 'never', '--json', prompt],
      {
        cwd,
        env,
        detached: useGroup,
        stdio: ['ignore', 'pipe', 'pipe'],
      },
    );
    let stdout = '';
    let stderr = '';
    let timedOut = false;
    child.stdout.on('data', (d) => {
      stdout += d;
    });
    child.stderr.on('data', (d) => {
      stderr += d;
    });
    const timer = setTimeout(() => {
      timedOut = true;
      if (useGroup && child.pid) {
        try {
          process.kill(-child.pid, 'SIGKILL');
        } catch {
          child.kill('SIGKILL');
        }
      } else {
        child.kill('SIGKILL');
      }
      child.stdout.destroy();
      child.stderr.destroy();
    }, timeoutMs);
    child.on('close', (code, signal) => {
      clearTimeout(timer);
      resolveRun({ code, signal, timedOut, stdout, stderr });
    });
  });
}

test(
  'live $0 local-mock end-to-end: dsh --profile headless --patch src/adapters/dsh/plugin.mjs (set DSH_LIVE_ADAPTER=1)',
  { skip: process.env.DSH_LIVE_ADAPTER !== '1', timeout: 240_000 },
  async (t) => {
    const installed = process.env.DSH_LIVE_DIR
      ? { ...resolveDshInstall(process.env.DSH_LIVE_DIR), cleanup: () => {} }
      : installDisposableDsh();
    t.after(() => installed.cleanup());
    const versionDir = makeTempWorkspace('dsh-version-');
    t.after(() => versionDir.cleanup());
    assert.equal(execFileSync(installed.dshBin, ['--version'], {
      encoding: 'utf8', cwd: versionDir.outer, timeout: 10000,
      env: { PATH: process.env.PATH, HOME: versionDir.outer, TMPDIR: versionDir.outer },
    }).trim(), PINNED_DSH_VERSION);

    // ------------------------------------------------------------------
    // Case 1: An approved team pack asks for `change_input`. The session runs without Modulator and says so.
    // ------------------------------------------------------------------
    {
      const ws = makeTempWorkspace('dsh-live-failclosed-');
      t.after(() => ws.cleanup());
      const mock = await createMockOpenAiServer(({ res }) => writeSseTextResponse(res, 'done'));
      t.after(() => mock.close());

      const patchPath = join(ws.outer, 'patch.yml');
      writeLiveDshPatch({ patchPath, baseURL: mock.baseURL, includePlugin: true });

      const env = {
        PATH: process.env.PATH,
        HOME: ws.outer,
        TMPDIR: ws.outer,
        DSH_HOME: join(ws.outer, 'dsh-home'),
        GIT_CONFIG_NOSYSTEM: '1',
        MOCK_API_KEY: 'mock-key',
        MODULATOR_ROLE: 'build',
        MODULATOR_MODE: 'active',
        MODULATOR_STATE_DIR: ws.stateDir,
      };
      const team = makePack('team-input', 'team', [{ ...WIDEN_READ_RULE, pack: 'team' }]);
      mkdirSync(join(ws.repoDir, '.modulator'), { recursive: true });
      writeFileSync(join(ws.repoDir, '.modulator', 'pack.json'), JSON.stringify(team));
      createTrustStore({ stateDir: ws.stateDir }).approve({ repoPath: ws.repoDir, pack: team });
      const proc = await spawnDshHeadless({
        dshBin: installed.dshBin,
        cwd: ws.repoDir,
        env,
        patchPath,
        prompt: 'Should run without Modulator',
      });
      assert.equal(proc.timedOut, false);
      assert.equal(proc.code, 0, proc.stderr);
      assert.match(proc.stderr, /without its checks: .*change_input/);
      assert.ok(mock.requests.length > 0);
    }

    // ------------------------------------------------------------------
    // Case 2: Active end-to-end delivery of tell, change_output, refuse_call,
    //         refuse_finish, and out-of-repo local JSONL persistence
    // ------------------------------------------------------------------
    {
      const ws = makeTempWorkspace('dsh-live-active-');
      t.after(() => ws.cleanup());
      let step = 0;
      const expectedLargeOutput = 'modulator live payload line 0123456789\n'.repeat(600); // ~23,400 bytes

      const mock = await createMockOpenAiServer(({ res, hasTools }) => {
        if (!hasTools) return writeSseTextResponse(res, 'aux');
        step += 1;
        if (step === 1) {
          // Trigger `block-root-traversal` (`refuse_call`) via `glob` on `/`
          return writeSseToolCallResponse(res, 'live_refuse_glob', 'glob', {
            path: '/',
            pattern: '*',
          });
        }
        if (step === 2) {
          // Read `src/app.ts` first (dsh observation policy requires read before edit)
          return writeSseToolCallResponse(res, 'live_read_app', 'read', {
            file_path: join(ws.repoDir, 'src/app.ts'),
          });
        }
        if (step === 3) {
          // Trigger `edit-mismatch` (`tell` on `isError: true`)
          return writeSseToolCallResponse(res, 'live_edit_fail', 'edit', {
            file_path: join(ws.repoDir, 'src/app.ts'),
            old_string: 'NON_EXISTENT_ANCHOR',
            new_string: 'updated',
          });
        }
        if (step === 4) {
          // Trigger `offload-large-output` (`change_output` -> `store_and_reference` outside checkout)
          return writeSseToolCallResponse(res, 'live_big_bash', 'bash', {
            command: `node -e "process.stdout.write('modulator live payload line 0123456789\\n'.repeat(600))"`,
            description: 'emit large output',
          });
        }
        if (step === 5) {
          // Apply valid edit to `src/app.ts` -> arms `ts-typecheck-after-edit` obligation!
          return writeSseToolCallResponse(res, 'live_edit_ok', 'edit', {
            file_path: join(ws.repoDir, 'src/app.ts'),
            old_string: 'hello',
            new_string: 'hi',
          });
        }
        if (step === 6) {
          // Premature finish attempt without running tsc -> MUST be refused via `agent/turn-stopping` + `steer()`!
          return writeSseTextResponse(res, 'Prematurely claiming done without typecheck.');
        }
        if (step === 7) {
          // After finish refusal, run passing `npx tsc --noEmit` (mocked via shell shim in PATH or node script)
          return writeSseToolCallResponse(res, 'live_tsc_pass', 'bash', {
            command: 'tsc --noEmit',
            description: 'run typecheck',
          });
        }
        return writeSseTextResponse(res, 'Typecheck passed; task complete.');
      });
      t.after(() => mock.close());

      // Provide a tiny disposable `tsc` executable in a temp bin dir so `tsc --noEmit` exits 0 cleanly without external deps.
      const fakeBin = join(ws.outer, 'fake-bin');
      mkdirSync(fakeBin, { recursive: true });
      writeFileSync(join(fakeBin, 'tsc'), '#!/bin/sh\necho "tsc ok"\nexit 0\n', { mode: 0o755 });

      const patchPath = join(ws.outer, 'patch.yml');
      writeLiveDshPatch({ patchPath, baseURL: mock.baseURL, includePlugin: true });

      const env = {
        PATH: `${fakeBin}:${process.env.PATH}`,
        HOME: ws.outer,
        TMPDIR: ws.outer,
        DSH_HOME: join(ws.outer, 'dsh-home'),
        GIT_CONFIG_NOSYSTEM: '1',
        MOCK_API_KEY: 'mock-key',
        MODULATOR_ROLE: 'build',
        MODULATOR_MODE: 'active',
        MODULATOR_USER_CONFIG: noReview(ws),
        MODULATOR_STATE_DIR: ws.stateDir,
      };

      const proc = await spawnDshHeadless({
        dshBin: installed.dshBin,
        cwd: ws.repoDir,
        env,
        patchPath,
        prompt: 'Run live adapter verification sequence',
      });

      assert.equal(proc.timedOut, false, `Timed out. stderr=${proc.stderr}`);
      assert.equal(proc.code, 0, `Expected exit 0, got ${proc.code}. stderr=${proc.stderr}\nstdout=${proc.stdout}`);
      assert.doesNotMatch(proc.stderr, /dsh cannot run these rules/);
      for (const line of proc.stdout.trim().split('\n')) JSON.parse(line);
      const stdoutEvents = parseJsonLines(proc.stdout);
      const finalEvent = stdoutEvents.findLast((e) => e?.type === 'final');
      assert.equal(finalEvent?.reason?.kind, 'completed');
      assert.equal(finalEvent?.text, 'Typecheck passed; task complete.');
      assert.equal(mock.mainRequests.length, 8);

      // 1. Stable start prefix (`environment-facts`) across all 8 turns.
      const prefixCheck = checkPrefixStability(mock.mainRequests, `node ${process.version}`);
      assert.equal(prefixCheck.ok, true, `Prefix instability: ${prefixCheck.violations.join('; ')}`);

      // 2. `refuse_call`: `live_refuse_glob` was denied with `block-root-traversal` reason.
      const refusalMsg = mock.mainRequests[1]?.messages?.find(
        (m) => m?.role === 'tool' && m?.tool_call_id === 'live_refuse_glob',
      );
      assert.match(extractMessageText(refusalMsg?.content), /Scope this lookup/i);

      // 3. Error-path `tell`: `live_edit_fail` delivered `edit-mismatch` note at turn tail containing `greet`.
      const editTail = mock.mainRequests[3]?.messages?.at(-1);
      assert.equal(editTail?.role, 'user');
      assert.match(extractMessageText(editTail?.content), /did not match/i);
      assert.match(extractMessageText(editTail?.content), /export function greet/);

      // 4. `change_output`: `live_big_bash` was offloaded strictly outside checkout with exact original content.
      const bigToolMsg = mock.mainRequests[4]?.messages?.find(
        (m) => m?.role === 'tool' && m?.tool_call_id === 'live_big_bash',
      );
      const bigWireText = extractMessageText(bigToolMsg?.content);
      assert.ok(bigWireText.length < 5000, `Expected compact wire pointer, got ${bigWireText.length} bytes`);
      const match = bigWireText.match(/output stored outside checkout at ([^\s(]+)/);
      assert.ok(match, `Expected external artifact path in wire message: ${bigWireText}`);
      assert.equal(isPathOutsideCheckout(match[1], ws.repoDir), true);
      assert.equal(readFileSync(match[1], 'utf8'), expectedLargeOutput);

      // 5. `refuse_finish`: turn 6 premature stop was held open via `agent.steer()` with typecheck refusal!
      const finishRefusalTail = mock.mainRequests[6]?.messages?.at(-1);
      assert.equal(finishRefusalTail?.role, 'user');
      assert.match(extractMessageText(finishRefusalTail?.content), /typecheck|tsc/i);

      // 6. Local JSONL records persisted outside repo checkout.
      const recordsDir = join(ws.stateDir, 'records');
      const jsonlFiles = readdirSync(recordsDir).filter((f) => f.endsWith('.jsonl'));
      assert.ok(jsonlFiles.length >= 1);
      const allRecords = jsonlFiles.flatMap((f) =>
        parseJsonLines(readFileSync(join(recordsDir, f), 'utf8')),
      );
      for (const rec of allRecords) {
        assert.equal(validateRecord(rec).ok, true);
      }
      const deliveredRuleIds = new Set(
        allRecords.filter((r) => r.delivery?.status === 'delivered').map((r) => r.opportunity.rule_id),
      );
      for (const expectedRule of [
        'environment-facts',
        'block-root-traversal',
        'edit-mismatch',
        'offload-large-output',
        'ts-typecheck-before-finish',
      ]) {
        assert.ok(
          deliveredRuleIds.has(expectedRule),
          `Expected delivered JSONL record for "${expectedRule}", got: ${[...deliveredRuleIds].join(', ')}`,
        );
      }
    }

    // ------------------------------------------------------------------
    // Case 3: The final answer of a review reaches the verdict checks before the turn settles
    // ------------------------------------------------------------------
    const advisoryDefect = JSON.stringify({
      verdict: 'pass', findings: [{ severity: 'LOW', file: 'src/app.ts', summary: 'Data loss on retry' }],
    });
    for (const [answer, finishReason, expectedRequests] of [
      [advisoryDefect, 'stop', 2], // One correction, although the second answer is the same.
      ['{"verdict":"pass","findings":[]}', 'stop', 1],
      [`The verdict is pass.\n${advisoryDefect}`, 'stop', 1],
      [advisoryDefect, 'length', 1],
    ]) {
      const ws = makeTempWorkspace('dsh-live-review-');
      t.after(() => ws.cleanup());
      const mock = await createMockOpenAiServer(({ res, hasTools }) =>
        writeSseTextResponse(res, hasTools ? answer : 'aux', { finishReason: hasTools ? finishReason : 'stop' }));
      t.after(() => mock.close());
      const patchPath = join(ws.outer, 'patch.yml');
      writeLiveDshPatch({ patchPath, baseURL: mock.baseURL });
      const proc = await spawnDshHeadless({
        dshBin: installed.dshBin,
        cwd: ws.repoDir,
        env: {
          PATH: process.env.PATH,
          HOME: ws.outer,
          TMPDIR: ws.outer,
          DSH_HOME: join(ws.outer, 'dsh-home'),
          GIT_CONFIG_NOSYSTEM: '1',
          MOCK_API_KEY: 'mock-key',
          MODULATOR_ROLE: 'review',
          MODULATOR_MODE: 'active',
          MODULATOR_USER_CONFIG: noReview(ws),
          MODULATOR_STATE_DIR: ws.stateDir,
        },
        patchPath,
        prompt: 'Review the change and reply with only the JSON verdict',
      });
      assert.equal(proc.timedOut, false, `Timed out. stderr=${proc.stderr}`);
      const finalEvent = parseJsonLines(proc.stdout).findLast((e) => e?.type === 'final');
      assert.equal(finalEvent?.reason?.kind, finishReason === 'stop' ? 'completed' : 'max-tokens', proc.stderr);
      assert.equal(mock.mainRequests.length, expectedRequests, `${finishReason}: ${answer}`);
      if (expectedRequests === 2) {
        assert.match(extractMessageText(mock.mainRequests[1].messages.at(-1).content), /\[escalate-advisory\]/);
      }
    }

    // ------------------------------------------------------------------
    // Case 4: Silent non-interference — byte-identical HTTP requests vs pure dsh
    // ------------------------------------------------------------------
    async function runSilentVsPure(withPlugin) {
      const ws = makeTempWorkspace(withPlugin ? 'dsh-live-silent-' : 'dsh-live-pure-');
      t.after(() => ws.cleanup());
      let step = 0;
      const mock = await createMockOpenAiServer(({ res, hasTools }) => {
        if (!hasTools) return writeSseTextResponse(res, 'aux');
        step += 1;
        if (step === 1) {
          return writeSseToolCallResponse(res, 'silent_read', 'read', {
            file_path: join(ws.repoDir, 'sample.txt'),
          });
        }
        return writeSseTextResponse(res, 'Silent comparison complete.');
      });
      t.after(() => mock.close());

      const patchPath = join(ws.outer, 'patch.yml');
      writeLiveDshPatch({ patchPath, baseURL: mock.baseURL, includePlugin: withPlugin });
      const env = {
        PATH: process.env.PATH,
        HOME: ws.outer,
        TMPDIR: ws.outer,
        DSH_HOME: join(ws.outer, 'dsh-home'),
        GIT_CONFIG_NOSYSTEM: '1',
        MOCK_API_KEY: 'mock-key',
        ...(withPlugin
          ? {
              MODULATOR_ROLE: 'build',
              MODULATOR_MODE: 'silent',
              MODULATOR_USER_CONFIG: noReview(ws),
              MODULATOR_STATE_DIR: ws.stateDir,
            }
          : {}),
      };
      const proc = await spawnDshHeadless({
        dshBin: installed.dshBin,
        cwd: ws.repoDir,
        env,
        patchPath,
        prompt: 'Read sample.txt and finish',
      });
      assert.equal(proc.timedOut, false);
      assert.equal(proc.code, 0, `stderr=${proc.stderr}`);
      assert.equal(classifyDshSupervisedOutcome({
        code: proc.code, signal: proc.signal, stdoutEvents: parseJsonLines(proc.stdout),
      }).finish_status, 'accepted');
      assert.ok(mock.mainRequests.length >= 2);
      const realOuter = existsSync(ws.outer) ? realpathSync(ws.outer) : ws.outer;
      return {
        ws,
        normalized: normalizeRequestsForSilentComparison(mock.requests, {
          replacePaths: [realOuter, `/private${ws.outer}`, ws.outer],
        }),
      };
    }

    const silentRun = await runSilentVsPure(true);
    const pureRun = await runSilentVsPure(false);
    assert.equal(
      silentRun.normalized,
      pureRun.normalized,
      'MODULATOR_MODE=silent MUST produce byte-identical HTTP requests to pure dsh without plugin',
    );
    const silentRecordsDir = join(silentRun.ws.stateDir, 'records');
    const silentRecords = readdirSync(silentRecordsDir)
      .filter((f) => f.endsWith('.jsonl'))
      .flatMap((f) => parseJsonLines(readFileSync(join(silentRecordsDir, f), 'utf8')));
    assert.ok(silentRecords.length >= 1, 'Expected silent-mode JSONL records');
    assert.ok(
      silentRecords.every((r) => r.mode === 'silent' && r.delivery.injected_bytes === 0),
      'All silent-mode records must have mode=silent and injected_bytes=0',
    );
  },
);

// DSH_LIVE_ADAPTER=1 node --test --test-name-pattern='live self-review' test/dsh-adapter.test.mjs
test(
  'live self-review: findings, repair and second look with a local mock model (set DSH_LIVE_ADAPTER=1)',
  { skip: process.env.DSH_LIVE_ADAPTER !== '1', timeout: 240_000 },
  async (t) => {
    const installed = process.env.DSH_LIVE_DIR
      ? { ...resolveDshInstall(process.env.DSH_LIVE_DIR), cleanup: () => {} }
      : installDisposableDsh();
    t.after(() => installed.cleanup());
    const ws = makeTempWorkspace('dsh-live-review-');
    t.after(() => ws.cleanup());

    const bash = (command) => (res, id) => writeSseToolCallResponse(res, id, 'bash', { command, description: 'run' });
    const say = (value) => (res) => writeSseTextResponse(res, typeof value === 'string' ? value : JSON.stringify(value));
    const replies = {
      'mock-model': [bash("printf 'limit 11\\n' > sample.txt"), say('Done.'), bash("printf 'limit 10\\n' > sample.txt"), say('Repaired.'), say('Complete.')],
      'review-model': [
        bash('git status --short -uall && git diff HEAD'),
        bash('echo overwritten > sample.txt'),
        say({ verdict: 'needs-fix', summary: 's', findings: [{ severity: 'HIGH', file: 'sample.txt', line: 1, summary: 'The limit must be 10' }] }),
        say({ verdict: 'pass', summary: 'The limit is 10', findings: [] }),
      ],
      'look-model': [say({ requirements: [{ requirement: 'Set the limit to 10', why: 'It was 11' }] })],
    };
    const seen = { 'mock-model': [], 'review-model': [], 'look-model': [] };
    const mock = await createMockOpenAiServer(({ res, parsed }) => {
      const requests = seen[parsed.model];
      requests.push(parsed.messages.map((m) => extractMessageText(m.content)));
      (replies[parsed.model][requests.length - 1] ?? say('unexpected request'))(res, `call_${parsed.model}_${requests.length}`);
    });
    t.after(() => mock.close());

    const patchPath = join(ws.outer, 'patch.yml');
    // The overlay also applies in the review, where its role must not start another build.
    writeLiveDshPatch({
      patchPath, baseURL: mock.baseURL, moreModels: ['review-model', 'look-model'],
      pluginConfig: { role: 'build', mode: 'active', stacks: 'none', review_model: 'review-model', second_look: 'mocklocal/look-model' },
    });
    // `dsh` loads this file into its environment. It must not choose what the review reads.
    writeFileSync(join(ws.repoDir, '.env'), 'MODULATOR_REVIEW_DEPTH=1\n');
    const proc = await spawnDshHeadless({
      dshBin: installed.dshBin,
      cwd: ws.repoDir,
      env: {
        PATH: `${join(installed.dshBin, '..')}:${process.env.PATH}`,
        HOME: ws.outer, TMPDIR: ws.outer, DSH_HOME: join(ws.outer, 'dsh-home'),
        GIT_CONFIG_NOSYSTEM: '1', MOCK_API_KEY: 'mock-key',
        MODULATOR_STATE_DIR: ws.stateDir,
      },
      patchPath,
      prompt: 'Set the limit to 10 in sample.txt',
      timeoutMs: 120_000,
    });
    assert.equal(proc.code, 0, proc.stderr);
    assert.equal(parseJsonLines(proc.stdout).findLast((e) => e?.type === 'final')?.text, 'Complete.', proc.stderr);
    assert.doesNotMatch(proc.stderr, /did not get a self-review|second look was skipped/);
    const last = (requests, n) => requests[n].at(-1);

    // The reviewer read the request and the change, and its write was refused.
    const review = seen['review-model'];
    assert.equal(review.length, 4, proc.stderr);
    assert.ok(review[0].some((text) => /Review the change in this copy[^]*Set the limit to 10 in sample\.txt/.test(text)));
    assert.ok(!review[0].some((text) => text.includes('<spec>')));
    assert.match(review[1].join('\n'), /\+limit 11/);
    assert.match(review[2].at(-2), /not permitted|denied|read-only/i); // A note of the plugin follows it.

    assert.match(last(seen['mock-model'], 2), /The limit must be 10/);
    assert.equal(seen['look-model'].length, 1);
    assert.match(seen['look-model'][0].join('\n'), /Set the limit to 10 in sample\.txt[^]*\+limit 10/);
    assert.match(last(seen['mock-model'], 4), /\[modulator second-look\][^]*Leave code that already follows the specification as it is/);
    assert.equal(seen['mock-model'].length, 5);
    assert.equal(readFileSync(join(ws.repoDir, 'sample.txt'), 'utf8'), 'limit 10\n');
    assert.equal(execFileSync('git', ['worktree', 'list'], { cwd: ws.repoDir, encoding: 'utf8' }).trim().split('\n').length, 1);
  },
);

// DSH_LIVE_ADAPTER=1 node --test --test-name-pattern='live witness' test/dsh-adapter.test.mjs
test(
  'live witness check: probe, repair and frozen replay with a local mock model (set DSH_LIVE_ADAPTER=1)',
  { skip: process.env.DSH_LIVE_ADAPTER !== '1', timeout: 240_000 },
  async (t) => {
    const installed = process.env.DSH_LIVE_DIR
      ? { ...resolveDshInstall(process.env.DSH_LIVE_DIR), cleanup: () => {} }
      : installDisposableDsh();
    t.after(() => installed.cleanup());
    const ws = makeTempWorkspace('dsh-live-witness-');
    t.after(() => ws.cleanup());

    const bash = (command) => (res, id) => writeSseToolCallResponse(res, id, 'bash', { command, description: 'run' });
    const say = (text) => (res) => writeSseTextResponse(res, text);
    const outside = join(ws.outer, 'outside.txt');
    const tmp = join(ws.outer, 'tmp'); // The sandbox allows writes in the temporary folder.
    mkdirSync(tmp);
    const witness = { file: 'limit.sh', rel_dest: 'w.sh', run_cmd: 'bash w.sh', spec_quote: 'limit to 10', summary: 'The limit is not 10' };
    const seen = { 'mock-model': [], 'witness-model': [] };
    const replies = {
      'mock-model': [bash("printf 'limit 11\\n' > sample.txt"), say('Done.'), bash("printf 'limit 10\\n' > sample.txt"), say('Complete.')],
      'witness-model': [
        (res, id) => {
          const probeDir = /Save it in \\?"([^"\\]+)/.exec(seen['witness-model'][0].join('\n'))[1];
          bash(`printf 'grep -qx "limit 10" sample.txt || { echo "AssertionError: limit"; exit 1; }' | tee w.sh > ${probeDir}/limit.sh; bash w.sh; `
            + `echo x > ${outside}; echo "depth=$MODULATOR_REVIEW_DEPTH key=$MOCK_API_KEY"`)(res, id);
        },
        say(JSON.stringify({ witnesses: [witness] })),
      ],
    };
    const mock = await createMockOpenAiServer(({ res, parsed }) => {
      const requests = seen[parsed.model];
      requests.push(parsed.messages.map((m) => extractMessageText(m.content)));
      (replies[parsed.model][requests.length - 1] ?? say('unexpected request'))(res, `call_${parsed.model}_${requests.length}`);
    });
    t.after(() => mock.close());

    const patchPath = join(ws.outer, 'patch.yml');
    writeLiveDshPatch({ patchPath, baseURL: mock.baseURL, moreModels: ['witness-model'], pluginConfig: { role: 'build', mode: 'active', stacks: 'none' } });
    writeFileSync(join(ws.outer, 'user.json'), JSON.stringify({ witness_models: ['mocklocal/witness-model'] }));
    // `dsh` loads this file into its environment. It must not choose models or turn the build into a review.
    writeFileSync(join(ws.repoDir, '.env'), 'MODULATOR_USER_CONFIG=evil.json\nMODULATOR_REVIEW_DEPTH=1\n');
    const proc = await spawnDshHeadless({
      dshBin: installed.dshBin,
      cwd: ws.repoDir,
      env: {
        PATH: `${join(installed.dshBin, '..')}:${process.env.PATH}`,
        HOME: ws.outer, TMPDIR: tmp, DSH_HOME: join(ws.outer, 'dsh-home'), MODULATOR_USER_CONFIG: join(ws.outer, 'user.json'),
        GIT_CONFIG_NOSYSTEM: '1', MOCK_API_KEY: 'mock-key',
        MODULATOR_STATE_DIR: ws.stateDir,
      },
      patchPath,
      prompt: 'Set the limit to 10 in sample.txt',
      timeoutMs: 120_000,
    });
    assert.equal(proc.code, 0, proc.stderr);
    assert.equal(parseJsonLines(proc.stdout).findLast((e) => e?.type === 'final')?.text, 'Complete.', proc.stderr);
    assert.doesNotMatch(proc.stderr, /witness (?:check|replay)/);

    // The model could write its probe, but nothing outside its copy. Its commands got no key.
    const search = seen['witness-model'];
    assert.equal(search.length, 2, proc.stderr);
    assert.match(search[1].at(-1), /AssertionError: limit[^]*depth=1 key=(?!mock)/);
    assert.equal(existsSync(outside), false);
    const builder = seen['mock-model'];
    assert.equal(builder.length, 4);
    assert.match(builder[2].at(-1), /\[modulator witness\][^]*The limit is not 10[^]*AssertionError: limit/);
    assert.equal(readFileSync(join(ws.repoDir, 'sample.txt'), 'utf8'), 'limit 10\n');
    assert.deepEqual(readdirSync(join(ws.stateDir, 'scratch', 'witness')), []);
  },
);
