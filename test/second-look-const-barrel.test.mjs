import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { extractInterfaceCone } from '../src/harness/second-look.mjs';

describe('second-look imported-const and 2-hop aliased barrel cone', () => {
  it('includes untouched export const / Object.freeze contracts even when callers are present', () => {
    const dir = mkdtempSync(join(tmpdir(), 'modulator-second-look-const-'));
    try {
      mkdirSync(join(dir, 'src/config'), { recursive: true });
      mkdirSync(join(dir, 'src/billing'), { recursive: true });

      writeFileSync(
        join(dir, 'src/config/rate-constants.mjs'),
        `export const MICRO_BASIS_DENOMINATOR = 1_000_000;
export const TIER_CAPS = Object.freeze({
  starter: 100,
  platinum: 10_000,
});
`,
      );
      writeFileSync(
        join(dir, 'src/billing/fee.mjs'),
        `import { MICRO_BASIS_DENOMINATOR, TIER_CAPS } from '../config/rate-constants.mjs';
export function computeFee(amount, rateMicros, tier) {
  return Math.min(TIER_CAPS[tier] ?? 0, (amount * rateMicros) / MICRO_BASIS_DENOMINATOR);
}
`,
      );

      const diff = `diff --git a/src/billing/fee.mjs b/src/billing/fee.mjs
--- a/src/billing/fee.mjs
+++ b/src/billing/fee.mjs
@@ -1,4 +1,4 @@
-export function computeFee(amount) { return amount; }
+export function computeFee(amount, rateMicros, tier) { return amount; }
`;
      const cone = extractInterfaceCone(dir, diff, { maxLines: 55 });
      assert.match(cone, /\/\/ Untouched imported dependency: src\/config\/rate-constants\.mjs/);
      assert.match(cone, /MICRO_BASIS_DENOMINATOR = 1_000_000/);
      assert.match(cone, /TIER_CAPS = Object\.freeze/);
      assert.match(cone, /platinum: 10_000/);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('surfaces 2-hop aliased barrel callers ahead of pass-through barrel re-exports', () => {
    const dir = mkdtempSync(join(tmpdir(), 'modulator-second-look-barrel-'));
    try {
      mkdirSync(join(dir, 'src/tax'), { recursive: true });
      mkdirSync(join(dir, 'src/domain'), { recursive: true });
      mkdirSync(join(dir, 'src/routes'), { recursive: true });

      writeFileSync(
        join(dir, 'src/tax/invoice-tax.mjs'),
        `export function calculateInvoiceTotals(items, region) {
  return { subtotal: items.length, region };
}
`,
      );
      writeFileSync(
        join(dir, 'src/domain/index.mjs'),
        `export { calculateInvoiceTotals as buildCheckoutTaxSummary } from '../tax/invoice-tax.mjs';\n`,
      );
      writeFileSync(
        join(dir, 'src/routes/checkout.mjs'),
        `import { buildCheckoutTaxSummary } from '../domain/index.mjs';
export function checkoutRoute(req) {
  const summary = buildCheckoutTaxSummary(req.items);
  return summary.subtotal;
}
`,
      );

      const diff = `diff --git a/src/tax/invoice-tax.mjs b/src/tax/invoice-tax.mjs
--- a/src/tax/invoice-tax.mjs
+++ b/src/tax/invoice-tax.mjs
@@ -1,3 +1,3 @@
-export function calculateInvoiceTotals(items) {
+export function calculateInvoiceTotals(items, region) {
`;
      const cone = extractInterfaceCone(dir, diff, { maxLines: 55 });
      assert.match(cone, /src\/routes\/checkout\.mjs/);
      assert.match(cone, /buildCheckoutTaxSummary\(req\.items\)/);
      const routeIdx = cone.indexOf('src/routes/checkout.mjs');
      const barrelIdx = cone.indexOf('// Untouched workspace caller/consumer: src/domain/index.mjs');
      assert.ok(routeIdx >= 0 && (barrelIdx < 0 || routeIdx < barrelIdx), 'real 2-hop caller should appear before pass-through barrel');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

// Writes `files` and returns the cone for a change that adds each listed file from line `first` on.
function coneFor(files, changed) {
  const dir = mkdtempSync(join(tmpdir(), 'modulator-second-look-deps-'));
  try {
    for (const [path, text] of Object.entries(files)) {
      mkdirSync(join(dir, path, '..'), { recursive: true });
      writeFileSync(join(dir, path), text);
    }
    const diff = Object.entries(changed).map(([path, first]) => {
      const added = files[path].trimEnd().split('\n').slice(first - 1);
      return `diff --git a/${path} b/${path}\n--- a/${path}\n+++ b/${path}\n@@ -${first},0 +${first},${added.length} @@\n${added.map((line) => `+${line}`).join('\n')}\n`;
    }).join('');
    return extractInterfaceCone(dir, diff);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

describe('second-look Python and Go dependency cone', () => {
  it('keeps Python dependency lookup for a changed uppercase extension', () => {
    const cone = coneFor({
      'helper.py': 'def work():\n    return 1\n',
      'Use.PY': 'from helper import work\nwork()\n',
    }, { 'Use.PY': 2 });
    assert.match(cone, /def work\(\):/);
  });

  it('shows the Python definitions that added lines use', () => {
    const cone = coneFor({
      'pkg/__init__.py': 'from .impl import Widget\n',
      'pkg/impl.py': 'class Widget:\n    __slots__ = ()\n    size: int = 0\n',
      'pkg/limits.py': 'MAX_ROWS = 500\nOUTSIDE = 1\nQUOTED = 2\nSHADOWED = 3\n\ndef clamp(value,\n          low=0):\n    return value\n',
      'pkg/helper.py': 'def helper():\n    return 1\n',
      'pkg/job.py': [
        'from pkg import Widget as W',
        'from . import limits as lim',
        'from .helper import helper',
        'from .limits import OUTSIDE, QUOTED, SHADOWED',
        'before = OUTSIDE',
        'def run(SHADOWED):',
        '    """QUOTED"""  # QUOTED',
        '    return W(), lim.MAX_ROWS, lim.clamp(1), lim.clamp(2), helper(), SHADOWED',
        '',
      ].join('\n'),
    }, { 'pkg/job.py': 6, 'pkg/helper.py': 1 });
    assert.equal(cone, [
      '// Untouched imported dependency: pkg/impl.py',
      '  L1: class Widget:',
      '  L3: size: int = 0',
      '// Untouched imported dependency: pkg/limits.py',
      '  L6: def clamp(value,',
      '  L7: low=0):',
      '  L1: MAX_ROWS = 500',
    ].join('\n'));
  });

  it('resolves Python imports in the scope that uses them', () => {
    const cone = coneFor({
      'app.py': [
        'from production import validate',
        'def run():',
        '    return validate("data")',
        'def sample():',
        '    from fixtures import validate',
        '    return validate()',
        'def unrelated():',
        '    from other import validate',
        '',
      ].join('\n'),
      'production.py': 'def validate(data: str) -> bool:\n    return bool(data)\n',
      'fixtures.py': 'def validate() -> None:\n    pass\n',
      'other.py': 'def validate(required, extra):\n    pass\n',
    }, { 'app.py': 3 });
    assert.match(cone, /def validate\(data: str\) -> bool/);
    assert.match(cone, /def validate\(\) -> None/);
    assert.doesNotMatch(cone, /other\.py/);
    const externalCone = coneFor({
      'app.py': 'from production import validate\ndef external():\n    from installed_package import validate\n    return validate()\n',
      'production.py': 'def validate(data):\n    return bool(data)\n',
    }, { 'app.py': 4 });
    assert.equal(externalCone, '');
  });

  it('omits a Python import that a reassignment or another import can replace', () => {
    const dependency = { 'rules.py': 'def validate(data):\n    return bool(data)\n', 'other.py': 'def validate(a, b):\n    pass\n' };
    const coneOf = (source) => {
      const lines = source.split('\n');
      return coneFor({ 'app.py': `${source}\n`, ...dependency }, { 'app.py': lines.length });
    };
    const local = (...body) => ['def run(override):', '    from rules import validate', ...body.map((l) => `    ${l}`), '    return validate(1)'].join('\n');
    assert.match(coneOf(local('other = 1')), /def validate\(data\)/);
    assert.match(coneOf(local('call(', '    validate=1,', ')')), /def validate\(data\)/);
    for (const rebind of [
      ['validate = override or validate'],
      ['if override: validate = override'],
      ['first = validate = override'],
      ['(validate, other) = override'],
      ['def validate(x, y):', '    pass'],
      ['if override:', '    from other import validate'],
    ]) assert.equal(coneOf(local(...rebind)), '', rebind[0]);
    assert.equal(coneOf('from rules import validate\nvalidate = wrap(validate)\ndef run():\n    return validate(1)'), '');
  });

  it('omits ambiguous Go declarations while keeping unique package members', () => {
    const cone = coneFor({
      'go.mod': 'module example.com/app\n',
      'cmd/main_linux.go': 'package main\nimport "example.com/app/store"\nfunc run() { store.Open("data"); store.Close() }\n',
      'store/open_darwin.go': 'package store\nfunc Open() {}\n',
      'store/open_linux.go': 'package store\nfunc Open(path string) {}\n',
      'store/close.go': 'package store\nfunc Close() {}\n',
    }, { 'cmd/main_linux.go': 3 });
    assert.equal(cone, '// Untouched imported dependency: store/close.go\n  L2: func Close() {}');
  });

  it('shows the Go definitions that added lines use', () => {
    const cone = coneFor({
      'go.mod': 'module example.com/app\n',
      'internal/conf/kinds.go': 'package settings\n\ntype Kind int\n\nconst (\n\tKindA Kind = iota\n\tKindB\n)\n\nvar (\n\tOutside = 1\n\tDefault = KindA\n)\n',
      'internal/conf/open.go': 'package settings\n\n// Open reads.\nfunc Open(path string,\n\tkind Kind) error {\n\treturn nil\n}\n',
      'internal/store/row.go': 'package store\n\ntype Row struct {\n\tID     int\n\tsecret string\n\tName   string\n}\n',
      'internal/store/save.go': 'package store\n\nfunc Save() {}\n',
      'cmd/main.go': [
        'package main',
        'import (',
        '\t"example.com/app/internal/conf"',
        '\tdb "example.com/app/internal/store"',
        ')',
        'var before = settings.Outside',
        'func run(r db.Row) {',
        '\tdb.Save()',
        '\t_ = settings.Open("settings.Outside", settings.KindB) // settings.Outside',
        '\t_ = settings.Default',
        '}',
        'func local(settings fake) { _ = settings.Outside }',
        '',
      ].join('\n'),
    }, { 'cmd/main.go': 7, 'internal/store/save.go': 1 });
    assert.equal(cone, [
      '// Untouched imported dependency: internal/conf/kinds.go',
      '  L7: KindB',
      '  L12: Default = KindA',
      '// Untouched imported dependency: internal/conf/open.go',
      '  L4: func Open(path string,',
      '  L5: kind Kind) error {',
      '// Untouched imported dependency: internal/store/row.go',
      '  L3: type Row struct {',
      '  L4: ID     int',
      '  L6: Name   string',
    ].join('\n'));
  });
});

const java = (pkg, ...lines) => [`package ${pkg};`, ...lines, ''].join('\n');

describe('second-look Java, Kotlin, Rust and C# dependency cone', () => {
  it('shows the Java members that added lines reach through a type, with or without an import', () => {
    const cone = coneFor({
      'src/a/b/Foo.java': java('a.b', 'public class Foo {', '  private int n;', '  public Foo(int n) {', '  }',
        '  public static Foo of(String name) {', '    return null;', '  }', '  public int count() {', '    return n;', '  }',
        '  private void hidden() {', '  }', '}'),
      'src/a/Point.java': java('a', 'public record Point(int x, int y) {}'),
      'src/a/List.java': java('a', 'public class List {}'),
      'src/a/Use.java': java('a', 'import a.b.Foo;', 'import java.util.List;', 'class Use {',
        '  void run(Foo other, List rows) {', '    Foo made = new Foo(1);', '    other.count();', '    other.hidden();',
        '    Foo.of("y");', '    Point point = null;', '  }', '}'),
    }, { 'src/a/Use.java': 6 });
    assert.equal(cone, [
      '// Untouched imported dependency: src/a/b/Foo.java',
      '  L2: public class Foo {',
      '  L4: public Foo(int n) {',
      '  L6: public static Foo of(String name) {',
      '  L9: public int count() {',
      '// Untouched imported dependency: src/a/Point.java',
      '  L2: public record Point(int x, int y) {}',
    ].join('\n'));
  });

  it('omits a Java name that two imports, the changed file or a changed target could define', () => {
    const files = {
      'a/x/One.java': java('a.x', 'public class One {', '  public static int size() {', '    return 1;', '  }', '}'),
      'a/y/Two.java': java('a.y', 'public class Two {', '  public static int size() {', '    return 2;', '  }', '}'),
      'a/Row.java': java('a', 'public record Row(int id) {}'),
      'a/Use.java': java('a', 'import static a.x.One.size;', 'import static a.y.Two.size;', 'class Use {',
        '  record Row() {}', '  void run() {', '    size();', '    new Row();', '  }', '}'),
    };
    assert.equal(coneFor(files, { 'a/Use.java': 7 }), '');
    const changedTarget = { 'a/Row.java': files['a/Row.java'], 'a/Use.java': java('a', 'class Use {', '  Row row;', '}') };
    assert.equal(coneFor(changedTarget, { 'a/Use.java': 3, 'a/Row.java': 2 }), '');
    assert.equal(coneFor({
      'Cargo.toml': '[package]\nname = "demo"\n',
      'src/size.rs': 'pub fn size() -> u8 {\n    1\n}\n',
      'src/lib.rs': 'mod size;\nuse size::size;\nfn f(size: u8) -> u8 {\n    size + 1\n}\n',
    }, { 'src/lib.rs': 3 }), '');
  });

  it('omits imported constructors and methods when a same-file Java type shadows the import', () => {
    const cone = coneFor({
      'x/Row.java': java('x', 'public class Row {', '  public Row() {}', '  public static int size() { return 10; }', '}'),
      'a/Use.java': java('a', 'import x.Row;', 'class Use {', '  static class Row {',
        '    static int size() { return 2; }', '  }', '  int run() {', '    new Row();', '    return Row.size();', '  }', '}'),
    }, { 'a/Use.java': 8 });
    assert.equal(cone, '');
  });

  it('shows the Kotlin constructors and companion members that added lines use', () => {
    const cone = coneFor({
      'x/Entity.kt': 'package x\n\nclass Entity(val name: String) {\n    companion object {\n        fun from(value: Int): Entity = Entity("$value")\n    }\n}\n',
      'x/Finding.kt': 'package x\n\ndata class Finding(\n    val entity: Entity,\n)\n',
      'y/Rule.kt': 'package y\n\nimport x.Entity\nimport x.Finding\n\nfun visit() = Finding(Entity.from(1))\n',
    }, { 'y/Rule.kt': 6 });
    assert.equal(cone, [
      '// Untouched imported dependency: x/Entity.kt',
      '  L3: class Entity(val name: String) {',
      '  L5: fun from(value: Int): Entity = Entity("$value")',
      '// Untouched imported dependency: x/Finding.kt',
      '  L3: data class Finding(',
      '  L4: val entity: Entity,',
    ].join('\n'));
  });

  it('resolves each grouped Rust import by its own path and original name', () => {
    const cone = coneFor({
      'Cargo.toml': '[package]\nname = "demo"\n',
      'src/worker.rs': 'pub struct Error;\npub fn run() {}\npub fn read() {}\npub fn load() {}\n',
      'src/lib.rs': [
        'mod worker;', 'use {std::fmt::Error, crate::worker::{run, read as load}};',
        'fn do_work() -> Result<(), Error> {', '    run();', '    load();', '    Ok(())', '}', '',
      ].join('\n'),
    }, { 'src/lib.rs': 3 });
    assert.equal(cone, [
      '// Untouched imported dependency: src/worker.rs',
      '  L2: pub fn run() {}',
      '  L3: pub fn read() {}',
    ].join('\n'));
  });

  it('shows the Rust items that added lines reach through modules, types and a re-export', () => {
    const cone = coneFor({
      'Cargo.toml': '[package]\nname = "demo"\n',
      'src/matcher.rs': 'pub struct Match {\n    pub end: usize,\n}\n\nimpl Match {\n    pub fn len(&self) -> usize {\n        self.end\n    }\n    fn check(&self) {}\n}\n',
      'src/kind.rs': 'pub struct Kind;\npub fn kind_of(x: u8) -> u8 {\n    x\n}\n',
      'src/error.rs': 'pub struct Error;\n',
      'src/inner/mod.rs': 'mod limit;\npub use limit::Limit;\n',
      'src/inner/limit.rs': 'pub struct Limit;\n',
      'src/lib.rs': [
        'mod error;', 'mod inner;', 'mod kind;', 'mod matcher;', '',
        'use std::fmt::Error;', 'use crate::{inner::Limit, matcher::Match};', 'use crate::kind::{self, Kind};',
        'pub fn run(m: &Match, limit: Limit) -> Result<usize, Error> {',
        '    m.check();', '    Ok(m.len() + kind::kind_of(1) as usize)', '}', '',
      ].join('\n'),
    }, { 'src/lib.rs': 9 });
    assert.equal(cone, [
      '// Untouched imported dependency: src/inner/limit.rs',
      '  L1: pub struct Limit;',
      '// Untouched imported dependency: src/kind.rs',
      '  L2: pub fn kind_of(x: u8) -> u8 {',
      '// Untouched imported dependency: src/matcher.rs',
      '  L1: pub struct Match {',
      '  L2: pub end: usize,',
      '  L6: pub fn len(&self) -> usize {',
    ].join('\n'));
  });

  it('ignores commented-out C# namespace directives in both callers and dependencies', () => {
    const cone = coneFor({
      'Real/Parser.cs': ['namespace App.Real;', 'public class Parser {',
        '  public static int Read() => 1;', '}', ''].join('\n'),
      'Wrong/Parser.cs': ['namespace App.Wrong;', 'public class Parser {',
        '  public static int Read() => 2;', '}', ''].join('\n'),
      'Real/Writer.cs': ['/*', 'namespace App.Hidden;', '*/', 'namespace App.Real;',
        'public class Writer {', '  public static void Write() { }', '}', ''].join('\n'),
      'Api/Use.cs': ['using App.Real;', '/*', 'using App.Wrong;', '*/', 'namespace App.Api;',
        'class Use {', '  void Run() {', '    Writer.Write(); Parser.Read();', '  }', '}', ''].join('\n'),
    }, { 'Api/Use.cs': 8 });
    assert.equal(cone, [
      '// Untouched imported dependency: Real/Parser.cs',
      '  L2: public class Parser {',
      '  L3: public static int Read() => 1;',
      '// Untouched imported dependency: Real/Writer.cs',
      '  L5: public class Writer {',
      '  L6: public static void Write() { }',
    ].join('\n'));
  });

  it('shows the C# types of visible namespaces, from files that bear their names', () => {
    const cs = (space, ...lines) => [`namespace ${space};`, ...lines, ''].join('\n');
    const cone = coneFor({
      'Model/Video.cs': cs('App.Model', 'public partial class Video', '{', '    public Video(int n) { }', '    void Hidden() { }',
        '    public bool Same(object other) => true;', '}'),
      'Model/Video.Extra.cs': cs('App.Model', 'public partial class Video', '{', '    public void Extra() { }', '}'),
      'Model/Dto.cs': cs('App.Model', 'public class Dto', '{', '    public int Id { get; set; }', '    private int count;', '}'),
      'Other/Secret.cs': cs('App.Other', 'public class Secret { }'),
      'Model/Local.cs': cs('App.Model', 'public class Local { }'),
      'Tests/Model/Fake.cs': cs('App.Model', 'public class Fake { }'),
      'Api/Use.cs': ['using App.Model;', 'namespace App.Api;', 'class Local { }', 'class Use {', '  void F(Dto? dto, Video v) {',
        '    var made = new Video(1);', '    v?.Extra();', '    v.Hidden();', '    var id = dto.Id;',
        '    Secret.Go(); Local.Go(); Fake.Go(); v.Same(null);', '  }', '}', ''].join('\n'),
    }, { 'Api/Use.cs': 5 });
    assert.equal(cone, [
      '// Untouched imported dependency: Model/Dto.cs',
      '  L2: public class Dto',
      '  L4: public int Id { get; set; }',
      '// Untouched imported dependency: Model/Video.cs',
      '  L4: public Video(int n) { }',
      '  L6: public bool Same(object other) => true;',
      '// Untouched imported dependency: Model/Video.Extra.cs',
      '  L4: public void Extra() { }',
    ].join('\n'));
  });
});
