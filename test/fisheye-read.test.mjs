import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { buildFisheyeOutlineNote, computeFisheyeReadSnap } from '../src/adapters/pi/fisheye-read.mjs';

test('computeFisheyeReadSnap snaps partial reads on >250-line JS files and ignores small or test files', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'mod-fisheye-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(join(root, 'src'), { recursive: true });
  mkdirSync(join(root, 'test'), { recursive: true });

  const chunks = [];
  for (let i = 0; i < 12; i += 1) {
    chunks.push(
      `export function handler${i}(x) {\n${Array.from({ length: 24 }, (_, j) => `  const v${j} = x + ${j};`).join('\n')}\n  return v0;\n}\n`,
    );
  }
  const bigBody = chunks.join('\n');
  writeFileSync(join(root, 'src/big.mjs'), bigBody);
  writeFileSync(join(root, 'test/big.test.mjs'), bigBody);
  writeFileSync(join(root, 'src/small.mjs'), 'export function ok() { return 1; }\n');

  // Mid-function start snaps back to line 1 within +35 lines
  const snap = computeFisheyeReadSnap(root, 'src/big.mjs', 10, 40);
  assert.ok(snap && snap.offset === 1 && snap.limit > 40);
  // Test file and small file are untouched
  assert.equal(computeFisheyeReadSnap(root, 'test/big.test.mjs', 10, 40), null);
  assert.equal(computeFisheyeReadSnap(root, 'src/small.mjs', 1, 20), null);
});

test('buildFisheyeOutlineNote emits out-of-window symbols once per file revision and refreshes after edit', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'mod-fisheye-out-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(join(root, 'lib'), { recursive: true });

  const exBody = [
    'defmodule Demo.Accounts do',
    ...Array.from({ length: 14 }, (_, i) =>
      `  def action_${i}(x) do\n${Array.from({ length: 18 }, (_, j) => `    v_${j} = x + ${j}`).join('\n')}\n    v_0\n  end\n`,
    ),
    'end',
  ].join('\n');
  writeFileSync(join(root, 'lib/accounts.ex'), exBody);

  const seen = new Set();
  const first = buildFisheyeOutlineNote(root, 'lib/accounts.ex', 1, 45, seen);
  assert.match(first ?? '', /\[Fisheye declaration outline lib\/accounts\.ex/);
  assert.match(first ?? '', /def action_8/);
  assert.equal(buildFisheyeOutlineNote(root, 'lib/accounts.ex', 50, 95, seen), null);

  // Editing file updates revision hash and allows a fresh outline once
  writeFileSync(join(root, 'lib/accounts.ex'), exBody + '\n# edited\n');
  const refreshed = buildFisheyeOutlineNote(root, 'lib/accounts.ex', 1, 45, seen);
  assert.match(refreshed ?? '', /\[Fisheye declaration outline lib\/accounts\.ex/);
});
