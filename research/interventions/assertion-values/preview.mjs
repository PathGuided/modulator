import { compactOutput } from '../../../src/transforms/compact-output.mjs';

const limits = { max_lines: 120, max_bytes: 8192 };
const compact = (text, params = limits) => compactOutput({ text, is_error: true, exit_code: 1 }, params).text;

// Match one complete Node TAP diagnostic at a time. The assertion fields
// must be consecutive and agree with the independently printed inequality.
function excerpts(text) {
  const lines = text.split('\n');
  const names = new Set();
  const notes = [];
  for (let i = 0; i < lines.length; i++) {
    const header = /^not ok \d+ - (.+)$/.exec(lines[i]);
    if (!header) continue;
    const name = header[1];
    if (names.has(name)) return [];
    names.add(name);
    if (lines[i - 1] !== '# Subtest: ' + name || lines[i + 1] !== '  ---') continue;
    let end = i + 2;
    while (end < lines.length && /^  /.test(lines[end]) && lines[end] !== '  ...') end++;
    if (lines[end] !== '  ...') continue;
    const block = lines.slice(i + 2, end).join('\n');
    const fields = /^  code: 'ERR_ASSERTION'\n  name: 'AssertionError'\n  expected: (-?\d+)\n  actual: (-?\d+)\n  operator: 'strictEqual'$/m.exec(block);
    if (!fields || !block.split('\n').includes('    ' + fields[2] + ' !== ' + fields[1])) continue;
    notes.push(lines[i] + '\n  expected: ' + fields[1] + '\n  actual: ' + fields[2]);
  }
  return notes;
}

export function preview(text, arm) {
  if (arm === 'stock') return compact(text);
  if (arm === 'frames') {
    return compact(text.split('\n').filter(line => !/^    .*\(node:(?:internal\/|async_hooks:)/.test(line)).join('\n'));
  }
  const notes = excerpts(text);
  if (!notes.length) return compact(text);
  const prefix = '[Assertion excerpts]\n' + notes.join('\n') + '\n';
  const max_lines = limits.max_lines - prefix.split('\n').length + 1;
  const max_bytes = limits.max_bytes - Buffer.byteLength(prefix);
  if (max_lines < 10 || max_bytes < 512) return compact(text);
  const rest = compact(text, { max_lines, max_bytes });
  const names = text.split('\n').filter(line => line.startsWith('not ok '));
  if (!names.every(line => rest.includes(line))) return compact(text);
  return prefix + rest;
}
