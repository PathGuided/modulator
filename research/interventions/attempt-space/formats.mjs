import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';

export const arms = ['stock', 'split', 'brief', 'progressive'];
const target = '2f27f024697652b5713de2934a3c7ae4b28d41bb';
const base = new URL('../../../src/harness/compaction.mjs', import.meta.url);
const source = execFileSync('git', ['show', target + ':src/harness/compaction.mjs'],
  { cwd: import.meta.dirname, encoding: 'utf8' }).replace(/from '(\.\.\/[^']+)'/g,
    (_, path) => 'from ' + JSON.stringify(new URL(path, base).href));

function preview(input, split) {
  const pairs = (input.edits ?? [input]).slice(0, 2);
  const cut = pairs.length > 1 ? 28 : 60;
  const values = [[], []];
  for (const h of pairs) {
    const a = String(h.oldText ?? h.target ?? '');
    const b = String(h.newText ?? h.replacement ?? '');
    let i = 0;
    while (i < a.length && a[i] === b[i]) i++;
    for (const [side, s] of [a, b].entries()) {
      let part;
      if (split) {
        const from = Math.max(0, i - Math.floor(cut / 3));
        part = (from ? '…' : '') + s.slice(from, from + cut).replaceAll('\n', '↵').replaceAll('\r', '␍');
      } else {
        const from = i ? s.lastIndexOf('\n', i - 1) + 1 : 0;
        const line = s.slice(from, i + cut).split(/[\r\n]/)[0].trim();
        part = line.length <= cut ? line : '…' + s.slice(Math.max(from, i - Math.floor(cut / 2)), i + cut).split(/[\r\n]/)[0];
      }
      values[side].push(part.slice(0, cut).toWellFormed());
    }
  }
  return ' (- `' + values[0].join(' … ') + '` -> + `' + values[1].join(' … ') + '`)';
}

// Work from newest to oldest. Already saved entries are opaque. Reserve the
// name and paths first. Only add an excerpt if doing so leaves all names.
function allocate(failures, room, cost) {
  const rows = [];
  for (const item of failures.slice().reverse()) {
    const [short, full] = typeof item === 'string' ? [item, item] : item;
    const n = short.length + cost(rows.length);
    if (n > room) break;
    room -= n;
    rows.push({ short, full });
  }
  return rows.map(({ short, full }) => {
    if (full.length - short.length > room) return short;
    room -= full.length - short.length;
    return full;
  }).reverse();
}

function instrument(arm) {
  let code = source;
  function replace(old, next) {
    assert.equal(code.split(old).length, 2);
    code = code.replace(old, () => next);
  }
  if (arm === 'stock') return code;
  const entry = 'function firstEditPreview(input = {}) {';
  replace(entry, entry + '\n return (' + preview.toString() + ')(input,' + (arm === 'split') + ');');
  if (arm !== 'progressive') return code;
  replace('const pendingEdits = [];', 'const pendingEdits = [], pathsOnly = [];');
  replace('pendingEdits.push(', 'pathsOnly.push(clipWellFormed(input.path, 120)); pendingEdits.push(');
  code = code.replaceAll('pendingEdits.length = 0;', 'pathsOnly.length = pendingEdits.length = 0;');
  const line = code.split('\n').find(s => s.includes('tabuLines.push('));
  const full = line.slice(line.indexOf('(') + 1, -2);
  replace(line, '            tabuLines.push([' +
    full.replace('editsSummary', "pathsOnly.slice(0, 4).join('; ')") + ', ' + full + ']);');
  replace('for (const failure of failures.reverse()) {',
    'for (const failure of (' + allocate.toString() + ')(failures, left, i => (i ? 1 : ATTEMPTS.length) + attemptLabel(i + 1).length).reverse()) {');
  return code;
}
export const policies = {};
for (const arm of arms) {
  policies[arm] = await import('data:text/javascript;base64,' + Buffer.from(instrument(arm)).toString('base64'));
}
