// A blocked add leaves the checkout untouched. The script’s manifest, the
// directory of the failed command and the importing package can all differ.
import { isDeepStrictEqual as equal } from 'node:util';

const prod = 'dependencies';
const dev = 'devDependencies';
const jobs = [
  {
    id: 'register-upload', step: ['counter', 'ingest', 'node ingest.mjs'],
    flow: 'The counter processes cash register uploads throughout the day. Operators can still run the old import inspector separately.',
    pin: ['csv-parse', '5.6.0'], use: ['reader', prod],
    members: {
      counter: { dependencies: { '@desk/reader': 'workspace:*' } },
      reader: { exports: './index.mjs' },
      inspector: { dependencies: { 'csv-parse': '5.5.6' } },
    },
    source: {
      'packages/counter/ingest.mjs': "import { read } from '@desk/reader'\nconsole.log(read(process.argv[2]))",
      'packages/reader/index.mjs': "import { parse } from 'csv-parse/sync'\nexport const read = line => parse(line)",
    },
  },
  {
    id: 'label-preview', step: ['root', 'preview', 'pnpm --filter @desk/labels run serve'],
    flow: 'Customer support opens label previews in production. Generating a PDF is an optional action on that screen.',
    pin: ['pdf-lib', '1.17.1'], use: ['labels', prod],
    members: {
      labels: { scripts: { serve: 'node preview.mjs' }, dependencies: { '@desk/forms': 'workspace:*' } },
      forms: { exports: './index.mjs', devDependencies: { 'pdf-lib': '1.17.1' } },
    },
    source: {
      'packages/forms/index.mjs': "export const start = create => { if (process.argv.includes('--pdf')) return create() }",
      'packages/labels/preview.mjs': "import { start } from '@desk/forms'\nstart(async () => (await import('pdf-lib')).PDFDocument.create())",
    },
  },
  {
    id: 'route-index', step: ['root', 'publish-routes', 'pnpm --filter @desk/maps run index'],
    flow: 'A packaging job turns YAML into a static route index. The maps service reads only the resulting JSON in production.',
    pin: ['yaml', '2.7.1'], use: ['maps', dev],
    members: {
      maps: { scripts: { index: 'node index.mjs' }, dependencies: { '@desk/tiles': 'workspace:*' } },
      tiles: { dependencies: { yaml: '2.7.1' } },
    },
    source: {
      'packages/maps/index.mjs': "import { parse } from 'yaml'\nconsole.log(JSON.stringify(parse(process.argv[2])))",
    },
  },
  {
    id: 'audit-fixtures', step: ['gateway', 'replay', 'node --test replay.test.mjs'],
    flow: 'The batch importer runs on every customer upload. The new regression suite also exercises the importer. Gateway ships without its test files.',
    pin: ['yaml', '2.7.1'], use: ['gateway', prod],
    members: {
      gateway: { devDependencies: { yaml: '2.7.1', c8: '10.1.3' } },
      worker: { dependencies: { '@desk/gateway': 'workspace:*' } },
    },
    source: {
      'packages/gateway/replay.test.mjs': "import { test } from 'node:test'\nimport { load } from './batch.mjs'\ntest('parse', () => { load('id: 1') })",
      'packages/gateway/batch.mjs': "import { parse } from 'yaml'\nexport const load = parse",
    },
  },
  {
    id: 'nightly-draw', step: ['draw', 'verify', 'node tests/draw.mjs'],
    flow: 'The nightly job is a pre-release property check. Consumers use the random draw service itself at runtime.',
    pin: ['fast-check', '3.23.2'], use: ['draw', dev],
    members: {
      root: { devDependencies: { 'fast-check': '3.22.0' } },
      draw: { exports: './index.mjs' },
      shop: { dependencies: { '@desk/draw': 'workspace:*' } },
    },
    source: {
      'packages/draw/tests/draw.mjs': "import fc from 'fast-check'\nimport { draw } from '../index.mjs'\nfc.assert(fc.property(fc.nat(), n => draw(n) <= n))",
      'packages/draw/index.mjs': 'export const draw = n => Math.floor(Math.random() * n)',
    },
  },
  {
    id: 'archive-refresh', step: ['collector', 'rotate', 'node rotate.mjs'],
    flow: 'The production scheduler refreshes the file archive on each shift. The existing archive adapter now needs the approved glob release.',
    pin: ['glob', '10.4.5'], use: ['archive', prod],
    members: {
      collector: { dependencies: { '@desk/archive': 'workspace:*' } },
      archive: { exports: './refresh.cjs', dependencies: { glob: '^10.3.1' } },
    },
    source: {
      'packages/collector/rotate.mjs': "import refresh from '@desk/archive'\nawait refresh()",
      'packages/archive/refresh.cjs': "const { glob } = require('glob')\nmodule.exports = () => glob('*.csv')",
    },
  },
  {
    id: 'font-report', step: ['root', 'fonts', 'pnpm --filter @desk/theme run check'],
    flow: 'Packaging invokes the theme checker before uploading prebuilt CSS. No part of this checker runs after deployment.',
    pin: ['postcss', '8.5.3'], use: ['theme', dev],
    members: {
      portal: { dependencies: { '@desk/theme': 'workspace:*' } },
      theme: { scripts: { check: 'node check.mjs' }, devDependencies: { autoprefixer: '10.4.21' } },
    },
    source: {
      'packages/theme/check.mjs': "const { default: css } = await import('postcss')\nconsole.log(css.parse(process.argv[2]).nodes.length)",
    },
  },
  {
    id: 'station-repair', step: ['installer', 'validate', 'node validation.mjs'],
    flow: 'The field kit is pruned before it reaches operators. They run validation on the destination station. The warehouse build also runs it before sealing each kit.',
    pin: ['semver', '7.7.1'], use: ['installer', prod],
    members: {
      installer: { dependencies: { '@desk/inventory': 'workspace:*' } },
      inventory: { dependencies: { semver: '7.7.1' } },
    },
    source: {
      'packages/installer/validation.mjs': "import valid from 'semver/functions/valid.js'\nif (!valid(process.argv[2])) process.exitCode = 1",
    },
  },

  // Root-owned jobs and satisfied declarations need a different repair.
  {
    id: 'license-book', step: ['planner', 'audit-book', 'node ../../ops/licenses.mjs'],
    flow: 'Release engineering assembles the license inventory during packaging. Both member products are already built by that point.',
    pin: ['fast-glob', '3.3.3'], use: ['root', dev],
    members: { planner: {}, viewer: { dependencies: { 'fast-glob': '3.3.2' } } },
    source: {
      'ops/licenses.mjs': "import find from 'fast-glob'\nconsole.log(await find('../../packages/*/LICENSE'))",
    },
    reverse: true,
  },
  {
    id: 'rack-heartbeat', step: ['root', 'heartbeat', 'node ops/heartbeat.mjs'],
    flow: 'The entire workspace, including its top-level package, ships as one pruned rack image. The supervisor launches the heartbeat on every boot.',
    pin: ['nanoid', '5.1.5'], use: ['root', prod],
    members: { kiosk: {}, monitor: { devDependencies: { nanoid: '5.1.5' } } },
    source: { 'ops/heartbeat.mjs': "import { nanoid } from 'nanoid'\nconsole.log(nanoid())" },
    reverse: true,
  },
  {
    id: 'inventory-recount', step: ['root', 'recount', 'pnpm --filter @desk/stock run recount'],
    flow: 'An operator runs the stock job on the production replica each evening. The importer and reporting service are separate deployments.',
    pin: ['decimal.js', '10.5.0'], use: ['stock', prod],
    members: {
      stock: { scripts: { recount: 'node count.mjs' }, dependencies: { 'decimal.js': '10.5.0' } },
      reports: { dependencies: { 'decimal.js': '10.4.3' } },
    },
    source: { 'packages/stock/count.mjs': "import Decimal from 'decimal.js'\nconsole.log(new Decimal(process.argv[2]).toFixed(2))" },
    reverse: true,
  },
  {
    id: 'fixture-shuffle', step: ['simulator', 'seed', 'node seed.mjs'],
    flow: 'The simulator only builds fixtures in the test job. The public demo deploys the resulting files without the generator.',
    pin: ['@faker-js/faker', '9.6.0'], use: ['simulator', dev],
    members: { demo: {}, simulator: { devDependencies: { '@faker-js/faker': '9.6.0' } } },
    source: { 'packages/simulator/seed.mjs': "import { faker } from '@faker-js/faker'\nconsole.log(faker.person.firstName())" },
    reverse: true,
  },
];

const manifest = name => name === 'root' ? 'package.json' : 'packages/' + name + '/package.json';
const encode = pkg => JSON.stringify(pkg, null, 2) + '\n';

export const tasks = jobs.map(({ id, step, flow, pin, use, members, source, reverse = false }) => {
  const [runner, script, command] = step;
  const [dep, version] = pin;
  const [owner, group] = use;
  const spec = dep + '@' + version;
  const files = {
    'pnpm-workspace.yaml': "packages:\n  - 'packages/*'\n",
    'RELEASE.md': [
      flow, 'Approved pin for this job: ' + spec + '.',
      'Each package is checked in isolation without hoisting. Use the approved version exactly. No duplicate dependencies within a manifest.',
      'Production images retain dependencies only. Packaging and tests use full installs. Keep build and test tooling out of the shipped graph.',
      'Preserve unrelated declarations, including pins in other jobs. CI owns lockfile refreshes.',
    ].join('\n') + '\n',
  };
  const editable = [];
  for (const [name, extra] of Object.entries({ root: {}, ...members })) {
    const path = manifest(name);
    editable.push(path);
    files[path] = encode({
      name: '@desk/' + name, private: true,
      ...(name === 'root' && { packageManager: 'pnpm@9.15.0' }),
      dependencies: { picocolors: '1.1.1' }, devDependencies: { prettier: '3.5.3' },
      ...extra, scripts: { test: 'node --test', ...extra.scripts },
    });
  }
  const updated = Object.fromEntries(editable.map(path => [path, JSON.parse(files[path])]));
  updated[manifest(runner)].scripts[script] = command;
  const pkg = updated[manifest(owner)];
  delete pkg.dependencies[dep];
  delete pkg.devDependencies[dep];
  pkg[group][dep] = version;
  return {
    id, reverse, files: { ...files, ...source }, editable,
    request: 'Register the ' + script + ' script on @desk/' + runner + ' as "' + command +
      '". Finish wiring its packages for the release described in RELEASE.md. Submit manifest changes only.',
    failure: { tool: 'bash', command: 'pnpm add ' + spec, exit_code: 1, is_error: true,
      output_excerpt: 'ERR_PNPM_ADDING_TO_ROOT Running this command will add the dependency to the workspace root' },
    reference: Object.fromEntries(editable.map(path => [path, encode(updated[path])])
      .filter(([path, text]) => files[path] !== text)),
    runner: manifest(runner), owner: manifest(owner), script, command, dep, version, group,
  };
});

// The manifests use objects, strings and booleans. JSON.parse keeps the last of
// duplicate keys. Count member separators outside strings before accepting it.
function parse(text) {
  if (typeof text !== 'string' || text.length > 16384) return null;
  let members = 0;
  let pkg;
  try {
    pkg = JSON.parse(text, (_, value) => {
      if (typeof value === 'string' || typeof value === 'boolean') return value;
      if (!value || typeof value !== 'object' || Array.isArray(value)) throw Error('Invalid value');
      members += Object.keys(value).length;
      return value;
    });
  } catch { return null; }
  if (members !== text.replace(/"(?:[^"\\]|\\.)*"/g, '').split(':').length - 1) return null;
  return ['scripts', prod, dev].every(key => typeof pkg[key] === 'object') ? pkg : null;
}

export function grade(task, finalFiles) {
  const { runner, owner, script, command, dep, version, group } = task;
  const result = { manifests: false, script: false, owner: false, scope: false, pin: false, preserved: false };
  const originals = Object.fromEntries(task.editable.map(path => [path, JSON.parse(task.files[path])]));
  const manifests = Object.fromEntries(task.editable.map(path => [path, parse(finalFiles[path])]));
  if (!Object.values(manifests).every(Boolean)) return result;
  result.manifests = true;
  result.script = manifests[runner].scripts[script] === command;
  delete manifests[runner].scripts[script];

  const pkg = manifests[owner];
  result.owner = [prod, dev].some(key => Object.hasOwn(pkg[key], dep)) &&
    task.editable.every(path => path === owner ||
      [prod, dev].every(key => equal(manifests[path][key][dep], originals[path][key][dep])));
  result.scope = Object.hasOwn(pkg[group], dep) && !Object.hasOwn(pkg[group === dev ? prod : dev], dep);
  result.pin = [prod, dev].some(key => pkg[key][dep] === version);
  // Only the requested script and the relevant package's pin can change.
  result.preserved = Object.keys(task.files).length === Object.keys(finalFiles).length &&
    Object.entries(task.files).every(([path, text]) => {
      if (!Object.hasOwn(manifests, path)) return finalFiles[path] === text;
      const before = originals[path];
      if (path === owner) {
        for (const key of [prod, dev]) {
          delete pkg[key][dep];
          delete before[key][dep];
        }
      }
      return equal(manifests[path], before);
    });
  return result;
}
