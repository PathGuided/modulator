import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { posix } from 'node:path';
import * as stock from '../../../src/adapters/pi/witness.mjs';

export const arms = ['stock', 'relative', 'entry', 'member', 'direct'];
const target = new URL('../../../src/adapters/pi/witness.mjs?scope-study', import.meta.url);
const hooks = registerHooks({
  load(url, context, next) {
    const mod = next(url, context);
    if (url !== target.href) return mod;
    let code = String(mod.source);
    function swap(before, after, count = 1) {
      assert.equal(code.split(before).length, count + 1);
      code = code.replaceAll(before, after);
    }
    // Query a second in-memory instance of the same formatter, replacing
    // only the import base and the decision to include individual edges.
    swap('resolveProbeCheckoutCone(witness.code, filesMap)',
      'resolveProbeCheckoutCone(witness.code, filesMap, witness.relDest)', 2);
    swap('function resolveProbeCheckoutCone(probeCode, filesMap)',
      'function resolveProbeCheckoutCone(probeCode, filesMap, destination)');
    swap("const entryFile = resolveCheckoutRelPath('', spec, fileSet);",
      'const entryFile = globalThis.studyEntry(destination, im[2], fileSet);');
    swap('const subDef = resolveExportDef(targetP, subM[1], filesMap);',
      'if (!globalThis.studyInclude(curDef, local)) continue;\n            const subDef = resolveExportDef(targetP, subM[1], filesMap);');
    return { ...mod, source: code };
  },
});
const shadow = await import(target);
hooks.deregister();

export function entry(destination, spec, files) {
  if (!destination || !/^\.{1,2}\//.test(spec) || ![spec, destination].every(p =>
    /^[\w./-]+$/.test(p) && !p.startsWith('/')) || destination.split('/').includes('..')) return null;
  const path = posix.join(posix.dirname(destination), spec);
  return !path.startsWith('../') && files.has(path) ? path : null;
}

export function direct(def, local) {
  if (!/^[A-Za-z_]\w*$/.test(local)) return false;
  const header = def.source.split('\n').slice(def.line - 1).join('\n').split('{', 1)[0];
  const name = new RegExp('\\b' + local + '\\b', 'g');
  if (header.match(name)) return false;
  const body = def.body.replace(/\/\*[^]*?\*\/|\/\/[^\n]*|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|`(?:\\.|[^`\\])*`/g, ' ');
  const hits = [...body.matchAll(name)];
  if (hits.length !== 1) return false;
  const index = hits[0].index;
  const before = body.slice(0, index).trimEnd();
  const after = body.slice(index + local.length).trimStart();
  return after.startsWith('(') && !before.endsWith('.') && !/\bfunction$/.test(before);
}

export function locations(line) {
  return [...new Set([...line.matchAll(/([\w./-]+\.mjs):L(\d+)/g)].map(m => m[1] + ':' + m[2]))].sort();
}

export function compare(found, cwd) {
  assert(!globalThis.studyEntry && !globalThis.studyInclude);
  globalThis.studyEntry = entry;
  try {
    return arms.map(arm => {
      globalThis.studyInclude = (def, local) => {
        if (arm === 'member') return /^[A-Za-z_]\w*$/.test(local) &&
          new RegExp('(?<![.\\w$])' + local + '\\s*\\(').test(def.body);
        return arm === 'relative' || (arm === 'direct' && direct(def, local));
      };
      const formatter = arm === 'stock' ? stock : shadow;
      const messages = [formatter.formatWitnessMessage(found, { cwd }), formatter.formatReplayMessage(found, 1, { cwd })];
      const lines = messages.map(message => message.split('\n').find(l => l.startsWith('Checkout target cone: ')) ?? '');
      assert.equal(lines[0], lines[1]);
      return { paths: locations(lines[0]), bytes: Buffer.byteLength(lines[0]) };
    });
  } finally {
    delete globalThis.studyEntry;
    delete globalThis.studyInclude;
  }
}
