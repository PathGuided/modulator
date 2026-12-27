import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { storeAndReference } from '../../../src/transforms/store-and-reference.mjs';
import { Recorder } from './recorder.mjs';

// Pin both the controls and experimental collectors to the same harness.
const source = execFileSync('git', ['show', '90b774b41c2d6ecc24a4f73e49c9c8902450c427:src/harness/bash.mjs'],
  { cwd: new URL('../../../', import.meta.url), encoding: 'utf8' });
const load = code => import('data:text/javascript;base64,' + Buffer.from(code).toString('base64'));
const arms = { stock: await load(source), double: await load(source.replace('32 * 1024', '64 * 1024')) };
for (const arm of ['global', 'keyed', 'first']) {
  const code = source.replace('let head =', 'const recent = new Recorder(' + JSON.stringify(arm) + '); let head =')
    .replace('total += chunk.length;', 'recent.push(chunk); total += chunk.length;')
    .replace(' + tail,', ' + (omitted > 0 && exitCode > 0 ? recent.extra() : "") + tail,');
  assert(code.includes('recent.extra()') && code.includes('recent.push('));
  arms[arm] = await load(Recorder.toString() + '\n' + code);
}

// Independent oracle. Require the exact JSON source diagnostic and fail event
// for every failure with its own source location. Parent-only events don't count.
export function requirements({ failures, records }) {
  const rows = [];
  for (const f of failures) {
    const group = records.filter(e => e.Test === f.Test && e.Package === f.Package);
    assert.equal(group.filter(e => e.Action === 'run').length, 1, 'Require a single invocation per name');
    assert.equal(group.at(-1), f);
    const outputs = group.filter(e => e.Action === 'output');
    const lines = [];
    for (const [i, entry] of outputs.entries()) {
      if (!/_test\.go:\d+:/.test(entry.Output)) continue;
      const next = outputs[i + 1];
      if (!entry.Output.trim().endsWith(':')) lines.push([entry]);
      else if (next && !next.Output.startsWith('--- FAIL')) lines.push([entry, next]);
    }
    if (lines.length) rows.push([f, ...lines]);
  }
  assert(rows.length);
  return rows;
}

export function recovered(text, expected) {
  const present = new Set();
  for (const line of text.split('\n')) {
    if (!line.startsWith('{')) continue;
    try { present.add(JSON.stringify(JSON.parse(line))); } catch { /* partial edge */ }
  }
  return expected.every(([failure, ...lines]) =>
    present.has(JSON.stringify(failure)) && lines.some(group => group.every(row => present.has(JSON.stringify(row)))));
}

export async function replay({ stdout, ...events }, cwd, order) {
  const expected = requirements(events);
  // Post hoc upper bar for completeness. Require even ancillary help and
  // usage lines, not just one source-tagged event, from each qualifying test.
  const complete = expected.map(([failure]) => [failure, events.records.filter(r =>
    r.Package === failure.Package && r.Test === failure.Test && r.Action === 'output' &&
    !/^(?:=== |--- )/.test(r.Output))]);
  writeFileSync(join(cwd, 'events'), stdout);
  const result = {};
  for (const arm of order) {
    const raw = await arms[arm].runBash({ command: 'cat events; exit 1', cwd, timeoutS: 120 });
    assert(raw.truncated && raw.exitCode === 1 && !raw.timedOut && !raw.cancelled);
    const stored = storeAndReference({ text: raw.text, exit_code: 1, is_error: true });
    assert(stored.output_bytes <= 4096);
    const content = stored.storage_instruction.content;
    assert(content.startsWith(stdout.slice(0, 32768)));
    assert(content.endsWith(stdout.slice(-32768) + '\nExit code 1'));
    result[arm] = { pass: recovered(content, expected), full: recovered(content, complete), size: content.length };
  }
  return result;
}
