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

test('buildHubTopologySummary reads Java and Kotlin source roots past the directory limit', (t) => {
  const root = repo(t, {
    'app/src/main/kotlin/org/demo/core/Store.kt': 'package org.demo.core\nclass Store\n',
    ...Object.fromEntries(['A', 'B', 'C'].map((n) => [
      `app/src/main/kotlin/org/demo/${n}.kt`, `package org.demo\nimport org.demo.core.Store\nclass ${n}\n`,
    ])),
  });
  for (let i = 0; i < 400; i++) mkdirSync(join(root, `app/src/main/m${1000 + i}`), { recursive: true });
  assert.match(buildHubTopologySummary(root), /core\/Store\.kt \(in=3\)/);
});

test('buildHubTopologySummary resolves Python absolute, relative and package imports', (t) => {
  const summary = buildHubTopologySummary(repo(t, {
    'app/__init__.py': 'def boot():\n    pass\n',
    'app/core/__init__.py': '',
    'app/core/store.py': '"""\nclass Documented:\n"""\nclass Store:\n    pass\ndef _private():\n    pass\nasync def load():\n    pass\n',
    'app/core/config.py': '',
    'app/api/a.py': 'from ..core.store import Store\n',
    'app/api/b.py': 'from app.core import store\nfrom app import boot\n',
    'app/api/c.py': 'from app.core import (\n    config,  # settings (all)\n    store,\n)\nfrom .. import boot\n',
    'app/api/d.py': 'def f():\n    """\n    import app.core.config\n    """\n    from app import boot\n',
    'app/core/logging.py': '',
    'app/core/m.py': 'import logging\n',
    'app/core/n.py': 'import logging\n',
    'src/lib/util.py': '',
    'tools/x.py': 'import os, lib.util as u\n',
    'tools/y.py': 'from lib import \\\n    util\n',
  }));
  assert.match(summary, /- app\/__init__\.py \(in=3\) \[boot\]/);
  assert.match(summary, /- app\/core\/store\.py \(in=3\) \[Store, load\]/);
  assert.match(summary, /- src\/lib\/util\.py \(in=2\)/);
  assert.doesNotMatch(summary, /config\.py|logging\.py/);
});

test('buildHubTopologySummary ranks Go package directories across root and nested modules', (t) => {
  const summary = buildHubTopologySummary(repo(t, {
    'go.mod': 'module example.com/app\n\ngo 1.22\n',
    'internal/store/open.go': 'package store\nfunc Open() {}\nfunc private() {}\n',
    'internal/store/row.go': 'package store\ntype Row struct{}\n',
    'cmd/a.go': 'package main\nimport (\n\t"fmt"\n\ts "example.com/app/internal/store" // alias\n\t"example.com/app/internal/store"\n)\n',
    'cmd/b.go': '// Package main.\npackage main\nimport . "example.com/app/internal/store"\n',
    'cmd/c_test.go': 'package main\nimport _ "example.com/app/internal/store"\n',
    'cmd/d.go': 'package main\n/*\nimport "example.com/kit/log"\n*/\nfunc f() { _ = "example.com/kit/log" }\n',
    'tools/kit/go.mod': 'module example.com/kit\n',
    'tools/kit/log/log.go': 'package log\nfunc New() {}\n',
    'tools/kit/x.go': 'package kit\nimport "example.com/kit/log"\n',
    'tools/kit/y.go': 'package kit\nimport "example.com/kit/log"\n',
  }));
  assert.match(summary, /- internal\/store \(in=3\) \[Open, Row\]/);
  assert.match(summary, /- tools\/kit\/log \(in=2\) \[New\]/);
});

test('buildHubTopologySummary resolves C includes and skips ambiguous or system names', (t) => {
  const summary = buildHubTopologySummary(repo(t, {
    'src/util/log.h': '',
    'src/util/a.c': '#include "log.h"\n',
    'src/main.c': '#include "util/log.h"\n#include "config.h"\n#include <stdio.h>\n',
    'src/net/b.cpp': '#include <util/log.h>\n#include <config.h>\n#include <stdio.h>\n/*\n#include "only.h"\n*/\n',
    'src/net/c.cc': '// see util/*\n#include "config.h"\n  # include "../util/log.h"\n/*\n#include "only.h"\n*/\n',
    'src/big.c': `#include "util/log.h"\n${'// filler\n'.repeat(20000)}`,
    'src/only.h': '',
    'compat/stdio.h': '',
    'x/config.h': '',
    'y/config.h': '',
  }));
  assert.match(summary, /- src\/util\/log\.h \(in=5\)$/m);
  assert.doesNotMatch(summary, /config\.h|stdio\.h|only\.h/);
});

test('buildHubTopologySummary resolves Java and Kotlin imports by path suffix and package', (t) => {
  const summary = buildHubTopologySummary(repo(t, {
    'core/src/main/java/a/b/Store.java': '/* x */\npackage a.b;\npublic class Store {\n  public void save() {}\n}\n',
    'app/src/a/b/Util.kt': 'package a.b\nfun help() {}\n',
    'one/a/b/Twin.java': 'package a.b;\n',
    'two/a/b/Twin.java': 'package a.b;\n',
    'other/a/b/Wrong.java': '/*\npackage a.b;\n*/\npackage local.other;\n',
    'app/A.java': 'import a.b.Store;\nimport a.b.Twin;\nimport a.b.Wrong;\nclass A {}\n',
    'app/B.java': 'import static a.b.Store.save;\nimport a.b.Twin;\nimport a.b.Util;\nimport a.b.Wrong;\n',
    'app/C.kt': '@file:OptIn(X::class)\nimport a.b.Store as S\nimport a.b.Util\nimport a.b.help\n',
    'app/D.kt': '/*\nimport a.b.Util\n*/\nimport a.b.*\n',
  }));
  assert.match(summary, /- core\/src\/main\/java\/a\/b\/Store\.java \(in=3\) \[save\]/);
  assert.match(summary, /- app\/src\/a\/b\/Util\.kt \(in=2\) \[help\]/);
  assert.doesNotMatch(summary, /Twin|Wrong/);
});

test('buildHubTopologySummary resolves Rust crate, super, child and workspace paths', (t) => {
  const summary = buildHubTopologySummary(repo(t, {
    'Cargo.toml': '[workspace]\nmembers = ["kit"]\n',
    'kit/Cargo.toml': '[package]\nname = "my-kit"\n',
    'kit/src/lib.rs': 'pub mod store;\npub mod only_declared;\nmod b;\n',
    'kit/src/only_declared.rs': '',
    'kit/src/store/mod.rs': 'pub fn open() {}\npub struct Row;\n',
    'kit/src/a.rs': 'use crate::{store::{self, Row}, missing};\n',
    'kit/src/b.rs': 'use super::store::open;\nuse crate::only_declared::Y;\n#[cfg(test)]\nmod tests {\n    use super::*;\n}\n',
    'app/Cargo.toml': '[package]\nname = "app"\n',
    'app/src/main.rs': '// use my_kit::only_declared;\nuse my_kit::store::Row;\nmod one;\nmod two;\nuse one::X;\n',
    'app/src/one.rs': '',
    'app/src/two.rs': 'use crate::one::X;\n',
  }));
  assert.match(summary, /- kit\/src\/store\/mod\.rs \(in=3\) \[open, Row\]/);
  assert.match(summary, /- app\/src\/one\.rs \(in=2\)/);
  assert.doesNotMatch(summary, /only_declared|lib\.rs/);
});

test('buildHubTopologySummary resolves PHP use through PSR-4 or a unique suffix, and require', (t) => {
  const summary = buildHubTopologySummary(repo(t, {
    'composer.json': JSON.stringify({
      autoload: { 'psr-4': { 'App\\': ['code/', { toString: null }] } },
      'autoload-dev': { 'psr-4': { 'App\\': ['tests/', 'code/'] } },
    }),
    'code/Models/User.php': '<?php\nclass User {\n  public function name() {}\n  private function hidden() {}\n}\n',
    'lib/Acme/Log.php': '<?php\n',
    'boot.php': '<?php\n',
    'x/Acme/Twin.php': '<?php\n',
    'y/Acme/Twin.php': '<?php\n',
    'code/A.php': "<?php\nuse App\\Models\\User;\nuse Acme\\{Log, Twin};\nrequire __DIR__ . '/../boot.php';\n",
    'code/B.php': "<?php\nuse App\\Models\\{User as U};\nuse Acme\\Log;\nuse Acme\\Twin;\nrequire_once '../boot.php';\n",
    'code/C.php': "<?php\n/*\nuse Acme\\Log;\n*/\n$s = <<<EOT\nuse App\\Models\\User;\nEOT;\n",
  }));
  assert.match(summary, /- code\/Models\/User\.php \(in=2\) \[name\]/);
  // C.php names both only in a comment and a heredoc.
  assert.match(summary, /- lib\/Acme\/Log\.php \(in=2\)/);
  assert.match(summary, /- boot\.php \(in=2\)/);
  assert.doesNotMatch(summary, /Twin/);
});

test('buildHubTopologySummary skips crate root imports when Rust has both a library and a binary', (t) => {
  const summary = buildHubTopologySummary(repo(t, {
    'Cargo.toml': '[package]\nname = "app"\n',
    'src/lib.rs': 'pub fn library() {}',
    'src/main.rs': 'mod a;\nmod b;\nstruct CliArgs;\nfn main() {}',
    'src/a.rs': 'use crate::CliArgs;',
    'src/b.rs': 'use crate::CliArgs;',
  }));
  assert.doesNotMatch(summary, /lib\.rs|main\.rs/);
});

test('buildHubTopologySummary resolves Lua requires but not installed libraries', (t) => {
  const summary = buildHubTopologySummary(repo(t, {
    'kit/util.lua': 'local _M = {}\nfunction _M.pack() end\n',
    'kit/db/init.lua': '',
    'kit/cjson.lua': '',
    'kit/off.lua': '',
    'a.lua': 'local u = require "kit.util"\nlocal c = require "cjson"\nrequire("kit.db")\n-- require "kit.off"\n',
    'b.lua': 'pcall(require, "kit.util")\nlocal c = require "cjson"\n--[[\nrequire "kit.off"\n]]\nrequire "kit.db"\n',
    'c.lua': 'require "kit.off"\nrequire("kit.off." .. name)\n',
  }));
  assert.match(summary, /- kit\/util\.lua \(in=2\) \[pack\]/);
  assert.match(summary, /- kit\/db\/init\.lua \(in=2\)/);
  assert.doesNotMatch(summary, /cjson|off\.lua/);
});

test('buildHubTopologySummary resolves shell source paths, also after a variable', (t) => {
  const summary = buildHubTopologySummary(repo(t, {
    'lib/log.sh': 'say() { echo; }\n',
    'lib/env.bash': '',
    'x/twin.sh': '',
    'y/twin.sh': '',
    'bin/a.sh': 'source "$ROOT/lib/log.sh"\n. ../lib/env.bash\n. "$ROOT/twin.sh"\n',
    'bin/b.sh': '. "$(dirname "$0")/../lib/log.sh"\n[ -f x ] && . "${DIR}/env.bash"\n. "$ROOT/twin.sh"\n# old; . ./c.sh\n',
    'bin/c.sh': 'source "$1"\n',
    'bin/d.sh': '# old; . ./c.sh\n',
  }));
  assert.match(summary, /- lib\/log\.sh \(in=2\) \[say\]/);
  assert.match(summary, /- lib\/env\.bash \(in=2\)/);
  assert.doesNotMatch(summary, /twin\.sh|c\.sh/);
});

test('buildHubTopologySummary skips shell source commands in strings and heredoc bodies', (t) => {
  const summary = buildHubTopologySummary(repo(t, {
    'lib/off.sh': '',
    'lib/on.sh': '',
    'bin/a.sh': 'echo "example; source lib/off.sh"\nsource ../lib/on.sh\n',
    'bin/b.sh': "cat <<-'EOF'\n\tsource lib/off.sh\n\tEOF\nsource ../lib/on.sh\n",
  }));
  assert.match(summary, /lib\/on\.sh \(in=2\)/);
  assert.doesNotMatch(summary, /off\.sh/);
});

test('buildHubTopologySummary resolves PowerShell dot-sourcing and Import-Module paths', (t) => {
  const summary = buildHubTopologySummary(repo(t, {
    'src/Log.ps1': 'function Write-Line {}\n',
    'src/Kit/Kit.psm1': '',
    'src/Off.ps1': '',
    'src/Twin.psm1': '',
    'src/Twin/Twin.psm1': '',
    'tests/a.ps1': '. $PSScriptRoot\\..\\src\\Log.ps1\nImport-Module "$PSScriptRoot/../src/Kit" -Force\nImport-Module "$PSScriptRoot/../src/Twin"\n',
    'tests/b.ps1': '. "$PSScriptRoot/../src/Log.ps1"\nImport-Module -Name $PSScriptRoot\\..\\src\\Kit\\Kit.psm1\nImport-Module "$PSScriptRoot/../src/Twin"\n',
    'tests/c.ps1': '<#\n. $PSScriptRoot/../src/Off.ps1\n#>\n. $path\nImport-Module Off\n',
    'tests/d.ps1': '. $PSScriptRoot/../src/Off.ps1\n',
  }));
  assert.match(summary, /- src\/Log\.ps1 \(in=2\) \[Write-Line\]/);
  assert.match(summary, /- src\/Kit\/Kit\.psm1 \(in=2\)/);
  assert.doesNotMatch(summary, /Off|Twin\.psm1/);
});

test('buildHubTopologySummary resolves SCSS partials and skips ambiguous ones', (t) => {
  const summary = buildHubTopologySummary(repo(t, {
    'scss/_tokens.scss': '@mixin tokens {}\n',
    'scss/forms/_index.scss': '',
    'scss/twin.scss': '',
    'scss/_twin.scss': '',
    'scss/a.scss': '@use "tokens" as *;\n@forward "forms";\n@use "twin";\n@use "sass:math";\n',
    'scss/b.scss': '@import "tokens", "twin",\n  "forms";\n',
    'scss/_gone.scss': '',
    'scss/c.scss': '// @use "gone";\n/* @import "gone"; */\n@import "twin";\n',
    'scss/d.scss': '@use "gone";\n',
  }));
  assert.match(summary, /- scss\/_tokens\.scss \(in=2\) \[tokens\]/);
  assert.match(summary, /- scss\/forms\/_index\.scss \(in=2\)/);
  assert.doesNotMatch(summary, /twin|gone/);
});

test('buildHubTopologySummary skips relative imports that leave the checkout', (t) => {
  const summary = buildHubTopologySummary(repo(t, {
    'outside.sh': '',
    '_outside.scss': '',
    'bin/a.sh': 'source ../../outside.sh\n',
    'bin/b.sh': '. ../../outside.sh\n',
    'scss/a.scss': '@use "../../outside";\n',
    'scss/b.scss': '@forward "../../outside";\n',
  }));
  assert.doesNotMatch(summary, /outside\.(?:sh|scss)/);
});

test('buildHubTopologySummary leaves out the added languages when they are a few helper files', (t) => {
  const files = { 'src/store.mjs': '', 'tools/log.sh': '', 'tools/a.sh': '. ./log.sh\n', 'tools/b.sh': '. ./log.sh\n' };
  for (let i = 0; i < 28; i++) files[`src/f${10 + i}.mjs`] = i < 2 ? "import './store.mjs';\n" : '';
  const summary = buildHubTopologySummary(repo(t, files));
  assert.match(summary, /- src\/store\.mjs \(in=2\)/);
  assert.doesNotMatch(summary, /tools/);
});

test('buildHubTopologySummary passes unclosed shell heredocs in linear time', (t) => {
  const root = repo(t, {
    'lib.sh': 'load() { :; }\n',
    'a.sh': '. ./lib.sh\n' + 'cat <<A\n'.repeat(15_000),
    'b.sh': '. ./lib.sh\n' + 'cat <<A '.repeat(15_000),
    'c.sh': 'cat <<A\n. ./missing.sh\nA\n. ./lib.sh\n',
  });
  const started = performance.now();
  assert.match(buildHubTopologySummary(root), /lib\.sh \(in=3\)/);
  assert.ok(performance.now() - started < 1000);
});

test('buildHubTopologySummary keeps shell source edges after bit shifts and quoted heredocs', (t) => {
  const summary = buildHubTopologySummary(repo(t, {
    'lib.sh': 'load() { :; }\n',
    'off.sh': '',
    'a.sh': 'n=2\nmask=$((1 << n))\n. ./lib.sh\n',
    'b.sh': 'n=2\n(( mask = 1 << n )); . ./lib.sh\n',
    'c.sh': "cat <<'END-TEXT'\r\n. ./off.sh\r\nEND-TEXT\r\n. ./lib.sh\r\n",
  }));
  assert.match(summary, /lib\.sh \(in=3\)/);
  assert.doesNotMatch(summary, /off\.sh/);
});
