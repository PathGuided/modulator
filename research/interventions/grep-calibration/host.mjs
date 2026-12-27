import '../../../test/clear-settings.mjs';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openPiFileTools } from '../../../src/harness/pi-model.mjs';
import { runSession } from '../../../src/harness/session.mjs';
import { estimateTokens } from '../../../src/harness/compaction.mjs';
import { compactOutput } from '../../../src/transforms/compact-output.mjs';
import { arms, present } from './selector.mjs';
import { grade, project, smoke, snapshot, tasks } from './projects.mjs';

export { arms, tasks };
export const tool = (id, name, args) => ({ type: 'toolCall', id, name, arguments: args });
export const text = text => ({ type: 'text', text });
export const script = content => ({
  role: 'assistant', content, timestamp: 0,
  stopReason: content.some(b => b.type === 'toolCall') ? 'toolUse' : 'stop',
  usage: { input: 0, cacheRead: 0, cacheWrite: 0, output: 0, cost: { total: 0 } },
});
const bash = (id, command) => tool(id, 'bash', { command });
const digest = text => createHash('sha256').update(text).digest('hex');
const tokens = content => estimateTokens([{ content }]);

// The host rejects empty Bash without spawning it. Restore the rejected request
// and explain the actual restriction in the provider-visible conversation.
function bounded(block, denied) {
  if (block.type !== 'toolCall' || block.name !== 'bash') return block;
  if (block.arguments?.command === smoke) return bash(block.id, smoke);
  denied.set(block.id, block);
  return bash(block.id, '');
}

function builderContext(context, packet, expected, denied) {
  const messages = structuredClone(context.messages);
  const original = messages.find(m => m.role === 'toolResult' && m.toolCallId === 'search');
  assert.ok(original && !original.isError && original.content[0].text === expected,
    'Expected ordinary compacted search in active harness history');
  original.content[0].text = packet;
  for (const m of messages) {
    if (m.role === 'assistant') m.content = m.content.map(b => denied.get(b.id) ?? b);
    if (m.role === 'toolResult' && denied.has(m.toolCallId)) {
      assert.ok(m.isError);
      m.content[0] = text('Command was not run. Bash accepts only ' + smoke + '. Use read for project files.');
    }
  }
  const tools = context.tools.map(t => t.name === 'bash' ? {
    name: t.name, description: 'Run the immutable configuration smoke test. No other commands are available.',
    parameters: { type: 'object', required: ['command'], additionalProperties: false,
      properties: { command: { type: 'string', enum: [smoke] } } },
  } : t);
  const systemPrompt = context.systemPrompt
    .replace(/^Your tools are bash, [^\n]+/m, 'Use read and edit for files. Bash only accepts ' + smoke + '.')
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
        throw new Error('Read existing project files only. Only the JSON files may be edited.');
      }
      return { ...input, path };
    } }));
}

function exposure(raw, stock, packet, changes) {
  const lines = raw.trimEnd().split('\n');
  const shown = new Set(packet.split('\n').map(s => s.replace(/^\[L\d+\] /, '')));
  const hits = lines.filter(s => /\.json:\d+:/.test(s));
  const visible = hits.filter(s => shown.has(s));
  const required = visible.filter(s => changes.some(c => s.startsWith(c.path + ':') && s.includes(c.oldText)));
  return {
    raw: digest(raw), stock: digest(stock), packet: digest(packet),
    bytes: Buffer.byteLength(packet), extraTokens: tokens(packet) - tokens(stock),
    hits: visible.length, total: hits.length, targets: required.length, needed: changes.length,
    withPrevious: visible.filter(s => shown.has(lines[lines.indexOf(s) - 1])).length,
  };
}

function audit(runDir) {
  const entries = readFileSync(join(runDir, 'events.jsonl'), 'utf8').trim().split('\n').map(s => JSON.parse(s));
  const results = entries.filter(e => e.type === 'turn_end').flatMap(e => e.toolResults).slice(1);
  const reads = results.filter(e => e.toolName === 'read').length;
  const edits = results.filter(e => e.toolName === 'edit').length;
  const failures = results.filter(e => e.isError).length;
  const lastEdit = results.findLastIndex(e => e.toolName === 'edit' && !e.isError);
  const checks = results.filter(e => e.toolName === 'bash' && !e.isError).length;
  const verified = lastEdit >= 0 && results.slice(lastEdit + 1).some(e => e.toolName === 'bash' && !e.isError);
  return { reads, edits, failures, checks, verified, first: results[0]?.toolName ?? null };
}

export async function session(id, arm, {
  model, complete, signal = new AbortController().signal, maxTurns = Infinity, contextWindow = 1048576,
  spend, minutes = Infinity,
}) {
  assert.ok(arms.includes(arm) && typeof complete === 'function' && model);
  assert.ok(Number.isFinite(spend?.usd) && Number.isFinite(spend.limit) && spend.usd < spend.limit);
  const service = project(id);
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'grep-session-')));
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
    // Independent reference, never exposed as a second tool result.
    const raw = git(...service.args);
    const stock = compactOutput({ text: raw, is_error: false, exit_code: 0 }, { max_lines: 120, max_bytes: 8192 });
    assert.ok(stock.changed);
    const packet = present({ raw, command: service.command }, { route: 'compact', visible: stock.text }, arm);
    assert.ok(packet.startsWith(stock.text) && Buffer.byteLength(packet) <= 8192 && packet.split('\n').length <= 120);
    const delivery = exposure(raw, stock.text, packet, service.changes);
    let seeded = false, calls = 0, start, requestError;
    const denied = new Map();
    const result = await runSession({
      role: 'build', mode: 'active', task: service.task, cwd, runDir, stateDir: join(root, 'state'),
      model, signal, maxTurns: maxTurns + 1, contextWindow, spend, minutes,
      createFileTools: restricted(await openPiFileTools(), service.files, service.names),
      reviewer: { model, complete: () => script(review.shift()) },
      complete: async (context, options) => {
        if (!seeded) {
          seeded = true;
          return script([bash('search', service.command)]);
        }
        try {
          const request = builderContext(context, packet, stock.text, denied);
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
    const scores = grade(service, snapshot(cwd));
    const finished = result.outcome === 'finished' && result.reviewed === true;
    const pass = finished && metrics.verified && !scores.missed && !scores.collateral;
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
