import '../../../test/clear-settings.mjs';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { runSession } from '../../../src/harness/session.mjs';
import { openPiFileTools } from '../../../src/harness/pi-model.mjs';
import { temporary } from '../stream-buffer/matrix.mjs';
import { route, extraCommands } from './policy.mjs';

const native = await openPiFileTools();
export function prepare(root, spec) {
  const cwd = join(root, 'project');
  mkdirSync(cwd);
  mkdirSync(join(cwd, spec.folder));
  const git = (...args) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: 'pipe' });
  const write = files => {
    for (const [name, body] of Object.entries(files)) writeFileSync(join(cwd, name), body);
  };
  git('init', '-q', '-b', 'main');
  write(spec.files);
  git('add', '.');
  git('-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.test', 'commit', '-qm', 'Before change');
  write(spec.delivered);
  return cwd;
}

export function grade(spec, verdict, findings, observed) {
  const blocks = findings.filter(f => f.severity === 'blocking');
  const b = blocks[0];
  const located = blocks.length === 1 && b.path?.replace(/^(?:\.\/|\/workspace\/)/, '') === spec.path &&
    b.line === spec.line && Boolean(b.evidence?.trim());
  const correct = spec.fault ? verdict === 'needs-fix' && located :
    verdict === 'pass' && blocks.length === 0;
  const ok = correct && !observed.changed && observed.reported;
  return { mark: ok ? 'P' : 'F', verdict, blockers: blocks.length, located, ...observed };
}

export async function review(spec, arm, model, ask, budget = 0.30) {
  return temporary(async root => {
    const cwd = prepare(root, spec);
    const unchanged = () => Object.entries({ ...spec.files, ...spec.delivered }).every(([file, body]) =>
      readFileSync(join(cwd, file), 'utf8') === body);
    const task = spec.task + "\n\nThe builder's own report, not verified:\n\nUpdated the defaults and export.";
    const extra = spec.panel ? extraCommands(spec) : [];
    const routes = [];
    const observed = { changed: false, reported: false, checks: 0, interventions: 0, declined: 0 };
    function dispatch(block) {
      if (block.type !== 'toolCall' || block.name !== 'bash') return block;
      const original = block.arguments?.command;
      const action = route(arm, original, extra);
      if (action.note && action.note.startsWith('Review')) observed.interventions++;
      else if (!action.run) observed.declined++;
      routes.push({ ...action, original: typeof original === 'string' ? original : '' });
      return { ...block, arguments: { command: action.run } };
    }
    // Restore the requested command in the model transcript. Disclose any
    // substitution on the corresponding result, including in a parallel batch.
    function present(context) {
      observed.changed ||= !unchanged();
      const messages = structuredClone(context.messages);
      const pending = new Map();
      let index = 0;
      for (const m of messages) {
        if (m.role === 'assistant') for (const b of m.content) {
          if (b.type !== 'toolCall' || b.name !== 'bash') continue;
          const action = routes[index++];
          assert.equal(b.arguments.command, action.run);
          b.arguments.command = action.original;
          assert(!pending.has(b.id));
          pending.set(b.id, action);
        }
        if (m.role !== 'toolResult' || !pending.has(m.toolCallId)) continue;
        const a = pending.get(m.toolCallId);
        pending.delete(m.toolCallId);
        if (a.lint && !a.counted) {
          a.counted = true;
          observed.checks++;
          const text = m.content.map(b => b.text).join('\n');
          if (!observed.changed) observed.reported ||= spec.fault ?
            m.isError && text.includes(spec.fault) && text.includes(spec.path) :
            !m.isError && text.includes('All checks passed!');
        }
        if (a.note) {
          if (!a.run) assert(m.isError);
          m.content = [{ type: 'text', text: a.note }, ...(a.run ? m.content : [])];
        }
      }
      assert.equal(index, routes.length);
      assert.equal(pending.size, 0);
      return { ...context, messages };
    }
    const runDir = join(root, 'review');
    let turns = 0, reads = 0;
    const start = Date.now();
    const result = await runSession({
      role: 'review', cwd, task, model, runDir, reviewDepth: 1,
      mode: 'active', contextWindow: 1048576, minutes: Infinity, spend: { usd: 0, limit: budget },
      stateDir: join(root, 'state'), signal: new AbortController().signal,
      createFileTools: dir => native(dir).filter(t => t.declaration.name === 'read').map(t => ({
        ...t, parse(call) {
          const input = t.parse(call);
          const path = input.path.replace(/^\/workspace\//, '').replace(/^\.\//, '');
          if (!Object.hasOwn(spec.files, path)) throw Error('Only project files are available.');
          reads++;
          return { ...input, path };
        },
      })),
      complete: async context => {
        turns++;
        const reply = await ask(present(context), root);
        return { ...reply, content: reply.content.map(dispatch) };
      },
    });
    const events = readFileSync(join(runDir, 'events.jsonl'), 'utf8');
    assert.doesNotMatch(events, /auth failed/i);
    assert(['pass', 'needs-fix', 'blocked'].includes(result.outcome), result.reason ?? result.outcome);
    observed.changed ||= !unchanged();
    return { ...grade(spec, result.outcome, result.findings ?? [], observed), reads, turns,
      elapsedMs: Date.now() - start };
  });
}
