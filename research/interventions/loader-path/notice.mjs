import { posix } from 'node:path';
import { parseShellCommand } from '../../../src/shell-command.mjs';

export const arms = ['stock','failure','sibling','nested','literal','joined'];
const clean = path => typeof path === 'string' && path.length <= 384 &&
  /^\/[\w.-]+(?:\/[\w.-]+)*$/.test(path) && !path.split('/').some(s => s === '.' || s === '..');

// Only a literal prefix of the shell input. No expansion or claim of execution.
function roots(command) {
  const head = command.slice(0,32768).split(/[;\n]/,1)[0];
  if (/["'`$(){}\\|]/.test(head)) return [];
  const result = [];
  for (const clause of head.split(/\s+&&\s+/)) {
    const prefix = clause.split(/\s+\d*>>?/,1)[0].trim();
    const segments = parseShellCommand(prefix)?.segments;
    if (segments?.length !== 1) continue;
    const tokens = segments[0].tokens;
    if (!tokens.length) continue;
    const kind = posix.basename(tokens[0]) === 'configure' ? '--prefix' :
      tokens[0] === 'make' && tokens[1] === 'install' ? 'DESTDIR' : null;
    if (!kind) continue;
    const args = tokens.filter(t => t.startsWith(kind+'='));
    if (args.length !== 1) continue;
    const path = args[0].slice(kind.length+1);
    if (clean(path)) result.push({ kind,path });
  }
  return result;
}

// A spelling convention in the public macOS reports. Never resolve a
// filesystem alias or assume the directories really share identity.
export const spelling = s => s.replace(/^\/private\/tmp\//,'/tmp/');

export function diagnostics(text) {
  if (text.length > 65536) return [];
  const records = [];
  const lines = text.split(/\r?\n/);
  for (const [i,line] of lines.entries()) {
    const library = /^dyld\[\d+\]: Library not loaded: (\S+)$/.exec(line)?.[1];
    if (!clean(library)) continue;
    const app = /^\s*Referenced from: (?:<[\da-fA-F-]+> )?(\S+)$/.exec(lines[i+1])?.[1];
    const reason = /^\s*Reason: tried: (.+)$/.exec(lines[i+2])?.[1];
    if (!clean(app) || !reason?.includes("'" + library + "' (no such file)")) continue;
    const name = posix.basename(library);
    if (!/^[A-Za-z][\w.-]{0,74}\.dylib$/.test(name) ||
        posix.basename(posix.dirname(library)) !== 'lib' || posix.basename(posix.dirname(app)) !== 'bin') continue;
    const root = posix.dirname(posix.dirname(app));
    const original = posix.dirname(posix.dirname(library));
    const candidate = posix.join(root,'lib',name);
    if (root === '/' || original === '/' || spelling(root) === spelling(original) ||
        reason.includes(candidate) || reason.includes(spelling(candidate))) continue;
    records.push({ root,original,candidate,app,library });
  }
  return records;
}

// Input consists only of existing command and result strings, never paths
// to read. A notice names a relative layout and does not repeat raw roots.
export function observer(arm) {
  let history = [];
  const seen = new Set();
  return ({ command,text,isError }) => {
    const notes = [];
    for (const d of diagnostics(text)) {
      const key = d.app+'\n'+d.library;
      if (seen.has(key) || seen.size >= 4 || arm === 'stock') continue;
      const nested = d.root.endsWith(d.original);
      const normalize = arm === 'literal' ? value => value : spelling;
      const match = history.flat().findLast(({ kind,path }) =>
        kind === '--prefix' ? normalize(path) === normalize(d.root) : normalize(path + d.original) === normalize(d.root));
      if (arm === 'nested' && !nested) continue;
      if ((arm === 'joined' || arm === 'literal' || arm === 'failure') && !match) continue;
      if (arm === 'failure' && !isError) continue;
      const anchor = arm === 'joined' || arm === 'literal' || arm === 'failure' ? ' Earlier ' + match.kind + ' matches this layout.' : '';
      const label = 'Loader report shows different library and program prefixes.' + anchor +
        ' Unverified sibling relative to bin is ../lib/' + posix.basename(d.library) + '.';
      notes.push({ key,candidate:d.candidate,label });
      seen.add(key);
    }
    history = [...history,roots(command)].slice(-64);
    return notes;
  };
}
