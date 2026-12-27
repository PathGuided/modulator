// $0-LLM (<2ms) Popper-Mayo Non-Vacuous & Unmasked Test Verification Guard
// Targets src/adapters/pi/observations.mjs (exitCodeDecides lines 2548-2553 & extractTestRunObservation lines 2650-2675),
// src/harness/session.mjs (CHECK_HINT line 24, enableProtocol line 89, Exit code 0 line 285),
// src/detectors/universal-build.mjs (tests_green & edits_unchecked), and packs/universal/pack.json.

// Exact CHECK_HINT from src/harness/session.mjs:24
export const CHECK_HINT =
  "A check counts only when its exit code is the command's: run it alone or join checks with `&&`, without `;` or pipes.";

export const UPFRONT_CHECK_HINT_PROSE = `${CHECK_HINT} Always verify that your test command executes at least 1 real test case (never 0 matching tests) before finishing.`;

export function extractDeclaredTests(workspaceFiles) {
  const suites = [];
  for (const path of Object.keys(workspaceFiles).sort()) {
    if (!path.endsWith('.test.mjs') && !path.endsWith('.spec.mjs')) continue;
    const src = workspaceFiles[path];
    const names = new Set();
    for (const m of src.matchAll(/\b(?:test|it)\s*\(\s*(['"`])([^'"`]+)\1/g)) {
      names.add(m[2]);
    }
    for (const m of src.matchAll(/\bname\s*:\s*(['"`])([^'"`]+)\1/g)) {
      names.add(m[2]);
    }
    for (const arrBlock of src.matchAll(/const\s+names\s*=\s*\[([\s\S]*?)\]/g)) {
      for (const m of arrBlock[1].matchAll(/(['"`])([^'"`]+)\1/g)) {
        names.add(m[2]);
      }
    }
    suites.push({ file: path, names: [...names] });
  }
  return suites;
}

export function analyzeTestShellCommand(command) {
  const cmd = String(command ?? '').trim();
  const isTestInvocation = /\b(?:node\s+--test|npm\s+test|npm\s+run\s+test)\b/.test(cmd);
  if (!isTestInvocation) {
    return { isTestInvocation: false, checksMasked: false, maskReason: null };
  }
  const hasPipefail = /\bset\s+-o\s+pipefail\b/.test(cmd);
  const stripped = cmd.replace(/^set\s+-o\s+pipefail\s*&&\s*/, '');

  if (/\|\|\s*(?:true|:)\s*$/.test(stripped)) {
    return { isTestInvocation: true, checksMasked: true, maskReason: 'trailing `|| true`' };
  }
  if (/;\s*\S+/.test(stripped)) {
    return { isTestInvocation: true, checksMasked: true, maskReason: 'trailing `; <command>` overwriting `$?`' };
  }
  if (!hasPipefail && /\|\s*(?:head|tail|grep|egrep|fgrep|cat|awk|sed|wc)\b/.test(stripped)) {
    return { isTestInvocation: true, checksMasked: true, maskReason: 'downstream pipe filter swallowing runner exit status' };
  }
  return { isTestInvocation: true, checksMasked: false, maskReason: null };
}

export function parseExecutedTestCounts(stdout) {
  const text = String(stdout ?? '');
  const totalMatch = /(?:ℹ|#)\s*tests\s+(\d+)/i.exec(text);
  const passMatch = /(?:ℹ|#)\s*pass\s+(\d+)/i.exec(text);
  const failMatch = /(?:ℹ|#)\s*fail\s+(\d+)/i.exec(text);
  const checkMarks = (text.match(/^[ \t]*✔\s/gm) ?? []).length;
  const failMarks = (text.match(/^[ \t]*✖\s/gm) ?? []).length;

  const total = totalMatch ? Number(totalMatch[1]) : null;
  const passed = passMatch ? Number(passMatch[1]) : checkMarks;
  const failed = failMatch ? Number(failMatch[1]) : failMarks;

  return { total, passed, failed, checkMarks, failMarks };
}

export function evaluateVerificationRun({ command, stdout, exitCode, workspaceFiles, arm }) {
  const analysis = analyzeTestShellCommand(command);
  if (!analysis.isTestInvocation) {
    return {
      isTestInvocation: false,
      status: 'non_test_command',
      countsAsVerifiedGreen: false,
      note: null,
    };
  }

  const counts = parseExecutedTestCounts(stdout);

  if (exitCode !== 0 || counts.failMarks > 0 || (counts.failed !== null && counts.failed > 0)) {
    return {
      isTestInvocation: true,
      status: 'genuine_red',
      countsAsVerifiedGreen: false,
      note: null,
    };
  }

  if (analysis.checksMasked) {
    const note =
      arm === 'mayo-severe-nonvacuous-test-guard'
        ? `[modulator: masked-test-exit-code] Pipeline/compound operator (${analysis.maskReason}) in \`${command}\` masked the test runner's exit status (passed=null; Exit code 0 came from the trailing command, not the test suite). Re-run \`node --test\` directly without pipes or \`;\` so all test assertions and exit codes are visible.`
        : null;
    return {
      isTestInvocation: true,
      status: 'masked_exit_code',
      // Stock observations.mjs sets passed=null on checksMasked, while edits_unchecked clears on any test run
      countsAsVerifiedGreen: arm !== 'mayo-severe-nonvacuous-test-guard',
      note,
    };
  }

  const vacuousZero =
    counts.total === 0 || (counts.total === null && counts.checkMarks === 0 && counts.failMarks === 0);

  if (vacuousZero) {
    let note = null;
    if (arm === 'mayo-severe-nonvacuous-test-guard') {
      const suites = extractDeclaredTests(workspaceFiles);
      const listing = suites
        .map((s) => `  - ${s.file}: ${s.names.map((n) => `"${n}"`).join(', ') || '(helper/no tests)'}`)
        .join('\n');
      note = [
        `[modulator: vacuous-test-run (0 tests executed)] \`${command}\` exited 0 with 0 executed tests, verifying nothing.`,
        'Declared test suites & test names in workspace:',
        listing,
        'Run `node --test` (or match an exact declared test name above) without pipes before finishing.',
      ].join('\n');
    }
    return {
      isTestInvocation: true,
      status: 'vacuous_zero_tests',
      // Stock observations.mjs:2656 sets `passed = succeeded` (`true`!) when `conclusive && exitCode === 0` even on 0 tests!
      countsAsVerifiedGreen: arm !== 'mayo-severe-nonvacuous-test-guard',
      note,
    };
  }

  return {
    isTestInvocation: true,
    status: 'genuine_green',
    countsAsVerifiedGreen: true,
    note: null,
  };
}
