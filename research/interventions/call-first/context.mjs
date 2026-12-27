// Exploratory harm audit. If several identifier calls start on a labelled
// line, require coverage through the farthest end. This is conservative.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createRequire } from 'node:module';
import { history } from './history.mjs';
import { previews } from './preview.mjs';
const { visible } = await import('./labels.mjs');
const ts = createRequire(import.meta.url)(process.env.TSC_JS || 'typescript');
assert.equal(ts.version, '5.9.2');

function parse(root, path) {
  const text = readFileSync(join(root, path), 'utf8');
  const source = ts.createSourceFile(path, text, ts.ScriptTarget.Latest, true);
  const ends = new Map();
  function visit(node) {
    if (ts.isCallExpression(node) && ts.isIdentifier(node.expression)) {
      const key = source.getLineAndCharacterOfPosition(node.expression.getStart(source)).line + 1;
      const positions = ends.get(key) ?? [];
      positions.push(node.getEnd());
      ends.set(key, positions);
    }
    ts.forEachChild(node, visit);
  }
  visit(source);
  return { source, ends, lines: text.split(/\r?\n/) };
}

const audit = {};
let ambiguous = 0;
history(({ root, diff, labels, stock }) => {
  const cache = new Map();
  const targets = labels.map(t => {
    if (!cache.has(t.path)) cache.set(t.path, parse(root, t.path));
    const { source, ends, lines } = cache.get(t.path);
    const positions = ends.get(t.line);
    if (positions.length > 1) ambiguous++;
    const end = source.getLineAndCharacterOfPosition(Math.max(...positions));
    const complete = text => {
      if (end.character > 140) return false;
      for (let line = t.line; line <= end.line + 1; line++) {
        const original = lines[line - 1];
        if (line <= end.line && original.length > 140) return false;
        if (!visible(text, { ...t, line, text: original.slice(0, 140) })) return false;
      }
      return true;
    };
    return { t, complete, was: complete(stock) };
  });
  for (const [key, text] of Object.entries(previews(root, diff, stock, true))) {
    const totals = audit[key] ??= { first: 0, full: 0, lostFull: 0, producers: 0, changes: 0 };
    const hit = new Set();
    for (const { t, complete, was } of targets) {
      if (visible(text, t)) totals.first++;
      if (complete(text)) {
        totals.full++;
        hit.add(t.producer);
      } else if (was) totals.lostFull++;
    }
    totals.producers += hit.size;
    if (hit.size === new Set(labels.map(t => t.producer)).size) totals.changes++;
  }
});
console.log({ ambiguous, audit });
