import { parseArgs } from 'node:util';
import { posix } from 'node:path';
import { parseShellCommand } from '../../../src/shell-command.mjs';
import { classifyVerifiedTestsFromCommand } from '../../../src/adapters/pi/rothermel-verify.mjs';

export const arms = ['stock', 'abstain', 'simple', 'drop', 'typed'];
const literal = s => /^[\w./ -]+\.[cm]?js$/.test(s) && !/^[-/]/.test(s) && !s.split('/').includes('..');
function typed(args) {
  const value = { type: 'string', multiple: true };
  try {
    const { values, positionals } = parseArgs({ args, allowPositionals: true, strict: true,
      options: { 'test-reporter': value, 'test-reporter-destination': value } });
    const reporters = values['test-reporter'] ?? [];
    const outputs = values['test-reporter-destination'] ?? [];
    if (reporters.length > 4 || !reporters.every(v => /^(tap|spec|dot|junit)$/.test(v)) ||
        !outputs.every(v => /^(stdout|stderr)$/.test(v)) ||
        (outputs.length ? outputs.length !== reporters.length : reporters.length > 1)) return [];
    return positionals;
  } catch {
    return [];
  }
}

export function credits(command, arm) {
  if (arm === 'stock') {
    const { isFullSuite, testPaths } = classifyVerifiedTestsFromCommand(command);
    return new Set(isFullSuite ? ['__FULL__'] : testPaths);
  }
  const parts = parseShellCommand(command)?.segments;
  if (parts?.length !== 1) return new Set();
  const [part] = parts;
  const [exe, test, ...args] = part.tokens;
  if (!/^node\s/.test(part.raw) || exe !== 'node' || test !== '--test' || args.length > 32 ||
      part.filters.length || part.masked || part.expands || part.dynamicPath) return new Set();
  // Direct literal commands only. In this subset any flag stops the earlier selector.
  const files = arm === 'typed' ? typed(args)
    : arm === 'drop' ? args.filter(literal)
    : arm === 'simple' ? args.filter(s => !/^--test-reporter=(spec|tap)$/.test(s))
    : args;
  return new Set(files.every(literal) ? files.map(s => posix.normalize(s)) : []);
}
