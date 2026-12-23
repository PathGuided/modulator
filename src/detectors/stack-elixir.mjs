// Stack Elixir detectors for Pi Modulator v2.
// Clean, conservative, pure, deterministic; zero live I/O/git/clock/network/model calls.

import {
  EDIT_TOOLS,
  ELIXIR_INPUT_GLOBS,
  RE_ELIXIR_CHECK_CMD,
  RE_ELIXIR_NON_CHECK_CMD,
  collectTestRuns,
  detectorResult,
  getChangedFiles,
  getLatestDiffSha256,
  hasMissingObservation,
  isCancelledOrTimedOut,
  matchesAnyGlob,
  unknownResult,
} from './helpers.mjs';

function getCurrentElixirDigest(event, state) {
  const facts = event?.observations?.facts;
  if (typeof facts?.elixir_input_digest === 'string' && facts.elixir_input_digest.length > 0) {
    return facts.elixir_input_digest;
  }
  return getLatestDiffSha256(event, state);
}

function classifyElixirRun(run, currentDigest) {
  if (!run || typeof run !== 'object') return { status: 'ignore' };
  if (typeof run.command !== 'string' || !run.command.trim()) return { status: 'ignore' };
  if (RE_ELIXIR_NON_CHECK_CMD.test(run.command)) return { status: 'ignore' };

  const target = typeof run.target === 'string' ? run.target.trim().toLowerCase() : '';
  const hasTrustedTarget =
    target.startsWith('elixir:compile') ||
    target.startsWith('elixir:test') ||
    target.startsWith('mix:compile') ||
    target.startsWith('mix:test');

  if (!hasTrustedTarget && !RE_ELIXIR_CHECK_CMD.test(run.command)) {
    return { status: 'ignore' };
  }

  if (typeof run.revision_sha256 !== 'string' || !run.revision_sha256) {
    return { status: 'unknown' };
  }
  if (run.revision_sha256 !== currentDigest) {
    return { status: 'ignore' };
  }

  const key = target || run.command.trim().toLowerCase();
  const passed =
    run.passed === true &&
    (run.exit_code === undefined || run.exit_code === null || run.exit_code === 0) &&
    (!Array.isArray(run.failed_cases) || run.failed_cases.length === 0);

  return { status: passed ? 'pass' : 'fail', key };
}

export const STACK_ELIXIR_DETECTORS = Object.freeze([
  Object.freeze({
    name: 'elixir_source_edited',
    description: 'Matches applied Elixir source or Mix configuration edits and finish-time digest changes.',
    events: ['tool_result', 'finish'],
    supportsExpect: false,
    run: (event, state) => {
      if (isCancelledOrTimedOut(event)) return unknownResult();

      const facts = event?.observations?.facts ?? {};
      const currentDigest = facts.elixir_input_digest;
      const baselineDigest = facts.elixir_baseline_input_digest ?? state?.elixirBaselineInputDigest;
      const verifiedDigest = facts.elixir_last_verified_input_digest ?? state?.elixirLastVerifiedInputDigest;

      if (event?.type === 'tool_result') {
        if (EDIT_TOOLS.has(event.tool) && event.is_error === false) {
          if (matchesAnyGlob(event.path ?? '', ELIXIR_INPUT_GLOBS)) {
            return detectorResult(true);
          }
        }
        if (typeof currentDigest === 'string' && currentDigest.length > 0) {
          if (verifiedDigest && currentDigest !== verifiedDigest) return detectorResult(true);
          if (!verifiedDigest && baselineDigest && currentDigest !== baselineDigest) return detectorResult(true);
        }
        return detectorResult(false);
      }

      if (hasMissingObservation(event, ['elixir_input_digest', 'git'])) return unknownResult();
      if (typeof currentDigest === 'string' && currentDigest.length > 0) {
        if (typeof verifiedDigest === 'string' && verifiedDigest.length > 0) {
          return detectorResult(currentDigest !== verifiedDigest);
        }
        if (typeof baselineDigest === 'string' && baselineDigest.length > 0) {
          return detectorResult(currentDigest !== baselineDigest);
        }
        return unknownResult();
      }

      const changedFiles = getChangedFiles(event, state);
      if (changedFiles === null) return unknownResult();
      return detectorResult(changedFiles.some((f) => matchesAnyGlob(f, ELIXIR_INPUT_GLOBS)));
    },
  }),

  Object.freeze({
    name: 'elixir_compile_or_test_passed_for_head',
    description:
      'Expectation detector confirming trusted Mix compile or ExUnit test verification passed for the current revision.',
    events: ['tool_result', 'finish'],
    supportsExpect: true,
    run: (event, state) => {
      if (isCancelledOrTimedOut(event)) return unknownResult();
      if (hasMissingObservation(event, ['elixir_check', 'elixir_input_digest', 'test_runs'])) {
        return unknownResult();
      }

      const facts = event?.observations?.facts ?? {};
      const currentDigest = getCurrentElixirDigest(event, state);
      if (!currentDigest) return unknownResult();

      if (Object.hasOwn(facts, 'elixir_check_verified')) {
        if (facts.elixir_check_verified !== true) return detectorResult(false);
        const checkDigest = facts.elixir_check_digest;
        if (typeof checkDigest !== 'string' || !checkDigest) return unknownResult();
        return detectorResult(checkDigest === currentDigest);
      }

      const runs = collectTestRuns(event, state);
      if (runs.length === 0) return unknownResult();

      const latestByKey = new Map();
      let sawUnknown = false;
      for (const { run } of runs) {
        const res = classifyElixirRun(run, currentDigest);
        if (res.status === 'pass' || res.status === 'fail') {
          latestByKey.set(res.key, res.status);
        } else if (res.status === 'unknown') {
          sawUnknown = true;
        }
      }

      if (latestByKey.size > 0) {
        return detectorResult([...latestByKey.values()].every((status) => status === 'pass'));
      }

      return sawUnknown ? unknownResult() : detectorResult(false);
    },
  }),
]);
