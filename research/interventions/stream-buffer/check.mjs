import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { collect, Windows } from './collector.mjs';
import { report, recovered, temporary } from './matrix.mjs';
import { TASKS } from '../store-reference-landmark-toc/tasks.mjs';
import { gradeStoreRefWorkspace } from '../store-reference-landmark-toc/evaluator.mjs';

for (const t of TASKS) {
  assert(gradeStoreRefWorkspace(t, t.referenceFiles, { storedFileReads: 2 }).pass);
  assert(t.mutants.length >= 3);
  for (const m of t.mutants) assert(!gradeStoreRefWorkspace(t, m.files, { storedFileReads: 2 }).pass);
}
await temporary(async cwd => {
  report(cwd, 75, []);
  const original = await collect(cwd, 'stock', 0);
  assert.equal(await collect(cwd, 'windows', 0), original);
  for (const formula of ['rates[z] + w', 'rates[0] * w', 'rates[z] * Math.min(w, 9)']) {
    writeFileSync(join(cwd, 'quote.mjs'), "import { rates } from './rates.mjs'; export const quote = (z, w) => " + formula + ';');
    assert.throws(() => execFileSync(process.execPath, ['--test', '--test-reporter=tap', 'matrix.test.mjs'],
      { cwd, encoding: 'utf8', maxBuffer: 8 * 1024 * 1024 }),
    err => err.status === 1 && err.stdout.includes('ERR_ASSERTION') && err.stdout.includes('# tests 750'));
  }
  const scores = [];
  for (const z of [3, 35]) {
    const { evidence, text } = report(cwd, 75, [z]);
    assert(!recovered(text.replaceAll('actual:', 'lost:'), evidence));
    assert(!recovered(text.replaceAll('expected:', 'lost:'), evidence));
    assert(!recovered(text.replaceAll('not ok ', 'ok '), evidence));
    const row = [];
    for (const arm of ['stock', 'windows']) row.push(recovered(await collect(cwd, arm), evidence));
    scores.push(row);
  }
  console.log(scores);
  assert.deepEqual(scores, [[true, true], [false, true]]);
  writeFileSync(join(cwd, 'report.txt'), 'partial line');
  assert.equal(await collect(cwd, 'stock'), await collect(cwd, 'windows'));
});

const source = 'x'.repeat(40_000) + '\nFAIL test failed 🍎\n' + 'y'.repeat(40_000);
for (const size of [1, 31, 4096, source.length]) {
  const saved = new Windows();
  for (let i = 0; i < source.length; i += size) saved.push(source.slice(i, i + size));
  const output = saved.render(source.slice(0, 32768), source.slice(-32768), source);
  assert(output.includes('FAIL test failed 🍎'));
  assert(output.length <= 65536);
  assert(output.isWellFormed());
}

// Unscored falsifiers. An unrelated marker can cost stock-only evidence.
// A second failure can start just before the first window ends.
await temporary(async cwd => {
  const edge = 'important custom diagnostic';
  const source = ['x'.repeat(30000), edge, 'x'.repeat(18000), 'FAIL unrelated', 'y'.repeat(44000)].join('\n');
  writeFileSync(join(cwd, 'report.txt'), source);
  assert((await collect(cwd, 'stock')).includes(edge));
  for (const arm of ['windows', 'spaced', 'fixed']) {
    assert(!(await collect(cwd, arm)).includes(edge));
  }
  const next = 'FAIL adjacent';
  writeFileSync(join(cwd, 'report.txt'), ['x'.repeat(41000), 'FAIL ' + 'a'.repeat(889), next, 'z'.repeat(43000)].join('\n'));
  assert(!(await collect(cwd, 'spaced')).includes(next));
});
