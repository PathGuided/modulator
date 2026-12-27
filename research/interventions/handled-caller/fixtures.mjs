import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';

// All services use two flat adapters with different fallback values. Each
// row gives a record type, selected field and independent response policies.
const services = {
  mutant1: ['Bin', 'name', 'wrong-module', 'valid'],
  mutant2: ['Bin', 'name', 'wrong-status', 'valid'],
  mutant3: ['Bin', 'name', 'rethrow', 'valid'],
  mutant4: ['Bin', 'name', 'swallow', 'valid'],
  mutant5: ['Bin', 'name', 'asi', 'valid'],
  calibration1: ['Account', 'name', 'valid', 'valid'],
  calibration2: ['Locale', 'tag', 'none', 'none'],
  dispatch: ['Carrier', 'code', 'valid', 'valid'],
  alias: ['Team', 'id', 'alias', 'valid'],
  option: ['Flavor', 'slug', 'valid', 'none'],
  bundle: ['Package', 'label', 'alias', 'alias'],
  archive: ['Backup', 'owner', 'asi', 'valid'],
  search: ['Topic', 'title', 'none', 'none'],
  reminder: ['Member', 'name', 'valid', 'wrong-status'],
  theme: ['Palette', 'color', 'wrong-module', 'alias'],
  checkout: ['Cart', 'total', 'rethrow', 'valid'],
  event: ['Artist', 'handle', 'valid', 'comment'],
  message: ['Mailbox', 'alias', 'equivalent', 'valid'],
  report: ['Author', 'login', 'swallow', 'none'],
  grant: ['Client', 'uri', 'rename-comment', 'none'],
};
export const calibration = ['calibration1', 'calibration2'];

export function service(id) {
  const [entity, field, first, second] = services[id];
  const path = id + '/repository.mjs';
  const error = entity + 'Missing';
  const oldError = entity + 'Unknown';
  const fn = 'fetch' + entity;
  const rename = first === 'rename-comment';
  const origin = rename ? 'throw new ' + oldError + '();' : 'return null;';
  const before = {
    [path]: `export class ${error} extends Error {}
export class ${oldError} extends Error {}
export function ${fn}(input) {
  if (input === undefined) ${origin}
  if (input instanceof Error) throw input;
  return input;
}
`,
    [id + '/remote.mjs']: `export class ${error} extends Error {}\n`,
  };
  const calls = [];
  const after = {};
  const fallbacks = {};
  const change = (target, oldText, newText) => {
    const current = after[target] ?? before[target];
    assert.equal(current.split(oldText).length, 2);
    after[target] = current.replace(oldText, newText);
    calls.push({ path: target, edits: [{ oldText, newText }] });
  };
  change(path, origin, 'throw new ' + error + '();');
  const adapters = [['http', first, 404], ['sync', second, 'deferred']];
  for (const [kind, shape, value] of adapters) {
    const target = id + '/' + kind + '.mjs';
    fallbacks[target] = value;
    const fallback = typeof value === 'number' ? String(value) : "'" + value + "'";
    const alias = shape === 'alias' ? 'load' : fn;
    const binding = alias === fn ? fn : fn + ' as ' + alias;
    const name = kind === 'http' ? 'show' : 'sync';
    const imported = `import { ${binding}${rename ? ', ' + oldError : ''} } from './repository.mjs';`;
    const lookup = `  const data = ${alias}(input);
  if (data === null) return ${fallback};`;
    const existing = `  let data;
  try { data = ${alias}(input); }
  catch (ex) {
    if (ex instanceof ${oldError}) return ${fallback};
    throw ex;
  }`;
    before[target] = `${imported}
export function ${name}(input) {
${rename ? existing : lookup}
  return data.${field};
}
`;
    if (shape === 'none') continue;
    if (shape.endsWith('comment')) {
      change(target, imported, imported + ' // TODO: handle ' + error);
      continue;
    }
    const newImport = shape === 'wrong-module'
      ? imported + '\n' + `import { ${error} } from './remote.mjs';`
      : `import { ${binding}, ${error} } from './repository.mjs';`;
    change(target, imported, newImport);
    const returned = shape === 'wrong-status' ? '410' : fallback;
    const action = shape === 'rethrow' ? 'throw ex;' :
      (shape === 'asi' ? 'return\n      ' : 'return ') + returned + ';';
    const branch = shape === 'equivalent' ? '{ ' + action + ' }' : action;
    change(target, lookup, `  let data;
  try { data = ${alias}(input); }
  catch (ex) {
    if (ex instanceof ${error}) ${branch}
    ${shape === 'swallow' ? 'return null;' : 'throw ex;'}
  }`);
  }
  return { before, after: { ...before, ...after }, calls, fallbacks, field };
}

// Only execute authored files. None of the code comes from Pi or its output.
export async function gradeService(id) {
  const { after, fallbacks, field } = service(id);
  const dir = mkdtempSync(join(tmpdir(), 'adapter-validation-'));
  const broken = [];
  try {
    for (const [path, text] of Object.entries(after)) {
      mkdirSync(dirname(join(dir, path)), { recursive: true });
      writeFileSync(join(dir, path), text);
    }
    for (const [path, value] of Object.entries(fallbacks)) {
      const adapter = await import(pathToFileURL(join(dir, path)));
      const run = adapter.show ?? adapter.sync;
      assert.equal(run({ [field]: 'present' }), 'present');
      let missing, propagated = false;
      try { missing = run(undefined); } catch (e) { assert.ok(e instanceof Error); }
      const upstream = Error('unavailable');
      try { run(upstream); } catch (e) { propagated = e === upstream; }
      if (missing !== value || !propagated) broken.push(path);
    }
    return broken.sort();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
