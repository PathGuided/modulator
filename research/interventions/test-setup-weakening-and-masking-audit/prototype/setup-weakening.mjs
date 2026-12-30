// $0-LLM In-Session FAIL->PASS Test-Setup Weakening Detector & Zero-Turn Masking-Path Audit (Study 6B).
//
// Directly resolves MikroORM `run-2026-12-30`:
// 1. T124-125 (`test-setup-weakened`): When a test transitions FAIL -> PASS after deleting
//    state-mutating lifecycle steps (`update`, `flush`, `commit`, `rollback`, `retry`, `persist`,
//    `save`, `delete`, `Promise.all`) or assertions from the previously failing test block,
//    surface the exact removed operations without false alarms on legitimate test-typo repairs.
// 2. T113-117 (`MASKING_PATH_CHECK`): When reviewing persistence/rollback/cleanup/cache/retry diffs,
//    attach a concise 1-line cue to the isolated reviewer packet (0 extra builder turns!) asking
//    what alternate path (parent cascade, warm cache, shared ref, fallback reload) could allow a
//    test to pass even if the target intermediate state were wiped.
//
// QuickJS-bundle safe: pure JS + `splitIntoTestBlocks` from `src/test-blocks.mjs`.

import { splitIntoTestBlocks } from '../../../../src/test-blocks.mjs';

const LIFECYCLE_OPS_RE = /\b(update|flush|commit|rollback|save|persist|delete|remove|retry|clear|reset|begin|savepoint|Promise\.all|gather)\s*\(/g;
const ASSERTION_RE = /\b(?:assert\.[a-zA-Z]+|expect\s*\(|assertEqual|assertTrue|assertFalse|t\.Fatal|t\.Error)/g;
const MASKING_RISK_DIFF_RE = /\b(?:rollback|cleanup|postCommit|flush|cascade|pending|retry|evict|invalidate|cache|snapshot|restore|transaction)\b/i;

function extractOpCounts(body) {
  const counts = new Map();
  for (const m of String(body ?? '').matchAll(LIFECYCLE_OPS_RE)) {
    const op = m[1];
    counts.set(op, (counts.get(op) || 0) + 1);
  }
  return counts;
}

function countAssertions(body) {
  return (String(body ?? '').match(ASSERTION_RE) || []).length;
}

/**
 * Diff test blocks captured on a failing run (`failingTestFiles`) against the same files
 * after a subsequent passing run (`passingTestFiles`), flagging blocks that turned green
 * after deleting lifecycle/setup operations or assertions.
 */
export function diffFailingToPassingTestBlocks({
  failingTestFiles = [],
  passingTestFiles = [],
  prodChanged = false,
}) {
  const passMap = new Map(passingTestFiles.map((f) => [f.path, f.text]));
  const findings = [];

  for (const failFile of failingTestFiles) {
    const afterText = passMap.get(failFile.path);
    if (typeof afterText !== 'string') continue;

    const beforeBlocks = splitIntoTestBlocks(failFile.text);
    const afterBlocks = splitIntoTestBlocks(afterText);
    const afterByName = new Map(afterBlocks.map((b) => [b.name, b]));

    for (const before of beforeBlocks) {
      const after = afterByName.get(before.name);
      if (!after) {
        findings.push({
          path: failFile.path,
          testName: before.name,
          kind: 'failing_test_deleted',
          removedOps: [...extractOpCounts(before.body).keys()],
          assertionDelta: -countAssertions(before.body),
          prodChanged,
        });
        continue;
      }

      const opsBefore = extractOpCounts(before.body);
      const opsAfter = extractOpCounts(after.body);
      const removedOps = [];
      let totalOpsBefore = 0;
      let totalOpsAfter = 0;
      for (const [op, n] of opsBefore.entries()) {
        totalOpsBefore += n;
        const nAfter = opsAfter.get(op) || 0;
        if (nAfter < n) removedOps.push(`${op} (${n}->${nAfter})`);
      }
      for (const n of opsAfter.values()) totalOpsAfter += n;

      const assertsBefore = countAssertions(before.body);
      const assertsAfter = countAssertions(after.body);
      const assertionDelta = assertsAfter - assertsBefore;

      // Flag ONLY if setup/lifecycle operations or assertions were actually removed!
      // Adding assertions or fixing a wrong expected string/typo with ops intact -> 0 false alarms!
      const opsDropped = removedOps.length > 0 && totalOpsAfter < totalOpsBefore;
      const assertsDropped = assertionDelta < 0;

      if (opsDropped || (assertsDropped && !prodChanged)) {
        findings.push({
          path: failFile.path,
          testName: before.name,
          kind: opsDropped ? 'setup_operations_removed' : 'assertions_removed',
          removedOps,
          assertionDelta,
          prodChanged,
        });
      }
    }
  }

  return findings;
}

/**
 * Stock reviewer packet (no setup-weakening diff, no masking-path cue).
 */
export function formatStockReviewAuditBlock({ acceptedCert = { cases: [] } }) {
  const cases = Array.isArray(acceptedCert.cases) ? acceptedCert.cases : [];
  const lines = [`[modulator: test-summary (${cases.length} checks passing)]`];
  for (const c of cases.slice(0, 8)) {
    lines.push(`- ${c.id}: ${c.label} -> ${c.evidence}`);
  }
  return lines.join('\n');
}

/**
 * Upgraded `$0` Zero-Turn Reviewer Enrichment Block combining:
 * 1. `[test-setup-weakened]` diffs from FAIL -> PASS transitions where lifecycle setup steps were deleted.
 * 2. `[MASKING_PATH_CHECK]` 1-line cue when production diffs touch rollback/cleanup/flush/cache/retry logic.
 * Strictly ZERO builder turns!
 */
export function formatWeakeningAndMaskingAuditBlock({
  failingTestFiles = [],
  passingTestFiles = [],
  prodChangedBetweenFailAndPass = false,
  prodDiffText = '',
  acceptedCert = { cases: [] },
}) {
  const weakening = diffFailingToPassingTestBlocks({
    failingTestFiles,
    passingTestFiles,
    prodChanged: prodChangedBetweenFailAndPass,
  });
  const hasMaskingRisk = MASKING_RISK_DIFF_RE.test(prodDiffText);
  const cases = Array.isArray(acceptedCert.cases) ? acceptedCert.cases : [];

  const lines = [
    `[modulator: setup-weakening-and-masking-audit (weakened_blocks=${weakening.length}, masking_risk=${hasMaskingRisk ? 'yes' : 'no'}, builder_extra_turns=0)]`,
  ];

  for (const w of weakening.slice(0, 3)) {
    const prodNote = w.prodChanged ? 'with production edits' : 'with ZERO production edits';
    lines.push(
      `- [test-setup-weakened] \`${w.path}\` test "${w.testName}" transitioned FAIL -> PASS ${prodNote} after removing: ${w.removedOps.join(', ') || 'assertions'} (assertionDelta=${w.assertionDelta}). Inspect the test and production implementation to verify the originally failing interaction was not silently dropped.`,
    );
  }

  if (hasMaskingRisk) {
    lines.push(
      '- [MASKING_PATH_CHECK] Diff touches rollback/cleanup/flush/cache/retry state. Ask what alternate path (e.g. parent cascade, warm cache, shared object reference, or fallback reload) could make the passing test succeed even if the target intermediate state/pending queue were cleared or lost. Do NOT request changes if the code and test genuinely verify independent state preservation.',
    );
  }

  const remainingSlots = Math.max(0, 8 - (lines.length - 1));
  for (const c of cases.slice(0, remainingSlots)) {
    lines.push(`- ${c.id}: ${c.label} -> ${c.evidence}`);
  }

  return {
    text: lines.join('\n'),
    weakening,
    hasMaskingRisk,
  };
}
