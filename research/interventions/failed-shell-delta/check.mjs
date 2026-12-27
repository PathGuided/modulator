import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { names, message, arms, observe, report } from './detect.mjs';
import { history, grade, calibration } from './replay.mjs';

const [partial, none] = calibration.map(history);
assert.deepEqual(partial.expected,['src/adapters/pi/adapter.mjs']);
assert.deepEqual(none.expected,[]);
assert.deepEqual([partial,none].map(c => grade(c.reports.stock,c.expected)), ['F','P']);
for (const item of [partial,none]) assert.equal(grade(item.reports.content,item.expected),'P');
const [first, second] = partial.reports.mentioned;
for (const bad of [[], [second], [first,second], [first,first]]) {
  assert.equal(grade(bad,partial.expected),'F');
}
assert.equal(grade([first],[]),'F');
assert.equal(message([]),'');
assert.ok(message([first]).includes(first));
assert.deepEqual(names('p.write_text("x"); Path("../outside.c"); Path("/tmp/out.c")'),[]);
assert.deepEqual(names('cat src/main.c'), []);
assert.deepEqual(names('p.write_text("x"); '+Array.from({length:9},(_,i)=>'f'+i+'.c').join(' ')),[]);
assert.deepEqual(Object.keys(partial.reports),arms);

// A file can differ across the call because of a concurrent writer.
// The detector can establish the interval but cannot assign authorship.
const cwd = mkdtempSync(join(tmpdir(), 'limits-'));
try {
  execFileSync('git', ['init','-q',cwd]);
  writeFileSync(join(cwd,'source.c'),'a');
  writeFileSync(join(cwd,'large.c'),Buffer.alloc(512 * 1024 + 1));
  symlinkSync('source.c',join(cwd,'alias.c'));
  const cmd = 'p.write_text(updated); # source.c large.c alias.c missing.c';
  const paths = names(cmd);
  const a = observe(cwd,paths);
  assert.ok(a.files['source.c']);
  for (const file of ['large.c','alias.c','missing.c']) assert.equal(a.files[file],null);
  writeFileSync(join(cwd,'source.c'),'z');
  const b = observe(cwd,paths);
  assert.deepEqual(report(cmd,a,b,true).content,['source.c']);
  assert.deepEqual(report(cmd,a,b,true).size,[]);
} finally {
  rmSync(cwd,{ recursive: true, force: true });
}
console.log('Calibration 1/2 stock, 2/2 content. Grader and candidate checks passed.');

const { setup, cases, gradeRetry, session } = await import('./retry.mjs');
const paths = new Set();
for (const id of Object.keys(cases)) {
  const data = setup(id);
  for (const path of data.paths) {
    assert.ok(!paths.has(path));
    paths.add(path);
  }
  const wanted = data.paths.map((_,i) => i).slice(data.count);
  const grade = indices => gradeRetry(data,indices);
  assert.equal(grade(wanted).mark,'P');
  assert.equal(grade(wanted.slice(1)).mark,'F');
  assert.equal(grade([...wanted,wanted[0]]).mark,'F');
  assert.equal(grade([...wanted,-1]).mark,'F');
  if (data.count) assert.equal(grade([0,...wanted]).duplicate,1);
  if (data.other >= 0) {
    const skipped = grade(wanted.filter(i => i !== data.other));
    assert.equal(skipped.mark,'F');
    assert.equal(skipped.lost,true);
    // A stale replacement that discards the unrelated edit also fails.
    const stale = { ...data, current: data.current.map((s,i) => i === data.other ? data.prior[i] : s) };
    assert.equal(gradeRetry(stale,wanted).mark,'F');
    assert.equal(gradeRetry(stale,wanted).lost,true);
  }
  const stock = await session(id,'stock',async messages => {
    if (messages.length === 4) return { message: { tool_calls: data.paths.map((path,i) => ({
      id: 'case0000' + i, function: { name: 'read', arguments: JSON.stringify({ path }) },
    })) } };
    for (const [i,text] of data.current.entries()) assert.equal(messages[i+5].content,text);
    return { message: { content: JSON.stringify(data.paths.slice(data.count)) } };
  });
  assert.equal(stock.mark,'P');
}
console.log('Retry reference and mutations passed on seven disjoint histories and',paths.size,'files.');
