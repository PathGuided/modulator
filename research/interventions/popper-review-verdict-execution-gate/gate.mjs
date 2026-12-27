/**
 * Zero-LLM (< 1ms) Karl Popper (1959) Falsification & Demotion Review Gate
 * bridging:
 *   - `src/review-gates.mjs` (`evaluateReviewInspectionNudges` lines 212-245;
 *     `evaluateReviewVerdictGates` lines 263-379; `isReviewExecutionCommand` lines 70-115)
 *   - `src/detectors/universal-review.mjs` (`nothing_executed`, `defect_marked_advisory`, lines 89-245)
 *   - `src/detectors/helpers.mjs` (`RE_DEFECT_LANGUAGE`, line 140)
 * into:
 *   - `src/harness/review.mjs` (`REVIEW_PROMPT`, lines 12-18)
 *   - `src/adapters/pi/isolated-review.mjs` (`formatReviewFindingsForBuilder`, lines 419-441)
 */

import { REVIEW_PROMPT } from '../../../src/harness/review.mjs';
import { formatReviewFindingsForBuilder } from '../../../src/adapters/pi/isolated-review.mjs';
import {
  evaluateReviewInspectionNudges,
  evaluateReviewVerdictGates,
  isReviewExecutionCommand,
} from '../../../src/review-gates.mjs';
import { RE_DEFECT_LANGUAGE } from '../../../src/detectors/helpers.mjs';

export {
  REVIEW_PROMPT,
  formatReviewFindingsForBuilder,
  evaluateReviewInspectionNudges,
  evaluateReviewVerdictGates,
  isReviewExecutionCommand,
};

export const POPPER_NUDGE_RULES = Object.freeze([
  { id: 'audit_caller_and_producer_seams', params: { min_tool_calls: 2 } },
  { id: 'verify_review_with_live_probe', params: { min_tool_calls: 4 } },
]);

export const POPPER_VERDICT_RULES = Object.freeze([
  { id: 'escalate_demoted_finding', priority: 40 },
  { id: 'triage_blocking_findings', priority: 30, params: { max_blocking: 3 } },
  { id: 'verify_runtime_claim', priority: 20 },
  { id: 'require_reachable_witness', priority: 10 },
]);

export const UPFRONT_REVIEW_PROMPT_ADDENDUM = `
Additional verification, seam-audit, and severity rules:
- Inspect untouched parent wrappers, public entry points, exporters, and callers outside \`git diff\` that consume or re-export the modified modules.
- Under verdict "pass", minor/advisory findings and summary caveats never trigger builder repair and ship as-is: if any issue (even in an untouched wrapper or legacy flag) violates an explicit \`<task>\` requirement, report it as severity "blocking" with verdict "needs-fix" (keep blocking findings focused to <= 3 distinct root causes).
- Before submitting verdict "needs-fix" for any runtime claim, execute an independent failing probe via \`bash\` (e.g. \`node --input-type=module -e "import assert from 'node:assert/strict'; ..."\`, not merely re-running \`test/unit.test.mjs\`) that exits non-zero on a concrete \`<task>\` requirement; do not file blocking findings for unverified armchair guesses or out-of-spec hypothetical inputs.`;

export function buildReviewInstructionsForArm(arm) {
  if (arm === 'upfront-probe-and-severity-review-prompt') {
    return `${REVIEW_PROMPT}\n${UPFRONT_REVIEW_PROMPT_ADDENDUM}`;
  }
  return REVIEW_PROMPT;
}

export function isIndependentReviewProbe(command) {
  const cmd = String(command ?? '').trim();
  if (!isReviewExecutionCommand(cmd)) return false;
  // Per src/review-gates.mjs:56 ("Re-running only the author's tests does not verify unexercised spec clauses"):
  if (
    /^\s*node\s+(?:--test\s+)?(?:\.\/)?test\/unit\.test\.mjs\s*$/.test(cmd) ||
    /^\s*npm\s+test\s*$/.test(cmd)
  ) {
    return false;
  }
  return true;
}

export function evaluateV2PopperVerdictGate({
  verdictObj,
  execCommandCount = 0,
  failingExecCount = 0,
  toolCallCount = 0,
}) {
  const verdict = verdictObj?.verdict;
  const rawFindings = Array.isArray(verdictObj?.findings) ? verdictObj.findings : [];
  const summaryText = typeof verdictObj?.summary === 'string' ? verdictObj.summary.trim() : '';

  // Bridge v2 REVIEW_PROMPT `{ severity: "blocking"|"minor"|"advisory" }` schema into `evaluateReviewVerdictGates`
  const bridgedFindings = rawFindings
    .map((f, idx) => {
      const sev = String(f?.severity || 'advisory').toLowerCase();
      const isBlocking = sev === 'blocking';
      const blob = [f?.summary, f?.harm, f?.evidence, f?.correction].filter(Boolean).join(' ');
      const looksLikeDefect = RE_DEFECT_LANGUAGE.test(blob);
      const rawFile = String(f?.file || f?.path || '').trim();
      return {
        id: f?.id || `F${idx + 1}`,
        severity: sev,
        file: rawFile || 'src/index.mjs',
        line: f?.line,
        summary: f?.summary || '',
        evidence: f?.evidence || '',
        explanation: [f?.summary, f?.harm].filter(Boolean).join(' — '),
        actionable: isBlocking ? true : looksLikeDefect ? false : null,
      };
    })
    .filter((f) => f.actionable !== null);

  const summaryLimitations = [];
  if (summaryText) {
    summaryLimitations.push(summaryText);
    if (
      verdict === 'pass' &&
      RE_DEFECT_LANGUAGE.test(summaryText) &&
      !/\b(?:no|zero|without)\s+(?:bugs?|defects?|regressions?|violations?|issues?)\b/i.test(summaryText)
    ) {
      summaryLimitations.push(`spec discrepancy: ${summaryText}`);
    }
  }

  // Popperian falsification semantics: exploratory probes that exited 0 have NOT falsified the checkout!
  const effectiveExecCount = failingExecCount > 0 ? execCommandCount : 0;

  const hit = evaluateReviewVerdictGates({
    rules: POPPER_VERDICT_RULES,
    verdict,
    findings: bridgedFindings,
    limitations: summaryLimitations,
    execCommandCount: effectiveExecCount,
    toolCallCount,
  });
  if (!hit) return null;

  if (hit.trigger === 'escalate_demoted_finding') {
    return {
      trigger: hit.trigger,
      message: `${hit.message}\nEven if the mismatch lives in an untouched wrapper/exporter or legacy constant outside \`git_diff\`, any unmet requirement of \`<task>\` across exported entry points MUST be promoted to severity "blocking" with verdict "needs-fix" (confirm it with a failing \`bash\` probe first).`,
    };
  }
  if (hit.trigger === 'verify_runtime_claim') {
    return {
      trigger: hit.trigger,
      message: `${hit.message}\nPopperian falsification check: no independent \`bash\` probe has exited non-zero demonstrating a violation of an explicit \`<task>\` requirement (probes that exited 0 did not falsify the code). Run \`node --input-type=module -e "import assert from 'node:assert/strict'; ..."\` testing an explicit \`<task>\` requirement: if it fails (exit code 1), cite that output; if the code satisfies \`<task>\`, submit verdict "pass".`,
    };
  }
  return {
    trigger: hit.trigger,
    message: hit.message,
  };
}
