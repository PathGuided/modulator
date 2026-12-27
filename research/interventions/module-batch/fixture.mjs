import { isDeepStrictEqual } from 'node:util';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, posix } from 'node:path';

const layouts = {
  calibration: ['src/check.mjs', 'src/report.mjs'],
  cli: ['bin/config.mjs', 'lib/paths.mjs'],
  queue: ['workers/claim.mjs', 'workers/lease.mjs', 'workers/retry.mjs', 'workers/send.mjs'],
  pipeline: ['steps/clean.mjs', 'steps/enrich.mjs', 'steps/filter.mjs', 'steps/reduce.mjs', 'steps/store.mjs'],
  packages: ['barcode', 'coupon', 'credit', 'delivery', 'fraud', 'order', 'payment', 'refund']
    .map(name => 'packages/' + name + '/src/index.mjs'),
};
const variants = {
  clean: s => s,
  shebang: s => '#!/usr/bin/env node\n' + s,
  location: s => 'const template = new URL("./layout.txt", import.meta.url);\n' + s,
  json: s => 'import settings from "./settings.json" with { type: "json" };\n' + s,
  async: s => 'await Promise.resolve();\n' + s,
  exported: s => s + 'export { run as apply };\n',
  missing: s => s + 'export { cancelled };\n',
  exit: s => s + 'return run;\n',
  duplicate: s => 'import { run } from "./queue.mjs";\n' + s,
  truncated: s => s + 'export const active = ;\n',
  brace: s => s + '}\n',
  rename: s => s.replace('function run(', 'function start('),
};
const invalid = new Set(['missing', 'exit', 'duplicate', 'truncated', 'brace']);

// Each key names a sequence of unchecked semantic changes after a prior
// service check. Tables select edits, independently of either parser.
export const calibration = {
  summary: ['calibration', { 0: 'clean' }],
  progress: ['calibration', { 0: 'location' }],
};
export const panel = {
  cliEntry: ['cli', { 0: 'shebang' }],
  ordinary: ['cli', { 0: 'exported', 1: 'async' }],
  stale: ['cli', { 1: 'missing' }],
  cut: ['cli', { 0: 'truncated' }],
  launch: ['queue', { 0: 'location', 2: 'json' }],
  claimed: ['queue', { 2: 'duplicate' }],
  broken: ['queue', { 0: 'brace', 3: 'exit' }, true],
  renamed: ['queue', { 1: 'rename', 2: 'location' }, true],
  cleaned: ['pipeline', { 0: 'async', 3: 'exported' }, true],
  late: ['pipeline', { 2: 'exit', 4: 'missing' }],
  partial: ['pipeline', { 1: 'truncated', 4: 'location' }, true],
  consumer: ['pipeline', { 0: 'rename', 4: 'duplicate' }, true],
  adapters: ['packages', { 2: 'json', 4: 'location', 7: 'shebang' }],
  split: ['packages', { 1: 'missing', 6: 'exit', 7: 'duplicate' }, true],
  currency: ['packages', { 3: 'location', 5: 'rename', 7: 'brace' }, true],
  plain: ['packages', {}],
};
export function workspace([layout, changes, affected = false], inspect) {
  const cwd = mkdtempSync(join(tmpdir(), 'gate-'));
  try {
    const put = (file, source) => {
      mkdirSync(dirname(join(cwd, file)), { recursive: true });
      writeFileSync(join(cwd, file), source);
    };
    const paths = layouts[layout];
    const before = new Map();
    const syntax = [], imports = [], tests = [];
    const client = 'app.mjs';
    let main = '';
    const onDisk = new Map();
    const specifier = (from, to) => './' + posix.relative(posix.dirname(from), to);
    for (const [i, path] of paths.entries()) {
      const chained = layout === 'pipeline' && i > 0;
      const head = chained ? 'import { run as prior } from "' + specifier(path, paths[i-1]) + '";\n' : '';
      const code = head + 'export function run(input) { return ' + (chained ? 'prior(input)' : 'input') + '.trim(); }\n';
      before.set(path, code.replace('.trim()', ''));
      const variant = changes[i] ?? 'clean';
      const source = variants[variant](code);
      onDisk.set(path, source);
      put(path, source);
      if (variant === 'json') put(join(dirname(path), 'settings.json'), '{}');
      if (variant === 'duplicate') put(join(dirname(path), 'queue.mjs'), 'export const run = String;\n');
      if (invalid.has(variant)) syntax.push(path);
      if (variant === 'rename') {
        const consumer = layout === 'pipeline' && i + 1 < paths.length ? paths[i + 1] : client;
        imports.push(consumer + ' run ' + path);
      }
      if (layout !== 'pipeline' || i + 1 === paths.length) {
        main += 'import { run as step' + i + ' } from "./' + path + '";\n';
      }
    }
    put(client, main + 'export const processRow = input => step' + (paths.length - 1) + '(input);\n');
    if (affected) {
      tests.push('test/app.test.mjs');
      put(tests[0], "import { processRow } from '../app.mjs';\nif (processRow('x') !== 'x') throw Error();\n");
    }
    const edits = new Set(paths);
    const state = { cwd, editedSinceCheck: edits, lastCheckedContent: before,
      allEditedSources: edits, verifiedTestFiles: new Set() };
    return inspect(state, { syntax, imports, tests }, onDisk);
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
}

export const grade = (expected, row) =>
  isDeepStrictEqual(expected, { syntax: row.syntax, imports: row.imports, tests: row.tests }) ? 'P' : 'F';
