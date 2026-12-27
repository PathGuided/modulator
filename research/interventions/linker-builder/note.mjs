import { readFileSync, lstatSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { resolveInsideCheckout } from '../../../src/adapters/pi/observations.mjs';
import { baseline } from '../linker-evidence/resolvers.mjs';
const { buildEsmLinkerFactsNote, parseEsmImports } = baseline;
import { formatModulatorNotes } from '../../../src/adapters/reminder-format.mjs';

function source(cwd, path) {
  const file = resolveInsideCheckout(cwd, path, { literal: true });
  if (!file.ok || !/^[\w./ -]+\.[cm]?js$/.test(file.relPath)) return null;
  try {
    const st = lstatSync(file.absPath);
    if (!st.isFile() || st.size > 256 * 1024) return null;
    const text = readFileSync(file.absPath, 'utf8');
    return text.includes('\0') ? null : { ...file, text };
  } catch { return null; }
}

function header(cwd, text) {
  const m = text.match(/^(file:\/\/[^\r\n]+):(\d+)\r?\n([^\r\n]+)\r?\n[ \t]*\^+\r?\nSyntaxError: (?:Named export '[\w$]+' not found\. )?The requested module '([.][\w./-]+)' (?:is a CommonJS module|does not provide an export named ')/m);
  if (!m) return;
  const [, url, line, statement, spec] = m;
  let from;
  try { from = source(cwd, fileURLToPath(url)); } catch { return; }
  if (!from || from.text.split(/\r?\n/)[Number(line) - 1] !== statement) return;
  if (!parseEsmImports(statement).some(imp => imp.spec === spec)) return;
  if (source(cwd, resolve(dirname(from.absPath), spec))) return { path: from.relPath, url, spec };
}

// Withhold speculative claims only for an unambiguous, narrow module shape.
// The explicit property assignments must follow the one module assignment.
export function explicit(text, names) {
  const lines = text.split(/\r?\n/).filter(s => s.trim());
  const start = lines.findIndex(s => /^module\.exports = [\w$]+;?$/.test(s));
  if (start < 1 || !names.length) return false;
  if (!lines.slice(0, start).every(s => /^function [\w$]+\([\w, ]*\) \{ return [\w., +*()-]+;? \}$/.test(s))) return false;
  const exports = lines.slice(start + 1).map(s => /^module\.exports\.([\w$]+) = [\w$]+;?$/.exec(s)?.[1]);
  return exports.every(Boolean) && names.every(n => exports.includes(n));
}

export function note(cwd, text, arm) {
  const direct = arm === 'guarded' && header(cwd, text);
  const note = buildEsmLinkerFactsNote(cwd, direct ? text + '\nimported from ' + direct.url : text);
  if (!note) return '';
  if (arm === 'stock') return formatModulatorNotes(note.text);
  const [title, ...facts] = note.text.split('\n');
  const keep = facts.filter(line => {
    const m = line.match(/^- ([\w./ -]+) \('([.][\w./-]+)'\): target ([\w./ -]+) \[dynamic CommonJS/);
    if (!m || (direct?.path === m[1] && direct.spec === m[2])) return true;
    const from = source(cwd, m[1]), target = source(cwd, m[3]);
    if (!from || !target) return true;
    const names = parseEsmImports(from.text).filter(i => i.spec === m[2]).flatMap(i => i.named);
    return !explicit(target.text, names);
  });
  return keep.length ? formatModulatorNotes([title, ...keep].join('\n')) : '';
}
