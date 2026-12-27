import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { buildHubTopologySummary } from '../src/adapters/hub-topology.mjs';

test('buildHubTopologySummary ranks JS/TS and Elixir hub files by static fan-in within 420 bytes', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'mod-hub-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(join(root, 'src/core'), { recursive: true });
  mkdirSync(join(root, 'src/api'), { recursive: true });
  writeFileSync(join(root, 'src/core/store.mjs'), 'export function load() {}\nexport function save() {}\n');
  writeFileSync(join(root, 'src/api/a.mjs'), "import { load } from '../core/store.mjs';\nexport const a = load;\n");
  writeFileSync(join(root, 'src/api/b.mjs'), "import { save } from '../core/store.mjs';\nexport const b = save;\n");
  writeFileSync(join(root, 'src/api/c.mjs'), "import { load } from '../core/store.mjs';\nexport const c = load;\n");

  const summary = buildHubTopologySummary(root);
  assert.match(summary, /^Repository hub topology:/);
  assert.match(summary, /districts: src\/api\(3\), src\/core\(1\)/);
  assert.match(summary, /- src\/core\/store\.mjs \(in=3\) \[load, save\]/);
  assert.ok(Buffer.byteLength(summary) <= 420);
});

test('buildHubTopologySummary computes Elixir module fan-in across alias/import/use', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'mod-hub-ex-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(join(root, 'lib/demo'), { recursive: true });
  writeFileSync(join(root, 'lib/demo/repo.ex'), 'defmodule Demo.Repo do\n  def insert(x), do: x\n  def update(x), do: x\nend\n');
  writeFileSync(join(root, 'lib/demo/a.ex'), 'defmodule Demo.A do\n  alias Demo.Repo\nend\n');
  writeFileSync(join(root, 'lib/demo/b.ex'), 'defmodule Demo.B do\n  alias Demo.Repo\nend\n');
  writeFileSync(join(root, 'lib/demo/c.ex'), 'defmodule Demo.C do\n  use Demo.Repo\nend\n');

  const summary = buildHubTopologySummary(root);
  assert.match(summary, /- lib\/demo\/repo\.ex \(in=3\) \[insert, update\]/);
});
