// Deterministic $0-LLM (<2ms) Popper/Mayo non-vacuous & unmasked test verification guard.
// Flags two silent false-green traps on exit-0 test commands in active Pi builds:
//   1. Exit-code-masked test commands (pipes without pipefail, trailing `|| true`, trailing `; cmd`).
//   2. Explicit vacuous 0-test runs (`ℹ tests 0`, `0 tests, 0 failures`, `collected 0 items`,
//      `running 0 tests`, `[no test files]`, `[no tests to run]`, `testing: warning: no tests to run`, `No tests found`).

import { splitShellCommand } from '../../shell-command.mjs';

const RE_TEST_COMMAND =
  /(?:^|[\s;&|])(?:node\s+--test|npm\s+(?:run\s+)?test|pnpm\s+(?:run\s+)?test|yarn\s+test|vitest\b|jest\b|mocha\b|pytest\b|python3?\s+-m\s+(?:pytest|unittest)|uv\s+run\s+(?:--\S+\s+)*(?:python3?\s+-m\s+|-m\s+)?(?:pytest|unittest)\b|mix\s+test\b|cargo\s+test\b|go\s+test\b)/;

const RE_VACUOUS_ZERO_OUTPUT =
  /(?:ℹ|#)\s*tests\s+0\b|\b0 tests,\s*0 failures\b|\bcollected 0 items\b|\bno tests ran\b|\brunning 0 tests\b|\bRan 0 tests\b|\[no test files\]|\[no tests to run\]|testing:\s*warning:\s*no tests to run|\bNo tests found\b/i;

// `go test` prints one `ok <package> <time>` line for each package whose tests ran.
const RE_NONZERO_EXECUTED =
  /(?:ℹ|#)\s*tests\s+[1-9]\d*\b|\b[1-9]\d*\s+tests?,\s*\d+\s+failures?\b|\b[1-9]\d*\s+passed\b|\brunning [1-9]\d* tests?\b|\bRan [1-9]\d* tests?\b|^[ \t]*(?:✔|✖|ok \d+|not ok \d+|PASS\b|FAIL\b)|^ok[ \t]+\S+[ \t]+(?:\(cached\)|[\d.]+s)(?!.*\[no tests to run\])/m;

function stripShellHeredocsAndQuotes(command) {
  const lines = String(command ?? '').split(/\r?\n/);
  const kept = [];
  let heredocEnd = null;

  for (const line of lines) {
    if (heredocEnd !== null) {
      if (line.replace(/^\t+/, '').trim() === heredocEnd) {
        heredocEnd = null;
      }
      continue;
    }
    const hd = /<<-?\s*['"]?([A-Za-z_][A-Za-z0-9_]*)['"]?/.exec(line);
    if (hd) {
      heredocEnd = hd[1];
    }
    kept.push(line);
  }

  return kept
    .join('\n')
    .replace(/'[^']*'/g, "''")
    .replace(/"(?:\\.|[^"\\])*"/g, '""');
}

// Single quotes and backslashes can make a dollar sign literal.
const quotedOrEscaped = /\\.|'[^']*'|"(?:\\.|[^"\\])*"/g;
const visibleArgs = (text) => text.replace(quotedOrEscaped,
  part => part.startsWith('"') ? part.replace(/\\./g, '-') : '-');

function printsTestStatus(text) {
  if (!visibleArgs(text).includes('$?')) return false;
  // A redirect on the reporter can hide the status even when the runner's log is shown.
  if (/[<>]/.test(text.replace(quotedOrEscaped, ''))) return false;
  if (/^echo\s/.test(text)) return true;

  // printf can store the result with -v or ignore extra arguments without a conversion.
  const format = /^printf\s+('[^']*'|"(?:\\.|[^"\\])*"|[^\s'"]+)(?=\s|$)/.exec(text)?.[1];
  return Boolean(format && (visibleArgs(format).includes('$?') || /%[sdiu]/.test(format.replace(/%%/g, ''))));
}

// Only exempt a status printed right after the runner, or a direct capture followed by an expansion of the same value.
// Leave ambiguous shell constructs to the usual masking checks.
function reportsTestStatus(cmd) {
  if (!cmd.includes('$?')) return false;
  const parsed = splitShellCommand(cmd);
  if (!parsed || parsed.nested) return false;
  const { commands } = parsed;
  const runner = commands.findLastIndex(({ text }) => RE_TEST_COMMAND.test(stripShellHeredocsAndQuotes(text)));
  if (runner < 0 || ![';', '\n'].includes(commands[runner].operator)) return false;

  const capture = commands[runner + 1];
  if (capture && !['&&', '||', '&', '|'].includes(capture.operator) && printsTestStatus(capture.text)) return true;
  const name = /^([A-Za-z_]\w*)=\$\?$/.exec(capture?.text)?.[1];
  if (!name || ![';', '\n'].includes(capture.operator)) return false;

  const overwrite = new RegExp(`(?:^|\\s)${name}\\+?=`);
  const expansion = new RegExp(`\\$(?:${name}\\b|\\{${name}\\})`);
  for (const { text, operator } of commands.slice(runner + 2)) {
    if (/^(?:echo|printf|exit)\s/.test(text)) {
      if (expansion.test(visibleArgs(text))) return true;
    } else if (overwrite.test(text) || /^unset\s/.test(text)) return false;
    if (/^exit\b/.test(text) || ['&&', '||', '&'].includes(operator)) return false;
  }
  return false;
}

export function analyzeTestCommandMasking(command) {
  const cmd = String(command ?? '').trim();
  if (!cmd) {
    return { isTestCommand: false, masked: false, reason: null };
  }
  const shellOnly = stripShellHeredocsAndQuotes(cmd);
  const testMatches = [...shellOnly.matchAll(new RegExp(RE_TEST_COMMAND.source, 'g'))];
  if (testMatches.length === 0) {
    return { isTestCommand: false, masked: false, reason: null };
  }

  const hasPipefail = /\bset\s+-o\s+pipefail\b/.test(shellOnly);
  const stripped = shellOnly.replace(/^set\s+-o\s+pipefail\s*&&\s*/, '');
  const lastTestMatch = testMatches[testMatches.length - 1];
  // Filters used to display a log after capture cannot mask the saved status.
  const runnerEnd = lastTestMatch.index + lastTestMatch[0].length;
  const end = reportsTestStatus(cmd) ? runnerEnd : shellOnly.length;
  const fromFirstTest = shellOnly.slice(testMatches[0].index, end);
  const fromLastTest = shellOnly.slice(runnerEnd, end);

  if (/\|\|\s*(?:true|:)\s*$/.test(stripped)) {
    return { isTestCommand: true, masked: true, reason: 'trailing `|| true`' };
  }

  // Strip shell compound-statement syntax (`for ...; do ...; done`, `if ...; then ...; fi`, `while ...; do`)
  // before checking whether a trailing `; <cmd>` overwrites the test runner's exit status `$?`.
  const afterTestNoLoops = fromLastTest
    .replace(/\b(?:for|while|until)\b[^;\n]*;\s*do\b/g, ' ')
    .replace(/\bif\b[^;\n]*;\s*then\b/g, ' ')
    .replace(/;\s*(?:do|then|done|fi|else|elif)\b/g, ' ');
  if (/;\s*[^#\s]/.test(afterTestNoLoops)) {
    return { isTestCommand: true, masked: true, reason: 'trailing `; <command>` overwriting `$?`' };
  }
  if (/\n\s*[A-Za-z_]\w*=\$\?/.test(fromLastTest)) {
    return { isTestCommand: true, masked: true, reason: 'saved test status may be lost' };
  }

  if (!hasPipefail && /\|\s*(?:head|tail|grep|egrep|fgrep|cat|awk|sed|wc)\b/.test(fromFirstTest)) {
    return { isTestCommand: true, masked: true, reason: 'downstream pipe filter swallowing runner exit status' };
  }
  return { isTestCommand: true, masked: false, reason: null };
}

export function reportsZeroTests(text) {
  if (!RE_VACUOUS_ZERO_OUTPUT.test(text)) return false;
  // A Go package with no selected tests can still print PASS and its own ok
  // summary. Keep the summaries from other packages in a mixed run.
  const remaining = String(text).replace(
    /^testing:\s*warning:\s*no tests to run[ \t]*\r?\nPASS[ \t]*(?:\r?\nok[ \t]+[^\r\n]*)?/gim,
    '',
  );
  return !RE_NONZERO_EXECUTED.test(remaining);
}

export function buildNonVacuousTestNote(command, outputText) {
  const analysis = analyzeTestCommandMasking(command);
  if (!analysis.isTestCommand) return null;

  const text = String(outputText ?? '');

  if (analysis.masked) {
    return {
      key: `masked|${analysis.reason}`,
      text:
        `[modulator: masked-test-exit-code] Pipeline or compound operator (${analysis.reason}) in \`${command.slice(0, 160)}\` can mask the test runner's exit status (exit 0 may come from the trailing command, not the test suite). ` +
        'Re-run the test command directly without pipes, `;`, or `|| true` so all assertions and exit status are verified.',
    };
  }

  if (reportsZeroTests(text)) {
    return {
      key: `vacuous|${command.slice(0, 120)}`,
      text:
        `[modulator: vacuous-test-run (0 tests executed)] \`${command.slice(0, 160)}\` exited 0 while executing 0 tests, verifying nothing. ` +
        'Check your test file path or filter pattern and run a command that actually executes the target tests.',
    };
  }

  return null;
}
