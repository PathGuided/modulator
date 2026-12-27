import { execFileSync } from 'node:child_process';
import assert from 'node:assert/strict';
const revision = '2f27f024697652b5713de2934a3c7ae4b28d41bb';
const compactor = new URL('../../../src/harness/compaction.mjs', import.meta.url);
const code = execFileSync('git', ['show', revision + ':src/harness/compaction.mjs'],
  { cwd: import.meta.dirname, encoding: 'utf8' }).replace(/from '(\.\.\/[^']+)'/g,
    (_, path) => 'from ' + JSON.stringify(new URL(path, compactor).href));
const marker = 'function firstEditPreview(input = {}) {';
assert.equal(code.split(marker).length, 2);
export const arms = ['stock', 'window', 'line', 'last', 'split'];

function excerpt(arm, input) {
  const edits = input.edits ?? [input];
  if (!edits.length) return '';
  const split = arm === 'split' && edits.length > 1;
  const limit = split ? 28 : 60;
  const sides = [[], []];
  for (const e of edits.slice(0, split ? 2 : 1)) {
    const old = String(e.oldText ?? e.target ?? '');
    const next = String(e.newText ?? e.replacement ?? '');
    let at = 0;
    while (at < old.length && old[at] === next[at]) at++;
    for (const [i, s] of [old, next].entries()) {
      let text;
      if (arm === 'last') text = s.trim().split(/\r?\n/).at(-1);
      else if (arm === 'line') text = s.slice(at > 0 ? s.lastIndexOf('\n', at - 1) + 1 : 0).split(/\r?\n/)[0].trim();
      else {
        const start = Math.max(0, at - Math.floor(limit / 3));
        text = (start ? '…' : '') + s.slice(start, start + limit).replaceAll('\n', '↵').replaceAll('\r', '␍');
      }
      sides[i].push(text.slice(0, limit).toWellFormed());
    }
  }
  const [a, b] = sides.map(parts => parts.join(' … '));
  return ' (- \`' + a + '` -> + `' + b + '`)';
}

export const policies = {};
for (const arm of arms) {
  const inserted = arm === 'stock' ? code : code.replace(marker, marker + '\n  return (' + excerpt.toString() +
    ')(' + JSON.stringify(arm) + ', input);\n');
  policies[arm] = await import('data:text/javascript;base64,' + Buffer.from(inserted +
    '\nexport { firstEditPreview as show };').toString('base64'));
}
