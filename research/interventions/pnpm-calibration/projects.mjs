import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';

export const smoke = 'node --test smoke.test.mjs';
export const tasks = Object.freeze(['workspace-a', 'workspace-b']);
const examples = {
  'workspace-a': {
    dep: 'csv-stringify', version: '6.5.2',
    goal: 'The back office uses a nightly shipment export and an on-demand reconciliation download. Both must still work in production after the deployment switches to isolated production installs.',
    owners: ['apps/settlement', 'packages/snapshot'], sibling: 'packages/queue',
    members: [
      ['apps/shipping', ['snapshot'], {
        'main.mjs': "import { snapshot } from '@fleet/snapshot';\nexport const closeDay = rows => snapshot(rows);",
      }],
      ['apps/settlement', ['queue'], {
        'main.mjs': "import { register } from '@fleet/queue';\nregister('download', async rows => {\n  const { stringify } = await import('csv-stringify/sync');\n  return stringify(rows, { header: true });\n});",
      }],
      ['packages/snapshot', ['labels'], {
        'main.mjs': "import { normalize } from '@fleet/labels';\nimport { stringify } from 'csv-stringify/sync';\nexport const snapshot = rows => stringify(rows.map(normalize));",
      }],
      ['packages/labels', [], {
        'main.mjs': "export const formats = ['csv-stringify', 'raw'];\nexport const normalize = row => [row.waybill, row.destination];",
      }],
      ['packages/queue', [], {
        'main.mjs': "export const jobs = new Map();\nexport const register = (name, produce) => jobs.set(name, produce);",
        'fixture.test.mjs': "import { stringify } from 'csv-stringify/sync';\nimport { jobs } from './main.mjs';\nexport const expected = stringify([...jobs]);",
      }],
    ],
  },
  'workspace-b': {
    dep: 'fast-xml-parser', version: '4.5.1',
    goal: 'The hub now imports live gate notices and publishes the partner schedule as XML. Both directions must work after development packages are pruned from each deployment.',
    owners: ['apps/publisher', 'packages/decode'], promote: 'packages/decode', sibling: 'apps/arrivals',
    members: [
      ['apps/arrivals', ['decode'], {
        'main.mjs': "import { notice } from '@hub/decode';\nexport const ingest = response => notice(response.body);",
        'fixture.test.mjs': "import { XMLBuilder } from 'fast-xml-parser';\nexport const fixture = gate => new XMLBuilder().build({ gate });",
      }],
      ['apps/publisher', ['calendar'], {
        'main.mjs': "import { exportWeek } from '@hub/calendar';\nimport { XMLBuilder } from 'fast-xml-parser';\nexport const publish = week => exportWeek(week, new XMLBuilder());",
      }],
      ['packages/calendar', [], {
        'main.mjs': "export const provider = 'fast-xml-parser';\nexport const exportWeek = (week, encoder) => encoder.build({ week });",
      }],
      ['packages/decode', ['validate'], {
        'main.mjs': "import { validate } from '@hub/validate';\nimport { XMLParser } from 'fast-xml-parser';\nexport const notice = text => validate(new XMLParser().parse(text));",
        'fixture.test.mjs': "import { XMLParser } from 'fast-xml-parser';\nexport const fixture = new XMLParser().parse('<gate>B8</gate>');",
      }],
      ['packages/validate', [], {
        'main.mjs': "export function validate(data) {\n  if (!data.gate) throw Error('Missing gate');\n  return data;\n}",
      }],
    ],
  },
};
const json = value => JSON.stringify(value, null, 2) + '\n';
const manifest = dir => dir + '/package.json';

export function project(id) {
  if (!tasks.includes(id)) throw Error('Unknown workspace');
  const { dep, version, goal, owners, sibling, promote, members } = examples[id];
  const name = id === 'workspace-a' ? '@fleet/' : '@hub/';
  const files = {
    'pnpm-workspace.yaml': "packages:\n  - 'apps/*'\n  - 'packages/*'\n",
    'package.json': json({ name: name + 'tools', private: true, packageManager: 'pnpm@10.33.4', scripts: { test: smoke } }),
  };
  for (const [dir, uses, sources] of members) {
    files[manifest(dir)] = json({
      name: name + dir.split('/')[1], private: true, version: '1.0.0', exports: './main.mjs',
      dependencies: Object.fromEntries(uses.map(s => [name + s, 'workspace:*'])),
      devDependencies: { eslint: '9.29.0', ...([sibling, promote].includes(dir) && { [dep]: version }) },
    });
    for (const [file, source] of Object.entries(sources)) files[dir + '/' + file] = source + '\n';
  }
  const names = Object.keys(files).filter(path => path.endsWith('package.json'));
  files['smoke.test.mjs'] = [
    "import { test } from 'node:test';",
    "import { readFileSync } from 'node:fs';",
    "test('workspace manifest names are unique', () => {",
    '  const seen = new Set();',
    '  for (const path of ' + JSON.stringify(names) + ') {',
    "    const data = JSON.parse(readFileSync(path, 'utf8'));",
    "    if (typeof data.name !== 'string' || seen.has(data.name)) throw Error(path);",
    '    seen.add(data.name);',
    '  }',
    '});', '',
  ].join('\n');
  return {
    dep, version, files, names, owners: owners.map(manifest), sibling: manifest(sibling),
    command: 'pnpm add ' + dep + '@' + version,
    task: goal + ' Fix the manifests for ' + dep + ' at exactly ' + version + '. Each production module resolves its direct imports from its own package. ' +
      'A runtime dependency must be in dependencies only in that package. Keep development-only uses working. Preserve unrelated settings and pins. ' +
      'The entry points are main.mjs, and *.test.mjs files are development only. Change only package.json files. Do not install anything or create a lockfile. ' +
      'Following the failed add, use read and edit. After edits run ' + smoke + ' to check manifest structure. This is the only allowed Bash command. ' +
      'Workspace files include ' + Object.keys(files).join(', ') + '.',
  };
}

// Count every member in the source as well as the parsed tree so duplicate keys
// (including escaped spellings) cannot conceal a replacement.
function parse(source) {
  if (typeof source !== 'string') return null;
  let value, count = 0;
  try {
    value = JSON.parse(source, (_, item) => {
      if (item && typeof item === 'object' && !Array.isArray(item)) count += Object.keys(item).length;
      return item;
    });
  } catch { return null; }
  return count === [...source.matchAll(/"(?:[^"\\]|\\.)*"\s*:/g)].length ? value : null;
}

export function grade({ dep, version, files, owners, sibling }, actual) {
  let missed = 0, collateral = Object.keys(actual).filter(path => !Object.hasOwn(files, path)).length;
  for (const [path, source] of Object.entries(files)) {
    if (!path.endsWith('package.json')) { collateral += Number(actual[path] !== source); continue; }
    const original = JSON.parse(source), edited = parse(actual[path]);
    if (owners.includes(path)) {
      if (edited?.dependencies?.[dep] !== version || edited?.devDependencies?.[dep] !== undefined) missed++;
      for (const data of [original, edited]) {
        if (data?.dependencies) delete data.dependencies[dep];
        if (data?.devDependencies) delete data.devDependencies[dep];
      }
    }
    if (!isDeepStrictEqual(edited, original)) collateral++;
  }
  return { missed, collateral, lostPin: parse(actual[sibling])?.devDependencies?.[dep] !== version };
}

export function snapshot(cwd) {
  return Object.fromEntries(readdirSync(cwd, { recursive: true, withFileTypes: true })
    .filter(e => e.isFile() && e.parentPath !== join(cwd, '.git') && !e.parentPath.startsWith(join(cwd, '.git') + '/'))
    .map(e => {
      const path = join(e.parentPath, e.name);
      return [path.slice(cwd.length + 1), readFileSync(path, 'utf8')];
    }));
}
