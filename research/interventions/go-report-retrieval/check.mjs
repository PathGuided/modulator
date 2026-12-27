import { cases } from '../go-failure-history/fixture.mjs';
import { execFileSync } from 'node:child_process';
import { session, shown } from './session.mjs';
import assert from 'node:assert/strict';
import { fixtures, grade, inspect, present } from './evidence.mjs';

for (const [id, fixture] of Object.entries(await fixtures(['minimum', 'prefix', 'alias']))) {
  const failure = fixture.failures[0];
  const line = fixture.records.find(e => e.Test === failure.Test && /_test\.go:\d+:/.test(e.Output));
  const [, file, number] = line.Output.match(/(\w+_test\.go):(\d+):/);
  const correct = { test: failure.Test, file, line: +number };
  assert(grade(correct, fixture.records));
  for (const change of [{ test: 'TestDoesNotExist' }, { file: 'other.go' }, { line: +number + 5000 }]) {
    assert(!grade({ ...correct, ...change }, fixture.records));
  }
  const stock = present(fixture, 'stock');
  const augmented = present(fixture, 'stored');
  const inline = present(fixture, 'inline');
  assert.deepEqual(inline.lines, augmented.lines);
  assert(inline.preview.includes('Observed failure:'));
  assert.notEqual(stock.preview, augmented.preview);
  assert(inspect({ action: 'rerun' }, [], fixture).includes(file + ':' + number));
  assert(inspect({ action: 'read', offset: -1, limit: 30 }, augmented.lines, fixture).startsWith('Invalid'));
  console.log(id, stock.lines.length, augmented.lines.length);
}

// Locate candidate answers independently of the excerpt parser. Check the
// reported test source is a real project line at this pinned snapshot.
const sources = Object.fromEntries(['args_test.go','command_test.go'].map(name =>
  [name, execFileSync('git', ['show', '7e347144:' + name], { cwd: process.env.DEV_GO, encoding: 'utf8' }).split('\n')]));
for (const [id, fixture] of Object.entries(await fixtures(Object.keys(cases)))) {
  const failures = new Set(fixture.failures.map(r => r.Test));
  const answers = [];
  for (const r of fixture.records) {
    if (!failures.has(r.Test) || r.Action !== 'output') continue;
    const [file, number] = r.Output.trim().split(':');
    if (!Object.hasOwn(sources, file) || !/^\d+$/.test(number)) continue;
    assert(sources[file][Number(number) - 1].trim());
    const answer = { action: 'answer', test: r.Test, file, line: Number(number) };
    assert(grade(answer, fixture.records));
    answers.push(answer);
  }
  assert(answers.length);
  const coverage = [];
  for (const arm of ['stock', 'stored', 'inline']) {
    const { lines, preview } = present(fixture, arm);
    const rerun = inspect({ action: 'rerun' }, lines, fixture);
    const eligible = text => answers.find(answer => shown(text, answer));
    const target = eligible(rerun);
    assert(target);
    const visible = eligible(preview);
    const stored = lines.some(eligible);
    coverage.push(visible ? 'visible' : stored ? 'searchable' : 'absent');
    const answer = visible ?? target;
    const guess = await session(fixture, arm, () => ({ content: JSON.stringify(answer) }));
    assert.equal(guess.mark, visible ? 'P' : 'F');
    const invalid = await session(fixture, arm, () => ({ content: '{"action":"answer"}' }));
    assert.equal(invalid.mark, 'I');
    const script = [{ action: 'rerun' }, target];
    const row = await session(fixture, arm, () => ({ content: JSON.stringify(script.shift()) }));
    assert(row.correct && row.rerun && row.mark === 'F');
  }
  console.log(id, ...coverage);
}
