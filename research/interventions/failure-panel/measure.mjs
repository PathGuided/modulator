import assert from 'node:assert/strict';
import { render } from './preview.mjs';

// The oracle uses untruncated native runs, never the selected rows.
// A source witness must be independently reproducible in the isolated run.
function evidence(run) {
  const out = new Map();
  for (const r of run.records) {
    if (r.Action !== 'output' || !run.failed.includes(r.Test)) continue;
    const [file, number] = r.Output.trim().split(':');
    if (!file.endsWith('_test.go') || !Number.isSafeInteger(+number) || +number <= 0) continue;
    const location = file + ':' + number;
    const id = JSON.stringify([r.Package, r.Test, location]);
    out.set(id, { name: r.Test, pkg: r.Package, location });
  }
  return out;
}

export function witnesses(pair, reports) {
  const combined = evidence(reports[pair]);
  return [...pair].map((key, i) => {
    const other = reports[pair[1 - i]].failed;
    const isolated = evidence(reports[key]);
    const ids = [...isolated.keys()].filter(k => combined.has(k) && !other.includes(isolated.get(k).name));
    assert.ok(ids.length, pair + ' lacks a unique witness for ' + key);
    return ids.map(k => isolated.get(k));
  });
}

export function covered(preview, required) {
  const lines = preview.split('\n');
  return required.map(group => group.some(({ name, pkg, location }) => {
    const note = 'Failed ' + name + ' | ' + pkg + '/' + location + ' | ';
    const identity = '"Package":' + JSON.stringify(pkg) + ',"Test":' + JSON.stringify(name);
    return lines.some(line => line.startsWith(note)) ||
      (lines.some(line => line.includes(identity) && line.includes('"Action":"fail"')) &&
        lines.some(line => line.includes(identity) && line.includes('"Action":"output"') && line.includes(location + ':')));
  }));
}

export function compare(pair, reports) {
  const arms = ['stock', 'stored', 'first', 'unique', 'diverse'];
  const required = witnesses(pair, reports);
  const result = {};
  let previous;
  for (const arm of arms) {
    const { preview, body } = render(reports[pair].stdout, arm);
    if (arm === 'first') previous = { body, size: Buffer.byteLength(preview) };
    else if (arm === 'unique' || arm === 'diverse') {
      assert.equal(body, previous.body);
      assert.equal(Buffer.byteLength(preview), previous.size);
    }
    result[arm] = covered(preview, required).map(v => v ? '1' : '0').join('');
  }
  return result;
}
