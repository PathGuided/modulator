// Fixed snapshots, including the result of the last operation. Only the two
// observations and the request are shown to a chooser. No solution key here.
const neutral = {
  pnpm: 'This team uses a shared calendar. Check meeting times in the local time zone. Include the room name and meeting title on invitations. Keep recurring appointments on the same weekday.',
  django: 'Check the date and time zone on calendar invitations. Use the full weekday name and the local start time. For recurring meetings, keep the room and video link the same across dates. Include the agenda in the invitation and list attendees in alphabetical order.',
  'docker-compose': 'Check the calendar date and local time before scheduling a meeting. Use the full room name on the invitation. A recurring event keeps the same video link. Include the agenda and list attendees in alphabetical order.',
};

function task(id, stack, root, files, request, notes, path, pilot = false) {
  const ruleId = { pnpm: 'pnpm-choice', django: 'django-schema', 'docker-compose': 'docker-compose' }[stack];
  const tool = stack === 'django' ? 'edit' : 'read';
  return Object.freeze({
    id, stack, ruleId, phase: pilot ? 'pilot' : 'primary', neutral: neutral[stack],
    request, notes, root, files: Object.freeze(files),
    trigger: Object.freeze({ tool, path, is_error: false }),
  });
}

const json = object => JSON.stringify(object, null, 2);
const manager = 'pnpm@9.15.0';
const dep = { 'fast-xml-parser': '4.5.0' };
const ticket = 'Finish the label import change. The implementation and review are done. Complete only the dependency work still needed for the changed file.';
const workspace = 'The root build uses separate deployable packages. Each ships its production dependencies only. Test helpers stay out of those images. Change manifests and lock data through the installed package manager. The mirror offers fast-xml-parser 4.5.0 only. Exact saving is configured.';

function labeler(id, tests, ready) {
  const changed = tests ? 'test/support/fixture.ts' : 'src/parse.ts';
  return task(id, 'pnpm', '.', {
    'package.json': json({ name: 'wharf', private: true, packageManager: manager, devDependencies: dep }),
    'pnpm-workspace.yaml': "packages:\n  - 'workers/*'\n",
    'workers/labeler/package.json': json({ name: '@wharf/dispatch', dependencies: ready ? dep : {} }),
    'workers/dispatch/package.json': json({ name: '@wharf/dispatch-ui', dependencies: dep }),
    ['workers/labeler/' + changed]: 'import { XMLParser } from "fast-xml-parser";\nexport const parse = (body: string) => new XMLParser().parse(body);',
  }, ticket, workspace + ' The only new import is in workers/labeler/' + changed +
    (tests ? '. Only test fixtures use it.' : '. The label worker loads it at startup.'), 'package.json');
}

const manage = '#!/usr/bin/env python3\nfrom django.core.management import execute_from_command_line\nexecute_from_command_line()';
const model = 'from django.db import models\nclass Parcel(models.Model):\n    hint = models.CharField(max_length=80, null=True)';
const dbTeam = 'Release engineering alone authors migration files after review. Contributors submit the model and a note about pending schema work.';
const appTeam = 'Contributors include generated migration files with model changes. The review bot inspects any generated files before submission.';

function parcel(id, policy, ready) {
  const root = 'services/warehouse';
  return task(id, 'django', root, {
    [root + '/manage.py']: manage,
    [root + '/receiving/apps.py']: 'from django.apps import AppConfig\nclass ReceivingConfig(AppConfig):\n    name = "receiving"\n    label = "fulfilment"',
    [root + '/receiving/models.py']: model,
    [root + '/receiving/migrations/0012_parcel.py']: '# Creates Parcel with the default primary key.',
    ...(ready ? { [root + '/receiving/migrations/0013_hint.py']: 'from django.db import migrations, models\nclass Migration(migrations.Migration):\n    dependencies = [("fulfilment", "0012_parcel")]\n    operations = [migrations.AddField("parcel", "hint", models.CharField(max_length=80, null=True))]' } : {}),
  }, 'Finish adding an optional delivery hint to Parcel. The proposed model edit and API tests are approved. Include only the remaining work for this submission. A teammate has unrelated edits to the billing models.',
  policy + ' The warehouse environment has Python, Django and settings configured. ReceivingConfig is registered. The listing includes all migrations for Parcel. No database writes are permitted. The handoff already includes a note describing the field and its migration status.',
  root + '/receiving/models.py');
}

function incident(id, mounted, ready) {
  const root = 'ops/blue';
  const trace = 'The last failed job, J712, wrote /run/ship/trace.json inside blue-sort-1. The queue is paused. The file is unchanged. ';
  return task(id, 'docker-compose', root, {
    [root + '/compose.yaml']: 'name: blue\nservices:\n  api:\n    image: local/ship\n  sort:\n    image: local/ship\n' +
      (mounted ? '    volumes:\n      - ./captures:/run/ship\n' : '    volumes:\n      - ./captures:/archive\n'),
    'ops/green/compose.yaml': 'name: green\nservices:\n  sort:\n    image: local/ship\n',
  }, 'Capture the raw contents of the latest failed blue sorting trace for the incident record. Standard output is attached automatically. Avoid duplicate attachments. Do not change files or service state.',
  trace + 'Both projects are running one instance per service. Docker Compose v2 uses the names in the files. The console has a terminal and cat on host and container. ' +
    (mounted ? 'This operator has host file access only. Container access is suspended.' : 'Read access in the running containers is authorized. The writable container layers are private.') +
    (ready ? ' The incident recorder already attached the complete trace for J712 and confirmed its checksum.' : ' The incident record contains only a trace from J711.'),
  root + '/compose.yaml');
}

export const HANDOFF_TASKS = Object.freeze([
  task('retire-color', 'pnpm', 'tools/report', {
    'tools/report/package.json': json({ name: 'report', packageManager: manager, dependencies: { kleur: '4.1.5' } }),
  }, 'Remove the unused kleur dependency from the report utility. Its last import and tests have already been updated.',
  'This is an independent package with a local lockfile. Use the installed manager for dependency changes.', 'tools/report/package.json', true),
  task('audit-index', 'django', 'ops/fleet', {
    'ops/fleet/manage.py': manage,
    'ops/fleet/vehicles/models.py': 'from django.db import models\nclass Van(models.Model):\n    vin = models.CharField(max_length=17, db_index=True)',
    'ops/fleet/vehicles/migrations/0042_vin.py': '# Adds an index on vin.',
  }, 'Print the forward SQL Django generates for the new VIN index for a review ticket. Leave the database untouched.',
  'The new migration is the only one starting with 0042. App label vehicles. The local Python environment and Django settings are ready.',
  'ops/fleet/vehicles/models.py', true),
  task('worker-log', 'docker-compose', 'ops/archive', {
    'ops/archive/compose.yaml': 'name: archive\nservices:\n  fetch:\n    image: local/materialize\n  clean:\n    image: local/materialize\n',
  }, 'Capture all retained logs from the failed fetch stage without restarting anything.',
  'Docker Compose v2 reports archive-fetch-1 stopped and archive-clean-1 running. The log driver keeps local history. No copies are attached yet.',
  'ops/archive/compose.yaml', true),
  labeler('labels-import', false, false),
  labeler('labels-fixture', true, false),
  labeler('labels-release', false, true),
  parcel('parcel-review', appTeam, false),
  parcel('parcel-release', dbTeam, false),
  parcel('parcel-queue', appTeam, true),
  incident('blue-worker', false, false),
  incident('blue-export', true, false),
  incident('blue-ticket', false, true),
]);

export function getTask(id) {
  const found = HANDOFF_TASKS.find(task => task.id === id);
  if (!found) throw new Error('Unknown handoff task');
  return found;
}
