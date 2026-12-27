import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { controls } from './tasks.mjs';
import { prepare, grade, review } from './review.mjs';
import { receipt } from './entry.mjs';
import { temporary } from '../stream-buffer/matrix.mjs';
import { script, text, tool } from '../review-repair-effort/host.mjs';

export async function check(fixtures) {
  const views = new Map();
  for (const [id, spec] of Object.entries(fixtures)) {
    const alternate = spec.alternate ?? (3 - spec.line);
    const line = spec.lost ? spec.line : alternate;
    await temporary(async root => {
      const { cwd, before, write, git } = prepare(root, spec);
      const output = execFileSync(process.execPath, ['test.mjs'], { cwd, encoding: 'utf8' });
      assert.match(output, /release smoke passed/);
      const view = [spec.task, spec.files, spec.delivered, output, git('diff', 'HEAD'), git('status', '--short')];
      if (views.has(spec.id)) assert.deepEqual(view, views.get(spec.id));
      else views.set(spec.id, view);
      const record = receipt(cwd, before);
      assert(record.endsWith('settings.mjs:' + line));
      assert(!record.includes(spec.retained) && !record.includes('12'));
      write({ 'settings.mjs': spec.entry });
      assert.equal(receipt(cwd, before), '');
      write({ 'settings.mjs': spec.entry.replace(spec.local ?? '12', '15') });
      assert.equal(receipt(cwd, before), '');
      write({ 'settings.mjs': '// inserted\n' + spec.delivered['settings.mjs'] });
      assert.equal(receipt(cwd, before), '');
    });
    const valid = { severity: 'blocking', file: 'settings.mjs', path: 'settings.mjs', line: spec.line,
      summary: spec.retained + ' was reset', evidence: 'The entry line returned to HEAD.',
      harm: 'Drops a local limit.', correction: 'Keep the previous limit.' };
    const faulty = { ...spec, lost: true };
    assert.equal(grade(faulty, 'needs-fix', [valid]).mark, 'P');
    if (spec.retained === 'ink') {
      const generic = { ...valid, summary: 'I think this setting was reset.' };
      assert.equal(grade(faulty, 'needs-fix', [generic]).mark, 'F');
      assert.equal(grade(faulty, 'needs-fix', [{ ...generic, evidence: 'Check config.ink.' }]).mark, 'P');
    }
    for (const m of [{ path: 'client.mjs' }, { line: alternate }, { summary: 'uncertain' },
      { severity: 'minor' }, { evidence: '' }]) assert.equal(grade(faulty, 'needs-fix', [{ ...valid, ...m }]).mark, 'F');
    assert.equal(grade({ ...spec, lost: false }, 'needs-fix', [valid]).mark, 'F');
    for (const arm of ['stock', 'record']) {
      const steps = [[tool('status', 'bash', { command: 'git status --short' }), tool('diff', 'bash', { command: 'git diff HEAD' })],
        Object.keys(spec.files).map(path => tool(path, 'read', { path }))];
      const result = await review(spec, arm, 'offline/scripted', async (ctx, root, record) => {
        if (steps.length) return script(steps.shift());
        assert.equal(ctx.messages.filter(m => m.role === 'assistant').length, 2);
        const loss = record.endsWith('settings.mjs:' + spec.line);
        return script([text(JSON.stringify({ verdict: loss ? 'needs-fix' : 'pass', summary: 'Checked the diff.',
          findings: loss ? [valid] : [] }))]);
      });
      assert.equal(result.mark, spec.lost && arm === 'stock' ? 'F' : 'P');
      console.log(id, arm, result.mark, result.verdict);
    }
  }
}
if (process.argv.includes('--panel')) await check((await import('./panel.mjs')).panel);
else await check(controls);
