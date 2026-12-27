/**
 * Deterministic $0-LLM Schmitt-Trigger Phase-Adaptive Reasoning Controller.
 *
 * Designed for direct integration into:
 *   - `src/config/family-policy.mjs` (`resolvePhaseWorkloadThinking` / family `{ floor, elevated }` bounds)
 *   - `src/harness/session.mjs` (`send()` + `runCalls()` host turn telemetry)
 *
 * Uses ONLY 100% repo-agnostic host signals:
 *   - `distinctSourceReads`: count of distinct non-test repository files read so far
 *   - `hasEdited`: whether any mutating file edit has been applied
 *   - `dirtySinceGreen`: whether uncommitted edits exist that have not yet passed a test check
 *   - `lastCheckExitCode`: exit code of the most recent test/check execution (`null` before first check)
 *   - `lastTurnHadError`: whether the immediately preceding tool turn had a non-zero exit code or tool error
 *   - `hysteresisHold`: Schmitt hold counter preventing single-turn chattering during multi-file synthesis
 */

export const MODEL_PHASE_BOUNDS = Object.freeze({
  // Matches docs/current-pinned-providers.md & src/config/family-policy.mjs (`hy-build-min-high`, #455):
  'tencent/hy4.1-flash': Object.freeze({ floor: 'none', elevated: 'high' }),
  // Matches src/config/family-policy.mjs (`deepseek-build-min-low`, #488):
  'deepseek/deepseek-v4.1-flash-1214': Object.freeze({ floor: 'none', elevated: 'low' }),
  // Matches src/config/family-policy.mjs (`mistral-build-max-low`, #499 — never elevate Mistral to `high`!):
  'mistralai/mistral-5-nano': Object.freeze({ floor: 'minimal', elevated: 'low' }),
});

export function createPhaseAdaptiveController(model, arm, { minReadsForSynthesis = 2, holdTurns = 2 } = {}) {
  const bounds = MODEL_PHASE_BOUNDS[model];
  if (!bounds) throw new Error(`Unsupported model for phase-adaptive controller: ${model}`);
  if (!['static-floor-effort', 'static-elevated-effort', 'schmitt-phase-adaptive-effort'].includes(arm)) {
    throw new Error(`Unknown effort-control arm: ${arm}`);
  }

  const distinctSourceReads = new Set();
  let hasEdited = false;
  let dirtySinceGreen = false;
  let lastCheckExitCode = null;
  let lastTurnHadError = false;
  let hysteresisRemaining = 0;

  function nextTurnDecision() {
    if (arm === 'static-floor-effort') {
      return { phase: 'STATIC_FLOOR', effort: bounds.floor };
    }
    if (arm === 'static-elevated-effort') {
      return { phase: 'STATIC_ELEVATED', effort: bounds.elevated };
    }

    // Post-green cooldown: edits have been made, latest test run passed on the current tree, and no tool error occurred
    const verifiedClean =
      hasEdited &&
      lastCheckExitCode === 0 &&
      !dirtySinceGreen &&
      !lastTurnHadError;

    if (verifiedClean) {
      hysteresisRemaining = 0;
      return { phase: 'VERIFIED_COOLDOWN', effort: bounds.floor };
    }

    // Schmitt upper threshold: enter SYNTHESIS_CRUNCH once >=2 source files are in context
    // or immediately upon any test failure / tool error / unverified edit
    const upperTrigger =
      lastTurnHadError ||
      (lastCheckExitCode !== null && lastCheckExitCode !== 0) ||
      dirtySinceGreen ||
      (distinctSourceReads.size >= minReadsForSynthesis && (!hasEdited || lastCheckExitCode !== 0));

    if (upperTrigger) {
      hysteresisRemaining = holdTurns;
      return { phase: 'SYNTHESIS_CRUNCH', effort: bounds.elevated };
    }

    if (hysteresisRemaining > 0) {
      hysteresisRemaining -= 1;
      return { phase: 'HYSTERESIS_HOLD', effort: bounds.elevated };
    }

    return { phase: 'RECON_DISCOVERY', effort: bounds.floor };
  }

  function recordTurnEvents(events) {
    lastTurnHadError = false;
    for (const ev of events) {
      if (ev.isError) lastTurnHadError = true;
      if (ev.tool === 'read_file' && !ev.isError && typeof ev.path === 'string') {
        if (!ev.path.startsWith('test/') && ev.path !== 'package.json') {
          distinctSourceReads.add(ev.path);
        }
      } else if (ev.tool === 'edit_file' && !ev.isError) {
        hasEdited = true;
        dirtySinceGreen = true;
      } else if (ev.tool === 'run_tests') {
        lastCheckExitCode = ev.exitCode;
        if (ev.exitCode === 0) {
          dirtySinceGreen = false;
        } else {
          lastTurnHadError = true;
        }
      }
    }
  }

  return {
    bounds,
    nextTurnDecision,
    recordTurnEvents,
    snapshot() {
      return {
        distinctSourceReads: distinctSourceReads.size,
        hasEdited,
        dirtySinceGreen,
        lastCheckExitCode,
        lastTurnHadError,
        hysteresisRemaining,
      };
    },
  };
}
