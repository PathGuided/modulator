// Hermes provides tool and lifecycle hooks. The same host-independent controller
// as modulator-harness supplies observations, budgets, notes and refusals.
import { join, resolve } from 'node:path';
import { RUN_MODE_SET } from '../../contracts/index.mjs';
import { createEngine } from '../../core/index.mjs';
import { createDefaultRegistry } from '../../detectors/index.mjs';
import {
  createTrustStore, defaultRecordsDir, defaultStateDir, discoverPacks, enginePackOptions,
  formatUnsupportedRules, resolvePacks,
} from '../../packs/index.mjs';
import { disabledRuleOptions, parseCommaList, parseStackChoice, pickEnv } from '../env.mjs';
import {
  buildPiAdapterCapabilities, checkoutRoot, createPiAdapter, createPiHookController, isPathOutsideCheckout,
} from '../pi/index.mjs';
import { createAdapterRecordStore } from '../records.mjs';
import { fileCheckRules, stackDigestRoles } from '../stack-session.mjs';

export function buildHermesAdapterCapabilities() {
  return buildPiAdapterCapabilities({
    adapter_id: 'hermes', display_name: 'Hermes Agent', adapter_version: '1.0.0',
    capabilities: { change_input: false, isolated_review: false, cancel_observation: false },
  });
}

function toolEvent({ tool_name, tool_call_id, args = {} }) {
  const event = { toolCallId: tool_call_id || undefined, input: args };
  switch (tool_name) {
    case 'terminal': return { ...event, toolName: 'bash' };
    case 'read_file': return { ...event, toolName: 'read' };
    case 'write_file': return { ...event, toolName: 'write' };
    case 'search_files': return { ...event, toolName: args.target === 'files' ? 'find' : 'grep' };
    case 'patch': return {
      ...event, toolName: 'edit',
      input: { ...args, oldText: args.old_string, newText: args.new_string },
    };
    default: return { ...event, toolName: tool_name };
  }
}

async function toolResult(controller, request) {
  const event = toolEvent(request);
  const raw = request.result;
  let data;
  try { data = JSON.parse(raw); } catch { /* Some tools return plain text. */ }
  // A failed read can have an empty content field and a useful error string.
  const field = ['output', 'content', 'diff'].find(key => typeof data?.[key] === 'string' && data[key]);
  const text = field ? data[field] : raw;
  const exitCode = data?.exit_code;
  // A background launch or a missing exit code cannot verify a command.
  const isError = request.status === 'error' || Boolean(data?.error) || data?.success === false ||
    (event.toolName === 'bash' && (exitCode !== 0 || event.input.background === true));
  const changed = await controller.onToolResult({
    ...event, isError, exitCode, content: [{ type: 'text', text }],
  });
  if (!changed) return {};
  const [first, ...notes] = changed.content.map(part => part.text);
  if (data && typeof data === 'object' && !Array.isArray(data)) {
    // Keep guidance separate from file contents, diffs and command output.
    if (field) data[field] = first;
    if (field || first === raw) {
      if (notes.length) data.modulator_note = notes.join('\n\n');
      return { result: JSON.stringify(data) };
    }
  }
  return { result: [first, ...notes].join('\n\n') };
}

async function openSession({ cwd, session_id, model }, env, session) {
  const warn = message => session.warnings.push(message);
  const option = key => pickEnv(env, 'HERMES_MODULATOR_' + key, 'MODULATOR_' + key)?.trim();
  const explicitMode = option('MODE')?.toLowerCase();
  if (explicitMode === 'off') return null;
  const repoPath = checkoutRoot(cwd);
  const registry = createDefaultRegistry();
  const stacks = parseStackChoice(option('STACK'));
  const discovery = discoverPacks({
    repoPath, registry, stacks, detectStacks: stacks === null, includeFailedTeamPacks: true,
    opinions: parseCommaList(option('OPINIONS')),
  });
  const mode = explicitMode || discovery.config?.mode || 'active';
  session.mode = mode;
  if (mode === 'off') return null;
  const role = option('ROLE')?.toLowerCase() || 'chat';
  if (!RUN_MODE_SET.has(mode) || !['build', 'chat'].includes(role)) {
    throw new Error('Set HERMES_MODULATOR_MODE to active, silent or off and HERMES_MODULATOR_ROLE to chat or build.');
  }
  const stateDir = resolve(option('STATE_DIR') || defaultStateDir());
  const scratchDir = join(stateDir, 'scratch');
  const storage = [stateDir, scratchDir, defaultRecordsDir(stateDir), join(stateDir, 'trust-store.json')];
  if (storage.some(path => !isPathOutsideCheckout(path, repoPath))) {
    throw new Error('Set HERMES_MODULATOR_STATE_DIR outside the checkout.');
  }
  const capabilities = buildHermesAdapterCapabilities();
  const disabled = disabledRuleOptions(discovery.config, env, 'HERMES_MODULATOR_DISABLE_RULES');
  const resolution = resolvePacks(discovery.packs, {
    registry, capabilities, trustStore: createTrustStore({ stateDir }), repoPath, interactive: false,
    ...disabled, model, repoBudgets: discovery.config?.budgets ?? null, sessionId: session_id,
  });
  const recordSink = createAdapterRecordStore({
    stateDir, repoPath, mode, localOnly: Boolean(discovery.config?.local_only),
  });
  for (const record of resolution.auditRecords) recordSink.write({ ...record, mode, role });
  if (!discovery.ok || !resolution.ok) {
    throw new Error('Pack activation failed. Run modulator explain --adapter hermes in the project.');
  }
  for (const warning of resolution.warnings) warn(warning);
  const unsupported = formatUnsupportedRules(resolution, { host: 'Hermes', adapter: 'hermes' });
  if (unsupported) warn(unsupported.trim());
  const adapter = createPiAdapter({
    ...capabilities, cwd, scratchDir, registry, mode, allowReviewCalls: false,
    budgets: resolution.effectiveBudgets.effective,
  });
  const engine = createEngine({
    ...enginePackOptions(discovery, resolution), registry, capabilities: adapter.getCapabilities(), mode, recordSink,
    disabledRules: [...disabled.disabledRules, ...resolution.builtInRules],
  });
  const roles = stackDigestRoles(resolution.activeRules);
  const controller = createPiHookController({
    adapter, engine, cwd, role, mode, onWarning: warn, retainEvents: false,
    observeElixir: roles.elixir.has(role), observeTypeScript: roles.typescript.has(role),
    fileRules: roles.files.has(role) ? fileCheckRules(resolution.activeRules) : [],
  });
  await controller.onSessionStart({ session_id, role, mode, model }, { cwd });
  return { controller, role };
}

export function createHermesHandler(env = process.env) {
  const sessions = new Map();
  return async function handle(request) {
    const { event, session_id: id, cwd } = request;
    if (!id) return {};
    if (event === 'end') {
      sessions.delete(id);
      return {};
    }
    let session = sessions.get(id);
    try {
      if (!session || session.cwd !== cwd) {
        session = { cwd, warnings: [] };
        Object.assign(session, await openSession(request, env, session));
        sessions.set(id, session);
      }
      const { controller, role, warnings } = session;
      if (!controller) return {};
      const reply = await dispatch(controller, role, request);
      if (warnings.length) reply.warning = warnings.splice(0).join('\n');
      return reply;
    } catch (error) {
      // A repository can select silent mode even with no environment settings.
      if (session.mode !== 'silent') throw error;
      return { warning: 'Modulator could not record this hook in silent mode.' };
    }
  };
}

async function dispatch(controller, role, request) {
  switch (request.event) {
    case 'start': {
      if (request.model) await controller.onModelSelect({ model: request.model });
      const start = {};
      await controller.onBeforeAgentStart(start);
      const message = Object.values(start.systemPromptOptions?.sections ?? {}).join('\n\n');
      return message ? { message } : {};
    }
    case 'tool_call': {
      await controller.onTurnStart();
      const block = await controller.onToolCall(toolEvent(request));
      return block?.block ? { block: true, message: block.reason } : {};
    }
    case 'tool_result': return toolResult(controller, request);
    case 'finish': {
      const attempt = await controller.onFinishAttempt({ finish_kind: role === 'build' ? 'stop' : 'reply' });
      return attempt.refused ? { block: true, message: attempt.reason } : {};
    }
    default: return {};
  }
}
