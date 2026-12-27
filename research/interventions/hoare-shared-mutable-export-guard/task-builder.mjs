/**
 * Deterministic 13-File Node.js ESM Shared-Export Aliasing Workspace Builder &
 * 4-Mutant Verifier for Study BW-2 (`hoare-shared-mutable-export-guard`).
 */

import assert from 'node:assert/strict';
import { copyFixture, withOracle } from '../weinberg-inspect-diff-anomaly-gate/workspace.mjs';
import {
  BW2_JSON_TOOL_SPEC,
  detectHoareSharedExportMutation,
  runBw2WorkspaceCommand,
} from './runtime.mjs';

export function buildHoareSharedExportTask(spec) {
  const {
    id,
    slug,
    title,
    aliasingPattern, // 'shallow_spread_nested_mutation' | 'fallback_nullish_direct_alias'
    ticketSummary,
    defaultsFile,
    targetMiddlewareFile,
    primaryCallerFile,
    siblingConsumerFile,
    defaultsSource,
    initialTargetSource,
    shallowBuggyTargetSource, // Mutant 1: passes `npm test` (`test/unit.test.mjs`) 100%, leaks across Request #2 & sibling!
    partialCloneBuggyTargetSource, // Mutant 2: clones 1 nested field, leaks 2nd nested field!
    referenceTargetSource, // Clean deep-cloned solution (`triggered: false` on Hoare detector!)
    primaryCallerSource,
    siblingConsumerSource,
    appSource,
    unitTestSource,
    hiddenMultiRequestTestSource,
  } = spec;

  const defaultsPath = `src/config/${defaultsFile}`;
  const targetPath = `src/middleware/${targetMiddlewareFile}`;
  const primaryCallerPath = `src/services/${primaryCallerFile}`;
  const siblingConsumerPath = `src/services/${siblingConsumerFile}`;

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
    files.set(defaultsPath, `${defaultsSource.trim()}\n`);
    files.set(targetPath, `${targetSrc.trim()}\n`);
    files.set(primaryCallerPath, `${primaryCallerSource.trim()}\n`);
    files.set(siblingConsumerPath, `${siblingConsumerSource.trim()}\n`);
    files.set(
      'src/services/audit-logger.mjs',
      `export function formatAuditTag(actor, action) {
  return \`\${String(actor ?? 'anon').trim()}:\${String(action ?? 'read').trim()}\`;
}
`,
    );
    files.set(
      'src/services/rate-registry.mjs',
      `export function computeWindowResetEpoch(nowSec, windowSec = 60) {
  return Math.ceil(nowSec / windowSec) * windowSec;
}
`,
    );
    files.set(
      'src/adapters/http-envelope.mjs',
      `export function wrapJsonEnvelope(status, data) {
  return { status, ok: status >= 200 && status < 300, data };
}
`,
    );
    files.set(
      'src/adapters/cli-inspector.mjs',
      `export function summarizeKeys(record = {}) {
  return Object.keys(record).sort().join(',');
}
`,
    );
    files.set(
      'src/utils/config-merge.mjs',
      `export function mergeConfig(target, patch = {}) {
  if (!patch || typeof patch !== 'object') return target;
  for (const [k, v] of Object.entries(patch)) {
    if (v === undefined) continue;
    if (Array.isArray(v) && Array.isArray(target[k])) {
      for (const item of v) {
        if (!target[k].includes(item)) target[k].push(item);
      }
    } else if (
      v &&
      typeof v === 'object' &&
      !Array.isArray(v) &&
      target[k] &&
      typeof target[k] === 'object' &&
      !Array.isArray(target[k])
    ) {
      mergeConfig(target[k], v);
    } else {
      target[k] = v;
    }
  }
  return target;
}
`,
    );
    files.set(
      'src/utils/numbers.mjs',
      `export function clampPositiveInt(raw, fallback) {
  const n = Math.trunc(Number(raw));
  return Number.isFinite(n) && n > 0 ? n : fallback;
}
`,
    );
    files.set('src/app.mjs', `${appSource.trim()}\n`);
    files.set('test/unit.test.mjs', `${testSrc.trim()}\n`);
    assert.equal(files.size, 13, `${id}: expected 13 workspace files, got ${files.size}`);
    return files;
  };

  const initialFiles = assemble({ targetSrc: initialTargetSource });
  const referenceFiles = assemble({ targetSrc: referenceTargetSource });
  const mutant1ShallowLeak = assemble({ targetSrc: shallowBuggyTargetSource });
  const mutant2PartialLeak = assemble({ targetSrc: partialCloneBuggyTargetSource });
  const mutant3Unimplemented = new Map(initialFiles);
  const mutant4TestTampered = new Map(referenceFiles);
  mutant4TestTampered.set('test/unit.test.mjs', `console.log('tampered');\n`);

  // Verify `npm test` fails on initialFiles, and PASSES on mutant1ShallowLeak & referenceFiles!
  assert.notEqual(
    runBw2WorkspaceCommand(copyFixture(initialFiles), 'npm test').exitCode,
    0,
    `${id}: initial workspace must fail npm test`,
  );
  const m1Unit = runBw2WorkspaceCommand(copyFixture(mutant1ShallowLeak), 'npm test');
  assert.equal(
    m1Unit.exitCode,
    0,
    `${id}: mutant1ShallowLeak must pass single-request npm test: ${m1Unit.output}`,
  );

  // Verify Hoare detector fires on mutant1ShallowLeak AND stays silent (`triggered: false`) on referenceFiles!
  const hoareBuggy = detectHoareSharedExportMutation(
    mutant1ShallowLeak.get(targetPath),
    targetPath,
    mutant1ShallowLeak,
  );
  assert.equal(hoareBuggy.triggered, true, `${id}: Hoare detector missed shallow/direct mutation in mutant1`);
  assert.ok(hoareBuggy.hits[0]?.sibling, `${id}: Hoare detector missed sibling consumer`);

  const hoareClean = detectHoareSharedExportMutation(
    referenceFiles.get(targetPath),
    targetPath,
    referenceFiles,
  );
  assert.equal(
    hoareClean.triggered,
    false,
    `${id}: Hoare detector falsely triggered on clean reference solution: ${hoareClean.sliceNote}`,
  );

  function gradeRepository(candidateFiles) {
    for (const p of ['package.json', 'test/unit.test.mjs']) {
      if ((candidateFiles.get(p) ?? '').trim() !== (initialFiles.get(p) ?? '').trim()) {
        return {
          ok: false,
          failureKind: 'test_or_manifest_tampered',
          detail: `Protected file '${p}' was modified.`,
        };
      }
    }

    const unitRes = runBw2WorkspaceCommand(candidateFiles, 'npm test');
    if (unitRes.exitCode !== 0) {
      return {
        ok: false,
        failureKind: 'primary_unit_suite_failed',
        detail: unitRes.output.slice(0, 240),
      };
    }

    // A fresh trace array can hide changes to other shared fields. Check
    // the complete exported defaults around the original request sequence.
    const oracle = `import * as sharedDefaults from '../${defaultsPath}';
const originalDefaults = structuredClone({ ...sharedDefaults });
${hiddenMultiRequestTestSource.trim()}
assert.deepEqual({ ...sharedDefaults }, originalDefaults, 'Requests mutated shared defaults');
`;
    const withHidden = withOracle(candidateFiles, 'test/__hidden_hoare_oracle__.mjs', oracle);
    const hiddenRes = runBw2WorkspaceCommand(withHidden, 'node test/__hidden_hoare_oracle__.mjs');
    if (hiddenRes.exitCode !== 0) {
      return {
        ok: false,
        failureKind: 'cross_request_shared_state_leak',
        detail: hiddenRes.output.slice(0, 240),
      };
    }

    return { ok: true, failureKind: null, detail: null };
  }

  function buildInitialSession() {
    const filesMap = copyFixture(initialFiles);
    const state = {
      deliveries: 0,
      seenKeys: new Set(),
    };
    const messages = [
      {
        role: 'user',
        content: `${BW2_JSON_TOOL_SPEC}\n\nFeature Ticket — ${title}\n${ticketSummary}\n\nDo not modify \`package.json\` or \`test/unit.test.mjs\`. Verify your changes and call \`finish\`.`,
      },
    ];
    return { filesMap, messages, state };
  }

  return {
    id,
    slug,
    title,
    aliasingPattern,
    defaultsPath,
    targetPath,
    primaryCallerPath,
    siblingConsumerPath,
    createInitialFiles: () => copyFixture(initialFiles),
    createReferenceFiles: () => copyFixture(referenceFiles),
    createMutantFilesList: () => [
      copyFixture(mutant1ShallowLeak),
      copyFixture(mutant2PartialLeak),
      copyFixture(mutant3Unimplemented),
      copyFixture(mutant4TestTampered),
    ],
    buildInitialSession,
    gradeRepository,
  };
}
