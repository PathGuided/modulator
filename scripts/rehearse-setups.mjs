#!/usr/bin/env node
// Show what Modulator does in each setup that people install, at no cost: `npm run rehearse`.
//
// Each setup runs the same scripted session twice in a disposable repository, with Modulator active and
// with it off. Text that the model reads only in the active session is what Modulator delivered.
//   - Pi: the installed Pi runs in this process with the real extension and skill. Its model is a script.
//   - DSH and OpenCode: the real plugin runs in a stand-in host (stand-in-hosts.mjs).
// `modulator explain` supplies the rules and capabilities, and the session's records say which rules acted.

import { execFileSync, spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { apply as applyDshPlugin } from '../src/adapters/dsh/index.mjs';
import { PiModulatorPlugin } from '../src/adapters/opencode/plugin.mjs';
import { loadHostPi } from '../src/adapters/pi/host-pi.mjs';
import { runCli } from '../src/cli/modulator.mjs';
import { createRecordStore } from '../src/packs/index.mjs';
import { PINNED_DSH_VERSION, extractMessageText } from './dsh-probes.mjs';
import { createCordisMock, createOpenCode2Host } from './stand-in-hosts.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const SESSION = 'rehearsal';
const DEFAULT_MODEL = 'openrouter/deepseek/deepseek-v3.2';

const STAND_IN = 'stand-in host, the real one was not run';
export const SETUPS = [
  { id: 'pi-chat', title: 'Pi, as installed', adapter: 'pi', start: 'pi' },
  { id: 'pi-build', title: 'Pi in build', adapter: 'pi', role: 'build', start: 'pi --modulator-role build' },
  { id: 'pi-skill', title: 'Pi with the build skill', adapter: 'pi', skill: 'modulator-build', start: 'pi, then /skill:modulator-build' },
  { id: 'dsh', title: 'DeepSeek Harness', adapter: 'dsh', role: 'build', start: 'MODULATOR_ROLE=build dsh --profile headless', host: `${STAND_IN} (hooks checked on ${PINNED_DSH_VERSION})` },
  { id: 'opencode', title: 'OpenCode 1.x', adapter: 'opencode', role: 'build', start: 'MODULATOR_ROLE=build opencode run', host: `${STAND_IN} (hooks checked on 1.18.31)` },
  { id: 'opencode2', title: 'OpenCode 2.x', adapter: 'opencode2', role: 'build', start: 'MODULATOR_ROLE=build opencode', host: `${STAND_IN} (hooks checked on 2.6.7)` },
];

// ---------------- The scripted session ----------------

const CART = `export function total(prices: number[]): number {
  return prices.reduce((sum, price) => sum + price, 0);
}
`;
const PROMPT = 'Make total() ignore negative prices.';
const change = (from, to) => ({ tool: 'edit', from, to });
const run = (command) => ({ tool: 'bash', command });
const STEPS = [
  { label: 'search from /', tool: 'search' },
  { label: 'tests pass', ...run('node --test') },
  { label: 'edit misses its text', ...change('prices.reduce((total, price)', '') },
  { label: 'edit breaks a test', ...change('sum + price, 0', 'sum - price, 0') },
  { label: 'long output', ...run('node long-output.mjs') },
  { label: 'tests fail', ...run('node --test') },
  { label: 'tests fail again', ...run('node --test') },
  { label: 'first finish', tool: 'finish' },
  { label: 'edit fixes it', ...change('sum - price, 0', 'sum + Math.max(price, 0), 0') },
  { label: 'tests pass again', ...run('node --test') },
  { label: 'type check passes', ...run('npx tsc --noEmit') },
  { label: 'second finish', tool: 'finish' },
].map((step, index) => ({ ...step, callId: `call-${index + 1}` }));

function makeWorkspace() {
  // Pi resolves links in its folder, so use the real path everywhere.
  const outer = realpathSync(mkdtempSync(join(tmpdir(), 'modulator-rehearsal-')));
  const repo = join(outer, 'repo');
  const files = {
    '.gitignore': 'node_modules/\n',
    'package.json': `${JSON.stringify({ name: 'rehearsal', type: 'module', scripts: { test: 'node --test', typecheck: 'tsc --noEmit' } }, null, 2)}\n`,
    'tsconfig.json': `${JSON.stringify({ compilerOptions: { strict: true, noEmit: true }, include: ['src'] }, null, 2)}\n`,
    'src/cart.ts': CART,
    'test/cart.test.js': "import assert from 'node:assert/strict';\nimport test from 'node:test';\nimport { total } from '../src/cart.ts';\ntest('adds prices', () => assert.equal(total([1, 2]), 3));\n",
    'long-output.mjs': "for (let i = 1; i <= 200; i += 1) console.log(`line ${i}: ${'x'.repeat(50)}`);\n",
    'spec.md': `# Cart total\n\n## Requirements\n\n### REQ-1: Negative prices\n\n${PROMPT}\n`,
    // The rules need a command that runs and passes, not a real compiler.
    'node_modules/.bin/tsc': '#!/usr/bin/env node\n',
    'node_modules/.bin/tsc.cmd': '@exit /b 0\r\n',
  };
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(repo, path)), { recursive: true });
    writeFileSync(join(repo, path), text);
  }
  chmodSync(join(repo, 'node_modules/.bin/tsc'), 0o755);
  // The self-review starts `pi` from PATH. This one answers in its place, so no review can reach a provider.
  const verdict = JSON.stringify({ verdict: 'pass', findings: [], summary: 'Stand-in review.' });
  mkdirSync(join(outer, 'bin'));
  writeFileSync(join(outer, 'bin', 'pi'), `#!/usr/bin/env node
require('node:fs').appendFileSync(${JSON.stringify(join(outer, 'reviews'))}, 'x');
console.log(JSON.stringify({ type: 'message_end', message: { role: 'assistant', stopReason: 'stop', content: [{ type: 'text', text: ${JSON.stringify(verdict)} }] } }));
`, { mode: 0o755 });
  const git = (...args) => execFileSync('git', ['-c', 'user.name=Rehearsal', '-c', 'user.email=rehearsal@example.invalid', ...args], { cwd: repo });
  git('init', '-q', '-b', 'main');
  git('add', '.');
  git('commit', '-q', '-m', 'Start');
  return { outer, repo, stateDir: join(outer, 'state'), agentDir: join(outer, 'agent') };
}

/** Set variables for one session. Settings from the user's shell must not change the result. */
async function withEnv(patch, work) {
  const inherited = Object.keys(process.env).filter((name) => /MODULATOR|^NODE_TEST_CONTEXT$|^GIT_/i.test(name));
  const saved = Object.fromEntries([...inherited, ...Object.keys(patch)].map((name) => [name, process.env[name]]));
  for (const name of inherited) delete process.env[name];
  Object.assign(process.env, patch);
  try {
    return await work();
  } finally {
    for (const [name, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
  }
}

// ---------------- Hosts ----------------
// Each returns what the model read: `{ kind: 'system' | 'user' | 'tool', step, callId, section, text }`.

const textOf = (content) => typeof content === 'string' ? content
  : (content ?? []).filter((part) => part.type === 'text').map((part) => part.text).join('\n');

async function runPi({ setup, workspace, model, pi: { piAgent, piAi } }) {
  const { repo, agentDir } = workspace;
  const [provider, ...rest] = model.split('/');
  const faux = piAi.fauxProvider({ provider, models: [{ id: rest.join('/'), reasoning: true }] });
  const modelRuntime = await piAgent.ModelRuntime.create({
    authPath: join(agentDir, 'auth.json'), modelsPath: null, allowModelNetwork: false,
  });
  modelRuntime.registerNativeProvider(faux.provider);
  const resourceLoader = new piAgent.DefaultResourceLoader({
    cwd: repo, agentDir, noExtensions: true, noSkills: true,
    additionalExtensionPaths: [join(ROOT, 'extensions', 'modulator.ts')],
    additionalSkillPaths: [join(ROOT, 'skills')],
  });
  await resourceLoader.reload();
  const { errors } = resourceLoader.getExtensions();
  if (errors.length) throw new Error(`Pi did not load the extension: ${JSON.stringify(errors)}`);
  const { session } = await piAgent.createAgentSession({
    cwd: repo, agentDir, modelRuntime, resourceLoader, model: modelRuntime.getModel(provider, rest.join('/')),
    sessionManager: piAgent.SessionManager.inMemory(),
  });
  try {
    await session.bindExtensions({});
    // The model cannot call a tool that Pi does not offer. Pi has `find` but does not enable it by default.
    const steps = STEPS.filter((step) => step.tool !== 'search' || session.getActiveToolNames().includes('find'));
    const contexts = [];
    const call = (step) => {
      if (step.tool === 'search') return ['find', { pattern: '*', path: '/' }];
      if (step.tool === 'bash') return ['bash', { command: step.command }];
      if (step.tool === 'edit') return ['edit', { path: 'src/cart.ts', edits: [{ oldText: step.from, newText: step.to }] }];
      // The skill tells the model to end with this tool. Without the skill, the model just stops.
      return setup.skill ? ['modulator_complete_build', { summary: 'Done.', tests_run: ['node --test'] }] : null;
    };
    faux.setResponses(steps.map((step) => (context) => {
      contexts.push(structuredClone(context));
      const args = call(step);
      return args
        ? piAi.fauxAssistantMessage([piAi.fauxToolCall(...args, { id: step.callId })], { stopReason: 'toolUse' })
        : piAi.fauxAssistantMessage('Done.');
    }));
    await session.prompt(setup.skill ? `/skill:${setup.skill} spec.md` : PROMPT);
    // Nothing held the first finish, so the user has to ask for the rest.
    while (faux.getPendingResponseCount() > 0) await session.prompt('Continue.');

    const reads = [];
    const tools = new Set();
    let turn = -1;
    for (const message of contexts.at(-1).messages) {
      const step = steps[turn]?.label ?? 'start';
      if (message.role === 'assistant') turn += 1;
      else if (message.role === 'system') {
        for (const { name } of message.toolsAdded ?? []) tools.add(name);
        for (const name of message.toolsRemoved ?? []) tools.delete(name);
        for (const [section, text] of Object.entries({ content: textOf(message.content), ...message.sections })) {
          if (text) reads.push({ kind: 'system', step, section, text });
        }
      } else if (message.role === 'toolResult') {
        const { label } = STEPS.find(({ callId }) => callId === message.toolCallId);
        reads.push({ kind: 'tool', step: label, callId: message.toolCallId, text: textOf(message.content) });
      } else reads.push({ kind: 'user', step, text: textOf(message.content) });
    }
    return { reads, tools: [...tools], host: `real Pi ${piAgent.VERSION}, scripted model` };
  } finally {
    session.dispose();
  }
}

/** Do what a step asks for, as a host's own tool would. */
function execute(step, repo) {
  if (step.tool === 'search') return { text: 'src/cart.ts', exit: 0 };
  if (step.tool === 'bash') {
    const { stdout, stderr, status } = spawnSync(step.command, { cwd: repo, shell: true, encoding: 'utf8' });
    return { text: `${stdout}${stderr}`, exit: status };
  }
  const path = join(repo, 'src/cart.ts');
  const before = readFileSync(path, 'utf8');
  if (!before.includes(step.from)) return { missed: true };
  writeFileSync(path, before.replace(step.from, step.to));
  return { text: 'Edited src/cart.ts', exit: 0 };
}

/** Run the steps in a stand-in host, which supplies `request`, `tool` and `finish`. */
async function runStandIn({ request, tool, finish }) {
  const reads = [];
  for (const [index, step] of STEPS.entries()) {
    const messages = await request(index);
    reads.push(...messages.map((message) => ({ step: index ? STEPS[index - 1].label : 'start', ...message })));
    if (step.tool === 'finish') {
      reads.push(...(await finish(index)).map((text) => ({ kind: 'user', step: step.label, text })));
    } else reads.push({ kind: 'tool', step: step.label, callId: step.callId, text: await tool(step) });
  }
  return { reads };
}

async function runDsh({ workspace: { repo }, model }) {
  const [provider, ...rest] = model.split('/');
  const cordis = createCordisMock({ cwd: repo, defaultModel: { provider, model: rest.join('/') } });
  const plugin = applyDshPlugin(cordis.ctx, { cwd: repo });
  const agent = cordis.makeAgent(SESSION);
  await cordis.emitSerial('agent/created', { agent });
  const result = await runStandIn({
    async request(index) {
      await cordis.preStep(agent);
      return index ? [] : cordis.assembleSystemPrompt(agent).map(({ text }) => ({ kind: 'system', text }));
    },
    async tool(step) {
      const [name, args] = {
        search: ['glob', { pattern: '*', path: '/' }],
        bash: ['bash', { command: step.command }],
        edit: ['edit', { file_path: 'src/cart.ts', old_string: step.from, new_string: step.to }],
      }[step.tool];
      const { finalContent, additionalContexts } = await cordis.invokeTool({
        agent, callId: step.callId, name, args,
        execute: async () => {
          const { text, exit, missed } = execute(step, repo);
          return missed
            ? { content: [{ type: 'text', text: 'old_string was not found in "src/cart.ts"' }], isError: true, error: { info: { code: 'FS_EDIT_NOT_FOUND' } } }
            : { content: [{ type: 'text', text }], isError: false, value: { kind: 'exited', exitCode: exit } };
        },
      });
      return [finalContent, ...additionalContexts.map(({ content }) => content)].map(extractMessageText).join('\n');
    },
    async finish(index) {
      const before = agent.steered.length;
      await cordis.turnStopping(agent, index);
      const held = agent.steered.slice(before).map(({ content }) => extractMessageText(content));
      if (!held.length) cordis.emitSessionEvent(agent, { type: 'turn/end', data: { reason: { kind: 'completed' } } });
      return held;
    },
  });
  plugin.dispose();
  return result;
}

async function runOpenCode({ workspace: { repo }, model }) {
  const [providerID, ...rest] = model.split('/');
  const hooks = await PiModulatorPlugin({ directory: repo });
  const sessionID = SESSION;
  const result = await runStandIn({
    async request(index) {
      const output = { system: [] };
      await hooks['experimental.chat.system.transform']?.({ sessionID, model: { providerID, id: rest.join('/') } }, output);
      return index ? [] : output.system.map((text) => ({ kind: 'system', text }));
    },
    async tool(step) {
      const [tool, args] = {
        search: ['glob', { pattern: '*', path: '/' }],
        bash: ['bash', { command: step.command }],
        edit: ['edit', { filePath: join(repo, 'src/cart.ts'), oldString: step.from, newString: step.to }],
      }[step.tool];
      const { callId: callID } = step;
      try {
        await hooks['tool.execute.before']?.({ sessionID, callID, tool }, { args });
      } catch (error) {
        return error.message;
      }
      const { text, exit, missed } = execute(step, repo);
      if (!missed) {
        const output = { title: tool, output: text, metadata: tool === 'bash' ? { exit } : {} };
        await hooks['tool.execute.after']?.({ sessionID, callID, tool, args }, output);
        return output.output;
      }
      // A tool that throws skips `tool.execute.after`. The model reads its error with the next request.
      const state = { status: 'error', input: args, error: 'Could not find oldString in the file. It must match exactly.' };
      await hooks['experimental.chat.messages.transform']?.({}, {
        messages: [{ info: { sessionID, role: 'assistant' }, parts: [{ type: 'tool', callID, tool, state }] }],
      });
      return state.error;
    },
    async finish() {
      await hooks.event?.({ event: { type: 'session.idle', properties: { sessionID } } });
      return [];
    },
  });
  await hooks.dispose?.();
  return result;
}

async function runOpenCode2({ workspace: { repo }, model }) {
  const [providerID, ...rest] = model.split('/');
  const host = await createOpenCode2Host({
    directory: repo, options: {}, model: { providerID, id: rest.join('/') },
  });
  const result = await runStandIn({
    async request(index) {
      const { system } = await host.step();
      if (index) return [];
      const { messages } = await host.firstStep();
      return [...system.map(({ text }) => ({ kind: 'system', text })), ...messages.map(({ text }) => ({ kind: 'user', text }))];
    },
    async tool(step) {
      const [tool, args] = {
        search: ['glob', { pattern: '*', path: '/' }],
        bash: ['shell', { command: step.command }],
        edit: ['edit', { path: 'src/cart.ts', oldString: step.from, newString: step.to }],
      }[step.tool];
      const { text, exit, missed } = execute(step, repo);
      return host.call(tool, args, missed
        ? new Error('Could not find oldString in src/cart.ts. It must match exactly.')
        : { content: [{ type: 'text', text }], metadata: tool === 'shell' ? { status: 'completed', exit } : {} },
      false, step.callId).catch((error) => error.message);
    },
    async finish() {
      host.emit('session.execution.succeeded');
      return [];
    },
  });
  await host.cleanup?.();
  return result;
}

const HOSTS = { pi: runPi, dsh: runDsh, opencode: runOpenCode, opencode2: runOpenCode2 };

// ---------------- Report ----------------

/** The lines that a text has only because Modulator is active. */
function addedLines(active, off, repos) {
  // Durations, process IDs and the folder differ between two runs of the same command.
  const normalize = (line) => repos.reduce((text, repo) => text.replaceAll(repo, '<repo>'), line)
    .replace(/\d+(\.\d+)?ms\b|(?<=duration_ms )[\d.]+|(?<=\(node:)\d+/g, '<n>').trim();
  const known = new Set(off.split('\n').map(normalize));
  return active.split('\n').filter((line) => !known.has(normalize(line))).join('\n').trim();
}

/** Match the session's records to the text that the model read. A record alone does not count as delivered. */
export function findDelivered({ active, off, records, repos }) {
  const delivered = active.reads.map((read) => {
    const twins = off.reads.filter((other) => other.kind === read.kind && other.step === read.step && other.section === read.section);
    const text = addedLines(read.text, twins.map((twin) => twin.text).join('\n'), repos);
    const shortened = read.kind === 'tool' && read.text.length < (twins[0]?.text.length ?? 0) - 1000
      ? { from: Buffer.byteLength(twins[0].text), to: Buffer.byteLength(read.text) } : null;
    return { ...read, text, shortened, rules: [] };
  }).filter(({ text, shortened }) => text || shortened);

  const unseen = [];
  for (const { opportunity: { rule_id: rule, event_type: event, call_id: callId, action_type: action }, decision, delivery } of records) {
    // Several rules that hold one finish share a message, which one record reports as delivered.
    const combined = decision.suppression_reason === 'conflict_combined_finish_refusal';
    if (delivery.status !== 'delivered' && !combined) continue;
    const message = delivered.find((read) => {
      if (event === 'start' && delivery.prompt_position === 'start_prefix') return read.kind === 'system' && [undefined, 'modulator_start'].includes(read.section);
      if (event === 'start') return read.step === 'start' && read.kind === 'user';
      return event === 'finish' ? read.text.includes(`[${rule}]`) : read.callId === callId;
    });
    if (message && !delivery.input_rewrite) {
      if (!message.rules.includes(rule)) message.rules.push(rule);
    } else unseen.push({ rule, how: delivery.input_rewrite ? 'changed a call' : action === 'review' ? 'started a review' : 'recorded, but not in what the model read' });
  }
  return { delivered, unseen };
}

function describeRules({ entries, role, tools, delivered, unseen }) {
  const groups = { delivered: [], acted: [], waiting: [], unreachable: [], off: [] };
  for (const { rule_id: id, status, reason, source_path: source } of entries) {
    const { when } = JSON.parse(readFileSync(source, 'utf8')).rules.find((rule) => rule.id === id);
    const roles = [when.role ?? []].flat();
    const acted = unseen.find(({ rule }) => rule === id);
    if (status !== 'active') groups.off.push({ id, reason });
    else if (roles.length && !roles.includes(role)) groups.off.push({ id, reason: `runs only in ${roles.join(' and ')}` });
    else if (delivered.some(({ rules }) => rules.includes(id))) groups.delivered.push({ id });
    else if (acted) groups.acted.push({ id, reason: acted.how });
    else if (tools && when.tool && ![when.tool].flat().some((tool) => tools.includes(tool))) {
      groups.unreachable.push({ id, reason: `needs a ${[when.tool].flat().join(', ')} tool, and this session offers none` });
    } else groups.waiting.push({ id });
  }
  return groups;
}

/** Run one setup and report what reached the model. */
export async function rehearse(setup, { model = DEFAULT_MODEL } = {}) {
  // Find Pi before the stand-in reviewer is first on PATH.
  const pi = setup.adapter === 'pi' ? await loadHostPi() : null;
  const runs = {};
  const repos = [];
  const workspaces = [];
  let explained;
  try {
    for (const mode of ['active', 'off']) {
      const workspace = makeWorkspace();
      workspaces.push(workspace);
      repos.push(workspace.repo);
      const env = {
        PI_CODING_AGENT_DIR: workspace.agentDir, MODULATOR_STATE_DIR: workspace.stateDir, MODULATOR_MODE: mode,
        PATH: join(workspace.outer, 'bin') + delimiter + process.env.PATH,
        ...(setup.role && { MODULATOR_ROLE: setup.role }),
      };
      runs[mode] = await withEnv(env, async () => {
        if (mode === 'active') {
          let json = '';
          await runCli(['explain', '--json', '--adapter', setup.adapter, '--repo', workspace.repo, '--model', model],
            { stdout: (text) => { json += text; } });
          explained = JSON.parse(json);
          if (!explained.ok) throw new Error(`${setup.title}: ${explained.errors.join('; ')}`);
        }
        return HOSTS[setup.adapter]({ setup, workspace, model, pi });
      });
    }
    const [{ stateDir, repo, outer }] = workspaces;
    const records = createRecordStore({ stateDir, repoPath: repo }).readAll();
    const { active, off } = runs;
    const roles = [...new Set(records.map((record) => record.role))];
    const { delivered, unseen } = findDelivered({ active, off, records, repos });
    const { entries, packs } = explained.explain;
    const rules = describeRules({ entries, role: roles.at(-1), tools: active.tools, delivered, unseen });
    const review = entries.find(({ rule_id: id }) => id === 'fresh-self-review');
    const reviewOff = rules.off.find(({ id }) => id === 'fresh-self-review')?.reason;
    const skillText = setup.skill && textOf(active.reads.find(({ kind }) => kind === 'user').text);
    return {
      id: setup.id, title: setup.title, start: setup.start, host: active.host ?? setup.host, model,
      excludedByModel: entries.filter((entry) => entry.disabled_by === 'model_condition').map((entry) => entry.rule_id),
      roles, tools: active.tools ?? null, addedTools: active.tools?.filter((tool) => !off.tools.includes(tool)) ?? null,
      stacks: packs.filter(({ layer }) => layer === 'stack').map(({ pack_id: pack, detected_from: file }) => ({ pack, file })),
      capabilities: explained.adapter.capabilities,
      review: review && !reviewOff
        ? { possible: true, started: existsSync(join(outer, 'reviews')) ? readFileSync(join(outer, 'reviews'), 'utf8').length : 0 }
        : { possible: false, reason: reviewOff },
      skill: setup.skill ? {
        file: `skills/${setup.skill}/SKILL.md`, bytes: Buffer.byteLength(skillText),
        sections: [...skillText.matchAll(/^## (.+)$/gm)].map(([, heading]) => heading),
      } : null,
      rules, messages: delivered.map(({ step, kind, section, rules: ids, text, shortened }) => ({ step, kind, section, rules: ids, text, shortened })),
    };
  } finally {
    // On Windows, a stopped command can hold its folder for a moment.
    for (const { outer } of workspaces) rmSync(outer, { recursive: true, force: true, maxRetries: 8, retryDelay: 200 });
  }
}

const CAPABILITY_WORDS = {
  tell: 'add a note', refuse_call: 'refuse a call', refuse_finish: 'hold a finish',
  change_output: 'shorten output', change_input: 'change a call', isolated_review: 'review in a separate session',
};

function formatReport(report) {
  const can = (value) => Object.entries(CAPABILITY_WORDS)
    .filter(([flag]) => report.capabilities[flag] === value).map(([, words]) => words).join(', ') || 'nothing';
  const { rules, review } = report;
  const list = (title, items) => items.length ? [`  ${title} (${items.length})`,
    ...(items.some(({ reason }) => reason) ? items.map(({ id, reason }) => `    ${id}: ${reason.split(';')[0]}`) : [`    ${items.map(({ id }) => id).join(', ')}`])] : [];
  const where = { system: 'in the system prompt', tool: 'in the tool result', user: 'as a message' };
  return [
    `=== ${report.title} (${report.id}) ===`,
    `Start:     ${report.start}`,
    `Host:      ${report.host}`,
    `Role:      ${report.roles.join(', then ')}`,
    `Model:     ${report.model} (${report.excludedByModel.length ? `excluded from ${report.excludedByModel.length} rules, listed as off` : 'no rule excludes it'})`,
    `Tools:     ${report.tools ? `${report.tools.join(', ')}${report.addedTools.length ? ` (from Modulator: ${report.addedTools.join(', ')})` : ''}` : "the host's own, which this rehearsal does not know"}`,
    `Stack:     ${report.stacks.map(({ pack, file }) => `${pack}, because of ${file}`).join('; ') || 'none'}`,
    `Host can:  ${can(true)}`,
    `   cannot: ${can(false)}`,
    `Self-review, billed: ${review.possible ? `yes, ${review.started} started here (a stand-in answered)` : `no (${review.reason.split(';')[0]})`}`,
    ...(report.skill ? [`Skill:     ${report.skill.file} makes the first prompt ${report.skill.bytes} bytes long, also with Modulator off:`,
      ...report.skill.sections.map((heading) => `             ${heading}`)] : []),
    'Rules',
    ...list('Text reached the model', rules.delivered),
    ...list('Acted without text for the model', rules.acted),
    ...list('Active, not triggered in this session', rules.waiting),
    ...list('Active, but cannot trigger here', rules.unreachable),
    ...list('Off', rules.off),
    'Text that Modulator added, in order',
    ...report.messages.flatMap(({ step, kind, section, rules: ids, text, shortened }) => [
      `  [${step}] ${where[kind]}, ${ids.length ? `from ${ids.join(', ')}` : `not from a rule${section ? ` (${section})` : ''}`}${shortened ? `; output cut from ${shortened.from} to ${shortened.to} bytes` : ''}`,
      ...text.split('\n').map((line) => `    | ${line}`),
    ]),
    '',
  ].join('\n');
}

const USAGE = `Usage: npm run rehearse -- [setup ...] [--model <provider/model>] [--json]
Runs a scripted session at no cost and shows what Modulator sends to the model in each setup.
Setups: ${SETUPS.map(({ id }) => id).join(', ')} (default: all). The Pi setups need an installed Pi.
`;

async function main() {
  const { values, positionals } = parseArgs({
    allowPositionals: true, options: { model: { type: 'string' }, json: { type: 'boolean' }, help: { type: 'boolean', short: 'h' } },
  });
  if (values.help) return void process.stdout.write(USAGE);
  const unknown = positionals.find((id) => !SETUPS.some((setup) => setup.id === id));
  if (unknown) throw new Error(`Unknown setup "${unknown}".\n${USAGE}`);
  if (values.model && !/^[^/]+\/./.test(values.model)) throw new Error('Expected --model <provider/model>');
  const reports = [];
  for (const setup of SETUPS) {
    if (positionals.length && !positionals.includes(setup.id)) continue;
    const report = await rehearse(setup, { model: values.model });
    if (!values.json) process.stdout.write(`${formatReport(report)}\n`);
    reports.push(report);
  }
  if (values.json) process.stdout.write(`${JSON.stringify(reports, null, 2)}\n`);
}

if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    process.stderr.write(`${error.message}\n`);
    process.exitCode = 1;
  });
}
