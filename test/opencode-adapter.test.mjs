import './clear-settings.mjs';
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { once } from 'node:events';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { Worker } from 'node:worker_threads';
import {
  CONTRACT_ERROR_CODES,
  SCHEMA_VERSIONS,
  assertImplementsAdapter,
  computePackDigest,
  validateAdapterCapabilities,
  validateRulePacksForActivation,
} from '../src/contracts/index.mjs';
import { createEngine } from '../src/core/index.mjs';
import { createDefaultRegistry } from '../src/detectors/index.mjs';
import {
  createRecordStore,
  createTrustStore,
  loadBundledPacks,
} from '../src/packs/index.mjs';
import { replayTrace } from '../src/replay/index.mjs';
import * as pluginModule from '../src/adapters/opencode/plugin.mjs';
import {
  OPENCODE_VERIFIED_CAPABILITIES,
  PiModulatorPlugin,
  buildOpenCodeAdapterCapabilities,
  captureDirectoryListing,
  captureFileExcerpt,
  captureGitObservation,
  captureObservationsForEvent,
  computeOpenCodeCompatibleDisables,
  createOpenCodeAdapter,
  createOpenCodeHookController,
  createOpenCodePluginRuntime as createRuntime,
  extractOpenCodePath,
  extractTestRunObservation,
  normalizeOpenCodeToolName,
  resolveOpenCodePluginConfig,
} from '../src/adapters/opencode/index.mjs';
import { createToastLines } from '../src/adapters/opencode/workflow.mjs';
import {
  DEFAULT_OPENCODE_BIN,
  checkPrefixStability,
  checkReminderDelivery,
  checkSideEffects,
  createMockOpenAiServer,
  normalizeRequestsForSilentComparison,
  writeSseTextResponse,
  writeSseToolCallResponse,
} from '../scripts/opencode-probes.mjs';

// Without the developer's own user config.
const createOpenCodePluginRuntime = (ctx, options, env = process.env) =>
  createRuntime(ctx, options, { MODULATOR_USER_CONFIG: '', ...env });

const REPO_ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)));
const PLUGIN_URL = pathToFileURL(join(REPO_ROOT, 'src', 'adapters', 'opencode', 'plugin.mjs')).href;

function makeTempDir(prefix) {
  return mkdtempSync(join(tmpdir(), prefix));
}

function initGitRepo(dir, files = {}) {
  mkdirSync(dir, { recursive: true });
  execFileSync('git', ['init', '-q'], { cwd: dir, stdio: 'ignore' });
  execFileSync('git', ['config', 'user.email', 'test@example.com'], { cwd: dir, stdio: 'ignore' });
  execFileSync('git', ['config', 'user.name', 'Test User'], { cwd: dir, stdio: 'ignore' });
  for (const [rel, content] of Object.entries(files)) {
    const abs = join(dir, rel);
    mkdirSync(resolve(abs, '..'), { recursive: true });
    writeFileSync(abs, content);
  }
  if (Object.keys(files).length > 0) {
    execFileSync('git', ['add', '.'], { cwd: dir, stdio: 'ignore' });
    execFileSync('git', ['commit', '-q', '-m', 'init'], { cwd: dir, stdio: 'ignore' });
  }
}

function signPack(packWithoutDigest) {
  const digest = computePackDigest(packWithoutDigest);
  return { ...packWithoutDigest, digest };
}

describe('OpenCode v2 Adapter — Contracts, Capabilities & Fail-Closed Activation', () => {
  it('conforms to assertImplementsAdapter and declares only empirically verified capabilities', () => {
    const caps = buildOpenCodeAdapterCapabilities();
    const valid = validateAdapterCapabilities(caps);
    assert.equal(valid.ok, true, valid.errors.join('\n'));
    assert.deepEqual(caps.capabilities, OPENCODE_VERIFIED_CAPABILITIES);
    assert.deepEqual(caps.capabilities, {
      tell: true,
      change_input: false,
      change_output: false,
      refuse_call: true,
      refuse_finish: false,
      isolated_review: false,
      cancel_observation: false,
    });
    assert.equal(caps.budgets.retries.max_finish_refusals_per_session, 0);
    assert.equal(caps.budgets.retries.max_review_passes_per_session, 0);
    assert.equal(caps.budgets.retries.max_review_depth, 0);

    const adapter = createOpenCodeAdapter();
    assert.equal(assertImplementsAdapter(adapter), true);
    assert.deepEqual(adapter.getCapabilities(), caps);

    // Narrowing verified capabilities to false is permitted.
    const tellOnly = buildOpenCodeAdapterCapabilities({ capabilities: { refuse_call: false } });
    assert.equal(tellOnly.capabilities.tell, true);
    assert.equal(tellOnly.capabilities.refuse_call, false);

    // Advertising any unverified capability as true fails closed.
    for (const unsupported of [
      'change_input',
      'change_output',
      'refuse_finish',
      'isolated_review',
      'cancel_observation',
    ]) {
      assert.throws(
        () => buildOpenCodeAdapterCapabilities({ capabilities: { [unsupported]: true } }),
        new RegExp(`does not support capability "${unsupported}"`),
      );
    }
  });

  it('rejects rules requiring refuse_finish, change_output, change_input, or isolated_review fail-closed', () => {
    const registry = createDefaultRegistry();
    const caps = buildOpenCodeAdapterCapabilities();

    const incompatibleRules = [
      {
        id: 'need-refuse-finish-direct',
        pack: 'universal',
        when: { event: 'finish', role: 'review', verdict: 'pass', detector: 'defect_marked_advisory' },
        do: { refuse: 'Promote advisory defects.' },
      },
      {
        id: 'need-refuse-finish-escalation',
        pack: 'universal',
        when: { event: 'tool_result', role: 'build', tool: ['edit'], detector: 'edit_applied' },
        do: { tell: 'Run checks.' },
        expect: { detector: 'diff_clean', within_turns: 3 },
        if_ignored: { refuse: 'Must pass before finishing.' },
      },
      {
        id: 'need-change-output',
        pack: 'universal',
        when: { event: 'tool_result', role: 'build', detector: 'output_over', params: { kb: 16 } },
        do: { change: 'store_and_reference' },
      },
      {
        id: 'need-change-input',
        pack: 'universal',
        when: { event: 'tool_call', role: 'build', tool: ['read'], detector: 'always' },
        do: { change: 'widen_small_read' },
      },
      {
        id: 'need-isolated-review',
        pack: 'universal',
        when: { event: 'finish', role: 'build', detector: 'diff_not_reviewed' },
        do: { review: '{review_brief}' },
      },
    ];

    for (const rule of incompatibleRules) {
      const pack = signPack({
        schema_version: SCHEMA_VERSIONS.RULE_PACK,
        pack_id: `test-${rule.id}`,
        layer: 'universal',
        version: '1.0.0',
        owner: 'test',
        rules: [rule],
      });
      const res = validateRulePacksForActivation([pack], { registry, capabilities: caps });
      assert.equal(res.ok, false, `Expected ${rule.id} to fail activation`);
      assert.deepEqual(res.activeRules, []);
      assert.ok(
        res.issues.some((i) => i.code === CONTRACT_ERROR_CODES.UNSUPPORTED_CAPABILITY && i.rule_id === rule.id),
        `Expected UNSUPPORTED_CAPABILITY issue for ${rule.id}`,
      );
    }
  });

  it('fails closed in applyDecision on unsupported action targets without downgrading them', async () => {
    const adapter = createOpenCodeAdapter({ mode: 'active' });
    const baseEvent = {
      schema_version: SCHEMA_VERSIONS.EVENT,
      session_id: 'ses-1',
      phase: 'build-1',
      role: 'build',
      turn: 1,
      seq: 1,
      model: 'mocklocal/mock-model',
    };

    const cases = [
      {
        event: { ...baseEvent, type: 'finish', finish_status: 'attempt', finish_kind: 'reply' },
        action: { record_id: 'r1', rule_id: 'fin-ref', action_type: 'refuse', target: 'finish', message: 'stop' },
        expectedCap: 'refuse_finish',
      },
      {
        event: { ...baseEvent, type: 'tool_call', call_id: 'c1', tool: 'read', input: { path: 'a.txt' } },
        action: { record_id: 'r2', rule_id: 'chg-in', action_type: 'change', target: 'input', transform: 'widen_small_read' },
        expectedCap: 'change_input',
      },
      {
        event: { ...baseEvent, type: 'tool_result', call_id: 'c1', tool: 'bash', is_error: false },
        action: { record_id: 'r3', rule_id: 'chg-out', action_type: 'change', target: 'output', transform: 'compact_output' },
        expectedCap: 'change_output',
      },
      {
        event: { ...baseEvent, type: 'finish', finish_status: 'attempt', finish_kind: 'reply' },
        action: { record_id: 'r4', rule_id: 'rev', action_type: 'review', target: 'review', message: 'review' },
        expectedCap: 'isolated_review',
      },
    ];

    for (const tc of cases) {
      const ctx = adapter.createDeliveryContext();
      const outcomes = await adapter.applyDecision(
        { session_id: 'ses-1', turn: 1, seq: 1, mode: 'active', actions: [tc.action] },
        tc.event,
        ctx,
      );
      assert.equal(outcomes.length, 1);
      assert.equal(outcomes[0].status, 'failed');
      assert.equal(outcomes[0].injected_bytes, 0);
      assert.ok(outcomes[0].failure_reason.includes(tc.expectedCap));
      assert.equal(ctx.block, null);
      assert.deepEqual(ctx.appendedToolNotes, []);
      assert.deepEqual(ctx.turnTailMessages, []);
    }
  });

  it('computes compatible disables for bundled universal + stack packs and activates explicitly', async (t) => {
    const dir = makeTempDir('oc-compat-');
    const stateDir = makeTempDir('oc-state-');
    t.after(() => {
      rmSync(dir, { recursive: true, force: true });
      rmSync(stateDir, { recursive: true, force: true });
    });
    initGitRepo(dir, { 'README.md': 'hello\n' });

    const registry = createDefaultRegistry();
    const bundled = loadBundledPacks({ stacks: ['typescript-node', 'elixir'], registry });
    assert.equal(bundled.ok, true, bundled.errors.join('\n'));

    const compat = computeOpenCodeCompatibleDisables(bundled.packs);
    assert.deepEqual(compat.disabled_rules, [
      'diff-hygiene',
      'elixir-compile-and-test-before-finish',
      'escalate-advisory',
      'fresh-self-review',
      'green-checkpoint',
      'limit-command-time',
      'limit-root-search-time',
      'limit-test-time',
      'offload-large-output',
      'shell-output-compact',
      'trace-test-flaw',
      'triage-findings',
      'ts-typecheck-before-finish',
    ]);
    assert.ok(compat.compatible.includes('environment-facts'));
    assert.ok(compat.compatible.includes('block-root-traversal'));
    assert.ok(compat.compatible.includes('edit-mismatch'));
    assert.ok(compat.compatible.includes('missing-path'));
    assert.ok(compat.compatible.includes('ts-node-esm-import-extension'));
    assert.ok(compat.compatible.includes('elixir-mix-exunit-guidance'));

    // A named stack has a finish check that OpenCode cannot run. It is left out and does not stop the session.
    const named = await createOpenCodePluginRuntime({ directory: dir }, { stateDir, role: 'build', stacks: ['typescript-node', 'elixir'] }, {});
    assert.equal(named.resolution.ok, true);
    assert.ok(named.resolution.unsupportedRules.includes('ts-typecheck-before-finish'));
    assert.equal(named.resolution.activeRules.length, compat.compatible.length);

    // A rule of the team that OpenCode cannot run does stop the session, and the reason names the remedy.
    const team = makeTempDir('oc-team-check-');
    t.after(() => rmSync(team, { recursive: true, force: true }));
    initGitRepo(team, { 'README.md': 'hello\n' });
    const pack = signPack({
      schema_version: SCHEMA_VERSIONS.RULE_PACK, pack_id: 'team-check', layer: 'team', version: '1.0.0', owner: 'team',
      rules: [{ id: 'team-finish', pack: 'team', when: { event: 'finish', role: 'build', detector: 'always' }, do: { refuse: 'Run the check.' } }],
    });
    mkdirSync(join(team, '.modulator'));
    writeFileSync(join(team, '.modulator', 'pack.json'), JSON.stringify(pack));
    createTrustStore({ stateDir }).approve({ repoPath: team, pack });
    const refusal = /OpenCode modulator activation failed closed[\s\S]*"disabled_rules" in \.modulator\/config\.json: team-finish/;
    await assert.rejects(createOpenCodePluginRuntime({ directory: team }, { stateDir, role: 'build' }, {}), refusal);

    // Host plugin entrypoint catches init errors (which OpenCode 1.18.31 otherwise swallows),
    // reports diagnostics, and returns fail-closed barrier hooks that throw before any request/tool call.
    const capturedDiagnostics = [];
    const barrierHooks = await PiModulatorPlugin(
      { directory: team },
      { stateDir, role: 'build', onActivationError: (msg) => capturedDiagnostics.push(msg) },
    );
    assert.equal(capturedDiagnostics.length, 1);
    assert.match(capturedDiagnostics[0], refusal);
    for (const hookName of [
      'chat.message',
      'chat.params',
      'chat.headers',
      'command.execute.before',
      'experimental.chat.system.transform',
      'experimental.chat.messages.transform',
      'tool.execute.before',
    ]) {
      assert.equal(typeof barrierHooks[hookName], 'function', `Expected barrier hook "${hookName}"`);
      await assert.rejects(() => barrierHooks[hookName]({}, {}), refusal);
    }

    writeFileSync(join(team, '.modulator', 'config.json'), '{"disabled_rules":["team-finish"]}');
    const remedied = await createOpenCodePluginRuntime({ directory: team }, { stateDir, role: 'build' }, {});
    assert.equal(remedied.resolution.ok, true);

    // With explicit compatible disables, runtime activates cleanly. A list written before
    // the time-limit rules existed still works: the plugin turns them off itself.
    const runtime = await createOpenCodePluginRuntime(
      { directory: dir },
      {
        stateDir,
        role: 'build',
        mode: 'active',
        stacks: ['typescript-node', 'elixir'],
        disabledRules: compat.disabled_rules.filter((id) => !id.startsWith('limit-')),
      },
      {},
    );
    assert.equal(runtime.resolution.ok, true);
    assert.equal(runtime.resolution.activeRules.length, compat.compatible.length);

    // plugin.mjs must export ONLY PiModulatorPlugin and default (pointing to the same function)
    // because OpenCode invokes every exported function in a plugin module at startup.
    assert.deepEqual(Object.keys(pluginModule).sort(), ['PiModulatorPlugin', 'default']);
    assert.equal(pluginModule.default, pluginModule.PiModulatorPlugin);
    assert.equal(PiModulatorPlugin, pluginModule.PiModulatorPlugin);
    const pluginHooks = await PiModulatorPlugin(
      { directory: dir },
      {
        stateDir,
        role: 'chat',
        mode: 'active',
        disabledRules: compat.disabled_rules,
      },
    );
    assert.equal(typeof pluginHooks['experimental.chat.system.transform'], 'function');
    assert.equal(typeof pluginHooks['experimental.chat.messages.transform'], 'function');
    assert.equal(typeof pluginHooks['tool.execute.before'], 'function');
    assert.equal(typeof pluginHooks['tool.execute.after'], 'function');
  });
});

describe('OpenCode v2 Adapter — Hook Delivery, Prefix Stability, Refusal, Silent/Off & Role Gating', () => {
  it('shows the lines that a failed edit late in a long file was aimed at', async (t) => {
    const dir = makeTempDir('oc-late-edit-');
    const stateDir = makeTempDir('oc-late-edit-state-');
    t.after(() => [dir, stateDir].forEach((path) => rmSync(path, { recursive: true, force: true })));
    const lines = Array.from({ length: 1000 }, (_, i) => `const setting${i} = load(${i});`);
    initGitRepo(dir, { 'long.js': lines.join('\n') });
    const { disabled_rules: disabledRules } = computeOpenCodeCompatibleDisables(
      loadBundledPacks({ registry: createDefaultRegistry() }).packs,
    );
    const { hooks } = await createOpenCodePluginRuntime({ directory: dir }, { stateDir, role: 'build', mode: 'active', disabledRules }, {});
    const args = { filePath: join(dir, 'long.js'), oldString: 'const setting900 = load(900)\n', newString: '' };
    await hooks['experimental.chat.system.transform'](
      { sessionID: 'ses_late', model: { providerID: 'mocklocal', id: 'mock-model' } }, { system: [] },
    );
    await hooks['tool.execute.before']({ sessionID: 'ses_late', callID: 'late', tool: 'edit' }, { args });
    const part = {
      type: 'tool', callID: 'late', tool: 'edit',
      state: { status: 'error', input: args, error: 'Could not find oldString in the file. It must match exactly.' },
    };
    await hooks['experimental.chat.messages.transform'](
      {}, { messages: [{ info: { sessionID: 'ses_late', role: 'assistant' }, parts: [part] }] },
    );
    assert.match(part.state.error, /\[Modulator\] The edit target text did not match the file\./);
    assert.match(part.state.error, /\n> 901: const setting900 = load\(900\);\n/);
    assert.doesNotMatch(part.state.error, /setting0 /);
  });

  it('delivers start prefix, call-triggered tell, success tell, and failed-edit/missing-path error tells with immutability', async (t) => {
    const dir = makeTempDir('oc-hooks-');
    const stateDir = makeTempDir('oc-hooks-state-');
    t.after(() => {
      rmSync(dir, { recursive: true, force: true });
      rmSync(stateDir, { recursive: true, force: true });
    });
    initGitRepo(dir, {
      'sample.txt': 'alpha line\nbeta line\n',
      'src/app.js': 'export const x = 1;\n',
    });

    const registry = createDefaultRegistry();
    const bundled = loadBundledPacks({ registry });
    const compat = computeOpenCodeCompatibleDisables(bundled.packs);

    const callTellPack = signPack({
      schema_version: SCHEMA_VERSIONS.RULE_PACK,
      pack_id: 'team-call-note',
      layer: 'team',
      version: '1.0.0',
      owner: 'test',
      rules: [
        {
          id: 'note-on-read-call',
          pack: 'team',
          when: { event: 'tool_call', role: 'build', tool: ['read'], detector: 'always' },
          do: { tell: '[TEAM_READ_CALL_NOTE]' },
        },
      ],
    });
    mkdirSync(join(dir, '.modulator'), { recursive: true });
    writeFileSync(join(dir, '.modulator', 'pack.json'), JSON.stringify(callTellPack, null, 2));
    const trustStore = createTrustStore({ stateDir });
    trustStore.approve({ repoPath: dir, pack: callTellPack });

    const runtime = await createOpenCodePluginRuntime(
      { directory: dir },
      {
        stateDir,
        role: 'build',
        mode: 'active',
        disabledRules: compat.disabled_rules,
      },
      {},
    );

    const { hooks } = runtime;

    // 1. Auxiliary call without sessionID must be ignored.
    const auxSys = { system: ['base'] };
    await hooks['experimental.chat.system.transform']({ model: { providerID: 'mocklocal', id: 'mock-model' } }, auxSys);
    assert.deepEqual(auxSys.system, ['base']);

    // 2. Start prefix injected via experimental.chat.system.transform and frozen across turns.
    const sysTurn1 = { system: ['base'] };
    await hooks['experimental.chat.system.transform'](
      { sessionID: 'ses_1', model: { providerID: 'mocklocal', id: 'mock-model' } },
      sysTurn1,
    );
    assert.equal(sysTurn1.system.length, 2);
    assert.ok(sysTurn1.system[1].includes('node v'));
    const frozenPrefix = sysTurn1.system[1];

    // 3. Allowed tool_call (`read`) queues call-triggered tell and attaches it in tool.execute.after.
    await hooks['tool.execute.before'](
      { sessionID: 'ses_1', callID: 'c_read', tool: 'read' },
      { args: { filePath: join(dir, 'sample.txt') } },
    );
    const readOut = { title: 'read', output: 'alpha line\nbeta line\n', metadata: {} };
    await hooks['tool.execute.after'](
      { sessionID: 'ses_1', callID: 'c_read', tool: 'read', args: { filePath: join(dir, 'sample.txt') } },
      readOut,
    );
    assert.ok(readOut.output.includes('alpha line'));
    assert.ok(readOut.output.endsWith('[TEAM_READ_CALL_NOTE]'));

    // 4. Successful tool_result (`bash` rewriting source -> `use-edit-tools` tell).
    const sysTurn2 = { system: ['base'] };
    await hooks['experimental.chat.system.transform'](
      { sessionID: 'ses_1', model: { providerID: 'mocklocal', id: 'mock-model' } },
      sysTurn2,
    );
    assert.equal(sysTurn2.system[1], frozenPrefix);

    await hooks['tool.execute.before'](
      { sessionID: 'ses_1', callID: 'c_bash', tool: 'bash' },
      { args: { command: 'echo "export const x = 2" > src/app.js' } },
    );
    const bashOut = { title: 'bash', output: '', metadata: { exit: 0 } };
    await hooks['tool.execute.after'](
      {
        sessionID: 'ses_1',
        callID: 'c_bash',
        tool: 'bash',
        args: { command: 'echo "export const x = 2" > src/app.js' },
      },
      bashOut,
    );
    assert.ok(bashOut.output.includes('Use the native edit or write tools'));

    // 5. Failed edit (throws -> skips tool.execute.after) delivered via experimental.chat.messages.transform.
    const sysTurn3 = { system: ['base'] };
    await hooks['experimental.chat.system.transform'](
      { sessionID: 'ses_1', model: { providerID: 'mocklocal', id: 'mock-model' } },
      sysTurn3,
    );
    await hooks['tool.execute.before'](
      { sessionID: 'ses_1', callID: 'c_edit_err', tool: 'edit' },
      { args: { filePath: join(dir, 'sample.txt'), oldString: 'NOPE', newString: 'YEP' } },
    );
    const editErrMsg = {
      messages: [
        {
          info: { sessionID: 'ses_1', role: 'assistant' },
          parts: [
            {
              type: 'tool',
              callID: 'c_edit_err',
              tool: 'edit',
              state: {
                status: 'error',
                input: { filePath: join(dir, 'sample.txt'), oldString: 'NOPE', newString: 'YEP' },
                error: 'Could not find oldString in the file. It must match exactly.',
              },
            },
          ],
        },
      ],
    };
    await hooks['experimental.chat.messages.transform']({}, editErrMsg);
    const firstRenderedError = editErrMsg.messages[0].parts[0].state.error;
    assert.ok(firstRenderedError.includes('The edit target text did not match the file'));
    assert.ok(firstRenderedError.includes('alpha line'));

    // 6. On a subsequent turn, OpenCode passes fresh DB copies of earlier error parts.
    // Re-running messages.transform must reproduce the EXACT same earlier message without duplicating or re-evaluating.
    const recordCountBefore = runtime.engine.getRecords().length;
    await hooks['tool.execute.before'](
      { sessionID: 'ses_1', callID: 'c_missing', tool: 'read' },
      { args: { filePath: join(dir, 'does-not-exist.txt') } },
    );
    const turn4Messages = {
      messages: [
        {
          info: { sessionID: 'ses_1', role: 'assistant' },
          parts: [
            {
              type: 'tool',
              callID: 'c_edit_err',
              tool: 'edit',
              state: {
                status: 'error',
                input: { filePath: join(dir, 'sample.txt'), oldString: 'NOPE', newString: 'YEP' },
                error: 'Could not find oldString in the file. It must match exactly.',
              },
            },
          ],
        },
        {
          info: { sessionID: 'ses_1', role: 'assistant' },
          parts: [
            {
              type: 'tool',
              callID: 'c_missing',
              tool: 'read',
              state: {
                status: 'error',
                input: { filePath: join(dir, 'does-not-exist.txt') },
                error: `File not found: ${join(dir, 'does-not-exist.txt')}`,
              },
            },
          ],
        },
      ],
    };
    const history = structuredClone(turn4Messages.messages[1]);
    history.parts[0].callID = 'before-restart';
    const historyBefore = structuredClone(history);
    turn4Messages.messages.unshift(history);
    await hooks['experimental.chat.messages.transform']({}, turn4Messages);
    assert.deepEqual(turn4Messages.messages.shift(), historyBefore);
    assert.equal(turn4Messages.messages[0].parts[0].state.error, firstRenderedError);
    assert.ok(turn4Messages.messages[1].parts[0].state.error.includes('That path does not exist. Nearby entries:'));
    assert.ok(turn4Messages.messages[1].parts[0].state.error.includes('sample.txt'));
    assert.equal(
      runtime.engine.getRecords().filter((r) => r.opportunity.rule_id === 'edit-mismatch').length,
      1,
      'edit-mismatch must not be re-evaluated on later turns',
    );
    assert.ok(runtime.engine.getRecords().length > recordCountBefore);

    // 7. Records are persisted to the out-of-repo local JSONL store.
    await hooks.dispose();
    const persisted = runtime.recordSink.readAll();
    assert.ok(persisted.length >= 4);
    assert.ok(
      persisted.some(
        (r) =>
          r.opportunity.rule_id === 'environment-facts' &&
          r.delivery.status === 'delivered' &&
          r.delivery.injected_bytes > 0,
      ),
    );
    assert.ok(
      persisted.some(
        (r) =>
          r.opportunity.rule_id === 'edit-mismatch' &&
          r.delivery.status === 'delivered' &&
          r.delivery.injected_bytes > 0,
      ),
    );
  });

  it('refuses forbidden tool calls before execution across parent and child subagent sessions', async (t) => {
    const dir = makeTempDir('oc-refuse-');
    const stateDir = makeTempDir('oc-refuse-state-');
    t.after(() => {
      rmSync(dir, { recursive: true, force: true });
      rmSync(stateDir, { recursive: true, force: true });
    });
    initGitRepo(dir, { 'a.txt': 'ok\n' });

    const registry = createDefaultRegistry();
    const bundled = loadBundledPacks({ registry });
    const compat = computeOpenCodeCompatibleDisables(bundled.packs);

    const runtime = await createOpenCodePluginRuntime(
      { directory: dir },
      {
        stateDir,
        role: 'build',
        mode: 'active',
        disabledRules: compat.disabled_rules,
      },
      {},
    );
    const { hooks } = runtime;

    let parentExecuted = false;
    await assert.rejects(
      async () => {
        await hooks['tool.execute.before'](
          { sessionID: 'ses_parent', callID: 'p_root', tool: 'grep' },
          { args: { pattern: 'secret', path: '/' } },
        );
        parentExecuted = true;
      },
      /Scope this lookup to a directory inside the repository/,
    );
    assert.equal(parentExecuted, false);

    // Child `task` subagent session using OpenCode's `glob` tool (mapped to `find`) on `..`.
    let childExecuted = false;
    await assert.rejects(
      async () => {
        await hooks['tool.execute.before'](
          { sessionID: 'ses_child_task', callID: 'c_parent_dir', tool: 'glob' },
          { args: { pattern: '*', path: '..' } },
        );
        childExecuted = true;
      },
      /Scope this lookup to a directory inside the repository/,
    );
    assert.equal(childExecuted, false);

    // messages.transform must NOT re-evaluate or append notes to blocked calls.
    const errPayload = {
      messages: [
        {
          info: { sessionID: 'ses_parent', role: 'assistant' },
          parts: [
            {
              type: 'tool',
              callID: 'p_root',
              tool: 'grep',
              state: { status: 'error', error: 'Scope this lookup to a directory inside the repository.' },
            },
          ],
        },
      ],
    };
    await hooks['experimental.chat.messages.transform']({}, errPayload);
    assert.equal(
      errPayload.messages[0].parts[0].state.error,
      'Scope this lookup to a directory inside the repository.',
    );

    const refusalRecords = runtime.engine
      .getRecords()
      .filter((r) => r.opportunity.rule_id === 'block-root-traversal');
    assert.equal(refusalRecords.length, 2);
    assert.deepEqual(
      refusalRecords.map((r) => r.session_id).sort(),
      ['ses_child_task', 'ses_parent'],
    );
    assert.ok(refusalRecords.every((r) => r.delivery.status === 'delivered' && r.delivery.injected_bytes > 0));
  });

  it('enforces strict zero-mutation in silent mode, visible off mode, and chat vs build role gating', async (t) => {
    const dir = makeTempDir('oc-modes-');
    const stateDir = makeTempDir('oc-modes-state-');
    t.after(() => {
      rmSync(dir, { recursive: true, force: true });
      rmSync(stateDir, { recursive: true, force: true });
    });
    initGitRepo(dir, { 'sample.txt': 'hello\n' });

    const registry = createDefaultRegistry();
    const bundled = loadBundledPacks({ registry });
    const compat = computeOpenCodeCompatibleDisables(bundled.packs);

    // 1. Silent mode: zero mutations, zero throws, delivery='proposed', injected_bytes=0.
    const silentRuntime = await createOpenCodePluginRuntime(
      { directory: dir },
      {
        stateDir,
        role: 'build',
        mode: 'silent',
        disabledRules: compat.disabled_rules,
      },
      {},
    );
    const sysSilent = { system: ['base'] };
    await silentRuntime.hooks['experimental.chat.system.transform'](
      { sessionID: 'ses_silent', model: { providerID: 'mocklocal', id: 'mock-model' } },
      sysSilent,
    );
    assert.deepEqual(sysSilent.system, ['base']);

    // Silent mode does NOT throw on forbidden call!
    await silentRuntime.hooks['tool.execute.before'](
      { sessionID: 'ses_silent', callID: 's_grep', tool: 'grep' },
      { args: { pattern: 'x', path: '/' } },
    );

    // Silent mode does NOT mutate error parts!
    await silentRuntime.hooks['tool.execute.before'](
      { sessionID: 'ses_silent', callID: 's_edit', tool: 'edit' },
      { args: { filePath: join(dir, 'sample.txt'), oldString: 'NOPE', newString: 'YEP' } },
    );
    const silentErr = {
      messages: [
        {
          info: { sessionID: 'ses_silent', role: 'assistant' },
          parts: [
            {
              type: 'tool',
              callID: 's_edit',
              tool: 'edit',
              state: {
                status: 'error',
                input: { filePath: join(dir, 'sample.txt'), oldString: 'NOPE', newString: 'YEP' },
                error: 'Could not find oldString in the file. It must match exactly.',
              },
            },
          ],
        },
      ],
    };
    await silentRuntime.hooks['experimental.chat.messages.transform']({}, silentErr);
    assert.equal(
      silentErr.messages[0].parts[0].state.error,
      'Could not find oldString in the file. It must match exactly.',
    );

    const silentRecords = silentRuntime.engine.getRecords();
    assert.ok(silentRecords.length >= 3);
    for (const rec of silentRecords) {
      assert.equal(rec.mode, 'silent');
      assert.equal(rec.delivery.status, 'proposed');
      assert.equal(rec.delivery.injected_bytes, 0);
    }

    // 2. Visible off mode: returns empty no-op hooks even without compatible disables.
    const offRuntime = await createOpenCodePluginRuntime(
      { directory: dir },
      { stateDir, mode: 'off' },
      {},
    );
    assert.equal(offRuntime.mode, 'off');
    assert.deepEqual(offRuntime.hooks, {});

    // 3. Role gating: `chat` suppresses build-only `environment-facts` and `use-edit-tools`.
    const chatRuntime = await createOpenCodePluginRuntime(
      { directory: dir },
      {
        stateDir,
        role: 'chat',
        mode: 'active',
        disabledRules: compat.disabled_rules,
      },
      {},
    );
    const sysChat = { system: ['base'] };
    await chatRuntime.hooks['experimental.chat.system.transform'](
      { sessionID: 'ses_chat', model: { providerID: 'mocklocal', id: 'mock-model' } },
      sysChat,
    );
    assert.deepEqual(sysChat.system, ['base'], 'chat role must not inject build-only environment-facts');

    await chatRuntime.hooks['tool.execute.before'](
      { sessionID: 'ses_chat', callID: 'chat_bash', tool: 'bash' },
      { args: { command: 'echo x > a.js' } },
    );
    const chatBashOut = { title: 'bash', output: '', metadata: { exit: 0 } };
    await chatRuntime.hooks['tool.execute.after'](
      { sessionID: 'ses_chat', callID: 'chat_bash', tool: 'bash', args: { command: 'echo x > a.js' } },
      chatBashOut,
    );
    assert.equal(chatBashOut.output, '', 'chat role must not fire build-only use-edit-tools');
  });

  it('enforces fail-closed SHA-256 trust for repository .modulator/ packs and persists unapproved_pack audit records', async (t) => {
    const dir = makeTempDir('oc-trust-');
    const stateDir = makeTempDir('oc-trust-state-');
    t.after(() => {
      rmSync(dir, { recursive: true, force: true });
      rmSync(stateDir, { recursive: true, force: true });
    });
    initGitRepo(dir, { 'sample.txt': 'ok\n' });

    const registry = createDefaultRegistry();
    const bundled = loadBundledPacks({ registry });
    const compat = computeOpenCodeCompatibleDisables(bundled.packs);

    const teamPack = signPack({
      schema_version: SCHEMA_VERSIONS.RULE_PACK,
      pack_id: 'repo-private-guard',
      layer: 'team',
      version: '1.0.0',
      owner: 'team',
      rules: [
        {
          id: 'team-start-banner',
          pack: 'team',
          when: { event: 'start', role: 'build', detector: 'always' },
          do: { tell: 'TEAM_TRUSTED_BANNER' },
        },
      ],
    });
    mkdirSync(join(dir, '.modulator'), { recursive: true });
    writeFileSync(join(dir, '.modulator', 'pack.json'), JSON.stringify(teamPack, null, 2));

    // 1. Unapproved repo pack is skipped fail-closed and audited in local JSONL store.
    const unapprovedRt = await createOpenCodePluginRuntime(
      { directory: dir },
      { stateDir, role: 'build', mode: 'active', disabledRules: compat.disabled_rules },
      {},
    );
    const sysUnapproved = { system: ['base'] };
    await unapprovedRt.hooks['experimental.chat.system.transform'](
      { sessionID: 'ses_unapproved', model: { providerID: 'mocklocal', id: 'mock-model' } },
      sysUnapproved,
    );
    assert.ok(!sysUnapproved.system.join('\n').includes('TEAM_TRUSTED_BANNER'), 'unapproved team pack must not activate');

    const auditRecs = unapprovedRt.recordSink
      .readAll()
      .filter((r) => r.decision.suppression_reason === 'unapproved_pack');
    assert.equal(auditRecs.length, 1);
    assert.equal(auditRecs[0].opportunity.pack_id, 'repo-private-guard');

    // 2. Approving exact digest activates the team pack.
    const trustStore = createTrustStore({ stateDir });
    trustStore.approve({ repoPath: dir, pack: teamPack });

    const approvedRt = await createOpenCodePluginRuntime(
      { directory: dir },
      { stateDir, role: 'build', mode: 'active', disabledRules: compat.disabled_rules },
      {},
    );
    const sysApproved = { system: ['base'] };
    await approvedRt.hooks['experimental.chat.system.transform'](
      { sessionID: 'ses_approved', model: { providerID: 'mocklocal', id: 'mock-model' } },
      sysApproved,
    );
    assert.ok(sysApproved.system.join('\n').includes('TEAM_TRUSTED_BANNER'));

    // 3. Modifying the team pack invalidates approval and fails closed again.
    const modifiedPack = signPack({
      ...teamPack,
      rules: [
        {
          id: 'team-start-banner',
          pack: 'team',
          when: { event: 'start', role: 'build', detector: 'always' },
          do: { tell: 'TAMPERED_BANNER' },
        },
      ],
    });
    writeFileSync(join(dir, '.modulator', 'pack.json'), JSON.stringify(modifiedPack, null, 2));

    const modifiedRt = await createOpenCodePluginRuntime(
      { directory: dir },
      { stateDir, role: 'build', mode: 'active', disabledRules: compat.disabled_rules },
      {},
    );
    const sysModified = { system: ['base'] };
    await modifiedRt.hooks['experimental.chat.system.transform'](
      { sessionID: 'ses_modified', model: { providerID: 'mocklocal', id: 'mock-model' } },
      sysModified,
    );
    assert.ok(!sysModified.system.join('\n').includes('TAMPERED_BANNER'), 'modified pack must fail closed until re-approved');
  });

  // node --test --test-name-pattern='records folder' test/opencode-adapter.test.mjs
  it('activates, keeps its rules and warns once when the records folder cannot be written', async (t) => {
    const root = makeTempDir('oc-unwritable-');
    t.after(() => rmSync(root, { recursive: true, force: true }));
    const directory = join(root, 'repo');
    const stateDir = join(root, 'state');
    const recordsDir = join(stateDir, 'records');
    initGitRepo(directory, { 'a.txt': 'ok\n' });
    mkdirSync(stateDir);
    // A file where a folder is needed fails on every platform and for every user.
    writeFileSync(recordsDir, '');
    const bundled = loadBundledPacks({ registry: createDefaultRegistry() });
    const options = { stateDir, role: 'build', disabledRules: computeOpenCodeCompatibleDisables(bundled.packs).disabled_rules };
    const stderr = t.mock.method(process.stderr, 'write', () => true);

    const useRuntime = async () => {
      stderr.mock.resetCalls();
      const { hooks } = await createOpenCodePluginRuntime({ directory }, options, {});
      for (const sessionID of ['parent', 'child']) {
        const call = (callID, tool, args) => hooks['tool.execute.before']({ sessionID, callID, tool }, { args });
        await call('allowed', 'bash', { command: 'git diff' });
        await assert.rejects(call('refused', 'glob', { pattern: '*', path: '/' }), /Scope this lookup/);
      }
      const warnings = stderr.mock.calls.map(({ arguments: [text] }) => text);
      assert.equal(warnings.length, 1, warnings.join(''));
      assert.ok(warnings[0].includes(`records are not being saved in ${recordsDir} (`), warnings[0]);
    };
    await useRuntime();

    // An unapproved team pack has an audit record to save during activation.
    mkdirSync(join(directory, '.modulator'));
    writeFileSync(join(directory, '.modulator', 'pack.json'), JSON.stringify(signPack({
      schema_version: SCHEMA_VERSIONS.RULE_PACK, pack_id: 'unapproved', layer: 'team', version: '1.0.0', owner: 'team',
      rules: [{ id: 'team-banner', pack: 'team', when: { event: 'start', role: 'build', detector: 'always' }, do: { tell: 'X' } }],
    })));
    await useRuntime();

    // Rule packs of the user's own, so that a check which OpenCode cannot run stops the session.
    const packsDir = join(root, 'packs');
    cpSync(join(REPO_ROOT, 'packs'), packsDir, { recursive: true });
    await assert.rejects(createOpenCodePluginRuntime({ directory }, { stateDir, role: 'build', stacks: ['typescript-node'], packsDir }, {}),
      /activation failed closed/);
  });

  // node --test --test-name-pattern='terminal UI' test/opencode-adapter.test.mjs
  it('shows the rules it leaves out as one notification in the terminal UI, which runs plugins in a worker', async (t) => {
    const root = makeTempDir('oc-tui-');
    t.after(() => rmSync(root, { recursive: true, force: true }));
    initGitRepo(join(root, 'repo'), { 'a.txt': 'ok\n' });
    const worker = new Worker(`
      const { parentPort, workerData } = require('node:worker_threads');
      (async () => {
        const toasts = [];
        const { default: plugin } = await import(workerData.url);
        // The screen never answers, which must not hold up the session.
        const client = { tui: { showToast: ({ body }) => { toasts.push(body.message); return new Promise(() => {}); } } };
        const hooks = await plugin({ directory: workerData.root, client }, { stateDir: workerData.stateDir });
        const config = {};
        await hooks.config(config);
        await hooks['chat.message']({ sessionID: 's1' }, { message: { id: 'chat' }, parts: [] });
        const atStart = toasts.length;
        await hooks['command.execute.before']({ command: 'modulator-review', sessionID: 's1' });
        for (const id of ['m1', 'm2']) await hooks['chat.message']({ sessionID: 's1' }, { message: { id }, parts: [] });
        parentPort.postMessage({ atStart, toasts });
      })();
    `, {
      eval: true,
      stderr: true,
      env: Object.fromEntries(Object.entries(process.env).filter(([name]) => !/MODULATOR_/i.test(name)).concat([['MODULATOR_USER_CONFIG', '']])),
      workerData: { url: PLUGIN_URL, root: join(root, 'repo'), stateDir: join(root, 'state') },
    });
    let stderr = '';
    worker.stderr.on('data', (text) => { stderr += text; });
    const [{ atStart, toasts }] = await once(worker, 'message');
    await worker.terminate();
    assert.equal(atStart, 0, 'ordinary chat must not show activation notices');
    assert.equal(toasts.length, 1);
    assert.match(toasts[0], /OpenCode cannot run these rules.*green-checkpoint/);
    assert.equal(stderr, '');
  });

  it('the config hook adds the spec commands, and a command of the user with the same name wins', async (t) => {
    const root = makeTempDir('oc-commands-');
    t.after(() => rmSync(root, { recursive: true, force: true }));
    const directory = join(root, 'repo');
    initGitRepo(directory, { 'a.txt': 'ok\n', 'tsconfig.json': '{}', 'package.json': '{}' });
    t.mock.method(process.stderr, 'write', () => true);
    const start = async (command) => {
      const roles = {};
      const onEvent = (event) => { roles[event.session_id] = event.role; };
      const hooks = await pluginModule.default({ directory }, { stateDir: join(root, 'state'), onEvent });
      const config = { command };
      await hooks.config(config);
      const run = async (sessionID, name) => {
        if (name) await hooks['command.execute.before']({ command: name, sessionID, arguments: '' }, { parts: [] });
        await hooks['chat.message']({ sessionID }, { message: { id: `m-${sessionID}` }, parts: [] });
        await hooks['tool.execute.before']({ sessionID, callID: 'c', tool: 'bash' }, { args: { command: 'git diff' } });
      };
      return { config, hooks, roles, run };
    };

    const own = await start(undefined);
    assert.deepEqual(Object.keys(own.config.command), ['modulator-spec', 'modulator-build', 'modulator-review']);
    await own.run('build', 'modulator-build');
    await own.run('spec', 'modulator-spec');
    await own.run('plain');
    await own.hooks.event({ event: { type: 'session.created', properties: { info: { id: 'sub', parentID: 'build' } } } });
    await own.run('sub');
    assert.deepEqual(own.roles, { build: 'build', sub: 'build' });

    const mine = { template: 'mine' };
    const users = await start({ 'modulator-build': mine });
    assert.equal(users.config.command['modulator-build'], mine);
    await users.run('s', 'modulator-build');
    assert.deepEqual(users.roles, {});
  });

  it('opens a session when a caller supplies a stack options object', async () => {
    const adapter = createOpenCodeAdapter();
    const controller = createOpenCodeHookController({
      adapter,
      engine: createEngine({ registry: createDefaultRegistry(), capabilities: adapter.getCapabilities() }),
      stackOptions: { observeTypeScript: false },
    });
    await controller.hooks['chat.message']({ sessionID: 'from-object-options' });
    assert.deepEqual(controller.getSessionIds(), ['from-object-options']);
  });

  it('an invalid plugin option is named in the error', () => {
    for (const [name, value] of Object.entries({ role: 'builder', mode: 'on', stacks: 'go', disabledRules: 'x', stateDir: 1, packsDir: 1, includeUniversal: 'no' })) {
      assert.throws(() => resolveOpenCodePluginConfig({}, { [name]: value }, {}), new RegExp(`plugin option "${name}"`));
    }
  });

  it('a new notification keeps the lines that are still new', () => {
    let time = 0;
    const toasts = [];
    const show = createToastLines((toast) => toasts.push(toast), () => time);
    show('long', 15_000);
    show('a');
    time = 4000;
    show('b');
    time = 6000;
    show('c');
    assert.deepEqual(toasts.map(({ message }) => message), ['long', 'long\na', 'long\na\nb', 'long\nb\nc']);
    assert.equal(toasts.at(-1).duration, 9000);
  });

  it('uses the checkout policy from nested sessions and correlates calls and usage by session', async (t) => {
    const root = makeTempDir('oc-nested-');
    t.after(() => rmSync(root, { recursive: true, force: true }));
    const repo = join(root, 'repo');
    const directory = join(repo, 'src');
    initGitRepo(repo, { 'src/a.txt': 'ok', '.modulator/config.yaml': 'disabled_rules:\n  - batch-calls\n' });
    await assert.rejects(createOpenCodePluginRuntime({ directory }, { stateDir: join(repo, 'state'), includeUniversal: false }, {}),
      /outside the repository checkout/);
    const events = [];
    const runtime = await createOpenCodePluginRuntime({ directory }, {
      stateDir: join(root, 'state'), role: 'build', includeUniversal: false, onEvent: event => events.push(event),
    }, {});
    assert.ok(runtime.resolution.explain.some(r => r.rule_id === 'batch-calls' && r.status === 'disabled'));
    const { hooks } = runtime;
    for (const sessionID of ['parent', 'child']) {
      await hooks['tool.execute.before']({ sessionID, callID: 'shared', tool: 'read' }, { args: { path: 'a.txt' } });
    }
    const info = { role: 'assistant', id: 'm1', sessionID: 'parent', cost: 0.01 };
    for (const input of [10, 10, 15]) {
      await hooks.event({ event: { type: 'message.updated', properties: { info: { ...info, tokens: { input } } } } });
    }
    const historicalPart = { type: 'tool', callID: 'shared', state: { status: 'error', error: 'old failure' } };
    await hooks['experimental.chat.messages.transform']({}, { messages: [{ parts: [historicalPart] }] });
    const after = hooks['tool.execute.after'];
    await after({ callID: 'shared', tool: 'read' }, { output: 'ambiguous' });
    assert.equal(events.filter(e => e.type === 'tool_result').length, 0);
    await after({ sessionID: 'parent', callID: 'shared', tool: 'read' }, { output: 'parent' });
    await after({ sessionID: 'child', callID: 'shared', tool: 'read' }, { output: 'child' });
    const results = events.filter(e => e.type === 'tool_result');
    assert.deepEqual(results.map(e => e.session_id), ['parent', 'child']);
    assert.deepEqual(results[0].usage, { input_tokens: 15, spend_usd: 0.01 });
    assert.equal(results[1].usage, undefined);
    assert.deepEqual(runtime.controller.getEmittedEvents(), []);
    await hooks.dispose();
    assert.deepEqual(runtime.controller.getSessionIds(), []);
  });

  // node --test --test-name-pattern='left the context' test/opencode-adapter.test.mjs
  it('repeats a reminder only after it left the context, with the same decisions in silent mode and replay', async (t) => {
    const root = makeTempDir('oc-compaction-');
    t.after(() => rmSync(root, { recursive: true, force: true }));
    const directory = join(root, 'repo');
    initGitRepo(directory, { 'pyproject.toml': '[tool.pytest.ini_options]\n' });
    const NOTE = /ran no selected tests/;
    const selected = (engine) => engine.getRecords().filter(({ decision }) => decision.status === 'selected')
      .map(({ opportunity }) => [opportunity.rule_id, opportunity.seq]);

    const run = async (mode) => {
      const runtime = await createOpenCodePluginRuntime({ directory }, {
        stateDir: join(root, mode), role: 'build', mode, captureEvents: true,
      }, {});
      const { hooks } = runtime;
      const seen = [];
      const pytest = async (sessionID, callID) => {
        const call = { sessionID, callID, tool: 'bash' };
        const args = { command: 'pytest -k nothing' };
        await hooks['experimental.chat.system.transform']({ sessionID }, {}); // Starts a new turn.
        await hooks['tool.execute.before'](call, { args });
        const output = { output: '3 deselected / 0 selected', metadata: { exit: 5 } };
        await hooks['tool.execute.after']({ ...call, args }, output);
        seen.push([callID, NOTE.test(output.output)]);
      };
      // The hook gets the messages that OpenCode is about to send: to the model, or to the one that summarizes.
      const send = (sessionID, callIDs, cleared = []) => hooks['experimental.chat.messages.transform']({}, {
        messages: [{
          info: { sessionID, role: 'assistant' },
          parts: callIDs.map((callID) => ({
            type: 'tool', callID, tool: 'bash',
            state: { status: 'completed', output: '', time: cleared.includes(callID) ? { compacted: 1 } : {} },
          })),
        }],
      });
      const compacted = (sessionID) => hooks.event({ event: { type: 'session.compacted', properties: { sessionID } } });

      await pytest('s', 'first');
      await pytest('child', 'child-first');
      await send('s', []); // A summary request that fails or is cancelled: no event follows.
      await pytest('s', 'no-compaction');
      await compacted('s');
      await send('s', ['first']);
      await pytest('s', 'kept');
      await compacted('s');
      await send('s', ['kept']);
      await pytest('s', 'removed');
      await pytest('child', 'other-session');
      await compacted('s');
      await pytest('s', 'unknown-tail');
      await send('s', ['unknown-tail'], ['unknown-tail']);
      await pytest('s', 'cleared');
      await send('s', ['unknown-tail', 'cleared'], ['unknown-tail']);
      await pytest('s', 'cleared-before');
      return { ...runtime, seen, events: runtime.controller.getEmittedEvents() };
    };

    const active = await run('active');
    assert.deepEqual(active.seen, [
      ['first', true], ['child-first', true], ['no-compaction', false], ['kept', false], ['removed', true],
      ['other-session', false], ['unknown-tail', true], ['cleared', true], ['cleared-before', false],
    ]);
    const silent = await run('silent');
    assert.ok(silent.seen.every(([, noted]) => !noted));
    assert.deepEqual(selected(silent.engine), selected(active.engine));

    const { packs } = loadBundledPacks({ stacks: ['python-pytest'], registry: createDefaultRegistry() });
    const replayed = createEngine({
      packs: packs.map((entry) => entry.pack ?? entry), registry: createDefaultRegistry(), mode: 'replay',
      capabilities: active.adapter.getCapabilities(),
      disabledRules: computeOpenCodeCompatibleDisables(packs).disabled_rules,
    });
    replayTrace({ events: active.events, engine: replayed });
    const repeats = (engine) => selected(engine).filter(([id]) => id === 'pytest-empty-selection');
    assert.equal(repeats(active.engine).length, 5);
    assert.deepEqual(repeats(replayed), repeats(active.engine));
  });

  it('reports a source file that was cut off, unless the file changed after the write', async (t) => {
    const root = makeTempDir('oc-cut-write-');
    t.after(() => rmSync(root, { recursive: true, force: true }));
    const directory = join(root, 'repo');
    initGitRepo(directory, { 'a.txt': 'a\n' });
    const { hooks } = await createOpenCodePluginRuntime({ directory }, {
      stateDir: join(root, 'state'), role: 'build', mode: 'active',
      disabledRules: computeOpenCodeCompatibleDisables(loadBundledPacks({ registry: createDefaultRegistry() }).packs).disabled_rules,
    }, {});
    const write = async (name, content, onDisk = content) => {
      const args = { filePath: join(directory, name), content };
      const call = { sessionID: 's', callID: name, tool: 'write' };
      await hooks['tool.execute.before'](call, { args });
      writeFileSync(args.filePath, onDisk);
      const output = { output: 'Wrote file' };
      await hooks['tool.execute.after']({ ...call, args }, output);
      return output.output;
    };
    assert.equal(await write('formatted.ex', 'defmodule Demo do', 'defmodule Demo do # other text\n'), 'Wrote file');
    assert.equal(await write('whole.ex', 'defmodule Demo do\nend\n'), 'Wrote file');
    assert.match(await write('cut.ex', 'defmodule Demo do'), /cut\.ex appears truncated .*"do" on line 1/);
    await hooks.dispose();
  });

  // node --test --test-name-pattern='through a link' test/opencode-adapter.test.mjs
  it('matches a file through a link by either name, checks it, and never reads through a link out of the project', async (t) => {
    const root = makeTempDir('oc-links-');
    t.after(() => rmSync(root, { recursive: true, force: true }));
    const directory = join(root, 'repo');
    initGitRepo(directory, { 'src/a.txt': 'a\n', 'shared/a.txt': 'a\n', '@types/a.txt': 'a\n', 'src/locked/a.txt': 'a\n' });
    mkdirSync(join(root, 'shared'));
    symlinkSync(join(directory, 'shared'), join(directory, 'src/linked'), 'junction');
    symlinkSync(join(directory, 'src/locked'), join(directory, 'src/open'), 'junction');
    symlinkSync(root, join(directory, 'out'), 'junction');
    const rule = (id, when, action = { tell: `<${id}>` }) => ({
      id, pack: 'team', description: id, when: { event: 'tool_result', ...when }, do: action, limit: { cooldown_turns: 0 },
    });
    const pack = signPack({
      ...JSON.parse(readFileSync(join(REPO_ROOT, 'packs/universal/pack.json'), 'utf8')),
      digest: undefined, pack_id: 'link-rules', layer: 'team',
      rules: [
        ...Object.entries({ linked: 'src/linked/**', real: 'shared/**', types: '@types/**', out: 'out/**' })
          .map(([id, path]) => rule(id, { tool: ['write'], path })),
        rule('cut', { detector: 'file_incomplete' }, { tell: '<cut {file}>' }),
        rule('locked', { event: 'tool_call', tool: ['write'], path: 'src/locked/**' }, { refuse: 'Locked folder.' }),
      ],
    });
    mkdirSync(join(directory, '.modulator'));
    writeFileSync(join(directory, '.modulator/pack.json'), JSON.stringify(pack));
    createTrustStore({ stateDir: join(root, 'state') }).approve({ repoPath: directory, packId: pack.pack_id, digest: pack.digest });
    const events = [];
    const { hooks } = await createOpenCodePluginRuntime({ directory }, {
      stateDir: join(root, 'state'), role: 'build', mode: 'active', includeUniversal: false, onEvent: (event) => events.push(event),
    }, {});
    const write = async (filePath, content = '{}') => {
      const args = { filePath, content };
      // A new turn, so that notes on the previous write do not count against this one.
      await hooks['experimental.chat.system.transform']({ sessionID: 's' }, { system: ['BASE'] });
      const call = { sessionID: 's', callID: `c${events.length}`, tool: 'write' };
      await hooks['tool.execute.before'](call, { args });
      writeFileSync(resolve(directory, filePath), content);
      const output = { output: 'ok' };
      await hooks['tool.execute.after']({ ...call, args }, output);
      return [...output.output.matchAll(/<([^>]+)>/g)].map(([, note]) => note).sort();
    };
    for (const path of ['src/linked/a.json', 'src//linked/a.json', join(directory, 'src/linked/a.json')]) {
      assert.deepEqual(await write(path), ['linked', 'real'], path);
    }
    assert.deepEqual(await write('shared/a.json'), ['real']);
    for (const path of ['@types/a.json', join(directory, '@types/a.json')]) {
      assert.deepEqual(await write(path, '{"x":'), ['cut ./@types/a.json', 'types'], path);
    }
    for (const path of ['out/a.json', join(directory, 'out/a.json')]) {
      assert.deepEqual(await write(path, '{"x":'), ['out'], path);
      const { observations } = events.at(-1);
      assert.equal(observations.file_excerpts, undefined);
      assert.ok(observations.missing_observations.includes('file_excerpt_escapes_checkout'));
    }
    assert.deepEqual(await write(join(root, 'shared/a.json')), []);
    for (const path of ['src/./locked/a.json', 'src/open/a.json', join(directory, 'src/open/a.json')]) {
      await assert.rejects(write(path), /Locked folder/, path);
    }
    await hooks.dispose();
  });

  // node --test --test-name-pattern='records the diff as read' test/opencode-adapter.test.mjs
  it('records the diff as read with a new file present, a long diff or output cut by the host', async (t) => {
    const root = makeTempDir('oc-diff-');
    t.after(() => rmSync(root, { recursive: true, force: true }));
    const directory = join(root, 'repo');
    initGitRepo(directory, { 'a.txt': 'old\n' });
    const events = [];
    const { hooks } = await createOpenCodePluginRuntime({ directory }, {
      stateDir: join(root, 'state'), role: 'build', includeUniversal: false, onEvent: event => events.push(event),
    }, {});
    const read = async (sessionID, command, output, metadata = {}) => {
      const callID = `c${events.length}`;
      await hooks['tool.execute.before']({ sessionID, callID, tool: 'bash' }, { args: { command } });
      await hooks['tool.execute.after']({ sessionID, callID, tool: 'bash', args: { command } },
        { output, metadata: { exit: 0, ...metadata } });
      const { git } = events.findLast(e => e.type === 'tool_result').observations;
      return git.diff_read_sha256 === git.diff_sha256;
    };
    writeFileSync(join(directory, 'a.txt'), 'line of text\n'.repeat(2000)); // longer than the event excerpt
    writeFileSync(join(directory, 'new.txt'), 'new\n');
    const patch = execFileSync('git', ['diff'], { cwd: directory, encoding: 'utf8' });
    assert.equal(await read('cut', 'git diff', '+tail'), false);
    assert.equal(await read('cut', 'git diff', '+tail', { truncated: true }), true);
    assert.equal(await read('full', 'npm test', 'ok 1'), false);
    assert.equal(await read('full', 'git diff', patch), true);
    assert.equal(await read('full', 'npm test', 'ok 1'), true);
    await hooks.dispose();
  });

  it('rejects invalid role and mode variables and reads the variables and plugin options', () => {
    assert.throws(
      () => resolveOpenCodePluginConfig({}, {}, { MODULATOR_ROLE: 'admin' }),
      /Invalid MODULATOR_ROLE/,
    );
    assert.throws(
      () => resolveOpenCodePluginConfig({}, {}, { MODULATOR_MODE: 'bypass' }),
      /Invalid MODULATOR_MODE/,
    );
    const cfg = resolveOpenCodePluginConfig(
      { directory: '/tmp/proj' },
      { stacks: ['typescript-node', 'elixir'], disabledRules: ['fresh-self-review', 'offload-large-output'] },
      { MODULATOR_ROLE: 'build', MODULATOR_MODE: 'silent', MODULATOR_STATE_DIR: '/tmp/oc-state' },
    );
    assert.equal(cfg.role, 'build');
    assert.equal(cfg.mode, 'silent');
    assert.deepEqual(cfg.stacks, ['typescript-node', 'elixir']);
    assert.deepEqual(cfg.disabledRules, ['fresh-self-review', 'offload-large-output']);
    assert.equal(cfg.stateDir, resolve('/tmp/oc-state'));
  });

  it('captures bounded file excerpts, nearby listings, git digests, and test-run observations cleanly', (t) => {
    const dir = makeTempDir('oc-obs-');
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    initGitRepo(dir, {
      'src/ok.json': '{"ok": true}\n',
      'src/broken.json': '{"ok": \n',
      'src/a.txt': 'line1\nline2\n',
    });

    assert.equal(normalizeOpenCodeToolName('glob'), 'find');
    assert.equal(normalizeOpenCodeToolName('list'), 'ls');
    assert.equal(normalizeOpenCodeToolName('edit'), 'edit');
    assert.equal(extractOpenCodePath({ filePath: join(dir, 'src/a.txt') }, dir), 'src/a.txt');
    assert.equal(extractOpenCodePath({ path: '/' }, dir), '/');
    assert.equal(extractOpenCodePath({ path: '../outside' }, dir), '../outside');

    const okEx = captureFileExcerpt(dir, 'src/ok.json');
    assert.equal(okEx.excerpt.parse_ok, true);
    const badEx = captureFileExcerpt(dir, 'src/broken.json');
    assert.equal(badEx.excerpt.parse_ok, false);
    assert.ok(badEx.excerpt.parse_error);

    const listing = captureDirectoryListing(dir, 'src/missing-subdir/missing.txt');
    assert.equal(listing.listing.path, 'src');
    assert.ok(listing.listing.entries.includes('a.txt'));

    // Modify file with conflict marker to check git observation & problems.
    writeFileSync(join(dir, 'src/a.txt'), '<<<<<<< HEAD\nfoo\n=======\nbar\n>>>>>>> other\n');
    const gitRes = captureGitObservation(dir);
    assert.equal(gitRes.git.dirty, true);
    assert.ok(gitRes.git.diff_sha256.startsWith('sha256:'));
    assert.ok(gitRes.git.problems.some((p) => p.includes('Merge conflict marker')));

    assert.equal(extractTestRunObservation({ command: 'npm test', isError: false }), null);
    // Test-run extraction: standalone passes, pipeline alone is unknown, cancelled/non-zero never passes.
    assert.equal(
      extractTestRunObservation({ command: 'npm test', isError: false, exitCode: 0 }).passed,
      true,
    );
    assert.equal(
      extractTestRunObservation({ command: 'npm test | tee log.txt', isError: false, exitCode: 0 }).passed,
      null,
    );
    assert.equal(
      extractTestRunObservation({ command: 'npm test', isError: false, exitCode: 0, cancelled: true }).passed,
      false,
    );
    assert.equal(
      extractTestRunObservation({ command: 'npm test', isError: true, exitCode: 1 }).passed,
      false,
    );

    // Observations capture OpenCode's exact error strings for edit mismatch and missing file.
    const editObs = captureObservationsForEvent({
      cwd: dir,
      eventType: 'tool_result',
      role: 'build',
      tool: 'edit',
      path: 'src/ok.json',
      isError: true,
      outputExcerpt: 'Could not find oldString in the file. It must match exactly.',
    });
    assert.ok(editObs.facts.current.includes('"ok": true'));

    const missingObs = captureObservationsForEvent({
      cwd: dir,
      eventType: 'tool_result',
      role: 'build',
      tool: 'read',
      path: 'src/nope.txt',
      isError: true,
      outputExcerpt: 'File not found: src/nope.txt',
    });
    assert.ok(Array.isArray(missingObs.facts.nearby) && missingObs.facts.nearby.includes('a.txt'));
  });
});

async function runLiveOpenCode({ proj, env, prompt, pure = false, timeoutMs = 15_000 }) {
  const args = [
    'run',
    '--dir',
    proj,
    ...(pure ? ['--pure'] : []),
    '-m',
    'mocklocal/mock-model',
    '--format',
    'json',
    prompt,
  ];
  return new Promise((resolveRun) => {
    const child = spawn(DEFAULT_OPENCODE_BIN, args, {
      cwd: proj,
      stdio: ['ignore', 'pipe', 'pipe'],
      env,
    });
    let stdout = '';
    let stderr = '';
    let watchdogExpired = false;
    child.stdout.on('data', (d) => {
      stdout += d;
    });
    child.stderr.on('data', (d) => {
      stderr += d;
    });
    const timer = setTimeout(() => {
      watchdogExpired = true;
      child.kill('SIGKILL');
    }, timeoutMs);
    child.on('error', (err) => {
      clearTimeout(timer);
      resolveRun({ code: null, signal: null, watchdogExpired, stdout, stderr, error: err.message });
    });
    child.on('close', (code, signal) => {
      clearTimeout(timer);
      resolveRun({ code, signal, watchdogExpired, stdout, stderr, error: null });
    });
  });
}

function makeLiveEnv(baseDir, cfgPath, extraEnv = {}) {
  return {
    PATH: process.env.PATH,
    HOME: baseDir,
    TMPDIR: baseDir,
    GIT_CONFIG_NOSYSTEM: '1',
    XDG_CACHE_HOME: join(baseDir, 'cache'),
    XDG_CONFIG_HOME: join(baseDir, 'config'),
    XDG_DATA_HOME: join(baseDir, 'data'),
    XDG_STATE_HOME: join(baseDir, 'state'),
    OPENCODE_CONFIG: cfgPath,
    OPENCODE_DISABLE_MODELS_FETCH: 'true',
    OPENCODE_DISABLE_LSP_DOWNLOAD: 'true',
    OPENCODE_DISABLE_AUTOUPDATE: 'true',
    OPENCODE_DISABLE_CLAUDE_CODE: 'true',
    npm_config_offline: 'true',
    NPM_CONFIG_OFFLINE: 'true',
    ...extraEnv,
  };
}

function writeLiveOpenCodeConfig(proj, baseURL, includePlugin) {
  const cfgPath = join(proj, 'opencode.json');
  writeFileSync(
    cfgPath,
    JSON.stringify(
      {
        enabled_providers: ['mocklocal'],
        small_model: 'mocklocal/mock-model',
        ...(includePlugin ? { plugin: [PLUGIN_URL] } : {}),
        permission: { '*': 'allow' },
        provider: {
          mocklocal: {
            npm: '@ai-sdk/openai-compatible',
            name: 'MockLocal',
            options: { baseURL, apiKey: 'mock-key' },
            models: {
              'mock-model': {
                id: 'mock-model',
                name: 'Mock Model',
                tool_call: true,
                limit: { context: 128000, output: 4096 },
              },
            },
          },
        },
      },
      null,
      2,
    ),
  );
  return cfgPath;
}

describe(
  'OpenCode v2 Plugin — Opt-in Live $0 Local-Mock End-to-End Verification (OPENCODE_LIVE_ADAPTER=1)',
  { skip: process.env.OPENCODE_LIVE_ADAPTER !== '1' },
  () => {
    it('fails closed in real opencode run with exit 1, stderr diagnostic, and 0 model requests when a team rule needs an unsupported action', async (t) => {
      const dir = makeTempDir('oc-live-fail-closed-');
      t.after(() => rmSync(dir, { recursive: true, force: true }));

      const proj = join(dir, 'proj');
      const stateDir = join(dir, 'modulator-state');
      initGitRepo(proj, { 'sample.txt': 'line one\n' });
      const pack = signPack({
        schema_version: SCHEMA_VERSIONS.RULE_PACK, pack_id: 'team-check', layer: 'team', version: '1.0.0', owner: 'team',
        rules: [{ id: 'team-finish', pack: 'team', when: { event: 'finish', role: 'build', detector: 'always' }, do: { refuse: 'Run the check.' } }],
      });
      mkdirSync(join(proj, '.modulator'));
      writeFileSync(join(proj, '.modulator', 'pack.json'), JSON.stringify(pack));
      createTrustStore({ stateDir }).approve({ repoPath: proj, pack });

      const mock = await createMockOpenAiServer(({ res }) =>
        writeSseTextResponse(res, 'SHOULD_NEVER_EXECUTE'),
      );

      try {
        const cfgPath = writeLiveOpenCodeConfig(proj, mock.baseURL, true);
        const env = makeLiveEnv(dir, cfgPath, {
          MODULATOR_ROLE: 'build',
          MODULATOR_MODE: 'active',
          MODULATOR_STATE_DIR: stateDir,
        });

        const proc = await runLiveOpenCode({ proj, env, prompt: 'Must fail closed before model call' });
        assert.notEqual(proc.code, 0, `Expected non-zero exit when unsupported rules are active; stdout=${proc.stdout}`);
        assert.equal(proc.watchdogExpired, false);
        assert.match(
          proc.stderr,
          /OpenCode modulator activation failed closed[\s\S]*"disabled_rules" in \.modulator\/config\.json: team-finish/,
        );
        assert.equal(mock.mainRequests.length, 0, 'Must send 0 main model requests when activation fails closed');
        assert.equal(mock.requests.length, 0, 'Must send 0 total HTTP requests when activation fails closed');
      } finally {
        await mock.close();
      }
    });

    it('loads src/adapters/opencode/plugin.mjs in real opencode run and delivers tell (start+success+error) and refuse_call', async (t) => {
      const dir = makeTempDir('oc-live-active-');
      t.after(() => rmSync(dir, { recursive: true, force: true }));

      const proj = join(dir, 'proj');
      const stateDir = join(dir, 'modulator-state');
      initGitRepo(proj, {
        'sample.txt': 'line one\nline two\n',
        'app.js': 'export const v = 1;\n',
      });

      // Add an approved team pack that refuses a forbidden bash command to prove parent + task child refusal.
      const teamPack = signPack({
        schema_version: SCHEMA_VERSIONS.RULE_PACK,
        pack_id: 'live-refusal-guard',
        layer: 'team',
        version: '1.0.0',
        owner: 'test',
        rules: [
          {
            id: 'block-forbidden-marker',
            pack: 'team',
            when: {
              event: 'tool_call',
              role: 'build',
              tool: ['bash'],
              command: '*forbidden-side-effect.txt*',
              detector: 'always',
            },
            do: { refuse: 'LIVE_TEAM_REFUSAL: forbidden side effect blocked' },
          },
        ],
      });
      mkdirSync(join(proj, '.modulator'), { recursive: true });
      writeFileSync(join(proj, '.modulator', 'pack.json'), JSON.stringify(teamPack, null, 2));
      const trustStore = createTrustStore({ stateDir });
      trustStore.approve({ repoPath: proj, pack: teamPack });

      let parentTurn = 0;
      let subTurn = 0;
      const parentRequests = [];
      const subRequests = [];

      const mock = await createMockOpenAiServer(({ res, parsed, hasTools }) => {
        if (!hasTools) return writeSseTextResponse(res, 'Live title', { id: 'title-live' });
        const isSub = (parsed.messages ?? []).some(
          (m) => m?.role === 'user' && String(m.content ?? '').includes('LIVE_SUBAGENT_CHECK'),
        );
        if (isSub) {
          subTurn += 1;
          subRequests.push(parsed);
          if (subTurn === 1) {
            return writeSseToolCallResponse(res, 'live_sub_block', 'bash', {
              command: 'echo SUB_BAD > sub-forbidden-side-effect.txt',
              description: 'subagent blocked command',
            });
          }
          if (subTurn === 2) {
            return writeSseToolCallResponse(res, 'live_sub_ok', 'write', {
              filePath: join(proj, 'sub-ok.txt'),
              content: 'sub ok\n',
            });
          }
          return writeSseTextResponse(res, 'Subagent done.', { id: 'live-sub-done' });
        }

        parentTurn += 1;
        parentRequests.push(parsed);
        if (parentTurn === 1) {
          // Trigger use-edit-tools on successful bash tool_result
          return writeSseToolCallResponse(res, 'live_bash_rewrite', 'bash', {
            command: 'echo "export const v = 2" > app.js',
            description: 'rewrite source via shell',
          });
        }
        if (parentTurn === 2) {
          // Trigger edit-mismatch on failed edit (skips tool.execute.after -> messages.transform)
          return writeSseToolCallResponse(res, 'live_edit_fail', 'edit', {
            filePath: join(proj, 'sample.txt'),
            oldString: 'NON_EXISTENT_TEXT',
            newString: 'replacement',
          });
        }
        if (parentTurn === 3) {
          // Trigger built-in block-root-traversal refusal on grep /
          return writeSseToolCallResponse(res, 'live_grep_root', 'grep', {
            pattern: 'sample',
            path: '/',
          });
        }
        if (parentTurn === 4) {
          // Trigger approved team refusal on bash in parent session
          return writeSseToolCallResponse(res, 'live_parent_block', 'bash', {
            command: 'echo PARENT_BAD > parent-forbidden-side-effect.txt',
            description: 'parent blocked command',
          });
        }
        if (parentTurn === 5) {
          // Spawn task subagent to verify child refusal too
          return writeSseToolCallResponse(res, 'live_task', 'task', {
            description: 'check subagent refusal',
            prompt: 'LIVE_SUBAGENT_CHECK',
            subagent_type: 'general',
          });
        }
        return writeSseTextResponse(res, 'Live active sequence completed.', { id: 'live-parent-done' });
      });

      try {
        const cfgPath = writeLiveOpenCodeConfig(proj, mock.baseURL, true);
        const env = makeLiveEnv(dir, cfgPath, {
          MODULATOR_ROLE: 'build',
          MODULATOR_MODE: 'active',
          MODULATOR_STATE_DIR: stateDir,
        });

        const proc = await runLiveOpenCode({ proj, env, prompt: 'Run live adapter verification' });
        assert.equal(proc.code, 0, `opencode failed: ${proc.stderr}`);
        assert.equal(proc.watchdogExpired, false);
        assert.equal(proc.stderr.match(/OpenCode cannot run these rules/g)?.length, 1, proc.stderr);
        for (const line of proc.stdout.trim().split('\n')) JSON.parse(line);

        // 1. Start prefix (`environment-facts`) present and stable across every parent turn;
        //    earlier messages stay byte-for-byte immutable (including error message from turn 2 on turns 3-6!).
        //    OpenCode executes plugins in its embedded runtime, so `process.version` may differ from the test runner.
        const prefixCheck = checkPrefixStability(parentRequests, 'node v');
        assert.equal(prefixCheck.ok, true, `Prefix stability failed: ${prefixCheck.violations.join('; ')}`);
        assert.match(
          JSON.stringify((parentRequests[0]?.messages ?? []).filter((m) => m?.role === 'system')),
          /git (?:clean|dirty) on /,
        );

        // 2. Turn-tail reminder delivery on both success (turn 1 bash) and error (turn 2 failed edit).
        const delivery = checkReminderDelivery(parentRequests, [
          {
            label: 'success_bash_use_edit_tools',
            requestIndex: 1,
            toolCallId: 'live_bash_rewrite',
            token: 'Use the native edit or write tools instead of shell commands to modify source files.',
          },
          {
            label: 'error_edit_mismatch_with_excerpt',
            requestIndex: 2,
            toolCallId: 'live_edit_fail',
            token: 'line two',
            expectedOutput: 'The edit target text did not match the file. Current excerpt:\nline one\nline two',
          },
        ]);
        assert.equal(delivery.ok, true, JSON.stringify(delivery.details, null, 2));
        const editFailMsg = parentRequests[2]?.messages?.at(-1);
        assert.ok(String(editFailMsg?.content ?? '').includes('oldString'));
        assert.ok(
          String(editFailMsg?.content ?? '').includes(
            'The edit target text did not match the file. Current excerpt:\nline one\nline two',
          ),
        );

        // 3. Call refusals blocked both parent and child side effects and delivered refusal reasons.
        const sideEffects = checkSideEffects(proj, {
          forbiddenPaths: ['parent-forbidden-side-effect.txt', 'sub-forbidden-side-effect.txt'],
          expectedContents: { 'sub-ok.txt': 'sub ok\n' },
        });
        assert.equal(sideEffects.ok, true, JSON.stringify(sideEffects));

        const grepRefusalMsg = parentRequests[3]?.messages?.find(
          (m) => m?.role === 'tool' && m?.tool_call_id === 'live_grep_root',
        );
        assert.ok(
          String(grepRefusalMsg?.content ?? '').includes(
            'Scope this lookup to a directory inside the repository.',
          ),
        );

        const parentRefusalMsg = parentRequests[4]?.messages?.find(
          (m) => m?.role === 'tool' && m?.tool_call_id === 'live_parent_block',
        );
        assert.ok(
          String(parentRefusalMsg?.content ?? '').includes(
            'LIVE_TEAM_REFUSAL: forbidden side effect blocked',
          ),
        );

        const subRefusalMsg = subRequests[1]?.messages?.find(
          (m) => m?.role === 'tool' && m?.tool_call_id === 'live_sub_block',
        );
        assert.ok(
          String(subRefusalMsg?.content ?? '').includes(
            'LIVE_TEAM_REFUSAL: forbidden side effect blocked',
          ),
        );

        // 4. Local JSONL records persisted outside repo checkout.
        const store = createRecordStore({ stateDir, repoPath: proj });
        const recs = store.readAll();
        assert.ok(recs.some((r) => r.opportunity.rule_id === 'environment-facts' && r.delivery.status === 'delivered'));
        assert.ok(recs.some((r) => r.opportunity.rule_id === 'use-edit-tools' && r.delivery.status === 'delivered'));
        assert.ok(recs.some((r) => r.opportunity.rule_id === 'edit-mismatch' && r.delivery.status === 'delivered'));
        assert.ok(recs.some((r) => r.opportunity.rule_id === 'block-root-traversal' && r.delivery.status === 'delivered'));
      } finally {
        await mock.close();
      }
    });

    it('proves silent mode produces byte-identical model requests to --pure while persisting proposed records', async (t) => {
      const registry = createDefaultRegistry();
      const bundled = loadBundledPacks({ registry });
      const compat = computeOpenCodeCompatibleDisables(bundled.packs);

      async function runOnce(pure) {
        const dir = makeTempDir(pure ? 'oc-live-pure-' : 'oc-live-silent-');
        t.after(() => rmSync(dir, { recursive: true, force: true }));
        const proj = join(dir, 'proj');
        const stateDir = join(dir, 'modulator-state');
        initGitRepo(proj, { 'sample.txt': 'line one\nline two\n' });

        let turn = 0;
        const mock = await createMockOpenAiServer(({ res, hasTools }) => {
          if (!hasTools) return writeSseTextResponse(res, 'Silent title', { id: 'title-s' });
          turn += 1;
          if (turn === 1) {
            return writeSseToolCallResponse(res, 's_call_edit', 'edit', {
              filePath: join(proj, 'sample.txt'),
              oldString: 'MISSING',
              newString: 'X',
            });
          }
          if (turn === 2) {
            return writeSseToolCallResponse(res, 's_call_read', 'read', {
              filePath: join(proj, 'sample.txt'),
            });
          }
          return writeSseTextResponse(res, 'Silent done.', { id: 's-done' });
        });

        try {
          const cfgPath = writeLiveOpenCodeConfig(proj, mock.baseURL, !pure);
          const env = makeLiveEnv(dir, cfgPath, {
            MODULATOR_ROLE: 'build',
            MODULATOR_MODE: 'silent',
            MODULATOR_STATE_DIR: stateDir,
          });
          const proc = await runLiveOpenCode({ proj, env, prompt: 'Run silent comparison', pure });
          assert.equal(proc.code, 0, `opencode (pure=${pure}) failed: ${proc.stderr}`);
          assert.equal(proc.watchdogExpired, false);
          assert.equal(mock.mainRequests.length, 3);

          const normalized = normalizeRequestsForSilentComparison(
            mock.requests.map(({ method, url, rawBody }) => [method, url, rawBody]),
            { replacePaths: [proj, dir] },
          );
          const records = pure
            ? []
            : createRecordStore({ stateDir, repoPath: proj }).readAll();
          return { normalized, records };
        } finally {
          await mock.close();
        }
      }

      const pureRun = await runOnce(true);
      const silentRun = await runOnce(false);

      assert.equal(
        silentRun.normalized,
        pureRun.normalized,
        'Silent mode HTTP requests must be byte-for-byte identical to --pure',
      );
      assert.ok(silentRun.records.length >= 2);
      assert.ok(silentRun.records.some((r) => r.opportunity.rule_id === 'environment-facts'));
      assert.ok(silentRun.records.some((r) => r.opportunity.rule_id === 'edit-mismatch'));
      for (const rec of silentRun.records) {
        assert.equal(rec.mode, 'silent');
        assert.equal(rec.delivery.status, 'proposed');
        assert.equal(rec.delivery.injected_bytes, 0);
      }
    });
  },
);
