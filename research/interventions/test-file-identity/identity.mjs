import { posix } from 'node:path';
import { parseShellCommand, testCheckKey } from '../../../src/shell-command.mjs';

// Only the grammar exercised by this screen. Keep the original command key
// for wrappers, pipelines, environment assignments and uncertain targets.
function target(command) {
  const segments = parseShellCommand(command)?.segments;
  if (!segments || segments.length > 2 ||
      segments.some(s => s.masked || s.expands || s.dynamicPath || s.filters.length)) return null;
  let cwd = '.';
  if (segments.length === 2) {
    const [tool, dir, ...extra] = segments[0].tokens;
    if (!/^cd\s/.test(segments[0].raw) || tool !== 'cd' || !dir || extra.length ||
        dir.startsWith('-') || dir.split('/').includes('..')) return null;
    cwd = posix.normalize(dir).replace(/\/$/, '');
  }
  if (!/^node\s/.test(segments.at(-1).raw)) return null;
  const [tool, ...args] = segments.at(-1).tokens;
  const file = args.pop();
  if (tool !== 'node' || !args.includes('--test') || !/\.[cm]?js$/.test(file) || file.startsWith('-')) return null;
  if (!args.every(a => /^(--test|--test-concurrency=[1-9]\d*|--test-reporter=(spec|tap))$/.test(a))) return null;
  if (![cwd, file].every(p => /^[\w. /-]+$/.test(p) && !p.startsWith('/') && !p.split('/').includes('..'))) return null;
  return { cwd, file: posix.join(cwd, file) };
}

export function identity(arm, command, label) {
  if (arm === 'name') return label;
  const resolved = arm === 'command' ? null : target(command);
  if (!resolved) return JSON.stringify(['command', testCheckKey(command), label]);
  const { cwd, file } = resolved;
  return JSON.stringify(['file', file, arm === 'directory' ? cwd : null, label]);
}
