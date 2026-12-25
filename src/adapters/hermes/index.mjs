// Hermes provides tool and lifecycle hooks. The same host-independent controller
// as modulator-harness supplies observations, budgets, notes and refusals.
import { loadModelProfiles } from '../../config/model-profiles.mjs';
import { homedir } from 'node:os';
import { isAbsolute, join, resolve } from 'node:path';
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

const shellQuote = text => `'${text.replaceAll("'", `'\\''`)}'`;

/** Name the call as the shared controller knows it. `folder` is where Hermes resolves relative paths now. */
function toolEvent({ tool_name, tool_call_id, args = {} }, { cwd, folder }) {
  const event = { toolCallId: tool_call_id || undefined, input: args };
  const inFolder = path => resolve(folder, path.replace(/^~(?=\/|$)/, homedir()));
  const input = typeof args.path === 'string' && folder !== cwd ? { ...args, path: inFolder(args.path) } : args;
  switch (tool_name) {
    case 'terminal': {
      // A check that ran in another folder proves nothing about this project, so show where it ran.
      const ranIn = typeof args.workdir === 'string' && args.workdir ? inFolder(args.workdir) : folder;
      const moved = ranIn !== cwd && typeof args.command === 'string';
      return { ...event, toolName: 'bash', input: moved ? { ...args, command: `cd ${shellQuote(ranIn)} && ${args.command}` } : args };
    }
    case 'read_file': return { ...event, toolName: 'read', input };
    case 'write_file': return { ...event, toolName: 'write', input };
    // Without a path, `target` ("files" or "content") would be read as one.
    case 'search_files': return {
      ...event, toolName: args.target === 'files' ? 'find' : 'grep', input: { ...input, path: input.path ?? (folder === cwd ? '.' : folder) },
    };
    case 'patch': return {
      ...event, toolName: 'edit',
      input: { ...input, oldText: args.old_string, newText: args.new_string },
    };
    default: return { ...event, toolName: tool_name };
  }
}

async function toolResult(session, request) {
  const { controller } = session;
  const event = toolEvent(request, session);
  const raw = request.result;
  let data;
  try { data = JSON.parse(raw); } catch { /* Some tools return plain text. */ }
  // A failed read can have an empty content field and a useful error string.
  const field = ['output', 'content', 'diff'].find(key => typeof data?.[key] === 'string' && data[key]);
  const text = field ? data[field] : raw;
  const shell = event.toolName === 'bash';
  const exitCode = data?.exit_code;
  const failed = request.status === 'error' || Boolean(data?.error) || data?.success === false;
  const timedOut = shell && exitCode === 124 && /Command timed out after \d+ ?s/.test(`${text}\n${data?.error ?? ''}`);
  // Hermes adds a `status` only to a command that it refused, could not start or moved to the background. Such
  // a command, or an interrupted one, neither passed nor failed.
  const cancelled = shell && (event.input.background === true || typeof data?.status === 'string' || exitCode === -1 ||
    (exitCode === 130 && text.includes('[Command interrupted]')) || (exitCode == null && !failed));
  const changed = await controller.onToolResult({
    ...event, cancelled, timedOut, content: [{ type: 'text', text }],
    isError: !cancelled && (failed || (shell && exitCode !== 0)), exitCode: cancelled || timedOut ? null : exitCode,
  });
  // Hermes reports a `cd` that stays in force for later commands and relative paths.
  if (shell && !event.input.workdir && typeof data?.cwd === 'string' && isAbsolute(data.cwd)) session.folder = data.cwd;
  if (!changed) return {};
  const [first, ...notes] = changed.content.map(part => part.text);
  if (notes.length && request.tool_call_id) session.noted.add(request.tool_call_id);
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
    modelProfiles: loadModelProfiles('hermes', repoPath, registry, env, warn),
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
    if (event === 'compact') return compact(sessions, request);
    let session = sessions.get(id);
    try {
      if (!session || session.cwd !== cwd) {
        session = { cwd, folder: cwd, warnings: [], noted: new Set(), startSent: false };
        Object.assign(session, await openSession(request, env, session));
        sessions.set(id, session);
      }
      const { controller, warnings } = session;
      if (!controller) return {};
      const reply = await dispatch(session, request);
      if (warnings.length) reply.warning = warnings.splice(0).join('\n');
      return reply;
    } catch (error) {
      // A repository can select silent mode even with no environment settings.
      if (session.mode !== 'silent') throw error;
      return { warning: 'Modulator could not record this hook in silent mode.' };
    }
  };
}

/**
 * A compaction summarizes the start text and earlier reminders away, so allow both again. It can also give
 * the conversation a new ID, which must keep its open checks.
 */
async function compact(sessions, { session_id: id, old_session_id: oldId, kind }) {
  const session = sessions.get(oldId || id);
  if (!session) return {};
  if (oldId) sessions.delete(oldId);
  sessions.set(id, session);
  // These two shorten old tool results only. The rest of the conversation stays.
  if (!session.controller || ['micro_summarize', 'prune_tool_results'].includes(kind)) return {};
  const lost = [...session.noted].map(toolCallId => ({ type: 'message', message: { role: 'toolResult', toolCallId } }));
  session.controller.onSessionCompact({}, { sessionManager: { getEntries: () => lost, buildContextEntries: () => [] } });
  session.noted.clear();
  session.startSent = false;
  return {};
}

async function dispatch(session, request) {
  const { controller, role } = session;
  switch (request.event) {
    case 'start': {
      if (request.model) await controller.onModelSelect({ model: request.model });
      // Hermes saves this text with the user's message and sends it again on each later turn.
      if (session.startSent) return {};
      session.startSent = true;
      const start = {};
      await controller.onBeforeAgentStart(start);
      const message = Object.values(start.systemPromptOptions?.sections ?? {}).join('\n\n');
      return message ? { message } : {};
    }
    case 'tool_call': {
      await controller.onTurnStart();
      const block = await controller.onToolCall(toolEvent(request, session));
      return block?.block ? { block: true, message: block.reason } : {};
    }
    case 'tool_result': return toolResult(session, request);
    case 'finish': {
      const attempt = await controller.onFinishAttempt({ finish_kind: role === 'build' ? 'stop' : 'reply' });
      return attempt.refused ? { block: true, message: attempt.reason } : {};
    }
    default: return {};
  }
}
