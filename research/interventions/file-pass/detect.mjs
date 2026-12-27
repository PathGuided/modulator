import { parseShellCommand } from '../../../src/shell-command.mjs';
import { buildNonVacuousTestNote } from '../../../src/adapters/pi/nonvacuous-test-guard.mjs';

function signature(command, output) {
  const parsed = parseShellCommand(command);
  if (parsed?.segments.length !== 1) return;
  const [seg] = parsed.segments;
  if (seg.masked || seg.expands || seg.filters?.length) return;
  const [node, test, ...args] = seg.tokens;
  if (node !== 'node' || test !== '--test') return;
  const file = args.pop();
  if (!file || !/^[\w./-]+\.[cm]?js$/.test(file)) return;
  if (/^--test-reporter=(?:tap|spec)$/.test(args[0])) args.shift();
  if (args.length !== 1 || !args[0].startsWith('--test-name-pattern=')) return;
  const filter = args[0].slice('--test-name-pattern='.length);
  const lines = output.replace(/\x1b\[[0-9;]*m/g, '').trim().split(/\r?\n/);
  const spec = lines[0]?.replace(/ \([0-9.]+ms\)$/, '') === '✔ ' + file;
  const tap = lines[0] === 'TAP version 13';
  if (!spec && !tap) return;
  const prefix = spec ? 'ℹ ' : '# ';
  if (!['tests 1', 'suites 0', 'pass 1', 'fail 0', 'cancelled 0', 'skipped 0', 'todo 0']
    .every(total => lines.includes(prefix + total))) return;
  if (tap && (!lines.includes('ok 1 - ' + file) || !lines.includes('1..1'))) return;
  return { empty: tap && lines[1] === '1..0', incompatible: spec &&
    /^[A-Za-z0-9 _-]+$/.test(filter) && !file.includes(filter) };
}

export function notices(command, text) {
  const stock = Boolean(buildNonVacuousTestNote(command, text));
  const report = signature(command, text);
  return {
    stock,
    file: stock || !!report,
    tap: stock || !!report?.empty,
    guarded: stock || !!(report?.empty || report?.incompatible),
  };
}

// Post-screen safeguard. Keep the original signature intact for the frozen replay.
export function advisory(command, text) {
  const result = notices(command, text);
  if (!result.guarded || result.stock) return '';
  if (!result.tap && !/^✔ [\w./-]+ \([0-9.]+ms\)\r?\nℹ tests 1\r?\n/.test(text)) return '';
  return '[Modulator] Node reported only the filename as passing. No named match for this filter is visible. Check the current test title or run the test file without the name filter.';
}
