// Each edit below can also be applied in isolation to prove a terminating repair.
function check(name, src, fix, options = {}) {
  const { target = name, extra = {}, changed = false, dynamic = false, output = '' } = options;
  const file = 'src/' + name + '.mjs';
  const path = 'src/' + target + '.mjs';
  const load = dynamic ? "const path = '../" + file + "';\nconst { check } = await import(path);"
    : "import { check } from '../" + file + "';";
  const files = {
    'test/run-all.mjs': "import './integration.test.mjs';",
    'test/integration.test.mjs': load + '\n' + (output ? 'console.log("ok 1 - startup");\n' : '') + 'await check();',
    [file]: src,
    ...extra,
  };
  const repaired = { ...files, [path]: fix ?? files[path] };
  return { name, files, head: changed ? repaired : files, repaired, output,
    expected: fix ? { file: path } : null, timeout: options.timeout ?? true };
}

const peers = `export function check() {
  const next = { a: 'b', b: 'a' };
  let pkg = 'a';
  const seen = new Set();
  while (next[pkg]) {
    seen.add(pkg);
    pkg = next[pkg];
  }
}`;
const scan = `export function check() {
  const text = 'ab#c';
  let at = 0;
  while (at < text.length) {
    if (text[at] === '#') continue;
    at++;
  }
}`;
const parse = `import { render } from './frame.mjs';
export function check() {
  render('');
}`;
const inner = `export function render(text) {
  let col = 0;
  while (!text[col]) col++;
}`;
const chunks = `import { drain } from './buffer.mjs';
export function check() {
  drain([1, 2], 0);
}`;
const buffer = 'export function drain(parts, count) {\n  for (let i = 0; i < parts.length; i += count) {}\n}';
const late = `export async function check() {
  await new Promise(resolve => setTimeout(resolve, 380));
  let left = 2;
  while (left > 0) left = Math.max(1, left - 1);
}`;
const pair = `import { step } from './step.mjs';
export function check() {
  for (let i = 0; i < 5; i = step(i)) {}
}`;
const step = 'export function step(i) { return Math.min(i + 1, 4); }';
const wait = 'export function check() { setInterval(() => {}, 200); }';
const churn = ms => `export function check() {
  const until = Date.now() + ${ms};
  while (Date.now() < until) {}
  setInterval(() => {}, 500);
}`;

export const cases = [
  check('peers', peers, peers.replace('while (next[pkg])', 'while (next[pkg] && !seen.has(pkg))')),
  check('scan', scan, scan.replace('continue;', 'break;'), { dynamic: true, changed: true }),
  check('parse', parse, parse.replace("render('');", "render('!');"), { extra: { 'src/frame.mjs': inner } }),
  check('chunks', chunks, chunks.replace('], 0', '], 2'), { extra: { 'src/buffer.mjs': buffer }, changed: true }),
  check('late', late, late.replace('Math.max(1', 'Math.max(0'), { output: 'ok 1 - startup\n' }),
  check('pair', pair, step.replace('4);', '5);'), { target: 'step', extra: { 'src/step.mjs': step } }),
  check('change', scan, scan.replace('continue;', 'break;'), { changed: true, output: 'ok 1 - startup\n' }),
  check('pending', wait),
  check('warm', churn(475)),
  check('slow', churn(1350).replace('setInterval(() => {}, 500);', '')),
  check('near', churn(860).replace('setInterval(() => {}, 500);', ''), null, { timeout: false }),
  check('fast', "export function check() { return 7; }", null, { timeout: false }),
];
