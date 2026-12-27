import { captureEditTarget } from '../../../src/adapters/pi/observations.mjs';
import { formatModulatorNotes } from '../../../src/adapters/reminder-format.mjs';

const bytes = Buffer.byteLength;
const header = 'Failed edits. Check current lines before retrying.';
const render = blocks => formatModulatorNotes([header + '\n' + blocks.join('\n')]);

// Shadow of a single already selected tell. Only the native single-edit shape
// is eligible here. Leave other call shapes for a separate study.
export function offer({ cwd, failed, stock }, arm) {
  if (arm === 'stock') return stock;
  const latest = new Map();
  for (const row of failed) latest.set(row.snapshot.excerpt.path, row);
  const excerpts = [];
  for (const [path, { input, snapshot, error }] of [...latest].slice(0, 4)) {
    if (input.edits.length !== 1) continue;
    let excerpt = snapshot.excerpt;
    if (arm === 'invalidate' || arm === 'refresh') {
      const end = captureEditTarget(cwd, input.path, input, error).excerpt;
      if (!end || end.path !== path) continue;
      if (end.content_sha256 !== excerpt.content_sha256) {
        if (arm === 'invalidate') continue;
        const replacement = input.edits[0].newText;
        if (replacement && end.content.includes(replacement)) continue;
        excerpt = end;
      }
    }
    if (!excerpt.start_line) continue;
    const lines = excerpt.content.split('\n');
    const center = Math.floor(lines.length / 2);
    const order = lines.map((_, i) => i).sort((a, b) => Math.abs(a - center) - Math.abs(b - center));
    excerpts.push({ path, lines, order, first: excerpt.start_line });
  }
  const blocks = [];
  // The same fraction of the selected wire allowance for every eligible path.
  const capacity = Math.floor((bytes(stock) - bytes(render([]))) / excerpts.length);
  for (const { path, lines, order, first } of excerpts) {
    let kept = [];
    const block = indices => ['File ' + JSON.stringify(path), ...indices.map(i => (first + i) + ': ' + lines[i])].join('\n');
    for (const i of order) {
      const next = [...kept, i].sort((a, b) => a - b);
      if (bytes(render([block(next)])) - bytes(render([])) + 3 > capacity) break;
      kept = next;
    }
    if (kept.length) blocks.push(block(kept));
  }
  return blocks.length ? render(blocks) : '';
}
