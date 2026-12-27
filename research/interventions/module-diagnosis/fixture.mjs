import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { measure } from './host.mjs';

const app = 'lib/format.mjs';
const cli = 'bin/export.mjs';
const downstream = 'test/format.test.mjs';
const family = "export const format = value => String(value).trim();";
const main = "import { format } from '../lib/format.mjs';\nexport const emit = row => format(row);";
const hash = '#!/usr/bin/env node\n';
const meta = "export const directory = import.meta.dirname;\n";
const mismatch = { imports: [cli + ' format ' + app] };
const cone = { tests: [downstream] };
const bad = { syntax: [app] };
const broken = { syntax: [cli] };

// Every row changes both files after a baseline pass. The optional test imports
// only the library. Expectations come from the authored patch and consumer.
export const calibration = {
  copy: [family, main, {}],
  relative: [meta + family, main, {}],
};
export const panel = {
  shell: [family, hash + main, {}],
  adapter: [family, main + "\nexport const location = import.meta.url;", {}],
  settings: [family, "import opts from './format.json' with { type: 'json' };\n" + main, {}],
  both: [meta + family, hash + main, {}],
  normal: [family, main + '\nexport const kind = "plain";', {}],
  alias: [family, main + '\nexport { emit as send };', {}],
  dangling: [family, main + '\nexport { writer };', broken],
  early: [family + '\nreturn format;', main, bad],
  duplicate: [family, main + '\nconst format = String;', broken],
  truncated: [family.slice(0, -2), main, bad],
  delimiter: [family, hash + main + '}', broken],
  collision: [meta + family + '\nconst format = Number;', main, bad],
  consumer: [meta + family.replace('format', 'encode'), main, mismatch],
  rename: [family.replace('format', 'serialize'), main, mismatch],
  coverage: [meta + family, main, cone],
  pending: [family, main, cone],
  reject: [family, main + '\nexport const delimit = ;', { ...broken, ...cone }],
  pair: [family + '\nexport { absent };', main + '\nexport { missing };', { syntax: [cli, app] }],
};

export function workspace([library, command, expected], inspect) {
  const cwd = mkdtempSync(join(tmpdir(), 'module-'));
  try {
    const put = (file, text) => {
      mkdirSync(dirname(join(cwd, file)), { recursive: true });
      writeFileSync(join(cwd, file), text + '\n');
    };
    const before = new Map([
      [app, 'export const format = String;\n'],
      [cli, "import { format } from '../lib/format.mjs';\nexport const emit = format;\n"],
    ]);
    for (const [path, source] of before) put(path, source.trimEnd());
    put('bin/format.json', '{}');
    put('lib/archive.mjs', "import { emit } from '../bin/export.mjs';\nexport const archive = rows => rows.map(emit);");
    put('test/math.test.mjs', "import assert from 'node:assert/strict';\nassert.equal(1 + 1, 2);");
    if (expected.tests) put(downstream, "import { format } from '../lib/format.mjs';\nif (format(2) !== '2') throw Error();");
    put(app, library);
    put(cli, command);
    const edited = new Set(before.keys());
    return inspect({ cwd, editedSinceCheck: edited, lastCheckedContent: before,
      allEditedSources: edited, verifiedTestFiles: new Set() });
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
}

export function observe(task, arm, cases = panel) {
  return workspace(cases[task], state => measure(state, arm));
}

export function grade(task, row, cases = panel) {
  const expected = cases[task][2];
  return ['syntax', 'imports', 'tests'].every(key => Array.isArray(row[key]) &&
    JSON.stringify(row[key].toSorted()) === JSON.stringify((expected[key] ?? []).toSorted())) ? 'P' : 'F';
}
