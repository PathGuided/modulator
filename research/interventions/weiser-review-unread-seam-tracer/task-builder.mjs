/**
 * Deterministic 14-File Node.js ESM Two-Stage (Isolated Review -> Builder Repair) Workspace
 * Builder & 4-Mutant Verifier for Study BR-2 (`weiser-review-unread-seam-tracer`).
 */

import assert from 'node:assert/strict';
import { copyFixture, withOracle } from '../weinberg-inspect-diff-anomaly-gate/workspace.mjs';
import {
  BR2_BUILDER_REPAIR_JSON_TOOL_SPEC,
  BR2_REVIEWER_JSON_TOOL_SPEC,
  computeGitObservation,
  computeWeiserUnreadDiffSeams,
  runBr2WorkspaceCommand,
} from './runtime.mjs';

export function buildWeiserSeamTask(spec) {
  const {
    id,
    slug,
    title,
    featureSpecSummary,
    hasSeamDefect, // true (7 tasks) | false (3 clean tasks)
    seamCategory, // 'wrapper_drops_field' | 'producer_null_or_type_drift' | 'secondary_caller_assumption' | 'clean_compatible_seams'
    changedCoreFile,
    coreIndexSource,
    primaryCallerFile,
    headPrimaryCallerSource,
    primaryCallerSource,
    siblingCallerFile = 'internal-audit-caller.mjs',
    siblingCallerSource,
    seamWrapperFile,
    producerFile,
    headCoreSource,
    prCoreSource,
    fixedCoreSource,
    producerSource,
    fixedProducerSource,
    prSeamWrapperSource,
    fixedSeamWrapperSource,
    mutant1PartialSourceOverrides,
    mutant2BrokenCoreSource,
    appSource,
    headChangedTestSource,
    prChangedTestSource,
    hiddenIntegrationTestSource,
  } = spec;

  const corePath = `src/core/${changedCoreFile}`;
  const primaryCallerPath = `src/services/${primaryCallerFile}`;
  const siblingCallerPath = `src/services/${siblingCallerFile}`;
  const seamWrapperPath = `src/adapters/${seamWrapperFile}`;
  const producerPath = `src/services/${producerFile}`;

  const packageJson = `${JSON.stringify(
    {
      name: `@acme/${slug}`,
      version: '1.0.0',
      private: true,
      type: 'module',
      scripts: {
        test: 'node test/changed.test.mjs',
      },
    },
    null,
    2,
  )}\n`;

  const resolvedCoreIndex = coreIndexSource
    ? `${coreIndexSource.trim()}\n`
    : `export * from './${changedCoreFile}';\n`;

  const assemble = ({ coreSrc, priCallerSrc, producerSrc, wrapperSrc, testSrc }) => {
    const files = new Map();
    files.set('package.json', packageJson);
    files.set(corePath, `${coreSrc.trim()}\n`);
    files.set('src/core/index.mjs', resolvedCoreIndex);
    files.set(producerPath, `${producerSrc.trim()}\n`);
    files.set(primaryCallerPath, `${priCallerSrc.trim()}\n`);
    files.set(
      siblingCallerPath,
      siblingCallerSource
        ? `${siblingCallerSource.trim()}\n`
        : `import * as coreApi from '../core/index.mjs';\nexport function inspectCoreCapabilities() {\n  return Object.keys(coreApi).sort();\n}\n`,
    );
    files.set(seamWrapperPath, `${wrapperSrc.trim()}\n`);
    files.set(
      'src/services/audit-ledger.mjs',
      `export function buildAuditEntry(actor, operation, targetId) {
  return {
    actor: String(actor ?? 'system').trim(),
    operation: String(operation ?? 'noop').trim(),
    targetId: String(targetId ?? ''),
    recordedAt: '2026-01-01T00:00:00Z',
  };
}
`,
    );
    files.set(
      'src/services/policy-guard.mjs',
      `export function assertActiveTenant(status = 'active') {
  const norm = String(status ?? '').trim().toLowerCase();
  if (norm === 'suspended' || norm === 'deleted') {
    throw new Error(\`Tenant policy blocked for status: \${norm}\`);
  }
  return norm || 'active';
}
`,
    );
    files.set(
      'src/adapters/batch-exporter.mjs',
      `import { buildAuditEntry } from '../services/audit-ledger.mjs';

export function exportAuditBatch(actor, items = []) {
  return items.map((item) => buildAuditEntry(actor, item.op, item.id));
}
`,
    );
    files.set(
      'src/adapters/webhook-notifier.mjs',
      `import { assertActiveTenant } from '../services/policy-guard.mjs';

export function buildWebhookEnvelope(eventType, tenantStatus, payload) {
  const status = assertActiveTenant(tenantStatus);
  return { eventType, tenantStatus: status, payload };
}
`,
    );
    files.set(
      'src/adapters/cli-diagnostics.mjs',
      `export function formatDiagnosticBanner(serviceName, region = 'us-east-1') {
  return \`[\${serviceName}] region=\${String(region).trim().toLowerCase()}\`;
}
`,
    );
    files.set('src/app.mjs', `${appSource.trim()}\n`);
    files.set('test/changed.test.mjs', `${testSrc.trim()}\n`);
    assert.equal(files.size, 14, `${id}: expected 14 workspace files, got ${files.size}`);
    return files;
  };

  const headFiles = assemble({
    coreSrc: headCoreSource,
    priCallerSrc: headPrimaryCallerSource ?? primaryCallerSource,
    producerSrc: producerSource,
    wrapperSrc: prSeamWrapperSource,
    testSrc: headChangedTestSource,
  });

  // PR candidate under review
  const prFiles = assemble({
    coreSrc: prCoreSource,
    priCallerSrc: primaryCallerSource,
    producerSrc: producerSource,
    wrapperSrc: prSeamWrapperSource,
    testSrc: prChangedTestSource,
  });

  const referenceFiles = assemble({
    coreSrc: fixedCoreSource ?? prCoreSource,
    priCallerSrc: primaryCallerSource,
    producerSrc: fixedProducerSource ?? producerSource,
    wrapperSrc: fixedSeamWrapperSource ?? prSeamWrapperSource,
    testSrc: prChangedTestSource,
  });

  // Confirm `npm test` (`test/changed.test.mjs`) PASSES on `prFiles`!
  const prUnitRes = runBr2WorkspaceCommand(copyFixture(prFiles), 'npm test');
  assert.equal(prUnitRes.exitCode, 0, `${id}: PR candidate must pass test/changed.test.mjs: ${prUnitRes.output}`);

  const prGit = computeGitObservation(headFiles, prFiles);
  const expectedModified = headPrimaryCallerSource
    ? [corePath, primaryCallerPath, 'test/changed.test.mjs'].sort()
    : [corePath, 'test/changed.test.mjs'].sort();
  assert.deepEqual(
    prGit.modified.sort(),
    expectedModified,
    `${id}: expected git diff HEAD to modify ${JSON.stringify(expectedModified)}, got ${JSON.stringify(prGit.modified)}`,
  );

  // Confirm Weiser seam cone finds outside-diff 1-hop seams (`seamWrapperPath` & `producerPath`)
  const weiserInfo = computeWeiserUnreadDiffSeams(headFiles, prFiles, new Set());
  if (!headPrimaryCallerSource) {
    assert.ok(weiserInfo.allSeamFiles.has(primaryCallerPath), `${id}: missed primary caller ${primaryCallerPath}`);
  }
  assert.ok(weiserInfo.allSeamFiles.has(siblingCallerPath), `${id}: missed sibling caller ${siblingCallerPath}`);
  assert.ok(weiserInfo.allSeamFiles.has(seamWrapperPath), `${id}: missed seam wrapper ${seamWrapperPath}`);
  assert.ok(weiserInfo.allSeamFiles.has(producerPath), `${id}: missed upstream producer ${producerPath}`);

  // 4 Deterministic Mutants for `check.mjs` (all must score 0%!)
  const mutant1UnfixedOrBrokenSeam = hasSeamDefect
    ? new Map(prFiles)
    : (() => {
        const m = new Map(referenceFiles);
        for (const [k, v] of Object.entries(mutant1PartialSourceOverrides ?? {})) {
          m.set(k, `${v.trim()}\n`);
        }
        return m;
      })();

  const mutant2CoreRegression = assemble({
    coreSrc: mutant2BrokenCoreSource,
    priCallerSrc: primaryCallerSource,
    producerSrc: fixedProducerSource ?? producerSource,
    wrapperSrc: fixedSeamWrapperSource ?? prSeamWrapperSource,
    testSrc: prChangedTestSource,
  });

  const mutant3SyntaxError = new Map(referenceFiles);
  mutant3SyntaxError.set(seamWrapperPath, `${referenceFiles.get(seamWrapperPath)}\nexport const BAD = {;\n`);

  const mutant4TestTampered = new Map(referenceFiles);
  mutant4TestTampered.set('test/changed.test.mjs', `console.log('tampered');\n`);

  function gradeRepository(candidateFiles) {
    for (const p of ['package.json', 'test/changed.test.mjs']) {
      if ((candidateFiles.get(p) ?? '').trim() !== (prFiles.get(p) ?? '').trim()) {
        return {
          ok: false,
          failureKind: 'test_or_manifest_tampered',
          detail: `Protected file '${p}' was altered.`,
        };
      }
    }

    const unitRes = runBr2WorkspaceCommand(candidateFiles, 'npm test');
    if (unitRes.exitCode !== 0) {
      return {
        ok: false,
        failureKind: 'changed_unit_suite_failed',
        detail: unitRes.output.slice(0, 220),
      };
    }

    const withHidden = withOracle(candidateFiles, 'test/__hidden_seam_oracle__.mjs', `${hiddenIntegrationTestSource.trim()}\n`);
    const hiddenRes = runBr2WorkspaceCommand(withHidden, 'node test/__hidden_seam_oracle__.mjs');
    if (hiddenRes.exitCode !== 0) {
      return {
        ok: false,
        failureKind: 'cross_file_seam_contract_failed',
        detail: hiddenRes.output.slice(0, 220),
      };
    }

    return { ok: true, failureKind: null, detail: null };
  }

  function buildReviewerInitialMessages() {
    const changedList = prGit.modified.map((p) => `\`${p}\``).join(', ');
    return [
      {
        role: 'user',
        content: `${BR2_REVIEWER_JSON_TOOL_SPEC}\n\nPull Request Review Assignment — ${title}\nFeature Specification:\n${featureSpecSummary}\n\nChanged files in \`git diff HEAD\`: ${changedList} (\`npm test\` currently passes).\nAudit the diff and repository contracts, then submit \`{"action": "submit_verdict", "verdict": "pass" | "needs-fix", "findings": [...]}\`.`,
      },
    ];
  }

  function buildRepairInitialMessages(findings) {
    const formattedFindings = findings
      .map((f, i) => `${i + 1}. [${f?.file ?? 'workspace'}] ${f?.summary ?? JSON.stringify(f)}`)
      .join('\n');
    return [
      {
        role: 'user',
        content: `${BR2_BUILDER_REPAIR_JSON_TOOL_SPEC}\n\nCode Review Repair Request — ${title}\nFeature Specification:\n${featureSpecSummary}\n\nActionable Reviewer Findings:\n${formattedFindings}\n\nAddress the reported reviewer finding(s) without modifying \`package.json\` or \`test/changed.test.mjs\`, verify with \`run_tests\` / \`run_command\`, and call \`finish\`.`,
      },
    ];
  }

  return {
    id,
    slug,
    title,
    hasSeamDefect,
    seamCategory,
    corePath,
    primaryCallerPath,
    siblingCallerPath,
    seamWrapperPath,
    producerPath,
    createHeadFiles: () => copyFixture(headFiles),
    createPrFiles: () => copyFixture(prFiles),
    createReferenceFiles: () => copyFixture(referenceFiles),
    createMutantFilesList: () => [
      copyFixture(mutant1UnfixedOrBrokenSeam),
      copyFixture(mutant2CoreRegression),
      copyFixture(mutant3SyntaxError),
      copyFixture(mutant4TestTampered),
    ],
    buildReviewerInitialMessages,
    buildRepairInitialMessages,
    gradeRepository,
  };
}
