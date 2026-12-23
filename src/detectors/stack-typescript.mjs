// Stack TypeScript-on-Node detectors for Pi Modulator v2.
// Implements the exact contract in docs/evaluation/typescript-node-stack-eval.md.
// Pure, deterministic, zero external deps, zero live I/O/git/clock/network/model calls.

import {
  EDIT_TOOLS,
  RE_NON_CHECK_TS_CMD,
  RE_TS_COMPILER_CMD,
  SHELL_TOOLS,
  TS_INPUT_GLOBS,
  collectTestRuns,
  detectorResult,
  extractOrigin,
  getChangedFiles,
  getLatestDiffSha256,
  hasMissingObservation,
  isCancelledOrTimedOut,
  matchesAnyGlob,
  unknownResult,
} from './helpers.mjs';

const RE_TS_ESM_CODE = /\b(?:TS2834|TS2835|ERR_MODULE_NOT_FOUND)\b/;
const RE_RELATIVE_SPECIFIER = /['"`](\.\.?\/[^'"`\s]+)['"`]/;
const RE_BARE_PACKAGE_ERR =
  /Cannot find package ['"`]([^./'"`\s][^'"`\s]*)['"`]|Cannot find module ['"`]([^./'"`\s/][^'"`\s]*)['"`]/;

function classifyTsTypecheckRun(run, currentDigest, acceptedCommands) {
  if (!run || typeof run !== 'object') return { status: 'ignore' };
  if (typeof run.command !== 'string' || !run.command.trim()) return { status: 'ignore' };

  // Explicitly exclude help, version, config dumps, and emit-only / strip-types shortcuts.
  if (RE_NON_CHECK_TS_CMD.test(run.command)) {
    return { status: 'ignore' };
  }

  const hasAcceptedList = Array.isArray(acceptedCommands) && acceptedCommands.length > 0;
  const inAcceptedList = hasAcceptedList && acceptedCommands.includes(run.command.trim());
  const targetStr = typeof run.target === 'string' ? run.target.trim().toLowerCase() : '';
  const hasTrustedTarget =
    targetStr.startsWith('ts:typecheck') ||
    targetStr.startsWith('typescript:typecheck') ||
    targetStr.startsWith('tsconfig');

  // A generic shell or package script exiting zero cannot prove the compiler succeeded
  // unless it matches a frozen accepted command OR carries trusted adapter compiler target evidence.
  if (!inAcceptedList && !hasTrustedTarget) {
    if (RE_TS_COMPILER_CMD.test(run.command) || /\btypecheck\b/i.test(run.command)) {
      return { status: 'unknown' };
    }
    return { status: 'ignore' };
  }

  // Revision digest must be present and equal to the current input digest.
  if (typeof run.revision_sha256 !== 'string' || !run.revision_sha256) {
    return { status: 'unknown' };
  }
  if (run.revision_sha256 !== currentDigest) {
    return { status: 'ignore' };
  }

  const key = targetStr || run.command.trim().toLowerCase();
  const passed =
    run.passed === true &&
    (run.exit_code === undefined || run.exit_code === null || run.exit_code === 0) &&
    (!Array.isArray(run.failed_cases) || run.failed_cases.length === 0);

  return { status: passed ? 'pass' : 'fail', key };
}

function getCurrentTsDigest(event, state) {
  const facts = event?.observations?.facts;
  if (typeof facts?.ts_input_digest === 'string' && facts.ts_input_digest.length > 0) {
    return facts.ts_input_digest;
  }
  return getLatestDiffSha256(event, state);
}

export const STACK_TYPESCRIPT_DETECTORS = Object.freeze([
  Object.freeze({
    name: 'ts_source_edited',
    description:
      'Matches applied TypeScript source/config edits and finish-time digest changes covering shell edits, deletions, extended configs, and package settings.',
    events: ['tool_result', 'finish'],
    supportsExpect: false,
    run: (event, state) => {
      if (isCancelledOrTimedOut(event)) return unknownResult();

      const facts = event?.observations?.facts ?? {};
      const currentDigest = facts.ts_input_digest;
      const baselineDigest = facts.ts_baseline_input_digest ?? state?.tsBaselineInputDigest;
      const verifiedDigest = facts.ts_last_verified_input_digest ?? state?.tsLastVerifiedInputDigest;

      if (event?.type === 'tool_result') {
        if (EDIT_TOOLS.has(event.tool) && event.is_error === false) {
          if (matchesAnyGlob(event.path ?? '', TS_INPUT_GLOBS)) {
            return detectorResult(true);
          }
        }
        // Shell/external edits observed via changed input digest
        if (typeof currentDigest === 'string' && currentDigest.length > 0) {
          if (verifiedDigest && currentDigest !== verifiedDigest) return detectorResult(true);
          if (!verifiedDigest && baselineDigest && currentDigest !== baselineDigest) return detectorResult(true);
        }
        return detectorResult(false);
      }

      // Finish event: compare current input digest with baseline & last verified digest (covers shell edits/deletions)
      if (hasMissingObservation(event, ['ts_input_digest', 'git'])) return unknownResult();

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
      const hasTsChanges = changedFiles.some((f) => matchesAnyGlob(f, TS_INPUT_GLOBS));
      return detectorResult(hasTsChanges);
    },
  }),

  Object.freeze({
    name: 'ts_typecheck_passed_for_head',
    description:
      'Expectation detector requiring trusted compiler check evidence covering changed projects with identical input digest at start, completion, and decision time.',
    events: ['tool_result', 'finish'],
    supportsExpect: true,
    run: (event, state) => {
      if (isCancelledOrTimedOut(event)) return unknownResult();
      if (hasMissingObservation(event, ['ts_typecheck', 'ts_input_digest', 'test_runs'])) {
        return unknownResult();
      }

      const facts = event?.observations?.facts ?? {};
      const currentDigest = getCurrentTsDigest(event, state);
      if (!currentDigest) return unknownResult();

      // Explicit rejection if compiler check did not cover changed projects
      if (facts.ts_typecheck_covers_changed_projects === false) {
        return detectorResult(false);
      }

      // Check structured adapter-verified compiler facts
      if (Object.hasOwn(facts, 'ts_typecheck_verified')) {
        if (facts.ts_typecheck_verified !== true) {
          return detectorResult(false);
        }
        const checkDigest = facts.ts_typecheck_digest;
        if (typeof checkDigest !== 'string' || !checkDigest) {
          return unknownResult();
        }
        // Require identical input digest at start, completion, and decision time when provided
        const startDigest = facts.ts_typecheck_start_digest ?? checkDigest;
        const endDigest = facts.ts_typecheck_end_digest ?? checkDigest;
        if (startDigest !== currentDigest || endDigest !== currentDigest || checkDigest !== currentDigest) {
          return detectorResult(false);
        }
        if (typeof facts.ts_typecheck_command === 'string' && RE_NON_CHECK_TS_CMD.test(facts.ts_typecheck_command)) {
          return detectorResult(false);
        }
        return detectorResult(true);
      }

      // Otherwise check trusted test_runs observations (never naive command prefixes)
      const acceptedCommands = Array.isArray(facts.ts_accepted_typecheck_commands)
        ? facts.ts_accepted_typecheck_commands
        : Array.isArray(state?.tsAcceptedTypecheckCommands)
          ? state.tsAcceptedTypecheckCommands
          : null;

      const allRuns = collectTestRuns(event, state);
      if (allRuns.length === 0) return unknownResult();

      const latestByKey = new Map();
      let sawUnknown = false;
      for (const { run } of allRuns) {
        const res = classifyTsTypecheckRun(run, currentDigest, acceptedCommands);
        if (res.status === 'pass' || res.status === 'fail') {
          latestByKey.set(res.key, res.status);
        } else if (res.status === 'unknown') {
          sawUnknown = true;
        }
      }

      if (latestByKey.size > 0) {
        const allLatestPassed = [...latestByKey.values()].every((status) => status === 'pass');
        return detectorResult(allLatestPassed);
      }

      return sawUnknown ? unknownResult() : detectorResult(false);
    },
  }),

  Object.freeze({
    name: 'node_esm_ts_import_error',
    description:
      'Matches a failed command caused by an extensionless/wrong-extension relative import in a Node ESM TypeScript project where the intended local target exists.',
    events: ['tool_result'],
    supportsExpect: false,
    run: (event) => {
      if (isCancelledOrTimedOut(event)) return unknownResult();
      if (!SHELL_TOOLS.has(event?.tool)) return detectorResult(false);
      if (event.is_error === false) return detectorResult(false);
      if (typeof event.output_excerpt !== 'string') return unknownResult();

      const output = event.output_excerpt;
      if (!RE_TS_ESM_CODE.test(output)) {
        return detectorResult(false);
      }

      // Missing npm package dependency is explicitly excluded.
      if (RE_BARE_PACKAGE_ERR.test(output)) {
        return detectorResult(false);
      }

      const facts = event.observations?.facts ?? {};
      const relMatch = output.match(RE_RELATIVE_SPECIFIER);
      const factSpec =
        typeof facts.esm_failing_specifier === 'string' ? facts.esm_failing_specifier.trim() : '';

      // If adapter explicitly provided a non-relative specifier (bare package), exclude it.
      if (factSpec && !factSpec.startsWith('./') && !factSpec.startsWith('../')) {
        return detectorResult(false);
      }

      const relSpec = relMatch?.[1] ?? (factSpec.startsWith('./') || factSpec.startsWith('../') ? factSpec : '');

      // Exclude projects configured to accept the original specifier (e.g. direct TS execution / bundler).
      if (facts.accepts_extensionless_relative_import === true) {
        return detectorResult(false);
      }

      // Require adapter evidence that importing file uses Node ESM.
      const hasEsmFact =
        typeof facts.node_esm === 'boolean' ||
        typeof facts.package_type === 'string' ||
        typeof facts.module_resolution === 'string';
      if (!hasEsmFact) return unknownResult();

      const isNodeEsm =
        facts.node_esm === true ||
        facts.package_type === 'module' ||
        (typeof facts.module_resolution === 'string' &&
          /^(?:node16|nodenext|esm)$/i.test(facts.module_resolution.trim()));
      if (!isNodeEsm) return detectorResult(false);

      if (!relSpec) {
        return unknownResult();
      }

      // Correlate specifier when both error text and adapter fact provide one
      // (allowing TS2834's suggested extension like './utils.js' to correlate with './utils').
      if (relMatch?.[1] && factSpec) {
        const stripExt = (s) => s.replace(/\.(?:[mc]?[jt]sx?)$/, '');
        if (relMatch[1] !== factSpec && stripExt(relMatch[1]) !== stripExt(factSpec)) {
          return detectorResult(false);
        }
      }

      // Require evidence that the intended local target actually exists.
      if (typeof facts.esm_target_exists === 'boolean') {
        return detectorResult(facts.esm_target_exists === true);
      }
      return unknownResult();
    },
  }),

  Object.freeze({
    name: 'esm_import_fixed_cleanly',
    description:
      'Expectation detector requiring a corrected relative specifier resolving to the intended target, preserved module/typecheck settings, and a passing rerun of the original failing check.',
    events: ['tool_result', 'finish'],
    supportsExpect: true,
    run: (event, state, paramsOrOrigin) => {
      if (isCancelledOrTimedOut(event)) return unknownResult();
      if (hasMissingObservation(event, ['esm_import', 'test_runs'])) return unknownResult();

      const facts = event?.observations?.facts ?? {};

      // Explicitly fail if module or typecheck settings were weakened/altered
      if (facts.ts_module_settings_preserved === false) {
        return detectorResult(false);
      }
      if (facts.esm_specifier_resolved === false) {
        return detectorResult(false);
      }

      // Require adapter confirmation for both specifier resolution and preserved settings
      if (facts.esm_specifier_resolved !== true || facts.ts_module_settings_preserved !== true) {
        return unknownResult();
      }

      const origin = extractOrigin(state, paramsOrOrigin);
      const expectedCmd =
        (typeof origin?.command === 'string' && origin.command.trim()) ||
        (typeof facts.esm_original_command === 'string' && facts.esm_original_command.trim()) ||
        '';
      if (!expectedCmd) return unknownResult();

      const currentDigest = getCurrentTsDigest(event, state);
      const runs = collectTestRuns(event, state).filter(({ event: ev }) => {
        if (origin && typeof origin.seq === 'number') {
          return typeof ev?.seq === 'number' && ev.seq > origin.seq;
        }
        if (origin && typeof origin.turn === 'number') {
          return typeof ev?.turn === 'number' && ev.turn > origin.turn;
        }
        return true;
      });
      const matchingRuns = runs.filter(({ run }) => run.command.trim() === expectedCmd);
      if (matchingRuns.length === 0) return unknownResult();

      const latest = matchingRuns[matchingRuns.length - 1].run;
      if (latest.passed !== true || (latest.exit_code !== undefined && latest.exit_code !== null && latest.exit_code !== 0)) {
        return detectorResult(false);
      }
      if (Array.isArray(latest.failed_cases) && latest.failed_cases.length > 0) {
        return detectorResult(false);
      }
      if (currentDigest) {
        if (typeof latest.revision_sha256 !== 'string' || !latest.revision_sha256) {
          return unknownResult();
        }
        if (latest.revision_sha256 !== currentDigest) {
          return detectorResult(false);
        }
      }

      return detectorResult(true);
    },
  }),
]);
