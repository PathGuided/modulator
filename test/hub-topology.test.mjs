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

function repo(t, files) {
  const root = mkdtempSync(join(tmpdir(), 'mod-hub-walk-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(join(root, path, '..'), { recursive: true });
    writeFileSync(join(root, path), text);
  }
  return root;
}

test('buildHubTopologySummary counts multi-line imports, re-exports and require', (t) => {
  const root = repo(t, {
    'src/store.mjs': 'export const load = 1;\n',
    'src/a.mjs': "\n\nimport {\n  load,\n  save,\n} from './store.mjs';\n",
    'src/b.mjs': "export * from './store.mjs';\n",
    'src/c.cjs': "const s = require(\n  './store.mjs');\n",
    'src/d.mjs': "const notAnImport = './store.mjs';\n",
  });
  assert.match(buildHubTopologySummary(root), /- src\/store\.mjs \(in=3\) \[load\]/);
});

test('buildHubTopologySummary keeps a large early directory from hiding later ones', (t) => {
  const files = { 'zzz/hub.mjs': 'export function late() {}\n' };
  for (let i = 0; i < 400; i++) files[`aaa/f${1000 + i}.mjs`] = '';
  for (let i = 0; i < 20; i++) files[`bbb/u${10 + i}.mjs`] = "import '../zzz/hub.mjs';\n";
  assert.match(buildHubTopologySummary(repo(t, files)), /- zzz\/hub\.mjs \(in>=\d+\) \[late\]/);
});

test('buildHubTopologySummary ranks imported files that the file cap left unread', (t) => {
  // 720 files are twice the cap, so the sample reads the even positions only.
  const files = {};
  for (let i = 0; i < 720; i++) files[`src/f${1000 + i}.mjs`] = '';
  files['src/f1001.mjs'] = 'export function unread() {}\n';
  for (const i of [1000, 1002, 1004]) files[`src/f${i}.mjs`] = "import './f1001.mjs';\n";
  for (const i of [1006, 1007, 1008, 1010]) delete files[`src/f${i}.mjs`];
  files['src/f1007.ex'] = 'defmodule Demo.Repo do\n  def insert(x), do: x\nend\n';
  for (const i of [1006, 1008, 1010]) files[`src/f${i}.ex`] = 'alias Demo.Repo\n';
  const summary = buildHubTopologySummary(repo(t, files));
  assert.match(summary, /- src\/f1001\.mjs \(in>=3\) \[unread\]/);
  assert.match(summary, /- src\/f1007\.ex \(in>=3\) \[insert\]/);
});

test('buildHubTopologySummary stops after its directory limit, shallowest first', (t) => {
  const root = repo(t, {
    'aaa/zzz/far.mjs': '',
    'aaa/zzz/a.mjs': "import './far.mjs';\n",
    'aaa/zzz/b.mjs': "import './far.mjs';\n",
    'near/hub.mjs': '',
    'near/a.mjs': "import './hub.mjs';\n",
    'near/b.mjs': "import './hub.mjs';\n",
    'near/c.mjs': '',
  });
  for (let i = 0; i < 400; i++) mkdirSync(join(root, `aaa/m${1000 + i}`));
  const summary = buildHubTopologySummary(root);
  assert.match(summary, /- near\/hub\.mjs \(in=2\)/);
  assert.doesNotMatch(summary, /far\.mjs/);
});
