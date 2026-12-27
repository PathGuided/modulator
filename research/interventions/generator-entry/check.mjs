import assert from 'node:assert/strict';
import { session, script, tool, text, arms, tasks } from './host.mjs';
import { project, grade, smoke, generate, output, writer } from './projects.mjs';
import { generatorCue } from './cue.mjs';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { execFileSync } from 'node:child_process';
import { temporary } from '../stream-buffer/matrix.mjs';

const bash = (id, command) => tool(id, 'bash', { command });
for (const id of tasks) {
  const p = project(id);
  const valid = p.expected;
  assert(grade(p, valid).exact);
  for (const bad of [p.files, { ...valid, [p.input]: p.files[p.input] }, { ...valid, [output]: p.files[output] },
    { ...valid, [output]: valid[output].replace(' = 10;', ' = 11;') }, { ...valid, 'smoke.mjs': '' }]) {
    assert(!grade(p, bad).exact);
  }
  for (const arm of arms) {
    const steps = [[tool('fix', 'edit', { path: p.input, edits: [{ oldText: p.oldLine, newText: p.newLine }] })],
      [bash('generate', generate)], [bash('verify', smoke)], [text('Updated and verified.')]];
    const result = await session(id, arm, {
      model: 'openrouter-pareto/deepseek/deepseek-v4.1-flash-1214', spend: { usd: 0, limit: 0.45 },
      complete: async () => {
        assert(steps.length > 0);
        return script(steps.shift());
      },
    });
    console.log(id, arm, result.mark, result.delivery, result.generated, result.verified, result.durable);
    assert.equal(result.mark, 'P');
    assert.equal(result.generated, 1);
    assert.equal(result.firstEdit, 'data');
    assert.equal(result.direct, 0);
  }
}
await temporary(async cwd => {
  const p = project(tasks[0]);
  for (const [path, value] of Object.entries(p.files)) {
    mkdirSync(dirname(join(cwd, path)), { recursive: true });
    writeFileSync(join(cwd, path), value);
  }
  const git = (...args) => execFileSync('git', args, { cwd });
  git('init', '-q');
  git('add', '.');
  const input = { path: output, offset: p.offset };
  const result = { content: [{ text: p.files[output].split('\n').slice(p.offset - 1).join('\n') }] };
  const hint = () => generatorCue(cwd,'confirmed')({ input, result });
  assert(hint().includes(writer));
  writeFileSync(join(cwd, output), p.files[output].replace(/^.*\n/, '// handwritten\n'));
  assert.equal(hint(), '');
  writeFileSync(join(cwd, output), p.files[output]);
  writeFileSync(join(cwd, writer), p.files[writer].replace('writeFileSync(dest', 'process.exit(0);\nwriteFileSync(dest'));
  // A generated banner plus a direct write after process.exit misled the original cue.
  assert.equal(hint(), '');
});
