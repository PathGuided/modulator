import assert from 'node:assert/strict';
import { preview } from './preview.mjs';

// An eligible test fails in isolation and in the combined run, but does
// not fail under the other component. Location alone cannot earn credit.
function locations(run) {
  const rows = new Map();
  for (const e of run.events) {
    if (e.Action !== 'output' || !run.failed.has(e.Test)) continue;
    const [file, n] = e.Output.trim().split(':');
    if (!file.endsWith('_test.go') || !Number.isSafeInteger(+n) || +n < 1) continue;
    const row = { pkg: e.Package, test: e.Test, where: file + ':' + n };
    rows.set(JSON.stringify(row), row);
  }
  return rows;
}

export function witnesses(pair, reports) {
  const joined = locations(reports[pair]);
  return [...pair].map((key, index) => {
    const other = reports[pair[1 - index]].failed;
    const isolated = locations(reports[key]);
    const rows = [...joined].filter(([id, row]) => isolated.has(id) && !other.has(row.test));
    assert.ok(rows.length, 'Missing independent witness for ' + key + ' in ' + pair);
    return rows.map(([, row]) => row);
  });
}

export function bits(text, groups) {
  const lines = text.split('\n');
  return groups.map(group => group.some(({ pkg, test, where }) => {
    const header = 'Failed ' + test + ' | ' + pkg + '/' + where + ' | ';
    const id = '"Package":' + JSON.stringify(pkg) + ',"Test":' + JSON.stringify(test);
    return lines.some(l => l.startsWith(header)) ||
      (lines.some(l => l.includes(id) && l.includes('"Action":"fail"')) &&
        lines.some(l => l.includes(id) && l.includes('"Action":"output"') && l.includes(where + ':')));
  }) ? '1' : '0').join('');
}

export function measure(pair, reports) {
  const groups = witnesses(pair, reports);
  const { stdout } = reports[pair];
  assert.ok(Buffer.byteLength(stdout) >= 16384 && stdout.length <= 65536);
  const out = {};
  let reference;
  for (const arm of ['stock', 'unique', 'ends', 'diverse']) {
    const { shown, body } = preview(stdout, arm);
    const bytes = Buffer.byteLength(shown);
    assert.ok(bytes <= 4096);
    if (arm === 'unique') reference = { body, bytes };
    if (arm === 'ends' || arm === 'diverse') assert.deepEqual({ body, bytes }, reference);
    out[arm] = bits(shown, groups);
  }
  return out;
}
