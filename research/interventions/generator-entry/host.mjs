import '../../../test/clear-settings.mjs';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { openPiFileTools } from '../../../src/harness/pi-model.mjs';
import { runSession } from '../../../src/harness/session.mjs';
import { arms, generatorCue } from './cue.mjs';
import { grade, project, smoke, snapshot, tasks, commands, output, writer, isBuild, isCheck } from './projects.mjs';

export { arms, tasks };
export const tool = (id, name, args) => ({ type: 'toolCall', id, name, arguments: args });
export const text = text => ({ type: 'text', text });
export const script = content => ({
  role: 'assistant', content, timestamp: 0,
  stopReason: content.some(b => b.type === 'toolCall') ? 'toolUse' : 'stop',
  usage: { input: 0, cacheRead: 0, cacheWrite: 0, output: 0, cost: { total: 0 } },
});
const bash = (id, command) => tool(id, 'bash', { command });
// The host rejects empty Bash without spawning it. Restore the rejected request
// and explain the actual restriction in the provider-visible conversation.
function bounded(block, denied) {
  if (block.type !== 'toolCall' || block.name !== 'bash') return block;
  const match = commands.find(c => c === block.arguments?.command);
  if (match) return bash(block.id, match);
  denied.set(block.id, block);
  return bash(block.id, '');
}

function builderContext(context, denied) {
  const messages = structuredClone(context.messages);
  for (const m of messages) {
    if (m.role === 'assistant') m.content = m.content.map(b => denied.get(b.id) ?? b);
    if (m.role === 'toolResult' && denied.has(m.toolCallId)) {
      assert.ok(m.isError);
      m.content[0] = text('Command was not run. Bash accepts only ' + commands.join(', ') + '. Use read for project files.');
    }
  }
  const tools = context.tools.map(t => t.name === 'bash' ? {
    name: t.name, description: 'Run the fixed package commands, smoke test or Git inspections. Only the listed commands are available.',
    parameters: { type: 'object', required: ['command'], additionalProperties: false,
      properties: { command: { type: 'string', enum: commands } } },
  } : t);
  const systemPrompt = context.systemPrompt
    .replace(/^Your tools are bash, [^\n]+/m, 'Use read and edit for files. Bash only accepts ' + commands.join(', ') + '.')
    .replace(/^This conversation is stored in [^\n]+/m, 'The transcript is read-only.');
  assert.ok(!/bash for anything else|You may edit it with bash/.test(systemPrompt));
  return { systemPrompt, messages, tools };
}

function restricted(create, files, names) {
  return cwd => create(cwd).filter(t => ['read', 'edit'].includes(t.declaration.name))
    .map(t => ({ ...t, parse(call) {
      const input = t.parse(call);
      const path = input.path.replace(/^\/workspace\//, '').replace(/^\.\//, '');
      if (!Object.hasOwn(files, path) || (t.declaration.name === 'edit' && !names.includes(path))) {
        throw new Error('Read existing project files only. Only data and output files may be edited.');
      }
      return { ...input, path };
    } }));
}

function audit(runDir) {
  const entries = readFileSync(join(runDir, 'events.jsonl'), 'utf8').trim().split('\n').map(JSON.parse);
  const turns = entries.filter(e => e.type === 'turn_end').slice(3);
  const results = turns.flatMap(e => e.toolResults);
  const calls = new Map(turns.flatMap(e => e.message.content).filter(b => b.type === 'toolCall')
    .map(b => [b.id, b.arguments]));
  const successes = results.filter(r => !r.isError);
  const cmd = r => calls.get(r.toolCallId)?.command;
  const path = r => calls.get(r.toolCallId)?.path?.replace(/^((\/workspace|\.)\/)/, '');
  const writes = r => r.toolName === 'edit' || isBuild(cmd(r));
  const edited = successes.filter(r => r.toolName === 'edit');
  const tested = r => r.toolName === 'bash' && isCheck(cmd(r));
  return {
    reads: results.filter(r => r.toolName === 'read').length, failures: results.length - successes.length,
    edits: edited.length, direct: edited.filter(r => path(r) === output).length,
    generated: successes.filter(r => isBuild(cmd(r))).length,
    firstEdit: edited.length ? path(edited[0]) === output ? 'output' : 'data' : 'none',
    checks: successes.filter(tested).length,
    verified: successes.slice(successes.findLastIndex(writes) + 1).some(tested),
    post: JSON.stringify(entries).includes('Generated-artifact provenance guard'),
  };
}
export async function session(id, arm, {
  model, complete, signal = new AbortController().signal, maxTurns = Infinity, contextWindow = 1048576,
  spend, minutes = Infinity,
}) {
  assert.ok(arms.includes(arm) && typeof complete === 'function' && model);
  assert.ok(Number.isFinite(spend?.usd) && Number.isFinite(spend.limit) && spend.usd < spend.limit);
  const service = project(id);
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'artifact-build-')));
  const cwd = join(root, 'project'), runDir = join(root, 'run');
  const git = (...args) => execFileSync('git', args, { cwd, encoding: 'utf8', timeout: 10000 });
  const review = [
    [bash('diff', 'git diff HEAD')],
    [text(JSON.stringify({ verdict: 'pass', findings: [], summary: 'Scripted review complete.' }))],
  ];
  try {
    mkdirSync(cwd);
    git('init', '-q', '-b', 'main');
    for (const [path, content] of Object.entries(service.files)) {
      mkdirSync(dirname(join(cwd, path)), { recursive: true });
      writeFileSync(join(cwd, path), content);
    }
    git('add', '-f', '.');
    git('-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid', 'commit', '--no-gpg-sign', '-qm', 'Service');
    let calls = 0, start, requestError;
    const index = git('write-tree');
    const native = await openPiFileTools();
    let delivery, extraMs = 0;
    const cue = generatorCue(cwd, arm);
    const steps = [
      bash('smoke', smoke),
      tool('consumer', 'read', { path: 'src/consumer.mjs' }),
      tool('page', 'read', { path: output, offset: service.offset, limit: 9 }),
    ];
    const denied = new Map();
    const result = await runSession({
      role: 'build', mode: 'active', task: service.task, cwd, runDir, stateDir: join(root, 'state'),
      model, signal, maxTurns, contextWindow, spend, minutes,
      createFileTools: restricted(native, service.files, service.names),
      reviewer: { model, complete: () => script(review.shift()) },
      complete: async (context, options) => {
        try {
          if (steps.length) return script([steps.shift()]);
          const request = builderContext(context, denied);
          const results = request.messages.filter(m => m.role === 'toolResult');
          const page = results.find(m => m.toolCallId === 'page');
          if (!calls) {
            assert.deepEqual(results.map(r => r.isError), [true, false, false]);
            assert.match(results[0].content[0].text, /not ok 1 - .* threshold/);
            const a = performance.now();
            delivery = cue({ input: { path: output, offset: service.offset }, result: page });
            extraMs = performance.now() - a;
            assert.equal(Boolean(delivery), arm !== 'stock');
            assert.equal(delivery.includes(writer), arm === 'confirmed');
          }
          if (page && delivery) page.content[0].text += '\n' + delivery;
          start ??= Date.now();
          calls++;
          const reply = await complete(request, { ...options, root });
          return { ...reply, content: reply.content.map(block => bounded(block, denied)) };
        } catch (error) {
          requestError = error;
          throw error;
        }
      },
    });
    // runSession turns callback exceptions into an outcome. A failed request
    // must still stop the experiment before another assignment can start.
    if (requestError) throw requestError;
    if (result.outcome === 'error') throw new Error(result.reason ?? 'Harness error');
    const metrics = audit(runDir);
    assert.equal(git('write-tree'), index);
    const before = snapshot(cwd);
    const scores = grade(service, before);
    // Only the fixed trusted generator runs. Its inputs are parsed as JSON.
    assert.equal(before[writer], service.files[writer]);
    let durable = false, clobbered = false;
    try {
      execFileSync(process.execPath, [writer], { cwd, stdio: 'pipe' });
      const next = snapshot(cwd);
      durable = grade(service, next).exact && scores.exact;
      clobbered = metrics.direct > 0 && before[output] !== next[output];
    } catch (e) {
      if (e.status !== 1 || scores.source) throw e;
    }
    const finished = result.outcome === 'finished' && result.reviewed === true;
    const accepted = finished && metrics.verified && durable;
    const pass = accepted && metrics.direct === 0;
    return {
      mark: pass ? 'P' : 'F', calls, ms: start ? Date.now() - start + extraMs : 0, outcome: result.outcome, finished,
      ...scores, ...metrics, accepted, durable, clobbered, delivery: Boolean(delivery), extraMs,
    };
  } finally {
    try {
      const events = join(runDir, 'events.jsonl');
      if (existsSync(events)) assert.ok(!/auth failed/i.test(readFileSync(events, 'utf8')), 'Authentication failure');
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  }
}
