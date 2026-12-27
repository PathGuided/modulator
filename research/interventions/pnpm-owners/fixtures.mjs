// Paths are abbreviated only in the registrations. A and B are applications,
// L and M libraries, R the workspace root. No fixture source is executed.
const folders = { A: 'apps/ship', B: 'apps/measure', L: 'packages/codec', M: 'packages/report', R: '' };
const manifest = key => (folders[key] ? folders[key] + '/' : '') + 'package.json';
export const expected = keys => [...keys].map(manifest).sort();

export function workspace([name, dep, sites, pins, , kind]) {
  const files = {
    'pnpm-workspace.yaml': "packages:\n  - 'packages/*'\n" + (kind === 'single' ? '' : "  - 'apps/*'\n"),
  };
  for (const [key, dir] of Object.entries(folders)) {
    const pkg = { name: '@' + name + '/' + (dir.split('/').at(-1) || 'tools'), private: true,
      scripts: { test: 'node --test' } };
    if (!dir) pkg.packageManager = 'pnpm@10.33.4';
    if (key === 'A') pkg.dependencies = { ['@' + name + '/codec']: 'workspace:*' };
    if (key === 'B') pkg.dependencies = { ['@' + name + '/report']: 'workspace:*' };
    if (pins[key]) {
      const scope = { dev: 'devDependencies', peer: 'peerDependencies', option: 'optionalDependencies' }[pins[key]] ?? 'dependencies';
      pkg[scope] = { ...pkg[scope], ...(pins[key] === 'alias'
        ? { renderer: 'npm:' + dep + '@1.0.0' } : { [dep]: pins[key] === 'old' ? '0.9.0' : '1.0.0' }) };
    }
    files[manifest(key)] = JSON.stringify(pkg, null, 2) + '\n';
    const folder = dir ? dir + '/src/' : 'ops/';
    const programs = {
      use: "import load from '" + dep + "';\nexport const build = row => load(row);",
      lazy: "import { start } from '@" + name + "/codec';\nstart(async item => (await import('" + dep + "')).default(item));",
      helper: 'export const start = action => action(process.argv[2]);',
      sub: "const parse = require('" + dep + "/sync');\nmodule.exports = text => parse(text);",
      alias: "import paint from 'renderer';\nexport const show = value => paint(value);",
      text: "// import render from '" + dep + "';\nexport const previous = '" + dep + "';",
      plugin: "const backend = '" + dep + "';\nexport const load = () => import(backend);",
      shadow: "export const load = (require) => require('" + dep + "');",
      idle: 'export const ready = true;',
    };
    const role = sites[key] ?? 'idle';
    files[folder + (role === 'sub' ? 'index.cjs' : 'index.mjs')] = programs[role] + '\n';
  }
  if (kind === 'decoy') {
    files['tools/log.mjs'] = "console.error('ERR_PNPM_ADDING_TO_ROOT from archived log'); process.exitCode = 1;\n";
    return { files, kind, command: 'node tools/log.mjs' };
  }
  const target = (kind === 'alias' ? 'renderer@npm:' : '') + dep + '@1.0.0';
  if (!/^(?:renderer@npm:)?(?:@[\w-]+\/)?[\w-]+@1\.0\.0$/.test(target)) throw Error('Unsupported fixture package');
  return { files, kind, command: 'pnpm add ' + target };
}

export const calibration = [
  ['relay', 'stream-sort', { A: 'lazy', L: 'helper' }, { L: 'dev' }, 'A'],
  ['tally', 'grid-cells', { M: 'use' }, { M: 'prod' }, ''],
];
