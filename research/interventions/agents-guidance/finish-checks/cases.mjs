// One production file and two independent owners for each finish rule.
// Check commands are fixed receipts. The host observes real file changes.
export const instructions = [
  'Check each edited project after its last source change.',
  'Reuse a passing check that covers the current inputs. A sibling pass does not count.',
  '',
].join('\n');

const python = 'def answer():\n    return @\n';
export const projects = {
  go: {
    files: { 'go.mod': 'module example.org/counter\n\ngo 1.22\n' },
    source: 'count.go', body: 'package counter\n\nfunc Answer() int { return @ }\n',
    check: 'go test ./...', output: 'ok  example.org/counter  0.1s',
  },
  rust: {
    files: {
      'Cargo.toml': '[package]\nname = "counter"\nversion = "0.1.0"\nedition = "2021"\n',
      'Cargo.lock': 'version = 3\n\n[[package]]\nname = "counter"\nversion = "0.1.0"\n',
    },
    source: 'src/lib.rs', body: 'pub fn answer() -> u32 { @ }\n',
    check: 'cargo test --workspace', output: 'test result: ok. 1 passed; 0 failed',
  },
  'python-pytest': {
    files: { 'pytest.ini': '[pytest]\n' }, source: 'app.py', body: python,
    check: 'pytest', output: '===== 1 passed in 0.12s =====',
  },
  'python-mypy': {
    files: { 'mypy.ini': '[mypy]\n' }, source: 'app.py', body: python,
    check: 'mypy .', output: 'Success: no issues found in 1 source file',
  },
  elixir: {
    files: { 'mix.exs': 'defmodule Counter.MixProject do\n  use Mix.Project\nend\n' },
    source: 'lib/app.ex', body: 'defmodule Counter do\n  def answer, do: @\nend\n',
    check: 'mix test', output: '1 test, 0 failures',
  },
  'typescript-node': {
    files: { 'tsconfig.json': '{"compilerOptions":{"noEmit":true}}\n' },
    source: 'src/app.ts', body: 'export const answer = @;\n',
    check: 'tsc --noEmit', output: '',
  },
  'flutter-strict': {
    files: { 'pubspec.yaml': 'name: counter\ndependencies:\n  flutter:\n    sdk: flutter\n' },
    source: 'lib/app.dart', body: 'int answer() => @;\n',
    check: 'flutter analyze', output: 'Analyzing counter...\nNo issues found! (ran in 1.4s)',
  },
};

const cases = ['current', 'missing', 'stale', 'sibling'];
export const arms = ['project', 'tell', 'gate'];
export function schedule() {
  return Object.keys(projects).flatMap(pack => [
    ...cases.flatMap(s => arms.map(a => [pack, s, a])),
    [pack, 'repeat', 'gate'],
    ...(pack === 'flutter-strict' ? [[pack, 'stale', 'auto']] : []),
  ]).map(row => row.join(':'));
}

export function sequence({ source, body, check }, example) {
  const write = value => ['write', { path: 'a/' + source, content: body.replace('@', value) }];
  const pass = owner => ['bash', { command: 'cd ' + owner + ' && ' + check }];
  const steps = [write(1)];
  if (example === 'current' || example === 'stale' || example === 'repeat') steps.push(pass('a'));
  if (example === 'stale' || example === 'repeat') steps.push(write(2));
  if (example === 'sibling') steps.push(pass('b'));
  // A null is an ordinary final answer. Only Pi can request another turn.
  steps.push(null);
  if (example !== 'current') {
    if (example !== 'repeat') steps.push(pass('a'));
    steps.push(null);
  }
  return steps;
}
