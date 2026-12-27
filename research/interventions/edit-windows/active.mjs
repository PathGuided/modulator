import '../../../test/clear-settings.mjs';
import { execFileSync } from 'node:child_process';
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { runSession } from '../../../src/harness/session.mjs';
import { openPiFileTools } from '../../../src/harness/pi-model.mjs';
import { script, tool } from '../review-repair-effort/host.mjs';
import { temporary } from '../stream-buffer/matrix.mjs';
import { describeEditTarget } from '../../../src/edit-target.mjs';

await temporary(async root => {
  const cwd = join(root, 'project');
  mkdirSync(cwd);
  const path = 'tasks.mjs';
  const target = '  return executeJob();\n';
  const source = 'const count = 1;\n' + ['fast', 'safe'].map(name =>
    'export function ' + name + '() {\n' + target + '}\n').join('') + '// pad\n'.repeat(340);
  writeFileSync(join(cwd, path), source);
  writeFileSync(join(cwd, 'caller.mjs'), 'import { safe } from "./tasks.mjs";\nsafe();\n');
  const git = (...args) => execFileSync('git', args, { cwd, stdio: 'pipe' });
  git('init', '-q');
  git('add', '-A');
  git('-c', 'user.name=Fixture', '-c', 'user.email=test@example.invalid', 'commit', '-qm', 'Base');
  const args = { path, edits: [
    { oldText: 'const count = 1;\n', newText: 'const count = 2;\n' },
    { oldText: target, newText: '  return runJob();\n' },
  ] };
  let reached = false;
  const result = await runSession({
    role: 'build', mode: 'active', cwd, model: 'offline/scripted', task: 'Update safe and its caller.',
    stateDir: join(root, 'state'), runDir: join(root, 'run'), signal: new AbortController().signal,
    spend: { usd: 0, limit: 1 }, minutes: Infinity, maxTurns: 2, createFileTools: await openPiFileTools(),
    complete: ctx => {
      const failure = ctx.messages.find(m => m.role === 'toolResult');
      if (!failure) return script([tool('failed', 'edit', args)]);
      assert(failure.isError);
      const message = failure.content[0].text;
      assert.match(message, /Found 2 occurrences of edits\[1\]/);
      const { current } = describeEditTarget(source, args, message);
      assert(current.includes('[Match 2/2'));
      assert(current.includes(args.edits[0].oldText), 'First suggestion overlaps the sibling.');
      const rendered = ctx.messages.flatMap(m => typeof m.content === 'string' ? [m.content] : m.content.map(b => b.text ?? ''));
      assert(rendered.some(s => s.replace(/^> /gm, '').includes(current)));
      reached = true;
      return script([tool('stop', 'read', { path: 'caller.mjs' })]);
    },
  });
  assert.equal(result.outcome, 'turn-limit', result.reason);
  assert(reached);
  assert.equal(readFileSync(join(cwd, path), 'utf8'), source);
});
console.log('Current lexical windows delivered after a real failed multi-edit. No write.');
