import { posix } from 'node:path';
import { parseShellCommand } from '../../../src/shell-command.mjs';
import { readBoundedCheckoutText } from '../../../src/adapters/pi/unread-coherence.mjs';

// Predicate only. The graph supplies candidate paths. No script or glob is run here.
export function selects(cwd, command, literalOnly = false) {
  const selectors = [];
  const local = path => /^[\w./ -]+$/.test(path) && !path.startsWith('/') && !path.split('/').includes('..');
  function parse(text, nested = false, forwarded) {
    let base = '.';
    const parsed = parseShellCommand(text, cwd, forwarded);
    if (!parsed || parsed.segments.length > 8) return;
    for (const part of parsed.segments) {
      const [exe, verb, ...args] = part.tokens;
      if (part.masked || part.filters.length || part.expands || part.timeLimited) break;
      if (exe === 'cd' && !args.length && local(verb ?? '')) {
        base = posix.join(base, verb);
        continue;
      }
      if (exe === 'npm' && verb === 'test' && !nested && !literalOnly && base === '.' &&
          (!args.length || args[0] === '--')) {
        const raw = readBoundedCheckoutText(cwd, 'package.json', 32768);
        let scripts;
        try { scripts = JSON.parse(raw)?.scripts; } catch { break; }
        if (typeof scripts?.test === 'string' && !scripts.pretest && !scripts.posttest) {
          parse(scripts.test, true, args.slice(1));
        }
        continue;
      }
      if (exe !== 'node' || verb !== '--test' || args.some(arg => arg.startsWith('-'))) break;
      if (!args.length && !literalOnly) {
        selectors.push(file => {
          const child = posix.relative('/' + base, '/' + file);
          return !child.startsWith('../') && /\.[cm]?js$/.test(child) &&
            (child.split('/').includes('test') || /\.test\.[cm]?js$/.test(child));
        });
      }
      for (const arg of args) {
        if (local(arg)) {
          const path = posix.join(base, arg);
          selectors.push(file => file === path);
        } else if (!literalOnly && local(posix.dirname(arg)) && /^\*\.[\w.]+$/.test(posix.basename(arg))) {
          const directory = posix.join(base, posix.dirname(arg));
          const suffix = posix.basename(arg).slice(1);
          selectors.push(file => posix.dirname(file) === directory && posix.basename(file).endsWith(suffix));
        }
      }
    }
  }
  parse(command);
  return file => selectors.some(matches => matches(file));
}
