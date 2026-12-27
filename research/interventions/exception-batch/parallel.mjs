// Exploratory challenge after scoring. A native Pi file mutation queue
// serializes distinct edits to one caller even in the default parallel mode.
// Install an error import and then change the handler to use it.
import assert from 'node:assert/strict';
import { fixture } from './cases.mjs';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { replay } from './pi.mjs';

const spec = fixture('ticket');
const [producer, ...consumers] = spec.batches[0];
const addImports = consumers.map(({ args }) => {
  const { path } = args;
  const oldText = 'export function respond';
  const newText = "import { Gone } from './errors.mjs';\n" + oldText;
  const from = "error.constructor.name === 'Gone'";
  const to = 'error instanceof Gone';
  const handler = args.edits[0];
  assert.ok(handler.newText.includes(from));
  handler.newText = handler.newText.replace(from, to);
  spec.expected[path] = spec.expected[path].replace(oldText, newText).replace(from, to);
  return { args: { path, edits: [{ oldText, newText }] } };
});
spec.batches[0] = [producer, ...addImports, ...consumers];
spec.snapshots[0] = spec.expected;
const dir = mkdtempSync(join(tmpdir(), 'split-handler-'));
try {
  mkdirSync(join(dir, 'ticket/0'), { recursive: true });
  for (const [file, text] of Object.entries(spec.expected)) writeFileSync(join(dir, file), text);
  for (const [role, code] of [['web', 404], ['worker', 204]]) {
    const { respond } = await import(pathToFileURL(join(dir, 'ticket/0', role + '.mjs')));
    assert.equal(respond(undefined), code);
    assert.equal(respond({ status: 201 }), 201);
  }
} finally {
  rmSync(dir, { recursive: true, force: true });
}
for (let i = 0; i < 3; i++) {
  const [input] = await replay(spec, 'stock', false);
  console.log('Unresolved sites claimed after both handlers fixed',
    (input.match(/^>   - ticket\/0\/(?:web|worker)\.mjs:\d+/gm) ?? []).length);
}
