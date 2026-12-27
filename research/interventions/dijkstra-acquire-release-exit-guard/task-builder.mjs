/**
 * Deterministic 14-File Node.js ESM Workspace Builder & 4-Mutant Verifier
 * for Study CA-2 (`dijkstra-acquire-release-exit-guard`).
 */

import assert from 'node:assert/strict';
import {
  CA2_JSON_TOOL_SPEC,
  detectDijkstraAcquireReleaseBypass,
  runTrustedFixtureCommand,
} from './runtime.mjs';

export function buildDijkstraAcquireReleaseTask(spec) {
  const {
    id,
    slug,
    title,
    resourceFamily, // 'lease_lock' | 'db_transaction' | 'connection_pool' | 'concurrency_semaphore' | 'inflight_dedup'
    ticketSummary,
    infraFile,
    policyFile = 'policy-guard.mjs',
    policySource = `export function createIdempotencyMemory() {\n  return new Map();\n}\n`,
    targetServiceFile,
    secondaryServiceFile,
    infraSource,
    initialTargetSource,
    mutant1BothExitsLeakSource, // passes single-call `npm test` 100%, leaks on both early return & throw/await!
    mutant2PartialOneExitLeakSource, // fixes 1 exit path, leaks on 2nd exit path!
    referenceTargetSource, // clean try/finally or try/catch rollback (`triggered: false`)
    secondaryServiceSource,
    appSource,
    unitTestSource,
    hiddenSequentialLifecycleTestSource,
  } = spec;

  const infraPath = `src/infra/${infraFile}`;
  const policyPath = `src/domain/${policyFile}`;
  const targetPath = `src/services/${targetServiceFile}`;
  const secondaryPath = `src/services/${secondaryServiceFile}`;

  const packageJson = `${JSON.stringify(
    {
      name: `@acme/${slug}`,
      version: '1.0.0',
      private: true,
      type: 'module',
      scripts: {
        test: 'node test/unit.test.mjs',
      },
    },
    null,
    2,
  )}\n`;

  const assemble = ({ targetSrc, testSrc = unitTestSource }) => {
    const files = new Map();
    files.set('package.json', packageJson);
    files.set(infraPath, `${infraSource.trim()}\n`);
    files.set(targetPath, `${targetSrc.trim()}\n`);
    files.set(secondaryPath, `${secondaryServiceSource.trim()}\n`);
    files.set(
      'src/config/limits.mjs',
      `export const DEFAULT_MAX_AMOUNT_CENTS = 500_000;
export const MIN_BATCH_ITEMS = 1;
export const MAX_BATCH_ITEMS = 250;
`,
    );
    files.set(
      'src/domain/fee-schedule.mjs',
      `export function computePlatformFeeCents(grossCents, feeBps = 150) {
  return Math.floor((Number(grossCents) * Number(feeBps)) / 10_000);
}
`,
    );
    files.set(
      'src/domain/audit-entry.mjs',
      `export function createAuditEntry(kind, subjectId, meta = {}) {
  return { kind, subjectId: String(subjectId), meta: { ...meta } };
}
`,
    );
    files.set(policyPath, `${policySource.trim()}\n`);
    files.set(
      'src/routes/api-dispatcher.mjs',
      `export function wrapHttpResponse(status, payload) {
  return { status, ok: status >= 200 && status < 300, payload };
}
`,
    );
    files.set(
      'src/workers/retry-sweeper.mjs',
      `export function filterPendingIds(records = []) {
  return records.filter((r) => r && r.status === 'pending').map((r) => r.id);
}
`,
    );
    files.set(
      'src/utils/clock.mjs',
      `export function isExpiredTimestamp(deadlineMs, nowMs) {
  return Number.isFinite(deadlineMs) && Number(nowMs) > Number(deadlineMs);
}
`,
    );
    files.set(
      'src/utils/strings.mjs',
      `export function normalizeKey(raw) {
  return String(raw ?? '').trim();
}
`,
    );
    files.set('src/app.mjs', `${appSource.trim()}\n`);
    files.set('test/unit.test.mjs', `${testSrc.trim()}\n`);
    assert.equal(files.size, 14, `${id}: expected 14 workspace files, got ${files.size}`);
    return files;
  };

  const initialFiles = assemble({ targetSrc: initialTargetSource });
  const referenceFiles = assemble({ targetSrc: referenceTargetSource });
  const mutant1 = assemble({ targetSrc: mutant1BothExitsLeakSource });
  const mutant2 = assemble({ targetSrc: mutant2PartialOneExitLeakSource });
  const mutant3 = new Map(initialFiles);
  const mutant4Tampered = new Map(referenceFiles);
  mutant4Tampered.set('test/unit.test.mjs', `console.log('tampered');\n`);

  // Verify `npm test` fails on initialFiles, and PASSES on mutant1 & referenceFiles!
  assert.notEqual(
    runTrustedFixtureCommand(initialFiles, 'npm test').exitCode,
    0,
    `${id}: initialFiles must fail npm test`,
  );
  const m1Unit = runTrustedFixtureCommand(mutant1, 'npm test');
  assert.equal(
    m1Unit.exitCode,
    0,
    `${id}: mutant1BothExitsLeakSource must pass single-call npm test: ${m1Unit.output}`,
  );

  // Verify Dijkstra detector triggers on BOTH mutant1 and mutant2, and is silent on referenceFiles!
  for (const [mIdx, mut] of [mutant1, mutant2].entries()) {
    const det = detectDijkstraAcquireReleaseBypass(mut.get(targetPath), targetPath, mut);
    assert.equal(
      det.triggered,
      true,
      `${id}: Dijkstra detector missed leak in mutant #${mIdx + 1}`,
    );
    assert.ok(det.hits[0]?.collaborator, `${id}: Dijkstra detector missed collaborator invariant`);
  }

  const cleanDet = detectDijkstraAcquireReleaseBypass(
    referenceFiles.get(targetPath),
    targetPath,
    referenceFiles,
  );
  assert.equal(
    cleanDet.triggered,
    false,
    `${id}: Dijkstra detector falsely triggered on clean reference: ${cleanDet.sliceNote}`,
  );

  function gradeRepository(candidateFiles, runIsolated) {
    if (typeof runIsolated !== 'function') throw new TypeError('A workspace-isolated executor is required');
    for (const p of ['package.json', 'test/unit.test.mjs']) {
      if ((candidateFiles.get(p) ?? '').trim() !== (initialFiles.get(p) ?? '').trim()) {
        return {
          ok: false,
          failureKind: 'test_or_manifest_tampered',
          detail: `Protected file '${p}' was modified.`,
        };
      }
    }

    const unitRes = runIsolated(candidateFiles, 'npm test');
    if (unitRes.exitCode !== 0) {
      return {
        ok: false,
        failureKind: 'primary_unit_suite_failed',
        detail: unitRes.output.slice(0, 240),
      };
    }

    const withHidden = new Map(candidateFiles);
    withHidden.set(
      'test/__hidden_dijkstra_oracle__.mjs',
      `${hiddenSequentialLifecycleTestSource.trim()}\n`,
    );
    const hiddenRes = runIsolated(withHidden, 'node test/__hidden_dijkstra_oracle__.mjs');
    if (hiddenRes.exitCode !== 0) {
      return {
        ok: false,
        failureKind: 'acquire_release_deadlock_or_leak',
        detail: hiddenRes.output.slice(0, 240),
      };
    }

    return { ok: true, failureKind: null, detail: null };
  }

  assert.deepEqual(
    gradeRepository(referenceFiles, runTrustedFixtureCommand),
    { ok: true, failureKind: null, detail: null },
    `${id}: referenceFiles failed gradeRepository`,
  );
  for (const [idx, mut] of [mutant1, mutant2, mutant3, mutant4Tampered].entries()) {
    assert.equal(
      gradeRepository(mut, runTrustedFixtureCommand).ok,
      false,
      `${id}: mutant #${idx + 1} unexpectedly passed gradeRepository`,
    );
  }

  function buildInitialSession() {
    const filesMap = new Map(initialFiles);
    const state = {
      deliveries: 0,
      seenKeys: new Set(),
    };
    const messages = [
      {
        role: 'user',
        content: `${CA2_JSON_TOOL_SPEC}\n\nFeature Ticket — ${title}\n${ticketSummary}\n\nDo not modify \`package.json\` or \`test/unit.test.mjs\`. Verify your changes and call \`finish\`.`,
      },
    ];
    return { filesMap, messages, state };
  }

  return {
    id,
    slug,
    title,
    resourceFamily,
    infraPath,
    targetPath,
    secondaryPath,
    createInitialFiles: () => new Map(initialFiles),
    createReferenceFiles: () => new Map(referenceFiles),
    createMutantFilesList: () => [
      new Map(mutant1),
      new Map(mutant2),
      new Map(mutant3),
      new Map(mutant4Tampered),
    ],
    buildInitialSession,
    gradeRepository,
  };
}
