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
];

for (const { file, source, expected } of DECL_CASES) {
  test(`indexTopLevelDecls finds exact block ends in ${file}`, () => {
    const decls = indexTopLevelDecls(file, source.split('\n'));
    assert.deepEqual(decls.map((d) => [d.name, d.startLine, d.endLine]), expected);
  });
}

test('indexTopLevelDecls gives no entries when a block is unterminated or over-closed', () => {
  assert.deepEqual(indexTopLevelDecls('a.rs', ['fn closed() {}', 'fn open() {', '    let x = 1;']), []);
  assert.deepEqual(indexTopLevelDecls('a.go', ['func f() {', '}', '}']), []);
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
