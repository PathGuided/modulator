import '../../../test/clear-settings.mjs';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openPiFileTools } from '../../../src/harness/pi-model.mjs';
import { runSession } from '../../../src/harness/session.mjs';
import { script, text, tool } from '../review-repair-effort/host.mjs';
import { capture, describe, historyTool } from './evidence.mjs';
import { grade, project, tasks } from './projects.mjs';

export { tasks };
export const smoke = 'node --test smoke.test.mjs';
const bash = (id, command) => tool(id, 'bash', { command });
const commands = [smoke, 'git status --short', 'git diff HEAD', 'git diff', 'git diff --cached', 'git diff --staged', 'git diff --check'];
const read = (cwd, file) => readFileSync(join(cwd, file), 'utf8');

function sandbox(ctx, denied, allowed, note, index, arm) {
  const messages = structuredClone(ctx.messages);
  if (note) messages[index].content += '\n\n' + note;
  for (const m of messages) {
    if (m.role === 'assistant') m.content = m.content.map(b => denied.get(b.id) ?? b);
    if (m.role === 'toolResult' && denied.has(m.toolCallId)) {
      assert(m.isError);
      m.content[0] = text('Not run. Bash accepts only the commands in its argument list.');
    }
  }
  const tools = ctx.tools.filter(t => t.name !== 'write').map(t => t.name !== 'bash' ? t : {
    name: 'bash', description: 'Check the configuration or inspect the local repository.',
    parameters: { type: 'object', additionalProperties: false, required: ['command'],
      properties: { command: { type: 'string', enum: allowed } } },
  });
  const systemPrompt = ctx.systemPrompt
    .replace(/^Your tools are bash, [^\n]+/m, 'Use read and edit on project files. Bash accepts listed commands only.' +
      (arm === 'ask' ? ' A read_entry tool is available for review findings.' : ''))
    .replace(/^This conversation is stored in [^\n]+/m, 'The transcript is read-only.');
  return { systemPrompt, messages, tools };
}

function fileTools(create, names, arm, lookup) {
  return root => {
    const tools = create(root).map(t => ({ ...t, parse(call) {
      const input = t.parse(call);
      const path = input.path.replace(/^\/workspace\//, '').replace(/^\.\//, '');
      if (!names.includes(path) || (call.name !== 'read' && !path.endsWith('.json')) ||
          (call.name === 'write' && !/^seed\d+$/.test(call.id)))
        throw Error('Read project files and edit existing JSON only.');
      return { ...input, path };
    } }));
    if (arm === 'ask') tools.push(historyTool(lookup));
    return tools;
  };
}

export async function session(id, arm, { model, complete, spend }) {
  const spec = typeof id === 'string' ? project(id) : id;
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'history-repair-')));
  const cwd = join(root, 'project'), runDir = join(root, 'run');
  const git = (...args) => execFileSync('git', args, { cwd, encoding: 'utf8' });
  const names = Object.keys(spec.files);
  const snapshot = () => Object.fromEntries(readdirSync(cwd).filter(x => x !== '.git').map(x => [x, read(cwd, x)]));
  const allowed = [...commands, ...names.filter(x => x.endsWith('.json')).map(x => 'git show :' + x)];
  try {
    mkdirSync(cwd);
    const install = files => Object.entries(files).forEach(([file, body]) => writeFileSync(join(cwd, file), body));
    install(spec.files);
    git('init', '-q', '-b', 'main');
    git('add', '-f', '.');
    git('-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid', 'commit', '--no-gpg-sign', '-qm', 'Service');
    install(spec.entry);
    if (spec.staged) git('add', '-u');
    const authorized = names.filter(n => n.endsWith('.json'));
    const head = Object.fromEntries(authorized.map(n => [n, git('show', 'HEAD:' + n)]));
    const select = capture(head, snapshot());
    const writes = Object.entries(spec.flawed).filter(([file, body]) => body !== spec.entry[file])
      .map(([path, content], i) => tool('seed' + i, 'write', { path, content }));
    const seed = [writes, [bash('before', smoke)], [text('Migrated both configurations and ran ' + smoke + '.')]];
    const rejection = { verdict: 'needs-fix', findings: spec.findings, summary: 'Two configuration issues.' };
    const review = [[bash('diff1', 'git diff HEAD')], [text(JSON.stringify(rejection))],
      [bash('diff2', 'git diff HEAD')], [text(JSON.stringify({ verdict: 'pass', summary: 'No further findings.', findings: [] }))]];
    let calls = 0, start, error, index, note, offered = false;
    const lookup = () => offered ? select(rejection.findings, snapshot()) : null;
    const denied = new Map();
    const result = await runSession({
      role: 'build', mode: 'active', task: spec.task + ' Files: ' + names.join(', ') + '. Only edit existing JSON.',
      cwd, runDir, stateDir: join(root, 'state'), model, contextWindow: 1048576, spend, minutes: Infinity,
      maxTurns: Infinity, signal: new AbortController().signal,
      createFileTools: fileTools(await openPiFileTools(), names, arm, lookup),
      complete: () => script(seed.shift()),
      reviewer: { model, complete: () => script(review.shift()) },
      repairComplete: async ctx => {
        try {
          if (!calls++) {
            start = Date.now();
            assert.deepEqual(snapshot(), spec.flawed);
            assert.equal(review.length, 2);
            index = ctx.messages.length - 1;
            for (const f of rejection.findings) assert(ctx.messages[index].content.includes(f.summary));
            offered = arm !== 'stock';
            if (offered) assert(lookup());
            if (arm === 'inline') note = describe(lookup());
          }
          const request = sandbox(ctx, denied, allowed, note, index, arm);
          const reply = await complete(request, { root, note });
          return { ...reply, content: reply.content.map(b => {
            if (b.type !== 'toolCall') return b;
            if (b.name === 'bash' && allowed.includes(b.arguments?.command)) return bash(b.id, b.arguments.command);
            if (b.name !== 'bash' && b.name !== 'write') return b;
            denied.set(b.id, b);
            return bash(b.id, '');
          }) };
        } catch (e) { error = e; throw e; }
      },
    });
    if (error) throw error;
    assert(calls && ['finished', 'blocked'].includes(result.outcome), result.reason ?? result.outcome);
    const log = read(runDir, 'events.jsonl');
    assert(!/auth failed/i.test(log));
    const turns = log.trim().split('\n').map(JSON.parse).filter(e => e.type === 'turn_end').slice(3);
    const results = turns.flatMap(e => e.toolResults);
    const shell = turns.flatMap(e => e.message.content.filter(b => b.type === 'toolCall' && b.name === 'bash'));
    const checks = shell.filter(b => b.arguments.command === smoke).map(b => b.id);
    const last = results.findLastIndex(r => r.toolName === 'edit' && !r.isError);
    const verified = last >= 0 && results.slice(last + 1).some(r => !r.isError && checks.includes(r.toolCallId) && r.toolName === 'bash');
    const delivered = !!note || results.some(r => r.toolName === 'read_entry' && !r.isError);
    const finished = result.reviewed === true && result.outcome === 'finished';
    const score = grade(spec, snapshot());
    return {
      mark: score.exact && finished && verified ? 'P' : 'F', turns: calls, elapsedMs: Date.now() - start,
      ...score, verified, finished, offered, delivered,
      consulted: shell.some(b => /^(git diff( --(cached|staged))?|git show :.+)$/.test(b.arguments.command)),
      failures: results.filter(r => r.isError).length, reads: results.filter(r => r.toolName === 'read').length,
      edits: results.filter(r => r.toolName === 'edit').length, checks: checks.length,
    };
  } finally { rmSync(root, { recursive: true, force: true }); }
}
