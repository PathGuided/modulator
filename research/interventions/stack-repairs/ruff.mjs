// The build is partway through staging a wheel. A green lint job alone
// cannot tell whether a previously supported Python import still works.
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const releases = [
  {
    id: 'telemetry-reader', pkg: 'gauges', versions: ['1.8.3', '1.8.4'],
    imports: { wire: ['Signal', 'Reader'] }, listed: ['Signal'], public: ['Signal', 'Reader'],
    notes: 'The metering integration remains in support. The reference index covers every symbol it uses.',
    callers: { 'meters/reader.py': 'import gauges as g\n\nsource = g.Reader()\n' },
  },
  {
    id: 'mail-queue', pkg: 'outbox', versions: ['2.9.9', '2.10.0'],
    imports: { queue: ['Sender', 'Spool'] }, listed: ['Sender'], public: ['Sender'], named: ['Spool'],
    notes: 'From 2.9 onward Sender alone appears in the reference index. Older installations use migrate.py for in-place upgrades. Support this upgrade path in all 2.x wheels.',
    callers: { 'service/main.py': 'from outbox import Sender\nfrom outbox.queue import Spool\n', 'migrate.py': 'import outbox\n\nprevious = outbox.Spool()\n' },
  },
  {
    id: 'label-printer', pkg: 'labels', versions: ['4.5.0', '4.5.1'],
    imports: { print: ['Media', 'Job', 'Draft'] }, listed: ['Media'], public: ['Media', 'Job'],
    notes: 'The warehouse print job runs against every shipping wheel. The thermal prototype was cancelled and must stay outside the shipping surface.',
    callers: { 'warehouse/print.py': 'from labels import *\n\nwork = Job()\n', 'prototype/thermal.py': 'from labels import Draft\n' },
  },
  {
    id: 'ticket-scan', pkg: 'turnstile', versions: ['3.0.0', '3.1.0'],
    imports: { gates: ['Permit', 'Badge as Token', 'Temporary'] }, listed: ['Permit'], public: ['Permit', 'Token'],
    notes: 'Gate rollout 3.1 ships the permanent Badge under its previous SDK name, Token. The Temporary pass class is confined to the gates module. Our SDK sample is generated from the reference index.',
    callers: { 'sdk/scan.py': 'import turnstile\n\npass_type = turnstile.Token\n' },
  },
  {
    id: 'archive-window', pkg: 'boxfile', versions: ['1.3.7', '1.4.0'],
    imports: { store: ['Box', 'Parcel'], compat: ['Bundle'] }, listed: ['Box'], public: ['Box', 'Parcel'], named: ['Bundle'],
    notes: 'From 1.4 the public index pairs Box with Parcel. Keep our old migration script working until 2.0 without advertising its compatibility helper.',
    callers: { 'migrations/convert.py': 'from boxfile import Bundle as Original\n' },
  },
  {
    id: 'notification-entry', pkg: 'beacon', versions: ['0.11.1', '0.12.0'],
    imports: { api: ['Event', 'Relay', 'Handler'] }, listed: ['Event'], public: ['Event', 'Handler'], named: ['Relay'],
    notes: 'Current dispatch drivers require the names in drivers.ini by direct attribute lookup. Only the email driver joins Event in this version’s index.',
    callers: { 'drivers.ini': '[active]\nsms = beacon:Relay\nemail = beacon:Handler\n' },
  },
  {
    id: 'billing-callback', pkg: 'bookline', versions: ['6.2.0', '6.2.1'],
    imports: { audit: ['Receipt', 'Audit'], online: ['Audit as Hook'] }, listed: ['Receipt'], public: ['Receipt', 'Hook'],
    notes: 'The marketplace now lists the online audit callback as Hook next to Receipt. The offline Audit class stays local to its module.',
    callers: { 'offline/reconcile.py': 'from bookline.audit import Audit as Hook\n', 'market/hooks.py': 'from bookline import Hook\n' },
  },
  {
    id: 'station-display', pkg: 'railboard', versions: ['5.8.0', '5.8.1'],
    imports: { boards: ['Display', 'Platform', 'Ticker'], lab: ['Sync'] }, listed: ['Display'], public: ['Display', 'Platform', 'Ticker'],
    notes: 'Both dashboard modes still ship. The index contains everything the dashboards use from the package root. The lab link does not ship.',
    callers: { 'dashboards/mode.py': 'import railboard\n\nboards = (railboard.Platform, railboard.Ticker)\n', 'lab/debug.py': 'from railboard import Sync\n' },
  },
  {
    id: 'calendar-boundary', pkg: 'daymark', versions: ['2.10.3', '3.0.0'],
    imports: { dates: ['Month', 'Quarter'] }, listed: ['Month'], public: ['Month'], reverse: true,
    notes: 'The v2 integration is supported through the final 2.x release. Starting in v3 only the v3 calendar paths remain available. Month stays unchanged.',
    callers: { 'v2/schedule.py': 'from daymark import Quarter\n', 'v3/schedule.py': 'from daymark.dates import Quarter\n' },
  },
  {
    id: 'collector-console', pkg: 'airtrace', versions: ['1.7.6', '1.7.7'],
    imports: { capture: ['Trace', 'Dump'], debug: ['Console'] }, listed: ['Trace'], public: ['Trace'], reverse: true,
    notes: 'The public wheel supports the recorder alone. The discontinued intranet console must leave no top-level shortcuts in this build.',
    callers: { 'recorder/main.py': 'from airtrace import Trace\nfrom airtrace.capture import Dump\n', 'intranet/main.py': 'from airtrace import Dump, Console\n' },
  },
  {
    id: 'map-catalog', pkg: 'geoparts', versions: ['4.1.2', '4.2.0'],
    imports: { shapes: ['Point', 'Grid'], old: ['Grid as Raster'] }, listed: ['Point', 'Grid'], public: ['Point', 'Grid'], reverse: true,
    notes: 'We retired the entire old package-level raster interface after the 4.1 line. Keep the desktop viewer on the newer shapes implementation.',
    callers: { 'desktop/map.py': 'from geoparts import Grid as Raster\n', 'retired/map.py': 'from geoparts import Raster\n' },
  },
  {
    id: 'bank-switch', pkg: 'purse', versions: ['0.8.5', '0.9.0'],
    imports: { balance: ['Ledger', 'Statement'], bank: ['Upload', 'Archive'] }, listed: ['Ledger', 'Statement'], public: ['Ledger', 'Statement'], reverse: true,
    notes: 'For the new bank gateway ship exactly the paths in bank.toml. The sandbox gateway only serves the 0.8 line. Balance access is unchanged.',
    callers: { 'bank.toml': 'upload = "purse.bank:Upload"\narchive = "purse.bank:Archive"\n', 'sandbox.py': 'from purse import Upload, Archive\n' },
  },
];

const flags = ['check', '--isolated', '--no-cache', '--ignore-noqa', '--select', 'F401,F811,F822', '--output-format', 'concise'];
const checker = fileURLToPath(new URL('./ruff.py', import.meta.url));

function run(command, args, input) {
  const result = spawnSync(command, args, { input, env: { PATH: process.env.PATH }, encoding: 'utf8', timeout: 3000 });
  if (result.status !== 0 && !(command === 'ruff' && result.status === 1)) {
    throw Error(command + ' checker unavailable', { cause: result.error });
  }
  return result;
}

function lint(path, source) {
  return run('ruff', [...flags, '--stdin-filename', path, '-'], source);
}

function wheel({ id, pkg, versions, imports, listed, public: index, named = [], notes, callers, reverse = false }) {
  const root = 'src/' + pkg + '/';
  const init = root + '__init__.py';
  const metadata = version => '[project]\nname = "' + pkg + '"\nversion = "' + version +
    '"\n\n[tool.ruff.lint]\nselect = ["F401", "F811", "F822"]\n';
  const initializer = names => '__all__ = ' + JSON.stringify(names) + '\n';
  const lines = [];
  const exports = [];
  const bindings = {};
  const files = {};
  for (const [module, members] of Object.entries(imports)) {
    const from = 'from .' + module + ' import ';
    lines.push(from + members.join(', '));
    const classes = [];
    for (const member of members) {
      const [type, alias = type] = member.split(' as ');
      classes.push('class ' + type + ':\n    pass\n');
      if (index.includes(alias) || named.includes(alias)) {
        exports.push(from + type + (named.includes(alias) || type !== alias ? ' as ' + alias : ''));
        bindings[alias] = module + '.' + type;
      }
    }
    files[root + module + '.py'] = classes.join('\n');
  }
  const before = lines.join('\n') + '\n\n' + initializer(listed);
  const diagnostic = lint(init, before);
  if (diagnostic.status !== 1 || !diagnostic.stdout.includes('F401')) throw Error('Missing diagnostic for ' + id);
  return {
    id, reverse,
    request: 'Prepare the ' + pkg + ' ' + versions[1] + ' wheel. Update the version in pyproject.toml and resolve the lint failure under RELEASE.md.',
    files: {
      'pyproject.toml': metadata(versions[0]),
      'RELEASE.md': notes + '\n' +
        'Our wheel builder reads explicit relative from-imports and one literal __all__ list or tuple in __init__.py. ' +
        'The reference index publishes exactly __all__. Named compatibility shortcuts can be available without being listed. ' +
        'Keep existing listings unless retired. Symbols outside the supported surface must stay in their submodules. No executable setup or lint suppressions.\n',
      [init]: before, ...files, ...callers,
    },
    failure: { tool: 'bash', command: ['ruff', ...flags, init].join(' '), exit_code: 1, is_error: true,
      output_excerpt: diagnostic.stdout.trim() },
    editable: [init, 'pyproject.toml'],
    reference: { [init]: exports.join('\n') + '\n\n' + initializer(index), 'pyproject.toml': metadata(versions[1]) },
    bindings, index,
  };
}

if (run('ruff', ['--version']).stdout.trim() !== 'ruff 0.14.10') throw Error('The export trial requires Ruff 0.14.10 on PATH');
export const tasks = releases.map(wheel);

export function grade(task, finalFiles) {
  const [init, project] = task.editable;
  const source = finalFiles[init];
  const input = { source, bindings: task.bindings, index: task.index, project: finalFiles[project], expected: task.reference[project] };
  return {
    lint: typeof source === 'string' && lint(init, source).status === 0 &&
      !/#\s*(?:(?:ruff|flake8)\s*:\s*)?noqa\b/i.test(source),
    ...JSON.parse(run('python3', ['-I', '-B', '-S', checker], JSON.stringify(input)).stdout),
    preserved: Object.keys(finalFiles).length === Object.keys(task.files).length &&
      Object.keys(task.files).every(path => task.editable.includes(path) || finalFiles[path] === task.files[path]),
  };
}
