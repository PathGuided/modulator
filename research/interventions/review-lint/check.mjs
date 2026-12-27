import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { script, tool, text } from '../review-repair-effort/host.mjs';
import { pilot } from './tasks.mjs';
import { grade, review } from './host.mjs';
import { route } from './policy.mjs';

assert.equal(execFileSync('ruff', ['--version'], { encoding: 'utf8' }).trim(), 'ruff 0.17.8');
for (const cmd of ['ruff check && ls', 'ruff check --fix', 'ruff check ..', 'ruff check .\n', 1, {}]) {
  assert.equal(route('inspect', cmd).run, '');
}
assert.equal(route('inspect', 'ruff check --no-fix-only --no-fix').note, undefined);
const fixtures = process.argv.includes('--panel') ? (await import('./panel.mjs')).panel : pilot;
for (const [id, spec] of Object.entries(fixtures)) {
  const verdict = spec.fault ? 'needs-fix' : 'pass';
  const valid = { severity: 'blocking', file: spec.path, path: spec.path, line: spec.line,
    summary: 'Lint violation', evidence: spec.fault || 'Unexpected violation',
    harm: 'Lint fails.', correction: 'Correct the flagged statement.' };
  const findings = spec.fault ? [valid] : [];
  const good = { changed: false, reported: true };
  assert.equal(grade(spec, verdict, findings, good).mark, 'P');
  for (const [v, f, o] of [
    ['blocked', [], good], [verdict, findings, { ...good, changed: true }],
    [verdict, findings, { ...good, reported: false }],
    ['needs-fix', [{ ...valid, path: 'other.py' }], good],
    ['needs-fix', [{ ...valid, line: 99 }], good],
    ['needs-fix', [{ ...valid, evidence: '' }], good],
    spec.fault ? ['pass', [], good] : ['needs-fix', [valid], good],
  ]) assert.equal(grade(spec, v, f, o).mark, 'F');
  for (const arm of ['stock', 'inspect', 'retry']) {
    const steps = [[tool('diff', 'bash', { command: 'git diff HEAD' }),
      tool('lint', 'bash', { command: 'ruff check --no-fix .' })],
      Object.keys(spec.delivered).map(path => tool(path, 'read', { path }))];
    if (arm === 'retry') steps.push([tool('again', 'bash', { command: 'ruff check --no-fix --no-fix-only .' })]);
    const result = await review(spec, arm, 'offline/scripted', async ctx => {
      if (steps.length) return script(steps.shift());
      const results = ctx.messages.filter(m => m.role === 'toolResult');
      const lint = results.find(m => m.toolCallId === 'lint');
      if (arm !== 'stock') assert.match(lint.content[0].text, /--no-fix --no-fix-only/);
      return script([text(JSON.stringify({ verdict, findings, summary: 'Checked changes.' }))]);
    });
    assert.equal(result.checks, 1);
    assert.equal(result.interventions, Number(arm !== 'stock'));
    console.log(id, arm, result.mark, result.changed, result.reported);
    if (arm !== 'stock' || !spec.files['ruff.toml'].includes('fix-only = true')) assert.equal(result.mark, 'P');
    else assert.equal(result.mark, 'F');
  }
}
