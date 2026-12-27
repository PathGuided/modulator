/**
 * Deterministic $0-LLM Abraham Wald (1945) SPRT Diagnostic-Surprise Effort Escalator.
 *
 * Designed for direct integration into:
 *   - `src/config/family-policy.mjs` (`resolveWorkloadThinking` / 3-gear `{ floor, nominal, escalated }` bounds)
 *   - `src/harness/session.mjs` (`runCalls()` + `send()` per-turn thinking scheduling)
 *
 * Uses ONLY 100% repo-agnostic host signals:
 *   - `distinctSourceReads`: distinct non-test repository files read so far
 *   - `distinctEditedFiles`: distinct source files modified since last green check
 *   - `hasEdited`: whether any mutating edit has been applied in the session
 *   - `dirtySinceGreen`: whether uncommitted edits exist that have not passed a test run
 *   - `lastTestExitCode`: exit code of the most recent test run (`null` before first test run)
 *   - `lastTurnHadError`: whether the immediately preceding tool turn produced a non-zero exit or tool error
 */

export const MODEL_SPRT_GEARS = Object.freeze({
  // Respects docs/current-pinned-providers.md (`none, low, high`) & family-policy.mjs (`hy-build-min-high`, #455):
  'tencent/hy4.1-flash': Object.freeze({ floor: 'none', nominal: 'low', escalated: 'high' }),
  // Respects family-policy.mjs (`deepseek-build-min-low`, #488) with medium surprise escalation:
  'deepseek/deepseek-v4.1-flash-1214': Object.freeze({ floor: 'none', nominal: 'low', escalated: 'medium' }),
  // Respects family-policy.mjs (`mistral-build-max-low`, #499 — avoids `high` on Mistral!):
  'mistralai/mistral-5-nano': Object.freeze({ floor: 'minimal', nominal: 'low', escalated: 'medium' }),
});

export function createWaldSurpriseEscalator(model, arm, { searchCrunchReads = 3 } = {}) {
  const gears = MODEL_SPRT_GEARS[model];
  if (!gears) throw new Error(`Unsupported model for Wald SPRT escalator: ${model}`);
  if (!['shipped-static-build-effort', 'static-elevated-all-turns', 'wald-surprise-effort-escalator'].includes(arm)) {
    throw new Error(`Unknown SPRT escalator arm: ${arm}`);
  }

  const distinctSourceReads = new Set();
  const dirtyEditedFiles = new Set();
  let hasEdited = false;
  let dirtySinceGreen = false;
  let lastTestExitCode = null;
  let lastTurnHadError = false;

  function nextTurnDecision() {
    if (arm === 'shipped-static-build-effort') {
      return { gear: 'STATIC_NOMINAL_LOW', effort: gears.nominal, surprise: false };
    }
    if (arm === 'static-elevated-all-turns') {
      return { gear: 'STATIC_ELEVATED', effort: gears.escalated, surprise: false };
    }

    // Post-green verified decay: edits applied, latest test run exited 0, zero dirty edits since green
    if (hasEdited && lastTestExitCode === 0 && !dirtySinceGreen && !lastTurnHadError) {
      return { gear: 'VERIFIED_COOLDOWN_FLOOR', effort: gears.floor, surprise: false };
    }

    // Abraham Wald Diagnostic Surprise triggers:
    //   1. Failing test execution (`lastTestExitCode !== 0`)
    //   2. Tool/patch target mismatch error (`lastTurnHadError`)
    //   3. Cross-module multi-file edit in progress (`dirtyEditedFiles.size >= 2`)
    //   4. Deep multi-hop search crunch (`distinctSourceReads.size >= searchCrunchReads` before green fix)
    const diagnosticSurprise =
      lastTurnHadError ||
      (lastTestExitCode !== null && lastTestExitCode !== 0) ||
      dirtyEditedFiles.size >= 2 ||
      (distinctSourceReads.size >= searchCrunchReads && (!hasEdited || lastTestExitCode !== 0));

    if (diagnosticSurprise) {
      return { gear: 'WALD_SURPRISE_ESCALATED', effort: gears.escalated, surprise: true };
    }

    // Pure initial directory/grep recon before reading source modules
    if (distinctSourceReads.size === 0 && !hasEdited) {
      return { gear: 'RECON_FLOOR', effort: gears.floor, surprise: false };
    }

    return { gear: 'NOMINAL_TRIAGE_LOW', effort: gears.nominal, surprise: false };
  }

  function recordTurnEvents(events) {
    lastTurnHadError = false;
    for (const ev of events) {
      if (ev.isError) lastTurnHadError = true;
      if (ev.tool === 'read_file' && !ev.isError && typeof ev.path === 'string') {
        if (ev.path.startsWith('src/')) distinctSourceReads.add(ev.path);
      } else if (ev.tool === 'edit_file' && !ev.isError && typeof ev.path === 'string') {
        hasEdited = true;
        dirtySinceGreen = true;
        dirtyEditedFiles.add(ev.path);
      } else if (ev.tool === 'run_tests') {
        lastTestExitCode = ev.exitCode;
        if (ev.exitCode === 0) {
          dirtySinceGreen = false;
          dirtyEditedFiles.clear();
        } else {
          lastTurnHadError = true;
        }
      }
    }
  }

  return {
    gears,
    nextTurnDecision,
    recordTurnEvents,
    snapshot() {
      return {
        distinctSourceReads: distinctSourceReads.size,
        dirtyEditedFiles: dirtyEditedFiles.size,
        hasEdited,
        dirtySinceGreen,
        lastTestExitCode,
        lastTurnHadError,
      };
    },
  };
}
