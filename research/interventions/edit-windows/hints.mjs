import { MAX_INTERPOLATED_FACT_BYTES } from '../../../src/contracts/constants.mjs';

const intersects = (span, others) => others.some(o => o.start < span.end && span.start < o.end);
const unique = (source, text) => text && source.indexOf(text) >= 0 && source.indexOf(text) === source.lastIndexOf(text);

// Only fresh whole-line LF inputs and the native multi-edit duplicate rejection.
// Never rank the intended occurrence. Incomplete sets abstain as a unit.
export function prepare(source, edits, message) {
  const found = /^Found ([2-5]) occurrences of edits\[(\d+)\] in /.exec(message);
  if (!found || !Array.isArray(edits) || edits.length < 2 || edits.length > 8 ||
      Buffer.byteLength(source) > 65536 || /[\r\0]/.test(source) || source.startsWith('\uFEFF')) return;
  const index = Number(found[2]);
  const target = edits[index]?.oldText;
  if (typeof target !== 'string' || !target.trim() || !target.endsWith('\n')) return;
  const others = [];
  for (const [i, edit] of edits.entries()) {
    if (typeof edit.oldText !== 'string' || typeof edit.newText !== 'string' ||
      /[\r\0]/.test(edit.oldText + edit.newText)) return;
    if (i === index) continue;
    if (!unique(source, edit.oldText)) return;
    const start = source.indexOf(edit.oldText);
    const span = { start, end: start + edit.oldText.length };
    if (intersects(span, others)) return;
    others.push(span);
  }
  const places = [];
  for (let at = source.indexOf(target); at >= 0; at = source.indexOf(target, at + 1)) {
    if (places.length === 5 || intersects({ start: at, end: at + target.length }, others)) return;
    places.push(at);
  }
  if (places.length !== Number(found[1])) return;
  return { source, target, others, places, index };
}

// Include any indentation preceding a partial first line. Enumerate at
// most four starts and four ends without crossing another replacement.
export function options(state, at, radius, symmetric = false) {
  const { source, target, others } = state;
  const starts = [at ? source.lastIndexOf('\n', at - 1) + 1 : 0], ends = [at + target.length];
  for (let i = 0; i < radius; i++) {
    if (starts.at(-1) > 0) starts.push(starts.at(-1) === 1 ? 0 : source.lastIndexOf('\n', starts.at(-1) - 2) + 1);
    const next = source.indexOf('\n', ends.at(-1));
    if (next >= 0) ends.push(next + 1);
    if (starts.at(-1) === 0 && next < 0) break;
  }
  const choices = [];
  for (const [i, start] of starts.entries()) {
    for (const [j, end] of ends.entries()) {
      if (symmetric && i !== j && !((i < j && start === 0) || (j < i && end === source.length))) continue;
      if (intersects({ start, end }, others) || !unique(source, source.slice(start, end))) continue;
      const before = source.slice(start, at), after = source.slice(at + target.length, end);
      choices.push({ start, end, before, after, bytes: Buffer.byteLength(before + after) });
    }
  }
  return choices.sort((a, b) => a.bytes - b.bytes);
}

export function hint(source, edits, message, symmetric = false) {
  const state = prepare(source, edits, message);
  if (!state) return null;
  const choices = [];
  for (const at of state.places) {
    const best = options(state, at, 3, symmetric)[0];
    if (!best) return null;
    const { before, after } = best;
    choices.push({ line: source.slice(0, at).split('\n').length, before, after });
  }
  const current = 'Choose the intended site after checking it. For edits[' + state.index +
    '] add before and after unchanged around BOTH texts. Keep the other edits. JSON strings:\n' +
    choices.map(c => JSON.stringify(c)).join('\n');
  return Buffer.byteLength(current) <= MAX_INTERPOLATED_FACT_BYTES ? current : null;
}
