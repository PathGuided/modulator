import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import { loadHostPi } from '../../../src/adapters/pi/host-pi.mjs';
import { describeEditTarget } from '../../../src/edit-target.mjs';
import { prepare, options, hint } from './hints.mjs';

const { piAgent, piAi } = await loadHostPi();
assert.equal(piAgent.VERSION, '1.10.0');
export const arms = ['stock', 'symmetric', 'shortest'];
async function native(source, path, edits) {
  let output;
  const check = file => assert.equal(file, resolve(path));
  const tool = piAgent.createEditTool(process.cwd(), { operations: {
    access: check,
    readFile(file) { check(file); return Buffer.from(source); },
    writeFile(file, text) { check(file); assert.equal(output, undefined); output = text; },
  } });
  const args = tool.prepareArguments({ path, edits: structuredClone(edits) });
  const input = piAi.validateToolArguments(tool, { name: 'edit', arguments: args });
  try {
    await tool.execute('attempt', input);
    assert.equal(typeof output, 'string');
    return { output };
  } catch (e) {
    assert.equal(output, undefined);
    if (!/^Found \d+ occurrences|^edits\[\d+\] and edits\[\d+\] overlap/.test(e.message)) throw e;
    return { message: e.message };
  }
}

// Generously allow the caller to trim a stock window before copying it.
// Only ranges actually printed verbatim count as available.
function stockEvidence(state, stock) {
  const { source, places } = state;
  const starts = [0, ...Array.from(source.matchAll(/\n/g), m => m.index + 1)];
  const ranges = [];
  let exposed = 0;
  function add(first, last, shown) {
    const start = starts[first - 1], end = starts[last] ?? source.length;
    const printed = source.slice(start, end).replace(/\n$/, '');
    if (printed && shown.includes(printed)) {
      ranges.push({ start, end, length: last - first + 1 });
      // Credit stock for omitting any target bytes it repeats.
      exposed += Buffer.byteLength(source.slice(start, end).replaceAll(state.target, ''));
    }
  }
  if (stock.start) add(stock.start, stock.end, stock.content);
  for (const m of stock.current.matchAll(/^\[Match .*\(lines (\d+)-(\d+)\)\]\n/gm)) {
    add(+m[1], +m[2], stock.current.slice(m.index + m[0].length));
  }
  const choices = places.map(at => {
    for (const span of ranges) {
      if (at < span.start || at >= span.end) continue;
      const option = options(state, at, span.length).find(c => c.start >= span.start && c.end <= span.end);
      if (option) return option;
    }
  });
  return { choices, exposed, overlap: ranges.some(r => state.others.some(o => o.start < r.end && r.start < o.end)) };
}

export function grade(actual, expected) {
  return actual === expected ? 'P' : 'F';
}

export async function replay({ source, selected, path }) {
  const edits = selected.map(({ oldText, newText }) => ({ oldText, newText }));
  const { message } = await native(source, path, edits);
  assert.match(message, /^Found [2-5] occurrences of edits\[1\]/);
  const state = prepare(source, edits, message);
  const stock = describeEditTarget(source, { path, edits }, message);
  assert(state, 'Unsupported initial evidence');
  const original = stockEvidence(state, stock);
  const observations = {};
  for (const arm of arms) {
    const advice = arm === 'stock' ? null : hint(source, edits, message, arm === 'symmetric');
    const choices = advice ? advice.split('\n').slice(1).map(s => JSON.parse(s)) : original.choices;
    assert.equal(choices.length, state.places.length);
    let supported = 0;
    for (const [i, choice] of choices.entries()) {
      if (!choice) continue;
      const { before, after } = choice;
      const at = state.places[i];
      if (advice) assert.equal(choice.line, source.slice(0, at).split('\n').length);
      const updated = { oldText: before + edits[1].oldText + after, newText: before + edits[1].newText + after };
      const { output } = await native(source, path, edits.with(1, updated));
      // The oracle splices original ranges independently of the proposed context.
      const expected = edits.map((e, j) => [j === 1 ? at : source.indexOf(e.oldText), e])
        .sort(([a], [b]) => b - a)
        .reduce((file, [offset, edit]) => file.slice(0, offset) + edit.newText + file.slice(offset + edit.oldText.length), source);
      assert.equal(grade(output, expected), 'P', 'Unsafe advertised retry');
      supported++;
    }
    const exposed = advice ? choices.reduce((n, c) => n + Buffer.byteLength(c.before + c.after), 0) : original.exposed;
    observations[arm] = { mark: supported === choices.length ? 'P' : 'F', supported, exposed,
      bytes: Buffer.byteLength(advice ?? stock.current), changed: Boolean(advice) };
  }
  return { count: state.places.length, overlap: original.overlap, observations };
}
