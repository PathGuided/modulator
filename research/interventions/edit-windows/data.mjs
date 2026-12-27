import { execFileSync } from 'node:child_process';
import assert from 'node:assert/strict';

const git = args => execFileSync('git', args, {
  cwd: new URL('../../../', import.meta.url), maxBuffer: 64 * 1024 * 1024, encoding: 'utf8',
});
const tip = '91e1cce8';
const excluded = new Set(('b5bf9495 2acf6627 1a29c3a1 0b52a12d ca5df980 7e3d7559 268200b4 7e308ac3 a86d10b1 ' +
  '7812169b cde82ee1 21e5475f d6cbb86d fc51afde aa381644 e7552e7d e4f6103f 025ab1c7').split(' '));

function changes(text) {
  const hunks = [];
  for (const section of text.split(/^@@ -/m).slice(1)) {
    const [header, ...rows] = section.split('\n');
    if (rows.some(s => s.startsWith('\\'))) continue;
    const start = Number(header.match(/^\d+/)[0]);
    const payload = sign => rows.filter(s => s.startsWith(sign)).map(s => s.slice(1) + '\n').join('');
    const oldText = payload('-'), newText = payload('+');
    if (oldText && oldText.length <= 500 && newText.length <= 3000) hunks.push({ start, oldText, newText });
  }
  return hunks;
}

export function* select() {
  const log = git(['log', '--first-parent', '--format=REV:%H', '--no-renames', '--no-ext-diff', '--no-textconv',
    '--diff-filter=M', '--no-color', '-U0', '-p', tip, '--', 'src', 'test']);
  for (const block of log.split(/^REV:/m).slice(1)) {
    const rev = block.slice(0, 8);
    const files = block.split(/^diff --git a\//m).slice(1).filter(f => /^\S+\.mjs b\//.test(f));
    if (files.length < 2 || excluded.has(rev)) continue;
    for (const file of files) {
      const path = file.split(' ', 1)[0];
      const all = changes(file);
      if (all.length < 2) continue;
      const source = git(['show', rev + '^:' + path]);
      if (Buffer.byteLength(source) < 2500 || Buffer.byteLength(source) > 65536 || /[\r\0]/.test(source)) continue;
      const counts = all.map(h => source.split(h.oldText).length - 1);
      const other = counts.indexOf(1);
      if (other < 0) continue;
      const target = all.findIndex((h, i) => counts[i] >= 2 && counts[i] <= 5 &&
        h.oldText.split('\n').some(s => s.replace(/[^a-zA-Z0-9]/g, '').length >= 6));
      if (target < 0) continue;
      const selected = [all[other], all[target]];
      for (const h of selected) assert.equal(source.split('\n').slice(h.start - 1).join('\n').startsWith(h.oldText), true);
      yield { rev, path, source, selected, count: counts[target] };
    }
  }
}

if (import.meta.main) {
  const rows = [...select()];
  console.log(rows.length, new Set(rows.map(r => r.rev)).size, new Set(rows.map(r => r.path)).size);
  for (const r of rows.slice(0, 28)) console.log(r.rev, r.path, r.count);
}

// Add an independent comment to the nearest unique line around one
// occurrence. Keep both historical edits. Alternate which side wins ties.
export function nearby(row, preferAfter) {
  const { source, selected } = row;
  const places = [];
  for (const edit of selected) {
    for (let i = source.indexOf(edit.oldText); i >= 0; i = source.indexOf(edit.oldText, i + 1)) {
      places.push({ start: i, end: i + edit.oldText.length });
    }
  }
  const rows = source.match(/[^\n]*\n/g) ?? [];
  let best, offset = 0;
  for (const [i, text] of rows.entries()) {
    const end = offset + text.length;
    if (text.trim() && text.length <= 300 && !places.some(p => p.start < end && offset < p.end)
      && source.indexOf(text) === source.lastIndexOf(text)) {
      for (const p of places.slice(1)) {
        const after = offset >= p.end;
        const gap = after ? source.slice(p.end, offset) : source.slice(end, p.start);
        const distance = gap.split('\n').length - 1;
        const rank = distance * 2 + Number(preferAfter !== after);
        if (!best || rank < best.rank) best = { rank, distance, after,
          edit: { start: i + 1, oldText: text, newText: '// separate edit\n' + text } };
      }
    }
    offset = end;
  }
  if (!best || best.distance > 2) return;
  return { ...row, selected: [...selected, best.edit], side: best.after ? 'after' : 'before' };
}
