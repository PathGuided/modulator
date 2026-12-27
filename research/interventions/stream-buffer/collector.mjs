import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runBash } from '../../../src/harness/bash.mjs';
import { storeAndReference } from '../../../src/transforms/store-and-reference.mjs';

// Keep four early and four recent diagnostic windows. Only inspect the
// beginning of a line. A very long record must not grow the pending buffer.
export class Windows {
  seen = 0;
  start = 0;
  line = '';
  slots = [];
  push(chunk) {
    let from = 0;
    while (from < chunk.length) {
      const newline = chunk.indexOf('\n', from);
      const end = newline < 0 ? chunk.length : newline + 1;
      this.line += chunk.slice(from, Math.min(end, from + 896 - this.line.length));
      this.seen += end - from;
      if (newline >= 0) this.finishLine();
      from = end;
    }
  }
  finishLine() {
    const prior = this.slots.at(-1);
    if (prior && prior.at + prior.text.length === this.start && prior.text.length < 896) {
      prior.text += this.line.slice(0, 896 - prior.text.length);
    } else if (this.start >= 28 * 1024 - 896 &&
               /^(?:\s*(?:not ok\b|FAIL\b|✖|--- FAIL:|@@ -\d+)|.*?\b(?:[A-Z]+_(?:MISMATCH|DIVERGENCE)|AssertionError|error TS\d+)\b)/u.test(this.line)) {
      this.keep({ at: this.start, text: this.line });
    }
    this.start = this.seen;
    this.line = '';
  }
  keep(slot) {
    if (this.slots.length === 8) this.slots.splice(4, 1);
    this.slots.push(slot);
  }
  render(head, tail, original) {
    this.finishLine();
    const edge = 28 * 1024;
    const stop = this.seen - edge;
    const hits = this.slots.filter(s => s.at < stop && s.at + s.text.length > edge);
    if (!hits.length) return original;
    let text = head.slice(0, edge);
    let cursor = edge;
    for (const slot of [...hits, { at: stop, text: tail.slice(-edge) }]) {
      if (slot.at > cursor) text += '\n[' + (slot.at - cursor) + ' characters omitted]\n';
      text += slot.text.slice(Math.max(0, cursor - slot.at));
      cursor = Math.max(cursor, slot.at + slot.text.length);
    }
    return text.toWellFormed();
  }
}

// Only change the decoded output collector. Use the real child process,
// status formatting and shipped storage preview for every arm.
const source = readFileSync(new URL('../../../src/harness/bash.mjs', import.meta.url), 'utf8');
function patch(input, site, replacement) {
  assert.equal(input.split(site).length, 2, 'Collector seam changed');
  return input.replace(site, () => replacement);
}
const load = script => import('data:text/javascript;base64,' + Buffer.from(script).toString('base64'));
const wide = await load(patch(source, 'const KEEP_CHARS = 32', 'const KEEP_CHARS = 64'));
const warm = patch(source, "let head = '';", "let head = ''; const saved = new Windows();");
const capture = patch(warm, 'total += chunk.length;', 'saved.push(chunk); total += chunk.length;');
const output = capture.match(/head \+ \(omitted > 0 .*? \+ tail/)[0];
class Spaced extends Windows {
  keep(slot) {
    const points = this.slots;
    points.push(slot);
    if (points.length <= 8) return;
    const span = i => points[i + 1].at - points[i - 1].at;
    let remove = 1;
    for (let i = 2; i + 1 < points.length; i++) if (span(i) < span(remove)) remove = i;
    points.splice(remove, 1);
  }
}

class Fixed extends Windows {
  keep(slot) {
    if (!this.slots.length || slot.at - this.slots.at(-1).at >= 8192) super.keep(slot);
  }
}

const variant = type => load(Windows.toString() + '\n' + (type === Windows ? '' : type.toString()) + '\n' +
  patch(capture.replace('new Windows()', 'new ' + type.name + '()'), output,
  'omitted > 0 && exitCode > 0 ? saved.render(head, tail, ' + output + ') : ' + output));

const events = await variant(Windows);
const spaced = await variant(Spaced);
const fixed = await variant(Fixed);

export async function captureReport(cwd, arm, exit = 1) {
  const run = { stock: runBash, windows: events.runBash, double: wide.runBash, spaced: spaced.runBash, fixed: fixed.runBash }[arm];
  const raw = await run({ command: 'cat report.txt; exit ' + exit, timeoutS: 120, cwd });
  assert.equal(raw.exitCode, exit);
  assert(!raw.timedOut && !raw.cancelled);
  return raw;
}

export async function collect(cwd, arm, exit = 1) {
  const raw = await captureReport(cwd, arm, exit);
  const stored = storeAndReference({ text: raw.text, is_error: exit !== 0, exit_code: exit });
  assert(stored.output_bytes <= 4096);
  assert.equal(stored.exit_code, exit);
  assert.equal(stored.storage_instruction.content, raw.text);
  return raw.text;
}
