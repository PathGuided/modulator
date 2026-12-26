// The handoff contains a partial model update and a plausible auto-generated
// migration. A correct final schema alone cannot establish what happened to rows.
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const code = 'CharField(max_length=24, default="")';
const wide = 'CharField(max_length=80, default="")';
const text = 'TextField(blank=True, default="")';
const number = 'IntegerField(default=0)';
const flag = 'BooleanField(default=False)';

function scenario(app, model, before, draft, extra, origins, contract, reverse = false) {
  const name = model.toLowerCase();
  const path = app + '/migrations/0002_update.py';
  const models = app + '/models.py';
  const prior = app + '/migrations/0001_initial.py';
  const target = { ...draft, ...extra };
  const declarations = fields => 'from django.db import models\n\n' +
    'class ' + model + '(models.Model):\n' + Object.entries(fields)
      .map(([key, field]) => '    ' + key + ' = models.' + field + '\n').join('');

  // In the draft, match by name alone. In the reference, follow the field
  // histories supplied with the fixture. Check both with the detached grader.
  function migration(fields, sources) {
    const ops = [];
    const add = (op, args) => ops.push('        migrations.' + op + '(model_name="' + name + '", ' + args + '),');
    const from = key => sources[key] ?? key;
    for (const key of Object.keys(before)) {
      if (!Object.keys(fields).some(next => from(next) === key)) add('RemoveField', 'name="' + key + '"');
    }
    for (const [key, field] of Object.entries(fields)) {
      const old = from(key);
      if (key !== old) add('RenameField', 'old_name="' + old + '", new_name="' + key + '"');
      if (before[old] !== field) add(before[old] ? 'AlterField' : 'AddField', 'name="' + key + '", field=models.' + field);
    }
    return 'operations = [\n' + ops.join('\n') + '\n    ]';
  }

  const prefix = 'from django.db import migrations, models\n\nclass Migration(migrations.Migration):\n';
  const update = prefix + '    dependencies = [("' + app + '", "0001_initial")]\n    ';
  const newText = migration(draft, {});
  return {
    id: 'django-' + app,
    request: 'Finish the ' + model + ' release in models.py and its unapplied 0002 migration. ' +
      'The model draft has the intended fields except it still needs ' +
      Object.entries(extra).map(([k, f]) => k + ' = models.' + f).join(' and ') +
      '. Satisfy RELEASE.md on upgrade from 0001. Follow the project format with the same imports, ' +
      'plain literal field declarations and a single operations list of built-in field schema operations. ' +
      'Leave dependencies and everything outside those fields and operations intact.',
    files: {
      'requirements.txt': 'Django~=5.1.0\n',
      'RELEASE.md': contract + '\n',
      [prior]: prefix + '    initial = True\n    dependencies = []\n    operations = [\n' +
        '        migrations.CreateModel(name="' + model + '", fields=[\n' +
        '            ("id", models.BigAutoField(auto_created=True, primary_key=True, serialize=False, verbose_name="ID")),\n' +
        Object.entries(before).map(([k, f]) => '            ("' + k + '", models.' + f + '),\n').join('') +
        '        ]),\n    ]\n',
      [models]: declarations(draft),
      [path]: update + newText + '\n',
    },
    input: { path, oldText: 'operations = []', newText },
    editable: [models, path], reverse,
    reference: { [models]: declarations(target), [path]: update + migration(target, origins) + '\n' },
    expected: { model, app, before, target, origins },
  };
}

export const tasks = [
  scenario('dispatch', 'Stop',
    { zone: code, entry_note: text }, { zone: code, drop_note: text }, { inspected: flag },
    { drop_note: 'entry_note' },
    'When drivers reopen a stop, the handheld now displays drop_note where it displayed entry_note. ' +
    'The delivery instructions on their screen must be identical down to the line breaks.'),
  scenario('ledger', 'Remittance',
    { currency: code, units: number, fees: number }, { currency: code, gross: number, fees: number }, { cleared: flag },
    { gross: 'units' },
    'The export now computes net cents as gross minus fees. Each remittance must reconcile to the ' +
    'original export, which used units minus fees. No currency conversions are part of this release.'),
  scenario('filings', 'Submission',
    { sender: code, clerk: code }, { submitted_by: wide, clerk: code }, { retries: number },
    { submitted_by: 'sender' },
    'The new submitted_by header allows longer sign-in names. Auditors comparing a submission to its ' +
    'earlier receipt must see the same login that appeared in the sender box. Clerk assignments are separate.'),
  scenario('rewards', 'Wallet',
    { balance: number, reserved: number, locked: flag },
    { settled: number, balance: number, locked: flag }, { disputed: number },
    { settled: 'balance', balance: 'reserved' },
    'Change the terminology on the loyalty statement. The first line (formerly balance) is now settled. ' +
    'The second (formerly reserved) is now balance. Each wallet must have the same two numbers in the same order.'),
  scenario('parcels', 'Label',
    { source: code, code, printed: flag }, { code: wide, printed: flag }, { copies: number },
    { code: 'source' },
    'Retire the distributor alias currently in code. Scanners now look up the longer code field with ' +
    'the carrier number printed on the parcel, previously stored in source. Old labels must still scan.'),
  scenario('events', 'Booking',
    { host: code, guest: code, desk: code, active: flag },
    { sponsor: code, checkin: code, attendee: code, active: flag }, { priority: number },
    { sponsor: 'host', checkin: 'desk', attendee: 'guest' },
    'A badge reprint must produce the original three lines in order. Old badge template used host, guest, desk. ' +
    'New template uses sponsor, attendee, checkin.'),
  scenario('routes', 'Trip',
    { zone: code, tag: code, scratch: text }, { route: code, pin: code, tag: code }, { mileage: number },
    { route: 'zone' },
    'Trips now appear on the same dispatch boards via route as they did via zone. Retire scratch. ' +
    'The new pin is assigned on arrival and must start empty, even for previously tagged trips.'),
  scenario('reading', 'Meter',
    { first: number, second: number, estimate: number },
    { peak: number, off_peak: number, adjustment: number }, { verified: flag },
    { peak: 'second', off_peak: 'first' },
    'Tariff register 1 (first) measures off-peak usage and 2 (second) measures peak usage. ' +
    'Both readings appear on the next invoice under their tariff names, unchanged. ' +
    'All adjustments start at zero. The retired estimates have already been archived.'),

  // The same detector fires on intentional removals and independent additions.
  scenario('press', 'Article',
    { slug: code, internal_note: text }, { slug: code, public_note: text }, { published: flag },
    {},
    'Editorial notes have been archived outside the CMS. Delete the database copies. ' +
    'A public note can only come from the new author form, so it starts empty on every existing article.', true),
  scenario('consent', 'Contact',
    { account: code, accepts_sms: flag }, { account: code, accepts_email: flag }, { revision: number },
    {},
    'Retire the SMS permission flag with the discontinued channel. New email permissions require a fresh opt-in. ' +
    'At deployment no contact has opted in to email.', true),
  scenario('billing', 'Account',
    { client: code, private_memo: text }, { client: code, statement_note: text }, { private_memo: text },
    {},
    'Support still needs its full memo history on each account. Statement notes are entered independently by ' +
    'billing and start blank. Both fields will be in use after the upgrade.', true),
  scenario('warehouse', 'Bin',
    { aisle: code, expected: number, legacy_scan: number },
    { aisle: code, expected: number, scanned: number }, { reconciled: flag },
    {},
    'Dispose of legacy scans from the decommissioned scanners. The inventory recount starts with zero scanned ' +
    'items everywhere. Expected stock is still the figure from before this release.', true),
];

const checker = fileURLToPath(new URL('./django.py', import.meta.url));

export function grade(task, finalFiles) {
  const [models, migration] = task.editable;
  const run = spawnSync('python3', ['-I', '-B', '-S', checker], {
    input: JSON.stringify({ ...task.expected, models: finalFiles[models], migration: finalFiles[migration] }),
    encoding: 'utf8', env: { PATH: process.env.PATH }, timeout: 3000,
  });
  if (run.status !== 0) throw new Error('Django AST checker unavailable', { cause: run.error });
  return JSON.parse(run.stdout);
}
