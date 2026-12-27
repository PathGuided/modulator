import { lstatSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { resolveInsideCheckout } from '../../../src/adapters/pi/observations.mjs';
import { baseline, updated } from './resolvers.mjs';
const { buildEsmLinkerFactsNote: stock, parseEsmImports, usesBundlerModuleResolution } = baseline;

let arm;
export function selectArm(value) { arm = value; }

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

// Read only an anchored Node diagnostic whose quoted line still exists.
function frame(cwd, text) {
  const match = text.match(/^(file:\/\/[^\r\n]+):(\d+)\r?\n([^\r\n]+)\r?\n[ \t]*\^+\r?\nSyntaxError: (?:Named export '[\w$]+' not found\. )?The requested module '([.][\w./-]+)' (?:is a CommonJS module|does not provide an export named ')/m);
  if (!match) return;
  const [, url, n, line, spec] = match;
  let from;
  try { from = source(cwd, fileURLToPath(url)); } catch { return; }
  if (!from || from.text.split(/\r?\n/)[Number(n) - 1] !== line) return;
  if (!parseEsmImports(line).some(imp => imp.spec === spec)) return;
  const target = source(cwd, resolve(dirname(from.absPath), spec));
  if (target) return { from, spec, url, target };
}

// Avoid guessing values. Record a few line numbers and declaration heads only.
function witness({ from, spec, target }) {
  const heads = [];
  for (const [i, line] of target.text.split(/\r?\n/).entries()) {
    const head = line.match(/^(?:module\.exports(?:\.[\w$]+)?\s*=|exports\.[\w$]+\s*=|export\s+(?:default|(?:const|function|class)\s+[\w$]+|\{))/);
    if (head) heads.push('L' + (i + 1) + ' ' + head[0].slice(0, 60));
    if (heads.length === 4) break;
  }
  return "- " + from.relPath + " ('" + spec + "'): loader rejected import, target " +
    target.relPath + (heads.length ? ' [' + heads.join(', ') + ']' : '');
}

// Only withdraw a speculative dynamic-CJS assertion when every requested
// identifier has an explicit property assignment. Do not assert success.
function speculative(cwd, fact) {
  const m = fact.match(/^- ([\w./ -]+) \('([.][\w./-]+)'\): target ([\w./ -]+) \[dynamic CommonJS/);
  if (!m) return false;
  const from = source(cwd, m[1]);
  const target = source(cwd, m[3]);
  if (!from || !target) return false;
  const names = parseEsmImports(from.text).filter(x => x.spec === m[2]).flatMap(x => x.named);
  const assigned = new Set([...target.text.matchAll(/^module\.exports\.([\w$]+)\s*=(?!=)/gm)].map(x => x[1]));
  return names.length > 0 && names.every(n => assigned.has(n));
}

export function buildEsmLinkerFactsNote(cwd, text) {
  if (arm === 'posthoc') return updated.buildEsmLinkerFactsNote(cwd, text);
  if (arm === 'stock') return stock(cwd, text);
  if (usesBundlerModuleResolution(cwd)) return null;
  const direct = frame(cwd, text);
  const note = stock(cwd, direct && arm !== 'filter' ? text + '\nimported from ' + direct.url : text);
  if (arm === 'header') return note;
  const facts = note ? note.text.split('\n').slice(1) : [];
  const lines = facts.filter(f => {
    if (direct && f.startsWith("- " + direct.from.relPath + " ('" + direct.spec + "')")) return arm !== 'witness';
    return !speculative(cwd, f);
  });
  if (direct && arm === 'witness') lines.unshift(witness(direct));
  if (!lines.length) return null;
  const key = lines.slice(0, 6).join('\n');
  return { key, text: 'Node ESM linker facts (loader and local sources):\n' + key };
}
