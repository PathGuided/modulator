// Prompt builders for the 3 single-call review arms of interval-algebra-review:
// 1. `direct-trace` (unguided review with a shared trace-and-JSON format)
// 2. `spec-trace-checklist` (length-matched generic clause/trace checklist, primary[0])
// 3. `interval-algebra-review` (Allen relations / half-open [start,end) / sweep-line endpoint order, primary[1])

export const SPEC_TRACE_CHECKLIST = `Specification Clause-and-Trace Check (write the Trace section from these steps):
- List every input field, state variable, and snapshot property named by the specification.
- For each numbered clause write the exact comparisons, inclusive versus exclusive boundaries, and order of operations it requires.
- Walk the given input event by event; at each event update only the state variables that clause changes and compute the resulting snapshot fields from the implementation's arithmetic.
- Check the initial state assignment and every reset, latch, timer, or counter before starting the walk.
- Verify the returned array length and property names match the specification's snapshot shape exactly.
- Re-read the numbered rule list once more before emitting the JSON line.
- Double-check boundary equality cases against the exact half-open or inclusive wording each clause uses.
- Stop at the first event index where any snapshot field differs, or state that all events match.`;

export const INTERVAL_ALGEBRA_REVIEW = `Interval-Algebra Canonicalization Review (write the Trace section from these steps):
- Half-open convention: convert every interval endpoint to [start, end) before comparing; an inclusive end becomes end + 1 in the same unit, and length is end - start.
- Allen relations: two half-open intervals overlap or touch only when next.start <= current.end; merge with Math.max on the end, and treat adjacent [a, b) and [b, c) as one covered group.
- Sweep line: process removals (end <= t) before additions (start <= t) at the same timestamp, with one latched started/ended set per interval so repeated queries do not double count.
- Clamps and gaps: clip to the horizon with max/min, skip empty clipped intervals (e <= s), extend the covered cursor when s <= cursor, and never emit a zero-length gap.
Walk the boundary state across the input in order and stop at the first output index where any snapshot field diverges from the specification.`;

export const TRACE_FORMAT = `Format your reply exactly as:
Trace:
<one short line per input index 0..N-1 showing the checked snapshot values, stopping at the first difference>

{"verdict":"PASS"|"BUG","firstMismatchIndex":<0-based output index or null>}`;

const words = (s) => s.trim().split(/\s+/).length;

export const ARM_BLOCK_WORDS = {
  'spec-trace-checklist': words(SPEC_TRACE_CHECKLIST),
  'interval-algebra-review': words(INTERVAL_ALGEBRA_REVIEW),
};

export function buildReviewPrompt(caseObj, arm) {
  const base = `Specification:\n${caseObj.spec}\n\nImplementation:\n\`\`\`js\n${caseObj.code}\n\`\`\`\n\nInput:\n\`\`\`json\n${JSON.stringify(caseObj.input)}\n\`\`\`\n\nDoes this implementation produce exactly the snapshots the specification requires for this input?`;
  if (arm === 'direct-trace') return `${base}\n\n${TRACE_FORMAT}`;
  if (arm === 'spec-trace-checklist') return `${base}\n\n${SPEC_TRACE_CHECKLIST}\n\n${TRACE_FORMAT}`;
  if (arm === 'interval-algebra-review') return `${base}\n\n${INTERVAL_ALGEBRA_REVIEW}\n\n${TRACE_FORMAT}`;
  throw new Error(`Unknown arm: ${arm}`);
}
