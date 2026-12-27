import { buildSparseFenceToc, storeAndReference } from '../../../src/transforms/store-and-reference.mjs';

// Only the existing TOC supplies offsets. Do not parse commands or search
// the preview for a flag that could have been printed by the check itself.
function section(text, preview) {
  const flags = buildSparseFenceToc(text).filter(row => row.includes('[flags='));
  if (flags.length !== 1 || !preview.split('\n').includes(flags[0])) return null;
  const hit = flags[0].match(/^  L(\d+)\.\.L(\d+) \| .* \[flags=1, first=L(\d+)\]$/);
  if (!hit) return null;
  const [, left, right, flag] = hit.map(Number);
  const rows = text.split('\n').slice(left - 1, right);
  return { rows, left, first: flag - left };
}

function order(rows, first, arm) {
  const rest = rows.map((_, i) => i).slice(first + 1);
  if (arm === 'forward') return rest;
  if (arm === 'middle') {
    const center = (first + rows.length) / 2;
    return rest.sort((a, b) => Math.abs(a - center) - Math.abs(b - center));
  }
  if (arm === 'edges') return rest.map((_, i) => rest[i % 2 ? rest.length - 1 - (i >> 1) : i >> 1]);
  if (arm !== 'literal' && arm !== 'shape') throw Error('Unknown arm');
  const keys = rows.map(row => arm === 'literal' ? row : row.replace(/\d+/g, '#'));
  const counts = new Map();
  for (const key of keys) counts.set(key, (counts.get(key) ?? 0) + 1);
  return rest.filter(i => counts.get(keys[i]) === 1);
}

export function select(text, preview, arm, allowance = 1024) {
  if (arm === 'stock') return '';
  const page = section(text, preview);
  if (!page) return '';
  const { rows, left, first } = page;
  const label = '\n[Selected lines, gaps possible]';
  const line = i => '\nL' + (left + i) + ' ' + rows[i];
  const limit = Math.min(allowance, 4096 - Buffer.byteLength(preview));
  let remaining = limit - Buffer.byteLength(label + line(first));
  if (remaining < 0) return '';
  const chosen = [first];
  for (const i of order(rows, first, arm)) {
    const bytes = Buffer.byteLength(line(i));
    if (bytes > remaining) continue;
    chosen.push(i);
    remaining -= bytes;
  }
  return label + chosen.sort((a, b) => a - b).map(line).join('');
}

export function render(text, arm) {
  const stock = storeAndReference({ text, is_error: true, exit_code: 1, tool: 'bash' }, {}, {
    repoRoot: '/job/source', externalArtifactDir: '/job/reports',
  });
  const extra = select(text, stock.text, arm);
  return { preview: stock.text + extra, extra, stock };
}
