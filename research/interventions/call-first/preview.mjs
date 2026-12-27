import assert from 'node:assert/strict';
import { posix } from 'node:path';
import { original, load } from './renderer.mjs';

// Observe only the trusted renderer's existing input map and symbol cap.
const mark = '// 1. Untouched sibling callers/consumers referencing modified exports';
assert.equal(original.split(mark).length, 2);
const observed = await load('call-first-observe', 'export let pool;\n' +
  original.replace(mark, 'pool = { fileMap, changedSet, symbols: [...exportedSymbols].slice(0, 30) };'));

const header = '// Untouched workspace caller/consumer: ';
const dependency = '// Untouched imported dependency: ';
const call = /\b([A-Za-z_$][\w$]*)\s*\(/g;
const render = (index, line) => '  L' + (index + 1) + ': ' + line.slice(0, 140);

function imports(text, path, changedSet, symbols) {
  const names = new Map();
  for (const m of text.matchAll(/^\s*import\s*\{([^}]+)\}\s*from\s*['"](\.[^'"]+)['"]/gm)) {
    const producer = posix.join(posix.dirname(path), m[2]);
    if (!changedSet.has(producer)) continue;
    for (const item of m[1].split(',')) {
      const [orig, local = orig] = item.trim().split(/\s+as\s+/);
      if (symbols.includes(orig)) names.set(local, producer);
    }
  }
  return names;
}

function candidates({ fileMap, changedSet, symbols }, mode) {
  const queues = new Map();
  for (const [path, text] of fileMap) {
    if (changedSet.has(path)) continue;
    const bindings = imports(text, path, changedSet, symbols);
    const lines = text.split(/\r?\n/);
    for (const [i, line] of lines.entries()) {
      const shown = line.slice(0, 140);
      for (const [, name] of shown.matchAll(call)) {
        const producer = bindings.get(name);
        if (mode === 'calls' ? !symbols.includes(name) : !producer) continue;
        const key = mode === 'rotate' ? producer : '*';
        if (!queues.has(key)) queues.set(key, []);
        if (queues.get(key).length >= 128) break;
        queues.get(key).push({ title: header + path, site: render(i, line),
          next: i + 1 < lines.length ? render(i + 1, lines[i + 1]) : null });
        break;
      }
    }
  }
  if (mode === 'reverse') for (const list of queues.values()) list.reverse();
  return queues;
}

function* rotate(queues) {
  for (let i = 0; ; i++) {
    let emitted = false;
    for (const list of queues.values()) if (list[i]) {
      yield list[i];
      emitted = true;
    }
    if (!emitted) return;
  }
}

function select(stock, pool, mode) {
  const original = new Map();
  let title;
  for (const line of stock.split('\n')) {
    if (line.startsWith('// ')) {
      title = line;
      original.set(title, new Set());
    } else original.get(title).add(line);
  }
  const kept = new Map();
  let count = 0;
  function add(key, line) {
    if (!kept.has(key)) { kept.set(key, new Set()); count++; }
    if (line && !kept.get(key).has(line)) { kept.get(key).add(line); count++; }
  }
  // Protect shipped dependencies and any line that already resembles a call.
  for (const [key, lines] of original) {
    if (key.startsWith(dependency)) add(key);
    for (const line of lines) if (key.startsWith(dependency) || /[\w$]\s*\(/.test(line)) add(key, line);
  }
  const reserved = count;
  const limit = Math.min(55, reserved + 18);
  for (const item of rotate(candidates(pool, mode))) {
    if (kept.get(item.title)?.has(item.site)) continue;
    const cost = Number(!kept.has(item.title)) + 1 +
      Number(Boolean(item.next && !kept.get(item.title)?.has(item.next)));
    if (count + cost > limit) continue;
    add(item.title, item.site);
    add(item.title, item.next);
  }
  if (count === reserved) return stock;
  for (const [key, lines] of original) for (const line of lines) {
    if (count + 1 + Number(!kept.has(key)) <= 55) add(key, line);
  }
  const number = s => Number(/^  L(\d+):/.exec(s)[1]);
  return [...kept].flatMap(([k, lines]) => [k, ...[...lines].sort((a, b) => number(a) - number(b))]).join('\n');
}

export function previews(root, diff, stock, audit = false) {
  assert.equal(stock, observed.extractInterfaceCone(root, diff));
  const result = { stock };
  for (const mode of ['calls', 'linked', 'rotate', ...(audit ? ['reverse'] : [])]) {
    const active = stock.split('\n').length === 55 && observed.pool.changedSet.size >= 2;
    const text = active ? select(stock, observed.pool, mode) : stock;
    assert(text.split('\n').length <= 55);
    result[mode] = text;
  }
  return result;
}
