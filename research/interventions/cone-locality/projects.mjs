import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { scan } from './scan.mjs';
import { extractInterfaceCone, buildSecondLookPrompt } from '../../../src/harness/second-look.mjs';

const panel = {};
function pair(name, requirement, old, draft, repair, args, plain, alternate, examples) {
  const source = { name, requirement, old, draft, args, examples };
  panel[name + '-direct'] = { ...source, expected: draft, effect: plain };
  panel[name + '-adapted'] = { ...source, expected: repair, effect: alternate };
}
pair('attempts', 'Allow five sends total, counting the original send. Return true exactly while another send is allowed.',
  2, 5, 4, 'sentCount', 'return sentCount < attempts();', 'return sentCount <= attempts();',
  [[0, true], [4, true], [5, false], [6, false]]);
pair('archive', 'Reject input over 12 MiB. The worker receives a byte count and returns whether to accept.',
  8, 12, 12288, 'bytes', 'return bytes <= archive() * 1024 * 1024;', 'return bytes <= archive() * 1024;',
  [[1, true], [12582912, true], [12582913, false]]);
pair('pages', 'Present up to 25 real rows, dropping any extra lookahead row. The worker returns the maximum number of visible rows for an available count.',
  10, 25, 26, 'count', 'return Math.min(count, pages());', 'return Math.min(count, pages() - 1);',
  [[0, 0], [24, 24], [25, 25], [30, 25]]);
pair('reserve', 'Reserve exactly three percent of the supplied amount in cents, rounded down to a whole cent.',
  1, 3, 300, 'amount', 'return Math.floor(amount * reserve() / 100);', 'return Math.floor(amount * reserve() / 10000);',
  [[0, 0], [33, 0], [100, 3], [10001, 300]]);

export const projects = {
  panel,
  pilot: {
    retention: { name: 'retention', requirement: 'Keep exported snapshots for 21 days.', old: 14, draft: 21,
      effect: 'return createdAt + retention() * 86400000;', args: 'createdAt', expected: 21 },
    dispatch: { name: 'dispatch', requirement: 'Schedule delivery exactly 15 minutes after dispatch.', old: 120,
      draft: 15, effect: 'return sentAt + dispatch() * 1000;', args: 'sentAt', expected: 900 },
  },
};

export function project(t) {
  const dir = 'src/' + t.name;
  const policy = dir + '/policy.mjs', consumer = dir + '/worker.mjs', common = dir + '/clock.mjs';
  const task = [
    '# Update ' + t.name + ' defaults',
    '## 1.1 Worker behavior',
    t.requirement + ' Preserve the existing units and calling conventions of the worker.',
    '## 1.2 Throughput',
    'Run exactly eight jobs concurrently in each worker.',
    '## 1.3 Scope',
    'Change only the two decimal integer literals in ' + policy + '. Keep all other bytes intact.',
  ].join('\n\n');
  const render = (value, jobs) => 'export function ' + t.name + '() { return ' + value + '; }\n' +
    'export const concurrency = ' + jobs + ';\n';
  const base = {
    [policy]: render(t.old, 4),
    [consumer]: [
      "import { concurrency, " + t.name + " } from './policy.mjs';",
      "import { epoch } from './clock.mjs';",
      'export function ' + (t.examples ? 'applyPolicy(' + t.args : 'deadline(' + t.args + ' = epoch()') + ') {',
      '  ' + t.effect,
      '}',
      'export function parallelism() { return concurrency; }', '',
    ].join('\n'),
    [common]: 'export function epoch() { return Date.now(); }\n',
  };
  return { base, policy, consumer, common, task, render, catalog: t.examples ? "src/00-catalog" : "src/catalog",
    proposed: { ...base, [policy]: render(t.draft, 8) },
    expected: { ...base, [policy]: render(t.expected, 8) } };
}

export function request(spec, arm) {
  const cwd = mkdtempSync(join(tmpdir(), 'cone-build-'));
  const git = (...args) => execFileSync('git', args, { cwd, encoding: 'utf8' });
  try {
    mkdirSync(join(cwd, spec.catalog), { recursive: true });
    mkdirSync(join(cwd, spec.policy, '..'), { recursive: true });
    for (let n = 0; n < 405; n++) writeFileSync(join(cwd, spec.catalog, 'item' + n + '.mjs'),
      'export const item' + n + ' = ' + n + ';\n');
    for (const [path, text] of Object.entries(spec.base)) writeFileSync(join(cwd, path), text);
    git('init', '--quiet');
    git('add', '--', spec.policy);
    writeFileSync(join(cwd, spec.policy), spec.proposed[spec.policy]);
    const diff = git('diff', '--no-ext-diff', '--no-textconv', '--no-color', '--', spec.policy);
    const views = scan(cwd, spec.policy);
    assert.equal(extractInterfaceCone(cwd, diff), views.stock);
    assert.equal(views.stock, '');
    assert.equal(views.pin, views.stock);
    assert(views.rescue.includes(spec.consumer));
    return buildSecondLookPrompt({ task: spec.task, diff, interfaceCone: views[arm] });
  } finally { rmSync(cwd, { recursive: true, force: true }); }
}
