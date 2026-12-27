// Deterministic $0-LLM (<2ms) Popper/Mayo non-vacuous & unmasked test verification guard.
// Flags two silent false-green traps on exit-0 test commands in active Pi builds:
//   1. Exit-code-masked test commands (pipes without pipefail, trailing `|| true`, trailing `; cmd`).
//   2. Explicit vacuous 0-test runs (`ℹ tests 0`, `0 tests, 0 failures`, `collected 0 items`,
//      `running 0 tests`, `[no test files]`, `testing: warning: no tests to run`, `No tests found`).

const RE_TEST_COMMAND =
  /(?:^|[\s;&|])(?:node\s+--test|npm\s+(?:run\s+)?test|pnpm\s+(?:run\s+)?test|yarn\s+test|vitest\b|jest\b|mocha\b|pytest\b|python3?\s+-m\s+(?:pytest|unittest)|uv\s+run\s+(?:--\S+\s+)*pytest\b|mix\s+test\b|cargo\s+test\b|go\s+test\b)/;

const RE_VACUOUS_ZERO_OUTPUT =
  /(?:ℹ|#)\s*tests\s+0\b|\b0 tests,\s*0 failures\b|\bcollected 0 items\b|\bno tests ran\b|\brunning 0 tests\b|\[no test files\]|testing:\s*warning:\s*no tests to run|\bNo tests found\b/i;

const RE_NONZERO_EXECUTED =
  /(?:ℹ|#)\s*tests\s+[1-9]\d*\b|\b[1-9]\d*\s+tests?,\s*\d+\s+failures?\b|\b[1-9]\d*\s+passed\b|\brunning [1-9]\d* tests?\b|^[ \t]*(?:✔|✖|ok \d+|not ok \d+|PASS\b|FAIL\b)/m;

export function analyzeTestCommandMasking(command) {
  const cmd = String(command ?? '').trim();
  if (!cmd || !RE_TEST_COMMAND.test(cmd)) {
    return { isTestCommand: false, masked: false, reason: null };
  }
  const hasPipefail = /\bset\s+-o\s+pipefail\b/.test(cmd);
  const stripped = cmd.replace(/^set\s+-o\s+pipefail\s*&&\s*/, '');

  if (/\|\|\s*(?:true|:)\s*$/.test(stripped)) {
    return { isTestCommand: true, masked: true, reason: 'trailing `|| true`' };
  }
  if (/;\s*[^#\s]/.test(stripped)) {
    return { isTestCommand: true, masked: true, reason: 'trailing `; <command>` overwriting `$?`' };
  }
  if (!hasPipefail && /\|\s*(?:head|tail|grep|egrep|fgrep|cat|awk|sed|wc)\b/.test(stripped)) {
    return { isTestCommand: true, masked: true, reason: 'downstream pipe filter swallowing runner exit status' };
  }
  return { isTestCommand: true, masked: false, reason: null };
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

  if (RE_VACUOUS_ZERO_OUTPUT.test(text) && !RE_NONZERO_EXECUTED.test(text)) {
    return {
      key: `vacuous|${command.slice(0, 120)}`,
      text:
        `[modulator: vacuous-test-run (0 tests executed)] \`${command.slice(0, 160)}\` exited 0 while executing 0 tests, verifying nothing. ` +
        'Check your test file path or filter pattern and run a command that actually executes the target tests.',
    };
  }

  return null;
}
