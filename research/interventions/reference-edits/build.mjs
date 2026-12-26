import { fixture as transferFixture } from './transfer-fixtures.mjs';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { isDeepStrictEqual as equal } from 'node:util';

// Each pair gives two plausible values for the same setting. The requested
// source and destination are named in the ticket, independent of row order.
const pairs = {
  'theme': ['light', 'dark'],
  'locale': ['en-GB', 'en-US'],
  'webhook': ['primary', 'secondary'].map(name =>
    'https://events.example.org/v3/' + name + '/hooks?topic=inventory%2Fupdated&format=json&fields=id%2Csku%2Cowner&retry=3'),
  'layout': ['compact', 'expanded'].map(name =>
    JSON.stringify({ layout: name, fields: ['id', 'category', 'price', 'tax', 'discount'], labels: { quantity: 'Qty.', note: 'Shipping "zone"' }, separator: '\t' })),
  'events': ['billing', 'payout'].map(name =>
    Array.from({ length: 12 }, (_, i) => 'region.' + name + '.queue-' + (100 + 7 * i) + '.dead-letter').join(',')),
  'translations': ['es', 'fr'].map(name =>
    ['address', 'city', 'county', 'postal', 'country', 'tax', 'org', 'phone', 'zone', 'unit'].map(k => name + '.checkout.' + k + '={{shipping.' + k + '}}').join('\r\n')),
  'manifest': ['test', 'prod'].map(name =>
    JSON.stringify(Array.from({ length: 14 }, (_, i) => ({ target: name + '-' + (i + 1), port: 8000 + i * 17, enabled: i % 3 !== 0 })))),
  'routes': ['legacy', 'current'].map(name =>
    Array.from({ length: 20 }, (_, i) => 'GET /api/' + name + '/v2/groups/' + (10 + i) + '/items/{itemId} -> pool-' + (i % 7)).join('\n')),
};

export const taskIds = Object.keys(pairs);
export const arms = {
  control: 'Supply {"value":"exact string"} to preview.',
  tool: 'Supply {"value":"exact string"} or {"from":{"row":1,"field":"setting"}} to preview. Use the actual 1-based source row and field name to copy directly.',
};

export function fixture(task) {
  const n = taskIds.indexOf(task);
  if (n < 0) throw new Error('Unknown task');
  const rows = [
    { name: 'blue', setting: pairs[task][0] }, { name: 'green', setting: pairs[task][1] },
    { name: 'candidate', setting: 'pending' }, { name: 'fallback', setting: 'keep' },
  ];
  const source = rows[[0, 1, 1, 0, 1, 0, 0, 1][n]];
  const ordered = rows.slice(n % 4).concat(rows.slice(0, n % 4));
  const expected = ordered.map(r => r.name === 'candidate' ? { ...r, setting: source.setting } : { ...r });
  return { rows: ordered, expected, source: source.name };
}

export const transferBuild = (job, reply) => build(job, reply, transferFixture);

export async function build({ task, arm }, reply, ticket = fixture) {
  const { rows, expected, source } = ticket(task);
  const messages = [{ role: 'user', content: [
    'Copy the ' + task + ' setting from ' + source + ' into candidate exactly. Preserve every other setting. Return one JSON action only.',
    arms[arm], 'The editor fixes the destination. After preview send {"apply":true} to export or submit a replacement preview. Three turns total.',
    'Rows are [number, name, setting].', ...rows.map((r, i) => JSON.stringify([i + 1, r.name, r.setting])),
  ].join('\n') }];
  const cwd = mkdtempSync(join(tmpdir(), 'copy-'));
  const run = (...args) => JSON.parse(execFileSync(process.env.CASEWORK_BIN || 'casework',
    ['--json', 'edit', 'rows.json', '--plan', 'plan.json', ...args], { cwd, timeout: 5000 }));
  const events = [];
  try {
    writeFileSync(join(cwd, 'rows.json'), JSON.stringify(rows));
    let snapshot;
    for (let turn = 1; turn <= 3; turn++) {
      const { text, cutoff } = await reply(messages);
      if (cutoff) return { mark: 'C', events };
      let action;
      try { action = JSON.parse(text); } catch { action = null; }
      const single = action && Object.keys(action).length === 1;
      if (single && action.apply === true && snapshot) {
        run('--snapshot', snapshot, '--output', 'next.json');
        const output = JSON.parse(readFileSync(join(cwd, 'next.json')));
        return { mark: equal(output, expected) ? 'P' : 'F', events: [...events, 'apply'] };
      }
      snapshot = undefined;
      const from = action?.from;
      const ref = arm === 'tool' && from?.field === 'setting' && Object.keys(from).length === 2 &&
        Number.isInteger(from.row) && from.row >= 1 && from.row <= rows.length;
      let feedback = 'Invalid action. Preview the setting first.';
      if (single && (typeof action.value === 'string' || ref)) {
        const plan = { select: [{ where: { name: ['candidate'] } }], field: 'setting', ...action };
        writeFileSync(join(cwd, 'plan.json'), JSON.stringify(plan));
        const result = run();
        snapshot = result.snapshot;
        events.push(ref ? 'from' : 'value');
        feedback = JSON.stringify({ matched: result.matched, changed: result.changed, changedRows: result.rows });
      } else events.push('invalid');
      messages.push({ role: 'assistant', content: text }, { role: 'user', content: feedback + ' Turns left: ' + (3 - turn) });
    }
    return { mark: 'I', events };
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
}
