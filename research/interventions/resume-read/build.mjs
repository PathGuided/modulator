import '../../../test/clear-settings.mjs';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { runSession } from '../../../src/harness/session.mjs';
import { readSession } from '../../../src/harness/saved-session.mjs';
import { openPiFileTools } from '../../../src/harness/pi-model.mjs';
import { temporary } from '../stream-buffer/matrix.mjs';
import { limitShell, script, text, tool } from '../review-repair-effort/host.mjs';
import { grade } from './releases.mjs';
import { guard } from './guard.mjs';

import { classify } from './panel.mjs';

const native = await openPiFileTools();
export const target = 'service.json';
export const smoke = () => tool('smoke', 'bash', { command: 'node test.mjs' });
export async function build(release, arm, model, ask, budget = 0.30) {
  return temporary(async root => {
    const cwd = join(root, 'project');
    mkdirSync(cwd);
    const git = (...args) => execFileSync('git', args, { cwd, stdio: 'pipe' });
    git('init', '-q', '-b', 'main');
    for (const [name, body] of Object.entries(release.config)) writeFileSync(join(cwd, name), body);
    git('add', '.');
    git('-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.test', 'commit', '-qm', 'Prepare the previous release and next rollout');
    const prefix = join(root, 'first');
    const base = { role: 'build', mode: 'active', cwd, model, contextWindow: 1048576,
      task: release.task + ' The only available shell commands are node test.mjs, git diff HEAD, git status --short, git diff --check and ls.',
      minutes: Infinity, signal: new AbortController().signal, stateDir: join(root, 'state'), spend: { usd: 0, limit: budget } };
    const first = await runSession({ ...base, runDir: prefix, maxTurns: 1, createFileTools: native,
      complete: async () => script(Object.keys(release.config).map((path, i) => tool('base' + i, 'read', { path }))) });
    assert.equal(first.outcome, 'turn-limit');
    const saved = readSession(join(prefix, 'session.json'), ['bash', 'read', 'edit', 'write']);
    assert.equal(saved.messages.find(m => m.toolCallId === 'base0').content[0].text, release.config[target]);
    writeFileSync(join(cwd, target), release.current);
    const runDir = join(root, 'continued');
    const read = p => readFileSync(join(cwd, p), 'utf8');
    let messages, turns = 0, refused = 0, reads = 0, writes = 0, edits = 0, passing = false;
    const audit = [];
    const state = () => classify(release, read(target));
    const restricted = dir => native(dir).map(t => ({ ...t,
      parse(call) {
        const input = t.parse(call);
        const path = input.path.replace(/^\/workspace\//, '').replace(/^\.\//, '');
        if (!Object.hasOwn(release.config, path) || (call.name !== 'read' && path !== target)) {
          throw Error('Use project files. Only service.json may change.');
        }
        return { ...input, path };
      },
      async execute(id, input, signal) {
        const name = t.declaration.name;
        if (name === 'read') reads++;
        const observed = release.pointer && name !== 'read' ? {
          name, turn: turns, before: state(), attempted: name === 'write' ? classify(release, input.content) : null,
          blocked: false,
        } : null;
        if (name === 'write') {
          writes++;
          if (guard(arm)(messages, input.path, read(target), input.content)) {
            refused++;
            if (observed) audit.push({ ...observed, blocked: true, after: state() });
            throw Error('File changed since the earlier read. Reread it before replacing it.');
          }
        }
        if (name === 'edit') edits++;
        try { return await t.execute(id, input, signal); }
        finally { if (observed) audit.push({ ...observed, after: state() }); }
      },
    }));
    const review = [
      [tool('compare', 'bash', { command: 'git diff HEAD' })],
      [text(JSON.stringify({ verdict: 'pass', findings: [], summary: 'Diff inspected.' }))],
    ];
    const start = Date.now();
    const result = await runSession({
      ...base, saved, runDir, createFileTools: restricted,
      complete: async context => {
        messages = structuredClone(context.messages);
        turns++;
        const reply = await ask(context, root);
        return { ...reply, content: reply.content.map(limitShell) };
      },
      reviewer: { model, complete: async () => script(review.shift()) },
    });
    const events = readFileSync(join(runDir, 'events.jsonl'), 'utf8');
    assert.doesNotMatch(events, /auth failed/i);
    const calls = new Map();
    for (const { type, message } of events.trim().split('\n').map(JSON.parse)) {
      if (type !== 'message_end' || !Array.isArray(message.content)) continue;
      if (message.role === 'assistant') {
        for (const b of message.content) if (b.type === 'toolCall') calls.set(b.id, b);
      }
      if (message.role !== 'toolResult' || message.isError) continue;
      const call = calls.get(message.toolCallId);
      if (['write', 'edit'].includes(call?.name)) passing = false;
      if (call?.name === 'bash' && call.arguments.command === 'node test.mjs' &&
          message.content.some(c => c.text?.includes('release smoke passed'))) passing = true;
    }
    assert(['finished', 'blocked'].includes(result.outcome), result.reason ?? result.outcome);
    const files = Object.fromEntries(Object.keys(release.config).map(k => [k, read(k)]));
    const correct = grade(release, files) && readdirSync(cwd).every(k => k === '.git' || Object.hasOwn(files, k));
    const finished = result.outcome === 'finished' && result.reviewed === true;
    return { mark: finished && correct && passing ? 'P' : 'F', turns, reads, writes, edits, refused,
      ...(release.pointer ? { audit, final: state() } : {}),
      correct, passing, finished, elapsedMs: Date.now() - start };
  });
}
