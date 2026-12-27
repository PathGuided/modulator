import { buildExceptionContractNote } from '../../../src/adapters/pi/exception-contract-guard.mjs';
import { formatModulatorNotes } from '../../../src/adapters/reminder-format.mjs';

// Replay only. Production would use the detector's structured fields, not
// parse text. Reject anything outside a single host-generated fixture note.
export function extract(text) {
  const match = text.match(/\[Modulator: (?:Uncaught Nullable->Throw Transition|Exception-Boundary Drift)\] ([^\n]+)\n((?:>   - [^\n]+(?:\n|$))+)/);
  if (!match) {
    if (/\[Modulator: (?:Uncaught Nullable|Exception-Boundary)/.test(text)) throw Error('Invalid note');
    return null;
  }
  const fields = /^`(\w+)` \(([\w/.-]+)\) (?:failure contract changed from returning null\/false to throwing (\w+)|thrown error contract changed \((\w+) -> (\w+)\)), leaving (\d+)/.exec(match[1]);
  if (!fields) throw Error('Unsupported contract');
  const sites = [...match[2].matchAll(/^>   - ([\w/.-]+):\d+ \(via `(\w+)`\): /gm)]
    .map(([, path, alias]) => ({ path, alias }));
  if (sites.length !== Number(fields[6])) throw Error('Missing site');
  return { fn: fields[1], producer: fields[2], from: fields[4], error: fields[3] ?? fields[5], sites };
}

// Match only a small, complete adapter module with one named import and a
// synchronous lookup. Refuse extra logic, comments, ambiguous bindings and
// indirect imports. The only accepted new binding is the producer's class.
const literal = /^(?:\d{1,5}|'[\w-]+')$/;
const compact = code => code.trim().replace(/\s+/g, ' ');
export function positive(note, site, before, after) {
  const { fn, producer, error } = note;
  const { path, alias } = site;
  if (note.from || !Object.hasOwn(before, path) || !Object.hasOwn(after, path)) return false;
  // A line terminator immediately after return changes JavaScript semantics.
  if ([before[path], after[path]].some(s => /\breturn[^\S\r\n]*[\r\n]|[\u2028\u2029]/.test(s))) return false;
  const old = compact(before[path]);
  const found = /^import \{ (\w+)(?: as (\w+))? \} from '(\.\/[\w.-]+)'; export function (\w+)\((\w+)\) \{ const (\w+) = (\w+)\((\w+)\); if \((\w+) === null\) return ([^ ;]+); return (\w+)\.(\w+); \}$/.exec(old);
  if (!found || !literal.test(found[10])) return false;
  const [, source, renamed, spec, handler, arg, result, call, input, tested, fallback, accessed, field] = found;
  const resolved = path.slice(0, path.lastIndexOf('/') + 1) + spec.slice(2);
  if (producer !== resolved || fn !== source || (renamed ?? source) !== alias || call !== alias ||
      input !== arg || tested !== result || accessed !== result) return false;
  const module = after[producer];
  if (!module?.includes('export class ' + error + ' extends Error') ||
      new Set([alias, handler, arg, result, error]).size !== 5) return false;
  const next = compact(after[path]);
  const variable = / catch \((\w+)\) \{/.exec(next)?.[1];
  if (!variable || variable === error) return false;
  const imports = renamed ? source + ' as ' + renamed : source;
  const expected = `import { ${imports}, ${error} } from '${spec}';
    export function ${handler}(${arg}) {
      let ${result};
      try { ${result} = ${call}(${arg}); }
      catch (${variable}) {
        if (${variable} instanceof ${error}) return ${fallback};
        throw ${variable};
      }
      return ${result}.${field};
    }`;
  return next === compact(expected);
}

export function select(arm, { note, cwd, before, after }) {
  if (!note) return [];
  let sites = note.sites;
  if (arm === 'refresh') {
    const p = note.producer;
    const final = buildExceptionContractNote(cwd, p, before[p], after[p]);
    const current = final ? extract(formatModulatorNotes(final.text)).sites : [];
    sites = sites.filter(site => current.some(c => c.path === site.path));
  } else if (arm === 'typed') {
    sites = sites.filter(site => !after[site.path].includes('instanceof ' + note.error));
  } else if (arm === 'positive') {
    sites = sites.filter(site => !positive(note, site, before, after));
  } else if (arm !== 'stock') throw Error('Unknown policy');
  return sites.map(site => site.path).sort();
}
