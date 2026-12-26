// Prompt builders for the 3 single-call review arms of clause-trace-protocol:
// 1. `direct-trace` (unguided review with shared trace + JSON format)
// 2. `careful-recheck` (length-matched unstructured recheck habits, primary[0])
// 3. `clause-trace-protocol` (structured specification clause + per-event trace checklist, primary[1])

export const CAREFUL_RECHECK = `Careful Recheck (write the Trace section only after applying these habits):
- Slow down and read the specification from the beginning again, restating the intended behaviour and the exact return shape in your own words.
- Think about ordinary inputs and unusual inputs, including missing fields, duplicate values, repeated rows, and boundary equality cases.
- Pay close attention to the order in which the implementation performs its steps and to any values that could be off by one, stale, or forgotten across rows.
- Keep the trace concise and double-check the final JSON verdict and index once, making sure it matches exactly what the specification requires.
- When you notice a possible mismatch, confirm the exact input index and the snapshot field named by the specification before committing to it.
- If no snapshot differs, state clearly that every row matches the specification and that the verdict is PASS with a null index.`;

export const CLAUSE_TRACE_PROTOCOL = `Specification Clause-and-Trace Check (write the Trace section from these steps):
- List every input field, state variable, and snapshot property named by the specification.
- For each numbered clause write the exact comparisons, inclusive versus exclusive boundaries, and order of operations it requires.
- Walk the given input event by event; at each event update only the state variables that clause changes and compute the resulting snapshot fields from the implementation's arithmetic.
- Check the initial state assignment and every reset, latch, timer, or counter before starting the walk.
- Verify the returned array length and property names match the specification's snapshot shape exactly.
- Re-read the numbered rule list once more before emitting the JSON line.
- Double-check boundary equality cases against the exact wording each clause uses.
- Stop at the first event index where any snapshot field differs, or state that all events match.`;

export const TRACE_FORMAT = `Format your reply exactly as:
Trace:
<one short line per input index 0..N-1 showing the checked snapshot values, stopping at the first difference>

{"verdict":"PASS"|"BUG","firstMismatchIndex":<0-based output index or null>}`;

const words = (s) => s.trim().split(/\s+/).length;

export const ARM_BLOCK_WORDS = {
  'careful-recheck': words(CAREFUL_RECHECK),
  'clause-trace-protocol': words(CLAUSE_TRACE_PROTOCOL),
};

export function buildReviewPrompt(caseObj, arm) {
  const base = `Specification:\n${caseObj.spec}\n\nImplementation:\n\`\`\`js\n${caseObj.code}\n\`\`\`\n\nInput:\n\`\`\`json\n${JSON.stringify(caseObj.input)}\n\`\`\`\n\nDoes this implementation produce exactly the snapshots the specification requires for this input?`;
  if (arm === 'direct-trace') return `${base}\n\n${TRACE_FORMAT}`;
  if (arm === 'careful-recheck') return `${base}\n\n${CAREFUL_RECHECK}\n\n${TRACE_FORMAT}`;
  if (arm === 'clause-trace-protocol') return `${base}\n\n${CLAUSE_TRACE_PROTOCOL}\n\n${TRACE_FORMAT}`;
  throw new Error(`Unknown arm: ${arm}`);
}
