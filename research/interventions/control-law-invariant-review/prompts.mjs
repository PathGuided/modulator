// Prompt builders for the 3 single-call review arms of control-law-invariant-review:
// 1. `direct-trace` (unguided review with a shared trace-and-JSON format)
// 2. `spec-trace-checklist` (length-matched generic clause/trace checklist, primary[0])
// 3. `control-law-invariant-review` (Åström anti-windup / Schmitt hysteresis / Little's-law backpressure invariants, primary[1])

export const SPEC_TRACE_CHECKLIST = `Specification Clause-and-Trace Check (write the Trace section from these steps):
- List every input field, state variable, and snapshot property named by the specification.
- For each numbered clause write the exact comparisons, inclusive versus exclusive boundaries, and order of operations it requires.
- Walk the given input event by event; at each event update only the state variables that clause changes and compute the resulting snapshot fields from the implementation's arithmetic.
- Check the initial state assignment and every reset, latch, timer, or counter before starting the walk.
- Verify the returned array length and property names match the specification's snapshot shape exactly.
- Re-read the numbered rule list once more before emitting the JSON line.
- Stop at the first event index where any snapshot field differs, or state that all events match.`;

export const CONTROL_LAW_INVARIANT_REVIEW = `Control-Law Invariant Review (write the Trace section from these steps):
- Åström anti-windup: check whether saturation is computed from the unsaturated command before any integrator or ledger update, whether the integral is guarded by the unclamped condition or a back-calculation term, and whether credit or debt is clamped.
- Schmitt-trigger hysteresis: check that one latched stage or boolean uses two asymmetric thresholds plus any dwell timestamp instead of a single threshold.
- Little's law backpressure: check the ceiling capacity formula, the high/low watermark latch, and the exact service, resume, arrivals, clamp, pause order.
- Slew, AIMD, and GCRA laws: check floor/ceil rounding, cooldown countdowns, and the theoretical arrival-time ledger.
Walk these state variables across the input event by event and stop at the first event index where any snapshot field diverges from the specification.`;

export const TRACE_FORMAT = `Format your reply exactly as:
Trace:
<one short line per event index 0..N-1 showing the checked snapshot values, stopping at the first difference>

{"verdict":"PASS"|"BUG","firstMismatchIndex":<0-based event index or null>}`;

function words(s) {
  return s.trim().split(/\s+/).length;
}

export const ARM_BLOCK_WORDS = {
  'spec-trace-checklist': words(SPEC_TRACE_CHECKLIST),
  'control-law-invariant-review': words(CONTROL_LAW_INVARIANT_REVIEW),
};

export function buildReviewPrompt(caseObj, arm) {
  const base = `Specification:\n${caseObj.spec}\n\nImplementation:\n\`\`\`js\n${caseObj.code}\n\`\`\`\n\nInput:\n\`\`\`json\n${JSON.stringify(caseObj.input)}\n\`\`\`\n\nDoes this implementation produce exactly the snapshots the specification requires for this input?`;
  if (arm === 'direct-trace') {
    return `${base}\n\n${TRACE_FORMAT}`;
  }
  if (arm === 'spec-trace-checklist') {
    return `${base}\n\n${SPEC_TRACE_CHECKLIST}\n\n${TRACE_FORMAT}`;
  }
  if (arm === 'control-law-invariant-review') {
    return `${base}\n\n${CONTROL_LAW_INVARIANT_REVIEW}\n\n${TRACE_FORMAT}`;
  }
  throw new Error(`Unknown arm: ${arm}`);
}
