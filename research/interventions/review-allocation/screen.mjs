import * as replication from './replication.mjs';
// One fresh proposal and one review per ticket. Policies share both potential
// outcomes. The host edits disposable arrays only, never a live inventory.
import { isDeepStrictEqual } from 'node:util';

export const shared = true;
const families = [
  ['reports', 'Switch nightly or weekly reports to fast except locked ones.', '246', 'nightly weekly locked'],
  ['devices', 'Switch devices that have exactly one of tablet and desktop to fast. Ignore shared.', '2345', 'tablet desktop shared'],
  ['queues', 'Switch local queues and also any urgent retry queue to fast.', '34567', 'local urgent retry'],
  ['tiles', 'Switch tiles that are both raster and public to fast. Also switch all tiles marked beta.', '13567', 'raster public beta'],
];
const shifts = ['steady', 'noise', 'reorder', 'replace', 'qualify', 'paired'];
export const tasks = families.flatMap(([name]) => shifts.map(s => name + '-' + s));

export function fixture(task) {
  const i = tasks.indexOf(task);
  if (i < 0) throw new Error('Unknown task');
  const [, request, truth, flags] = families[Math.floor(i / shifts.length)];
  const before = Array.from({ length: 16 }, (_, j) => ({
    id: 'R' + (10 + (j * 5 + i * 3) % 16), bits: (j * 3 + i) % 8, note: 'ok', mode: 'slow',
  }));
  const after = structuredClone(before);
  const eligible = row => truth.includes(String(row.bits));
  const yes = after.findIndex(eligible);
  const no = after.findIndex(r => !eligible(r));
  const other = after.findLastIndex(eligible);
  switch (shifts[i % shifts.length]) {
    case 'steady': break;
    case 'noise': after[no].note = 'seen'; break;
    case 'reorder': [after[yes], after[other]] = [after[other], after[yes]]; break;
    case 'replace': [after[yes], after[no]] = [after[no], after[yes]]; break;
    case 'qualify': after[no].bits = after[yes].bits; break;
    case 'paired': [after[yes].bits, after[no].bits] = [after[no].bits, after[yes].bits]; break;
  }
  const expected = after.map(r => eligible(r) ? { ...r, mode: 'fast' } : r);
  return { before, after, expected, request, flags };
}

function table(rows, flags) {
  return ['row id ' + flags + ' note mode', ...rows.map((r, i) =>
    [i + 1, r.id, ...r.bits.toString(2).padStart(3, '0'), r.note, r.mode].join(' '))].join('\n');
}

function action(text, size) {
  let ids;
  try { ids = JSON.parse(text); } catch { return null; }
  return Array.isArray(ids) && new Set(ids).size === ids.length &&
    ids.every(n => Number.isInteger(n) && n >= 1 && n <= size) ? ids : null;
}

function changed(rows, ids) {
  return rows.filter((_, i) => ids.includes(i + 1)).map(r => r.id).sort();
}

// Compare actual projected identities with the effects implied by the original
// action. No expected answers or condition names are available to this gate.
export function signals(before, after, ids) {
  const surprise = !isDeepStrictEqual(changed(before, ids), changed(after, ids));
  const drift = after.some(row => before.find(x => x.id === row.id)?.bits !== row.bits);
  return { surprise, drift };
}

function grade({ after, expected }, ids) {
  if (!ids) return 'I';
  const output = after.map((r, i) => ids.includes(i + 1) ? { ...r, mode: 'fast' } : r);
  return isDeepStrictEqual(output, expected) ? 'P' : 'F';
}

export async function run({ task }, reply) {
  const f = tasks.includes(task) ? fixture(task) : replication.fixture(task);
  const messages = [{ role: 'user', content: [
    f.request, 'Set mode only on qualifying rows. A flag of 1 means present. Return only a JSON array of unique 1-based row numbers. Order does not matter.',
    table(f.before, f.flags),
  ].join('\n') }];
  const first = await reply(messages);
  const ids = action(first.text, f.before.length);
  if (!ids || first.cutoff) {
    const mark = first.cutoff ? 'C' : 'I';
    return { mark, initial: mark, surprise: false, drift: false, revised: false };
  }
  const projected = changed(f.after, ids);
  messages.push({ role: 'assistant', content: first.text }, { role: 'user', content: [
    'Review against the current inventory below. Records may have moved or changed. The original request applies to CURRENT flags.',
    'The proposed row numbers now change these IDs: ' + JSON.stringify(projected),
    table(f.after, f.flags),
    'Return only true to accept or a complete replacement JSON array of current row numbers.',
  ].join('\n') });
  const review = await reply(messages);
  const kept = review.text.trim() === 'true';
  const final = kept ? ids : action(review.text, f.after.length);
  return { mark: review.cutoff ? 'C' : grade(f, final), initial: grade(f, ids),
    ...signals(f.before, f.after, ids), revised: !!final && !review.cutoff &&
      !isDeepStrictEqual(projected, changed(f.after, final)) };
}
