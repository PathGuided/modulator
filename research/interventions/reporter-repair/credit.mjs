import { parseArgs } from 'node:util';
import { parseShellCommand } from '../../../src/shell-command.mjs';

// Same positive option grammar as the reporter panel. The pilot's command
// vocabulary consists entirely of fixed literals. Leave bare discovery alone.
export function typed(command, stock) {
  if (!stock.isTestRun || command === 'node --test') return stock;
  const [node, test, ...args] = parseShellCommand(command).segments[0].tokens;
  const result = { isTestRun: true, isFullSuite: false, testPaths: [] };
  if (node !== 'node' || test !== '--test') return result;
  const arg = { type: 'string', multiple: true };
  try {
    const { values, positionals } = parseArgs({ args, strict: true, allowPositionals: true,
      options: { 'test-reporter': arg, 'test-reporter-destination': arg } });
    const reporters = values['test-reporter'] ?? [];
    const outputs = values['test-reporter-destination'] ?? [];
    if (reporters.length <= 4 && reporters.every(r => /^(tap|spec|dot|junit)$/.test(r)) &&
      outputs.every(d => /^(stdout|stderr)$/.test(d)) &&
      (outputs.length ? outputs.length === reporters.length : reporters.length <= 1) &&
      positionals.every(p => /^test\/[a-z]+\.test\.mjs$/.test(p))) result.testPaths = positionals;
  } catch { /* Selection or an unrecognized option. */ }
  return result;
}
