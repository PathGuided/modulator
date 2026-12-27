// In-process stand-ins for DeepSeek Harness (`dsh`) and OpenCode. They call the plugin hooks in the
// order that the probed host versions call them, so a rehearsal or a test needs neither host.
import openCodePlugin from '../src/adapters/opencode/plugin-v2.mjs';

/**
 * In-process Cordis runtime mock mirroring DeepSeek Harness (`dsh` 0.4.0-rc.1) hooks:
 * `ctx.systemPrompt.section()`, `ctx.tools.guard()`, `agent/created`, `agent/pre-step`,
 * `tools/pre-execute`, `tools/execute`, `tools/post-execute`, `agent/turn-stopping`,
 * and `session/event`.
 */
export function createCordisMock({ cwd, defaultModel = { provider: 'mocklocal', model: 'mock-model' } }) {
  const sections = [];
  const guards = [];
  const listeners = new Map();

  function addListener(eventName, fn) {
    if (!listeners.has(eventName)) listeners.set(eventName, []);
    listeners.get(eventName).push(fn);
    return () => {
      const list = listeners.get(eventName) ?? [];
      const idx = list.indexOf(fn);
      if (idx >= 0) list.splice(idx, 1);
    };
  }

  const ctx = {
    systemPrompt: {
      section(def) {
        sections.push(def);
        return () => {
          const idx = sections.indexOf(def);
          if (idx >= 0) sections.splice(idx, 1);
        };
      },
    },
    tools: {
      guard(fn) {
        guards.push(fn);
        return () => {
          const idx = guards.indexOf(fn);
          if (idx >= 0) guards.splice(idx, 1);
        };
      },
    },
    get: (name) => name === 'workingDirectory'
      ? { get: (session) => session?.workingDirectory ?? session?.header?.cwd ?? cwd }
      : undefined,
    on: addListener,
  };

  function makeAgent(sessionId = 'sess-parent-1', agentCwd = cwd) {
    const steered = [];
    return {
      id: sessionId,
      options: { ...defaultModel },
      session: { id: sessionId, header: { cwd: agentCwd } },
      steered,
      steer(msg) {
        steered.push(msg);
      },
    };
  }

  async function emitSerial(eventName, payload) {
    for (const fn of [...(listeners.get(eventName) ?? [])]) {
      await fn(payload);
    }
  }

  async function runChain(eventName, args, terminal) {
    const chain = [...(listeners.get(eventName) ?? [])];
    let idx = 0;
    const next = async () => {
      if (idx < chain.length) {
        const fn = chain[idx++];
        return fn(...args, next);
      }
      return terminal();
    };
    return next();
  }

  function assembleSystemPrompt(agent, modelSelection = defaultModel) {
    return sections.map((sec) => ({
      name: sec.name,
      order: sec.order,
      interpolate: sec.interpolate,
      text:
        typeof sec.text === 'function'
          ? sec.text({ scope: agent, session: agent.session, modelSelection })
          : sec.text,
    }));
  }

  async function preStep(agent, modelSelection = defaultModel, messages = []) {
    return runChain('agent/pre-step', [{ agent, modelSelection, messages }], async () => ({
      kind: 'continue',
      messages,
    }));
  }

  async function invokeTool({
    agent,
    callId,
    name,
    args = {},
    execute,
    bypassPreExecute = false,
  }) {
    const token = Symbol(`exec:${callId}`);
    const exec = { callId, token, name, arguments: Object.freeze(structuredClone(args)), agent };

    let preDecision = { kind: 'allow' };
    if (!bypassPreExecute) {
      preDecision = await runChain('tools/pre-execute', [exec], async () => ({ kind: 'allow' }));
    }

    let deniedReason = preDecision?.kind === 'deny' ? preDecision.reason : null;
    if (!deniedReason) {
      for (const guard of guards) {
        const res = guard(exec);
        if (res !== undefined) {
          deniedReason = typeof res === 'string' ? res : res.reason;
          break;
        }
      }
    }

    let executed = false;
    let rawResult;
    if (deniedReason) {
      rawResult = {
        content: [{ type: 'text', text: deniedReason }],
        isError: true,
        error: { info: { code: 'TOOL_DENIED' } },
      };
    } else {
      rawResult = await runChain('tools/execute', [exec], async () => {
        executed = true;
        return execute(structuredClone(args));
      });
    }

    const postDecision = await runChain('tools/post-execute', [exec, rawResult], async () => ({
      kind: 'accept',
    }));

    return {
      executed,
      deniedReason,
      rawResult,
      postDecision,
      finalContent: postDecision?.content ?? rawResult.content,
      finalIsError: Boolean(rawResult.isError),
      additionalContexts: postDecision?.additionalContexts ?? [],
    };
  }

  async function turnStopping(agent, turn = 1) {
    await emitSerial('agent/turn-stopping', { agent, turn });
    return agent.steered;
  }

  function emitSessionEvent(agent, event) {
    for (const fn of [...(listeners.get('session/event') ?? [])]) {
      fn(agent.session, event);
    }
  }

  return {
    ctx,
    sections,
    guards,
    makeAgent,
    emitSerial,
    assembleSystemPrompt,
    preStep,
    invokeTool,
    turnStopping,
    emitSessionEvent,
  };
}

/** Start the plugin the way OpenCode 2.x does, and run its hooks the way 2.6.7 runs them. */
export async function createOpenCode2Host({
  directory, options, model = { providerID: 'mock', id: 'mock-model' }, version = '2.6.7', context = [],
}) {
  const callbacks = new Map();
  const hook = (domain) => async (name, callback) => { callbacks.set(`${domain}.${name}`, callback); };
  const events = [];
  const admitted = [];
  const commands = new Map();
  const prompts = [];
  const lines = [];
  let wake = () => {};
  const cleanup = await openCodePlugin.setup({
    app: { name: 'cli', version, channel: 'latest' },
    location: { directory },
    options,
    session: {
      hook: hook('session'),
      get: async ({ sessionID }) => ({ parentID: sessionID === 'child' ? 'ses' : undefined }),
      context: async () => context,
      synthetic: async (input) => { admitted.push(input); },
      prompt: async (input) => { prompts.push(input); },
    },
    command: {
      transform: async (change) => { change({ add: (command) => commands.set(command.name, command) }); },
      list: async () => ({ data: [...commands.values()] }),
    },
    rpc: { register: async () => ({ events: { emit: async (name, data) => { lines.push(data); } } }) },
    tool: { hook: hook('tool') },
    permission: { hook: hook('permission') },
    event: {
      async *subscribe({ types, signal }) {
        signal.addEventListener('abort', () => wake());
        while (!signal.aborted) {
          if (events.length === 0) await new Promise((done) => { wake = done; });
          else {
            const event = events.shift();
            if (types.includes(event.type)) yield event;
          }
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
    /** What the terminal UI part gets for the user, as `{ sessionID, text }`. */
    lines,
    /** Run a command as the user does. Returns the prompt that the model gets. */
    async command(name, text = '', sessionID = 'ses') {
      await commands.get(name).execute({ sessionID, prompt: { text }, delivery: 'queue' });
      return prompts.pop();
    },
    emit(type, sessionID = 'ses') {
      events.push({ type, data: { sessionID } });
      wake();
    },
    step: (sessionID = 'ses') => run('session.context', {
      sessionID, model, system: [{ type: 'text', text: 'BASE' }],
    }),
    firstStep: (sessionID = 'ses') => run('session.experimental.step', { sessionID, first: true, messages: [] }),
    /** End a turn. Returns the text that keeps the session working, or undefined. */
    async idle(sessionID = 'ses') {
      await run('session.experimental.idle', { sessionID, background: [] });
      return admitted.splice(0).map(({ text }) => text).join('\n') || undefined;
    },
    evaluate: (resource, effect = 'ask') =>
      run('permission.evaluate', { action: 'external_directory', resources: [resource], effect }),
    /** Returns what the model reads, or throws the refusal. `result` is a text, a full result or an Error. */
    async call(tool, input, result = 'ok', codemode = false, id = `call-${++calls}`, sessionID = 'ses') {
      const base = { sessionID, id, tool, input, codemode };
      await run('tool.execute.before', base);
      const event = result instanceof Error
        ? { ...base, status: 'error', error: result }
        : { ...base, status: 'completed', result: typeof result === 'string' ? { content: [{ type: 'text', text: result }] } : result };
      await run('tool.execute.after', event);
      return result instanceof Error ? event.error.message : event.result.content.map((part) => part.text).join('\n');
    },
  };
}
