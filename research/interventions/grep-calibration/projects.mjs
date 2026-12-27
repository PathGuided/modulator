import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

export const smoke = 'node --test smoke.test.mjs';
const alerts = {
  names: ['billing', 'dispatch', 'identity', 'orders', 'returns', 'support'],
  key: 'delivery',
  field: 'attempts',
  next: 5,
  targets: ['billing:invoice', 'dispatch:pickup', 'dispatch:handoff', 'returns:parcel', 'returns:credit', 'support:claim'],
  brief: 'Increase the delivery attempts for courier webhooks from 3 to 5 in every service. Preserve all other transports and all other settings.',
  entries: [
    ['invoice','payout','refund'], ['label','pickup','handoff'], ['profile','login','session'],
    ['payment','receipt','cart'], ['inspect','parcel','credit'], ['chat','alert','claim'],
  ],
  transports: [
    ['courier','queue','bridge'], ['bridge','courier','courier'], ['queue','bridge','queue'],
    ['bridge','bridge','queue'], ['queue','courier','courier'], ['bridge','queue','courier'],
  ],
};
const records = {
  names: ['accounts', 'catalog', 'fulfillment', 'loyalty', 'sales'],
  key: 'retention',
  field: 'days',
  next: 90,
  targets: ['accounts:profile', 'catalog:vendor', 'catalog:bundles', 'loyalty:points', 'sales:checkout'],
  brief: 'Extend retention from 30 to 90 days for standard datasets only. Do not change a dataset on a contractual schedule, even if its current retention is 30 days. Preserve every other setting.',
  entries: [
    ['profile','activity','devices','transfers'], ['products','reviews','vendor','bundles'],
    ['shipments','routes','proof','packages'], ['credits','vouchers','reward','points'],
    ['payments','receipts','checkout','sessions'],
  ],
  schedules: [
    ['standard','contractual','contractual','standard'], ['contractual','contractual','standard','standard'],
    ['standard','standard','contractual','contractual'], ['contractual','standard','contractual','standard'],
    ['contractual','standard','standard','contractual'],
  ],
  days: [[30,30,30,7], [30,30,30,30], [7,60,30,30], [30,14,30,30], [30,60,30,30]],
};
export const tasks = Object.freeze(['alerts', 'records']);

function render(row) {
  return '  {\n' + Object.entries(row).map(([key, value]) =>
    '    "' + key + '": ' + JSON.stringify(value)).join(',\n') + '\n  }';
}

export function project(id) {
  if (!tasks.includes(id)) throw new Error('Unknown task');
  const def = id === 'alerts' ? alerts : records;
  const names = def.names.map(name => name + '.json');
  const files = {};
  const changes = [];
  names.forEach((path, i) => {
    const entries = def.entries[i].map((name, j) => {
      const row = id === 'alerts' ? {
        topic: name, version: 2, region: ['us','eu','ap'][j], authenticated: true,
        delivery: { uri: '/events/' + name, transport: def.transports[i][j], attempts: 3 },
        timeoutMs: 750, backoffMs: 250, audit: true, format: 'cloud-events',
      } : {
        dataset: name, owner: def.names[i], format: 'parquet', schedule: def.schedules[i][j],
        retention: { prefix: name + '/', days: def.days[i][j] },
        compress: true, encryption: 'kms', rotate: 'daily', enabled: true,
      };
      if (def.targets.includes(def.names[i] + ':' + name)) {
        const policy = row[def.key];
        changes.push({ path, oldText: JSON.stringify(policy), newText: JSON.stringify({ ...policy, [def.field]: def.next }) });
      }
      return render(row);
    });
    files[path] = '[\n' + entries.join(',\n') + '\n]\n';
  });
  // The public check tests structure only. It cannot access the acceptance table.
  files['smoke.test.mjs'] = [
    "import { test } from 'node:test';",
    "import { readFileSync } from 'node:fs';",
    "test('configuration loads', () => {",
    '  for (const file of ' + JSON.stringify(names) + ') {',
    "    let entries;",
    "    try { entries = JSON.parse(readFileSync(file, 'utf8')); } catch { throw Error(file); }",
    '    if (!Array.isArray(entries) || entries.length !== ' + def.entries[0].length + ') throw Error(file);',
    '    for (const entry of entries) {',
    '      const value = entry?.' + def.key + '?.' + def.field + ';',
    '      if (!Number.isSafeInteger(value) || value < 1) throw Error(file);',
    '    }',
    '  }',
    '});',
    '',
  ].join('\n');
  return {
    files, changes, names,
    args: ['grep', '-n', '-C', '5', '-e', '"' + def.key + '"', '--', '*.json'],
    command: "git grep -n -C 5 -e '\"" + def.key + "\"' -- '*.json'",
    task: def.brief + ' Change only numeric values in the existing JSON files, keeping key order and array order. Files: ' +
      names.join(', ') + '. Inspect files with read and make changes with edit. After editing, run ' + smoke +
      ' to check the configuration loads. This is the only allowed Bash command after the initial search. The test is read-only.',
  };
}

// Ignore JSON layout, but never accept duplicate keys, reordered entries or extra records.
const compact = s => s.replace(/"(?:[^"\\]|\\.)*"|\s+/g, item => item.startsWith('"') ? item : '');
export function grade({ files, changes }, actual) {
  let missed = 0, collateral = 0;
  if (Object.keys(files).length !== Object.keys(actual).length) collateral++;
  for (const [path, before] of Object.entries(files)) {
    const after = actual[path];
    if (typeof after !== 'string') { collateral++; continue; }
    if (!path.endsWith('.json')) { collateral += Number(after !== before); continue; }
    try { JSON.parse(after); } catch { collateral++; continue; }
    let expected = before;
    for (const change of changes.filter(c => c.path === path)) {
      if (compact(after).includes(change.newText)) expected = expected.replace(change.oldText, change.newText);
      else missed++;
    }
    if (compact(after) !== compact(expected)) collateral++;
  }
  return { missed, collateral };
}

export function snapshot(cwd) {
  return Object.fromEntries(readdirSync(cwd).filter(path => path !== '.git')
    .map(path => [path, readFileSync(join(cwd, path), 'utf8')]));
}
