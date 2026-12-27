import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { buildFisheyeOutlineNote, computeFisheyeReadSnap, indexTopLevelDecls } from '../src/adapters/pi/fisheye-read.mjs';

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

// Each sample holds constructs that break line-by-line brace counting.
const DECL_CASES = [
  {
    file: 'a.rs',
    source: String.raw`#[derive(Debug)]
pub struct Name<'a> {
    value: &'a str,
}
pub struct Id(u64);
trait Shape {
    fn area(&self) -> f64;
}
impl<'a> Name<'a> {
    pub fn label(&self) -> &'static str {
        let open = '{';
        let raw = r#"say "{" twice"#;
        /* outer /* inner */ { */
        "name"
    }

    fn lines(&self) -> usize {
        let text = "{
{";
        text.len()
    }
}
macro_rules! braces {
    () => {
        fn hidden() {}
    };
}`,
    expected: [['Name', 2, 4], ['Id', 5, 5], ['Shape', 6, 8], ['label', 10, 15], ['lines', 17, 21], ['braces', 23, 27]],
  },
  {
    file: 'a.go',
    source: [
      'package a',
      'type (',
      '\tPair struct {',
      '\t\tleft, right int',
      '\t}',
      '\tShape interface {',
      '\t\tArea() float64',
      '\t}',
      ')',
      'func external(x int) int',
      'func (p *Pair) Text() string {',
      '\treturn `{',
      '{`',
      '}',
      'func Empty() interface{} {',
      "\treturn '}'",
      '}',
    ].join('\n'),
    expected: [['Pair', 3, 5], ['Shape', 6, 8], ['Text', 11, 14], ['Empty', 15, 17]],
  },
  {
    file: 'a.c',
    source: String.raw`#define OPEN {
#define BLOCK(x) \
  do { x
struct point {
  int x;
};
static int add(int a, int b);
static int
add(int a, int b)
{
  char c = '{';
  return add(a, b) + c;
}
int pick(int x) {
#ifdef FAST
  if (x > 1) {
#else
  if (x > 2) {
#endif
    x++;
  }
  return x;
}
#if 0
void dead(void) {
#endif
G_DEFINE_TYPE(Thing, thing)
static void
#ifdef OLD
on_data(int a)
#else
on_data(int a, int b)
#endif
{
}`,
    expected: [['point', 4, 6], ['add', 8, 13], ['pick', 14, 23], ['on_data', 28, 35]],
  },
  {
    file: 'a.cpp',
    source: String.raw`namespace geo {
class Grid : public Base<int> {
 public:
  Grid() : size_{1'000}, name_("{") {}
  bool operator==(const Grid& other) const {
    auto pattern = R"x(say " { )x";
    return size_ > 1'0;
  }

 private:
  int size_;
};

template <>
inline void reset<Grid>(Grid& grid) noexcept {
}
}  // namespace geo

int main(int argc, char** argv)
try
{
}
catch (...)
{
}`,
    expected: [['Grid', 4, 4], ['operator==', 5, 8], ['reset', 14, 16], ['main', 19, 25]],
  },
  {
    file: 'A.java',
    source: [
      'package a;',
      '@SuppressWarnings({"unchecked"})',
      'public class A {',
      '  private int[] sizes = {1, 2};',
      '',
      '  /** Makes one. */',
      '  @Deprecated',
      '  public A() {',
      "    char c = '{';",
      '  }',
      '',
      '  <T> T operator(T value) throws Exception {',
      '    String text = """',
      '        { "open',
      '        """;',
      '    return value;',
      '  }',
      '',
      '  interface Visitor {',
      '    void visit(A a);',
      '  }',
      '',
      '  enum Side {',
      '    LEFT(1) {',
      '      int sign() { return -1; }',
      '    },',
      '    RIGHT(2);',
      '  }',
      '',
      '  record Range(int low, int high) {',
      '    Range {',
      '    }',
      '  }',
      '}',
    ].join('\n'),
    expected: [['A', 8, 10], ['operator', 12, 17], ['Visitor', 19, 21], ['Side', 23, 28], ['Range', 31, 32]],
  },
  {
    file: 'a.ts',
    source: [
      'export function scan(text: string): { at: number } {',
      '  if (text) /[}]/.test(text)',
      '  {',
      '  }',
      '  /}/.test(text)',
      '  const half = text! / 2 // }',
      '  /* } */',
      "  const mark = `${half ? `{${'}'}` : { close: '`' }.close} }`",
      '  return { at: mark.toString().length }',
      '}',
      'export function pick(a: string): string',
      'export function pick(a: any): { a: any } {',
      '  return { a }',
      '}',
      'let seen: Set<string>',
      'export const load = async (id: string) => {',
      '  return id',
      '}',
      'export type Mode =',
      "  | 'a'",
      "  | 'b'",
      'export const kind = mode',
      '  instanceof Map',
      '  ? 1 : 2',
      'export interface Box<T = string>',
      '  extends Base<{ value: T }> {',
      '}',
      'export declare const make: <T extends object = {}>(',
      '  x: T,',
      ') => T',
      'export let boot = function () {',
      '  return 1',
      '}()',
      'export const table = [1,',
      '] as const',
      'export enum Side {',
      '  Left,',
      '}',
      'namespace Geo.Flat {',
      '  export const zero = 0',
      '}',
      "@Injectable({ scope: '}' }) export abstract class Store<T extends { id: T }> implements Iterable<{ id: T }> {",
      '}',
      'class Long {',
      ...Array.from({ length: 60 }, (_, i) => `  field${i}: string`),
      '  get size(): number {',
      '    return 1',
      '  }',
      '  static make = (): Long => new Long()',
      '  @Log()',
      '  run() {}',
      '}',
      'function* walk(): Generator<{ n: number }> {',
      '}',
      'export default defineConfig({',
      '  strict: true,',
      '})',
    ].join('\n'),
    expected: [
      ['scan', 1, 10], ['pick', 12, 14], ['load', 16, 18], ['Mode', 19, 21], ['kind', 22, 24], ['Box', 25, 27],
      ['Side', 36, 38], ['Geo.Flat', 39, 41], ['Store', 42, 43], ['size', 105, 107], ['make', 108, 108], ['run', 110, 110],
      ['walk', 112, 113], ['default', 114, 116],
    ],
  },
  {
    file: 'a.tsx',
    source: [
      'export const id = <T,>(value: T) => value',
      'type Get = <T>(value: T) => T',
      'export function Panel({ items }: { items: string[] }) {',
      '  return (',
      '    <>',
      "      <Select<string> title='}' onPick={(x) => { pick(x) }} {...rest}>can't {'}'} </Select>",
      '      <ui.p data-a="{">',
      "        Can't stop // {items.length} {`}`}",
      '      </ui.p>',
      '    </>',
      '  )',
      '}',
      'export const Row = React.memo<Props>(({ n }) => {',
      "  return <li>{n > 1 && <b>isn't {'{'}</b>}</li>",
      '})',
      'export default function () {',
      '  return <div />',
      '}',
      'const cached = React.cache((id: string) => id)',
    ].join('\n'),
    expected: [['id', 1, 1], ['Panel', 3, 12], ['Row', 13, 15], ['default', 16, 18], ['cached', 19, 19]],
  },
  {
    file: 'A.cs',
    source: String.raw`namespace Demo;

#region Paths /*.cs
public record Point(int X) { public int Twice() => X * 2; }
public class Store<T> where T : class, new()
{
    public int Size { get { return 1; } set { } } = 2;
    public string Name => $"{names["}"]}";

    [Obsolete("}")]
    public Store(int size) : base(new { A = 1 }) { }

    public static bool operator ==(Store<T> a, Store<T> b) => ReferenceEquals(a, b);
    public static explicit operator int?(Store<T> a) => null;
    public static (int, string) Pair<TKey>(TKey key)
        where TKey : class
    {
        var verbatim = @"
{ ""{ \";
        var both = $@"{verbatim["}"]} {{ \";
        var holes = $"{(key is null ? "}" : "{")} {Size:\"0\"} {{";
        var raw = $$"""
            { "open {{Size}}
            """;
        char quote = '"';
        void Local() { }
        return (1, quote + "{");
    }

    public object Switch(int x) => x switch
    {
        1 => new() { Name = "}" },
        _ => null,
    };
#if DEBUG
    abstract void Gone();
#endif
}
#endregion`,
    expected: [
      ['Twice', 4, 4], ['Store', 11, 11], ['operator ==', 13, 13], ['int', 14, 14], ['Pair', 15, 28], ['Switch', 30, 34],
    ],
  },
  {
    file: 'a.kt',
    source: [
      '@file:Suppress("x")',
      'class Store<',
      '    T : Any',
      '> actual constructor(val seed: Int = 1) : Base({ "}" }) {',
      '    /* outer /* inner */ { */',
      '    val size: Int',
      '        get() { return 1 }',
      '    init { check(seed > 0) }',
      '    constructor() : this(0)',
      '    constructor(a: String) : this(a.length) {',
      '    }',
      '',
      '    @Test',
      "    fun `doesn't // {`() {",
      '        val text = "${seed.let { "}" }} \\" {"',
      '        val raw = """',
      "            ${'$'} { ${listOf(\"}\").map { it }} \"\"\"\"",
      "        val c = '{'",
      '    }',
      '    fun <E> List<E>.second() =',
      '        drop(1)',
      '            .firstOrNull { it != null }',
      '    fun pick(x: Int) = if (x > 0) x',
      '        else -x',
      '    fun both() = x eq 1 and',
      '        y',
      '    fun multi() = $$"""',
      '        ${ "',
      '    """ + value',
      '    override fun key(): Int = seed',
      '    fun unsure() = run',
      '    { 1 }',
      '    companion object {',
      '        fun make() = object : Store<Int>() {',
      '            override fun close() {}',
      '        }',
      '    }',
      '    fun annotated() =',
      '        @Suppress("x")',
      '        build {',
      '        }',
      '    val listener = object : Listener {',
      '        override fun on() {}',
      '    }',
      '}',
      'class Odd',
      '<T> constructor(x: T) : Base() {',
      '}',
      'interface Shape {',
      '    fun area(): Int',
      '    fun name() = "shape"',
      '}',
    ].join('\n'),
    expected: [
      ['constructor', 10, 11], ["doesn't // {", 14, 19], ['second', 20, 22], ['pick', 23, 24], ['both', 25, 26],
      ['multi', 27, 29], ['key', 30, 30], ['make', 34, 36], ['annotated', 38, 41], ['name', 51, 51],
    ],
  },
  {
    file: 'a.php',
    source: [
      '<p>{</p> <?= "}" ?>',
      '<?php',
      'namespace App;',
      '// ?>',
      '<p>{</p>',
      '<?php # ?> } <?php',
      "if (! function_exists('helper')) {",
      '    function helper($x) {',
      "        $a = \"{$x['a']} {$x[\"}\"]} {\";",
      '        $b = <<<EOT',
      '        } EOTX',
      '        EOT;',
      "        $c = [<<<'RAW'",
      '{',
      '  RAW, "multi',
      '}"];',
      '    }',
      '}',
      "#[Attr(['}'])]",
      'final class Store extends Base {',
      '    use Loads { load as protected traitLoad; }',
      '    #[Other]',
      '    public static function &make(#[P] $a = []): ?array {',
      '        $f = function () use ($a) { return new class { function no() {} }; };',
      '    }',
      "    abstract protected function gone(): void; # '",
      '}',
      'interface Shape { public function area(); }',
      'trait Loads {',
      "    public function load() { return '{'; }",
      '}',
      "enum Side: string { case Left = '}'; public function flip() {} }",
      'return new class extends Migration {',
      '    public function up(): void {',
      '    }',
      '};',
      '?>',
      '<div>}</div>',
    ].join('\n'),
    expected: [['helper', 8, 17], ['make', 23, 25], ['Shape', 28, 28], ['load', 30, 30], ['flip', 32, 32], ['up', 34, 35]],
  },
  {
    file: 'a.lua',
    source: String.raw`local M = {}
--[==[ function hidden()
end ]==]
function M.a:b(x)
  local s = [[ end ]] .. "end \" end" -- end
  if x then for i = 1, 2 do end elseif x then x() end
  while x do repeat until x end
end
local function c()
  local function inner() end
  return function() end
end
M.d = function() return '}' end
local e = function()
end
return {
  f = function()
  end,
}`,
    expected: [['M.a:b', 4, 8], ['c', 9, 12], ['M.d', 13, 13], ['e', 14, 15], ['f', 17, 18]],
  },
  {
    file: 'a.sh',
    source: [
      '#!/bin/sh',
      'a() {',
      '  echo "a }',
      "  $(echo \")\") \\\" }\" '}' {x,y} {} }",
      '  : $# ${x#\\}} ${y:-"}"} $((1 << 2)) <<< "}" # }',
      "  # don't count this {",
      "  echo ${x#*;} 'one",
      "} two'",
      "  cat <<EOF <<-'END'",
      '}',
      'EOF',
      '\t}',
      '\tEND',
      '}',
      'function b {',
      '  case $1 in',
      '    a) echo ;;',
      '    (b|c) x=$(case y in y) echo ;; esac) ;;',
      '    *) { echo; } ;;',
      '  esac',
      '}',
      'c () (',
      '  e() { :; }',
      '  (( i++ ))',
      ')',
      'if true; then',
      '  d() { echo `date`; }',
      'fi',
    ].join('\n'),
    expected: [['a', 2, 14], ['b', 15, 21], ['c', 22, 25], ['d', 27, 27]],
  },
  {
    file: 'a.ps1',
    source: [
      '<# function hidden {',
      '} #>',
      'function Get-A {',
      '  param($x = @{ a = 1 })',
      '  $s = "a $(if ($x) { "}" }) `" }" # }',
      '  $h = @"',
      '"} }',
      '"@',
      "  $i = @'",
      "  '@ }",
      "'@",
      '}',
      "FILTER b($x) { '}''}' }",
      'class C : B {',
      "  [string] $Name = '}'",
      '  C([int]$a) : base($a) {',
      '  }',
      '  static [string]',
      '  Get() { return `} }',
      '}',
    ].join('\n'),
    expected: [['Get-A', 3, 12], ['b', 13, 13], ['C', 16, 17], ['Get', 18, 19]],
  },
  {
    file: 'a.sql',
    source: String.raw`\set x ';'
/* a /* nested; */ CREATE TABLE no (); */
CREATE TABLE IF NOT EXISTS public."T;" (
  a text DEFAULT ';', -- );
  b text DEFAULT E'\';'
);
create or replace function f() returns int as $body$
  select $$;$$;
$body$ language sql;
CREATE VIEW short AS
  SELECT 1;
CREATE FUNCTION g() RETURNS int
BEGIN ATOMIC
  SELECT CASE WHEN true THEN 1 END;
END;
SELECT 1 \gset
CREATE TRIGGER tr AFTER INSERT ON t
  FOR EACH ROW
  EXECUTE FUNCTION f();`,
    expected: [['public."T;"', 3, 6], ['f', 7, 9], ['g', 12, 15], ['tr', 17, 19]],
  },
  {
    file: 'a.scss',
    source: [
      '// {',
      '@use "a";',
      '/* } */',
      '.a-#{$x},',
      'a::before {',
      '  background: url(//x.png);',
      '  content: "#{map-get($m, "}")}}"; // }',
      '}',
      '@mixin m($a: (k: 1)) {',
      '}',
      '@media screen {',
      '  .b { c: d; }',
      ...Array(60).fill(''),
      '  .e {',
      '  }',
      '}',
    ].join('\n'),
    expected: [['.a-#{$x}, a::before', 4, 8], ['@mixin m($a: (k: 1))', 9, 10], ['.b', 12, 12], ['.e', 73, 74]],
  },
  {
    file: 'a.html',
    source: [
      '<!doctype html>',
      '<!-- <section> -->',
      '<main>',
      '  <NAV data-x="</nav>">',
      '    <a>x</a>',
      '  </NAV>',
      '  <script>',
      '    const s = "</main><section>";',
      '  </script >',
      '  <section id="a">',
      '    <table>',
      '    </table>',
      '  </section>',
      '  <form></form>',
      ...Array(60).fill(''),
      '</main>',
    ].join('\n'),
    expected: [['nav', 4, 6], ['script', 7, 9], ['section', 10, 13]],
  },
];

for (const { file, source, expected } of DECL_CASES) {
  test(`indexTopLevelDecls finds exact block ends in ${file}`, () => {
    const decls = indexTopLevelDecls(file, source.split('\n'));
    assert.deepEqual(decls.map((d) => [d.name, d.startLine, d.endLine]), expected);
  });
}

test('indexTopLevelDecls keeps Kotlin operands after operators at the end of a line', () => {
  const lines = [
    'fun enough(n: Int) = n >=',
    '    10',
    'fun caption(x: Any) = x as?',
    '    String',
    'fun indexes(n: Int) = 1..',
    '    n',
    'fun next() = 1',
  ];
  const decls = indexTopLevelDecls('sample.kt', lines);
  assert.deepEqual(decls.map((d) => [d.name, d.startLine, d.endLine]), [
    ['enough', 1, 2],
    ['caption', 3, 4],
    ['indexes', 5, 6],
    ['next', 7, 7],
  ]);
});

test('indexTopLevelDecls gives no entries when a block is unterminated or over-closed', () => {
  assert.deepEqual(indexTopLevelDecls('a.rs', ['fn closed() {}', 'fn open() {', '    let x = 1;']), []);
  assert.deepEqual(indexTopLevelDecls('a.go', ['func f() {', '}', '}']), []);
});

test('indexTopLevelDecls gives no entries for a decorator without a declaration', () => {
  const complete = 'function first() {}';
  for (const decorator of ['@', '@sealed', '@tools.sealed()']) {
    assert.deepEqual(indexTopLevelDecls('a.ts', [complete, decorator]), [], decorator);
  }
  const members = Array.from({ length: 60 }, (_, i) => `field${i}: string;`);
  const longClass = [complete, 'class Store {', ...members, '@sealed', '}'];
  assert.deepEqual(indexTopLevelDecls('a.ts', longClass), []);
});

test('buildFisheyeOutlineNote drops data and type entries before functions, keeping file order', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'mod-fisheye-minor-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const data = (i) => [`export interface Shape${i} {`, '  side: number', '}'];
  const code = (i) => [`export function handler${i}() {`, ...Array(30).fill('  run()'), '}'];
  const listed = (functions) => {
    const body = [...[0, 1, 2].flatMap(data), ...Array.from({ length: functions }, (_, i) => code(i)).flat()];
    writeFileSync(join(root, 'a.ts'), `${body.join('\n')}\n`);
    const note = buildFisheyeOutlineNote(root, 'a.ts', 9000, 9000);
    return [...note.matchAll(/(?:interface|function) (\w+)/g)].map((m) => m[1]);
  };
  const handlers = (n) => Array.from({ length: n }, (_, i) => `handler${i}`);

  assert.deepEqual(listed(10), handlers(10));
  assert.deepEqual(listed(9), ['Shape0', ...handlers(9)]);
});

test('computeFisheyeReadSnap snaps partial reads on a >250-line Rust file', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'mod-fisheye-rs-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const body = Array.from({ length: 12 }, (_, i) => [
    `fn handler${i}<'a>(x: &'a str) -> &'a str {`,
    ...Array.from({ length: 24 }, (_, j) => `    let v${j} = '{';`),
    '    x',
    '}',
  ]).flat();
  writeFileSync(join(root, 'big.rs'), `${body.join('\n')}\n`);

  // Lines 10-49 widen to the whole of the first two 27-line functions.
  assert.deepEqual(computeFisheyeReadSnap(root, 'big.rs', 10, 40), { offset: 1, limit: 54, totalLines: 324 });
});

test('indexTopLevelDecls gives no entries for JSX or templates nested past its limit', () => {
  const source = (unit) => ['function first() {}', `const x = ${unit.repeat(40000)}`];
  for (const unit of ['`${', '<a>', '<a b={<c d=']) assert.deepEqual(indexTopLevelDecls('a.tsx', source(unit)), []);
});

test('indexTopLevelDecls leaves out SQL statements whose end is not marked', () => {
  const names = (lines) => indexTopLevelDecls('a.sql', lines).map((d) => [d.name, d.startLine, d.endLine]);
  const table = (name) => [`CREATE TABLE ${name} (`, '  x int', ')'];
  const last = ['CREATE TABLE last (', '  y int', ');'];
  assert.deepEqual(names([...table('a'), 'GO', 'INSERT INTO a VALUES (1)', ';', ...last]), [['last', 7, 9]]);
  assert.deepEqual(names([...table('a'), ...last]), [['last', 4, 6]]);
  assert.deepEqual(names(['CREATE FUNCTION f() RETURNS INT', 'BEGIN', '  RETURN 1;', 'END;', ...last]), [['last', 5, 7]]);
});

test('indexTopLevelDecls reads a shell arithmetic loop with a brace body', () => {
  const lines = ['f() {', '  for ((i = 0; i < ${#a[@]}; i++)) {', '    echo $((i + 1))', '  }', '}'];
  assert.deepEqual(indexTopLevelDecls('a.sh', lines).map((d) => [d.name, d.startLine, d.endLine]), [['f', 1, 5]]);
});

test('indexTopLevelDecls treats inherited property names as ordinary shell words', () => {
  const lines = [
    'constructor() {',
    '  printf "%s\\n" __proto__',
    '}',
    'run() {',
    '  constructor',
    '}',
  ];
  const decls = indexTopLevelDecls('a.sh', lines);
  assert.deepEqual(decls.map((d) => [d.name, d.startLine, d.endLine]), [
    ['constructor', 1, 3],
    ['run', 4, 6],
  ]);
});

test('indexTopLevelDecls closes empty PowerShell here-strings at the next line', () => {
  const lines = [
    'function First {',
    '  $double = @"',
    '"@',
    "  $single = @'",
    "'@",
    '}',
    'function Second {',
    '  $text = @"',
    '  content',
    '"@',
    '}',
  ];
  const decls = indexTopLevelDecls('a.ps1', lines);
  assert.deepEqual(decls.map((d) => [d.name, d.startLine, d.endLine]), [
    ['First', 1, 6],
    ['Second', 7, 11],
  ]);
});

test('indexTopLevelDecls reads Lua whitespace escapes without losing line numbers', () => {
  const lines = ['function first()', '  return "start\\z', '    end"', 'end'];
  const decls = indexTopLevelDecls('a.lua', lines);
  assert.deepEqual(decls.map((d) => [d.name, d.startLine, d.endLine]), [['first', 1, 4]]);
  assert.deepEqual(indexTopLevelDecls('a.lua', ['function open()', '  return "start\\z', 'end']), []);
});

test('indexTopLevelDecls reads CSS hash text and SCSS interpolation in strings', () => {
  const css = ['.literal {', '  content: "#{ text";', '}'];
  const scss = ['.interpolated {', '  content: "##{$color}";', '}'];
  assert.deepEqual(indexTopLevelDecls('a.css', css).map((d) => [d.name, d.startLine, d.endLine]), [['.literal', 1, 3]]);
  assert.deepEqual(indexTopLevelDecls('a.scss', scss).map((d) => [d.name, d.startLine, d.endLine]), [['.interpolated', 1, 3]]);
  assert.deepEqual(indexTopLevelDecls('a.scss', ['.open {', '  content: "#{$color}', '}']), []);
});

test('indexTopLevelDecls shows a SQL name written below CREATE', () => {
  const [decl] = indexTopLevelDecls('a.sql', ['CREATE OR REPLACE PROCEDURE', 'jobs.run(id int)', 'LANGUAGE sql AS $$', '  SELECT 1;', '$$;']);
  assert.equal(decl.sig, 'CREATE OR REPLACE PROCEDURE jobs.run(id int)');
});

test('indexTopLevelDecls reads a minified line in linear time', () => {
  const started = performance.now();
  assert.equal(indexTopLevelDecls('a.js', ['function a(){} '.repeat(10_000)]).length, 10_000);
  assert.ok(performance.now() - started < 1000);
});
