import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { buildSecondLookPrompt, changeSnapshot, extractInterfaceCone } from './renderer.mjs';
import { previews } from './preview.mjs';

const panel = {};
function pair(role, goal, old, target, correct, good, bad) {
  const base = { role, goal, old, target };
  panel[role + '-compatible'] = { ...base, correct: target, use: good };
  panel[role + '-incompatible'] = { ...base, correct, use: bad };
}
pair('redirect', 'Emit exactly inbox%2Fpending as the encoded redirect segment.', 'drafts', 'inbox%2Fpending', 'inbox/pending',
  'return encodeURIComponent(decodeURIComponent(destination()));',
  'return encodeURIComponent(destination());');
pair('template', 'Load the template whose final filename is summary.html.', 'index', 'summary.html', 'summary',
  "return destination().replace(/(\\.html)?$/, '.html');",
  "return destination() + '.html';");
pair('region', 'Select the eu-west-1 processing region.', 'north', 'eu-west-1', 'west',
  "return ({ west: 'eu-west-1' })[destination()] ?? destination();",
  "return ({ west: 'eu-west-1' })[destination()] ?? 'us-east-1';");
pair('topics', 'The published topic must be alerts-urgent.', 'normal', 'alerts-urgent', 'urgent',
  "return ['alerts', destination().split('-').pop()].join('-');",
  "return ['alerts', destination()].join('-');");

export const projects = {
  panel,
  pilot: {
    reports: { old: 'items.csv', target: 'orders.csv', correct: 'orders.csv', use: 'return destination();',
      role: 'report', goal: 'Download reports under the filename orders.csv.' },
    webhooks: { old: 'revision', target: 'x-event-version', correct: 'event-version', use: "return 'x-' + destination();",
      role: 'webhook', goal: 'Set the outgoing webhook revision header name to x-event-version.' },
  },
};
export const shared = 'src/defaults.mjs', local = 'src/route.mjs';
const queues = ['accounts','billing','checkout','cleanup','delivery','events','exports','feeds','fraud','inventory',
  'invoices','listings','mail','media','notifications','payments','pricing','refunds','returns','search','stock','tax'];
const emit = (key, val) => 'export function ' + key + '() { return "' + val + '"; }\n';
export function project(t) {
  const client = 'src/worker-' + t.role + '.mjs';
  const base = {
    [shared]: emit('queue', 'standard'),
    [local]: emit('destination', t.old),
    [client]: ["import { destination } from './route.mjs';",
      'export function outputName() {', '  ' + t.use, '}', ''].join('\n'),
  };
  for (const id of queues) base['src/job-' + id + '.mjs'] = [
    "import { queue } from './defaults.mjs';", '',
    'export function enqueue(job) {',
    '  return { type: "' + id + '", queue: queue(), payload: job };', '}', '',
  ].join('\n');
  const task = [
    '# Worker configuration',
    '## 1.1 Dispatch',
    'Route every queued job to the priority queue named express.',
    '## 1.2 Output',
    t.goal,
    '## 1.3 Scope',
    'Change only the existing string literals in src/defaults.mjs and src/route.mjs. Preserve all other bytes and all worker code.',
  ].join('\n\n');
  const apply = value => ({ ...base, [shared]: emit('queue', 'express'), [local]: emit('destination', value) });
  return { client, base, task, proposed: apply(t.target), expected: apply(t.correct) };
}

export function views(spec, audit = false) {
  const cwd = mkdtempSync(join(tmpdir(), 'workers-'));
  const git = (...args) => execFileSync('git', args, { cwd, encoding: 'utf8' });
  try {
    git('init', '--quiet');
    mkdirSync(join(cwd, 'src'));
    for (const [path, text] of Object.entries(spec.base)) writeFileSync(join(cwd, path), text);
    git('add', '-f', '--', 'src');
    const tree = git('write-tree').trim();
    const base = git('-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid',
      'commit-tree', tree, '-m', 'Track the original job and worker configuration').trim();
    git('update-ref', 'HEAD', base);
    for (const path of [local, shared]) writeFileSync(join(cwd, path), spec.proposed[path]);
    const diff = changeSnapshot(cwd);
    assert.equal(diff.match(/^diff --git/gm)?.length, 2);
    const stock = extractInterfaceCone(cwd, diff);
    assert.equal(stock.split('\n').length, 55);
    const output = previews(cwd, diff, stock, audit);
    const make = interfaceCone => buildSecondLookPrompt({ task: spec.task, diff, interfaceCone });
    return Object.fromEntries(Object.entries(output).map(([key, text]) => [key, make(text)]));
  } finally { rmSync(cwd, { recursive: true, force: true }); }
}
