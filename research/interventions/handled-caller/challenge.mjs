// Post hoc combined change following the earlier async-caller study. The
// producer now also becomes async. Leave the registered filter untouched.
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { tmpdir } from 'node:os';
import { pathToFileURL } from 'node:url';
import { service } from './fixtures.mjs';
import { replay } from './pi.mjs';

const fixture = service('dispatch');
const producer = fixture.calls[0];
const oldText = 'export function fetchCarrier';
const newText = 'export async function fetchCarrier';
producer.edits.push({ oldText, newText });
fixture.after[producer.path] = fixture.after[producer.path].replace(oldText, newText);

// Only use successful input. Accessing .code on the promise already breaks
// both adapters. No need to create an unhandled rejection on missing input.
const root = mkdtempSync(join(tmpdir(), 'async-lookup-'));
try {
  for (const [path, text] of Object.entries(fixture.after)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text);
  }
  for (const path of Object.keys(fixture.fallbacks)) {
    const api = await import(pathToFileURL(join(root, path)));
    assert.equal((api.show ?? api.sync)({ code: 'ok' }), undefined);
  }
} finally {
  rmSync(root, { recursive: true, force: true });
}
for (let i = 0; i < 3; i++) {
  const arms = await replay('dispatch', ['stock', 'positive'], fixture);
  console.log('Broken caller paths present before and after filtering', arms.stock.length, arms.positive.length);
}
