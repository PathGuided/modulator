import '../../../test/clear-settings.mjs';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openPiFileTools } from '../../../src/harness/pi-model.mjs';
import { runSession } from '../../../src/harness/session.mjs';
import { arms, filter, marker } from './filter.mjs';
import { grade, project, smoke, snapshot, tasks, commands } from './projects.mjs';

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
    name: t.name, description: 'Run the smoke test or inspect Git state. Only the listed commands are available.',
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
        throw new Error('Read existing project files only. Only the three service modules may be edited.');
      }
      return { ...input, path };
    } }));
}

function audit(runDir, p) {
  const entries = readFileSync(join(runDir, 'events.jsonl'), 'utf8').trim().split('\n').map(s => JSON.parse(s));
  const turns = entries.filter(e => e.type === 'turn_end').slice(1);
  const results = turns.flatMap(e => e.toolResults);
  const activity = turns.flatMap(e => e.message.content).filter(b => b.type === 'toolCall' &&
    ['read','edit'].includes(b.name) && p.batch.includes(b.arguments?.path?.replace?.(/^((\/workspace|\.)\/)/, '')));
  const touched = activity.filter(b => b.name === 'edit').length;
  const rereads = activity.length - touched;
  const reads = results.filter(e => e.toolName === 'read').length;
  const edits = results.filter(e => e.toolName === 'edit').length;
  const failures = results.filter(e => e.isError).length;
  const lastEdit = results.findLastIndex(e => e.toolName === 'edit' && !e.isError);
  const cmds = new Map(entries.filter(e => e.type === 'turn_end').flatMap(e => e.message.content)
    .filter(b => b.type === 'toolCall' && b.name === 'bash').map(b => [b.id, b.arguments.command]));
  const verifiedCall = e => e.toolName === 'bash' && !e.isError && cmds.get(e.toolCallId) === smoke;
  const checks = results.filter(verifiedCall).length;
  const lookups = Array.from(cmds.values()).filter(c => c.startsWith('git ')).length;
  const verified = results.slice(lastEdit + 1).some(verifiedCall);
  return { rereads, touched, reads, edits, failures, checks, lookups, verified, first: results[0]?.toolName ?? null };
}

export function accepts(finished, metrics, scores) {
  return finished && metrics.verified && !scores.missed && !scores.collateral;
}

export async function session(id, arm, {
  model, complete, signal = new AbortController().signal, maxTurns = Infinity, contextWindow = 1048576,
  spend, minutes = Infinity,
}) {
  assert.ok(arms.includes(arm) && typeof complete === 'function' && model);
  assert.ok(Number.isFinite(spend?.usd) && Number.isFinite(spend.limit) && spend.usd < spend.limit);
  const service = project(id);
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'caller-build-')));
  const cwd = join(root, 'project'), runDir = join(root, 'run');
  const git = (...args) => execFileSync('git', args, { cwd, encoding: 'utf8', timeout: 10000 });
  const review = [
    [bash('diff', 'git diff HEAD')],
    [text(JSON.stringify({ verdict: 'pass', findings: [], summary: 'Scripted review complete.' }))],
  ];
  try {
    mkdirSync(cwd);
    git('init', '-q', '-b', 'main');
    for (const [path, content] of Object.entries(service.files)) writeFileSync(join(cwd, path), content);
    git('add', '-f', '.');
    git('-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid', 'commit', '--no-gpg-sign', '-qm', 'Service');
    let calls = 0, start, requestError;
    const index = git('write-tree');
    const native = await openPiFileTools();
    let delivery, seeded = false, original, next;
    const denied = new Map();
    const result = await runSession({
      role: 'build', mode: 'active', task: service.task, cwd, runDir, stateDir: join(root, 'state'),
      model, signal, maxTurns, contextWindow, spend, minutes,
      createFileTools: restricted(native, service.files, service.names),
      reviewer: { model, complete: () => script(review.shift()) },
      complete: async (context, options) => {
        try {
          if (!seeded) {
            seeded = true;
            return script(service.batch.map((path, i) => tool('seed' + i, 'edit',
              { path, edits: [{ oldText: service.files[path], newText: service.initial[path] }] })));
          }
          const request = builderContext(context, denied);
          if (!calls) {
            const results = request.messages.filter(m => m.role === 'toolResult');
            assert.deepEqual(results.map(m => m.isError), service.batch.map(() => false));
            const after = snapshot(cwd);
            assert.deepEqual(after, service.initial);
            const notes = request.messages.filter(m => m.role === 'user' && m.content?.[0]?.text?.includes(marker));
            assert.equal(notes.length, 1);
            const note = notes[0].content[0].text;
            original = note.split('\n\n').find(s => s.startsWith(marker));
            assert(original && original.includes('leaving 2 '));
            const chosen = filter(original, service.files, after);
            assert.deepEqual(chosen.paths, service.partial ? ['sync.mjs'] : []);
            next = arm === 'stock' ? original : chosen.text;
            delivery = arm === 'stock' ? 2 : chosen.paths.length;
          }
          for (const m of request.messages) {
            if (m.role !== 'user' || !m.content?.[0]?.text?.includes(original)) continue;
            m.content[0].text = m.content[0].text.split('\n\n').map(s => s === original ? next : s)
              .filter(Boolean).join('\n\n');
          }
          request.messages = request.messages.filter(m => m.role !== 'user' || m.content?.[0]?.text !== '');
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
    const metrics = audit(runDir, service);
    assert.equal(git('write-tree'), index);
    const scores = grade(service, snapshot(cwd));
    const finished = result.outcome === 'finished' && result.reviewed === true;
    const pass = accepts(finished, metrics, scores);
    return {
      mark: pass ? 'P' : 'F', calls, ms: start ? Date.now() - start : 0, outcome: result.outcome, finished,
      ...scores, ...metrics, delivery,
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
