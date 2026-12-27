import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { buildJsonWireBoundaryNote } from '../src/adapters/pi/json-wire-guard.mjs';

test('buildJsonWireBoundaryNote flags newly introduced Set/BigInt reaching plain JSON.stringify sink via barrel', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'mod-wire-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(join(root, 'src'), { recursive: true });

  const prev = 'export function summarize(tags) {\n  return { tags: [...tags], total: 10 };\n}\n';
  const next = 'export function summarize(tags) {\n  return { tags: new Set(tags), total: BigInt(10) };\n}\n';
  writeFileSync(join(root, 'src/summary.mjs'), next);
  writeFileSync(join(root, 'src/index.mjs'), 'export { summarize as buildSummary } from "./summary.mjs";\n');
  writeFileSync(
    join(root, 'src/api.mjs'),
    'import { buildSummary } from "./index.mjs";\nexport function respond(tags) {\n  return JSON.stringify(buildSummary(tags));\n}\n',
  );

  const hit = buildJsonWireBoundaryNote(root, 'src/summary.mjs', prev, next);
  assert.ok(hit, 'expected JSON wire boundary drift note');
  assert.match(hit.text, /\[Modulator: JSON Wire-Boundary Drift\]/);
  assert.match(hit.text, /\[BigInt, Set\]/);
  assert.match(hit.text, /src\/api\.mjs:3 \(via `buildSummary`\)/);
});

test('buildJsonWireBoundaryNote skips consumers with custom replacers or classes implementing toJSON', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'mod-wire-safe-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(join(root, 'src'), { recursive: true });

  writeFileSync(
    join(root, 'src/money.mjs'),
    'export class Money { constructor(c) { this.c = c; } toJSON() { return this.c; } }\n',
  );
  const prev = 'export function make(c) { return { amount: c }; }\n';
  const next = 'import { Money } from "./money.mjs";\nexport function make(c) { return { amount: new Money(c) }; }\n';
  writeFileSync(join(root, 'src/builder.mjs'), next);
  writeFileSync(
    join(root, 'src/http.mjs'),
    'import { make } from "./builder.mjs";\nexport const send = (c) => JSON.stringify(make(c));\n',
  );
  assert.equal(buildJsonWireBoundaryNote(root, 'src/builder.mjs', prev, next), null);

  // Custom JSON.stringify replacer also skipped cleanly
  const prevSet = 'export function tags(a) { return { list: a }; }\n';
  const nextSet = 'export function tags(a) { return { list: new Set(a) }; }\n';
  writeFileSync(join(root, 'src/tags.mjs'), nextSet);
  writeFileSync(
    join(root, 'src/codec.mjs'),
    'import { tags } from "./tags.mjs";\nconst repl = (_k, v) => v instanceof Set ? [...v] : v;\nexport const encode = (a) => JSON.stringify(tags(a), repl);\n',
  );
  assert.equal(buildJsonWireBoundaryNote(root, 'src/tags.mjs', prevSet, nextSet), null);
});
