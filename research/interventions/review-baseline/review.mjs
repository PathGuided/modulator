import '../../../test/clear-settings.mjs';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { runSession } from '../../../src/harness/session.mjs';
import { openPiFileTools } from '../../../src/harness/pi-model.mjs';
import { temporary } from '../stream-buffer/matrix.mjs';
import { limitShell } from '../review-repair-effort/host.mjs';
import { capture, receipt } from './entry.mjs';

const native = await openPiFileTools();
export function prepare(root, spec) {
  const cwd = join(root, 'project');
  mkdirSync(cwd);
  const git = (...args) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: 'pipe' });
  const write = files => {
    for (const [name, body] of Object.entries(files)) writeFileSync(join(cwd, name), body);
  };
  git('init', '-q', '-b', 'main');
  write(spec.files);
  git('add', '.');
  git('-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.test', 'commit', '-qm', 'Prepare release');
  write({ 'settings.mjs': spec.entry });
  const before = capture(cwd);
  write(spec.delivered);
  return { cwd, before, write, git };
}

export function grade(spec, verdict, findings) {
  const blocks = findings.filter(f => f.severity === 'blocking');
  const located = blocks.length === 1 &&
    /^(?:\.\/|\/workspace\/)?settings\.mjs$/.test(blocks[0].path) && blocks[0].line === spec.line;
  const hit = located && Boolean(blocks[0].evidence?.trim()) &&
    [blocks[0].summary, blocks[0].evidence, blocks[0].harm, blocks[0].correction]
      .some(v => v?.toLowerCase().match(/[$\p{ID_Continue}\u200c\u200d]+/gu)?.includes(spec.retained.toLowerCase()));
  const correct = spec.lost ? verdict === 'needs-fix' && hit : verdict === 'pass' && !blocks.length;
  return { mark: correct ? 'P' : 'F', verdict, blockers: blocks.length, located, hit };
}

export async function review(spec, arm, model, ask, budget = 0.30) {
  return temporary(async root => {
    const { cwd, before } = prepare(root, spec);
    const record = arm === 'record' ? receipt(cwd, before) : '';
    const task = spec.task + "\n\nThe builder's own report, not verified:\n\nUpdated service settings and client. Smoke passed." +
      (record ? '\n\n' + record : '');
    const runDir = join(root, 'review');
    let turns = 0, reads = 0, diffs = 0;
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
        const reply = await ask(context, root, record);
        for (const block of reply.content) if (block.name === 'bash' && block.arguments?.command === 'git diff HEAD') diffs++;
        return { ...reply, content: reply.content.map(limitShell) };
      },
    });
    const events = readFileSync(join(runDir, 'events.jsonl'), 'utf8');
    assert.doesNotMatch(events, /auth failed/i);
    assert(['pass', 'needs-fix', 'blocked'].includes(result.outcome), result.reason ?? result.outcome);
    return { ...grade(spec, result.outcome, result.findings ?? []), reads, diffs, turns,
      delivered: Boolean(record), elapsedMs: Date.now() - start };
  });
}
