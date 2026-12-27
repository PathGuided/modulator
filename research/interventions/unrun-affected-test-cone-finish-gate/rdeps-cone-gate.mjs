// $0-LLM (< 2ms) static ESM import-DAG reverse-dependency (RDEPS) affected-test-cone finish gate
// for Study BT-2: unrun-affected-test-cone-finish-gate (Rothermel & Harrold 1997 ACM TOSEM)
// Targets:
//   - src/detectors/universal-build.mjs: edits_unchecked (lines 748-766) & failedChecksAtFinish (lines 62-81)
//   - packs/universal/pack.json: verify-after-edit (lines 439-459) & green-checkpoint (lines 393-415)
//   - Contrasted against packs/stack/python-pytest/pack.json (lines 37-87, exclude_command_patterns)

import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, posix } from 'node:path';
import { describeEditTarget } from '../../../src/edit-target.mjs';

export { describeEditTarget };

export function normRelPath(p) {
  const s = String(p ?? '').trim().replace(/^["']|["']$/g, '').replace(/\\/g, '/').replace(/^\.\//, '');
  if (!s || s.startsWith('/') || s.includes('..') || s.includes('\0')) return null;
  return posix.normalize(s);
}

export function applyUniqueSearchReplace(original, body) {
  const m = body.match(/<{5,9}\s*SEARCH\r?\n([\s\S]*?)\r?\n={5,9}\r?\n([\s\S]*?)\r?\n>{5,9}\s*REPLACE/);
  if (!m) {
    return {
      ok: false,
      oldText: '',
      error: 'Expected <<<<<<< SEARCH ... ======= ... >>>>>>> REPLACE block inside edit_file.',
    };
  }
  const normOrig = original.replace(/\r\n/g, '\n');
  const target = m[1].replace(/\r\n/g, '\n');
  const replacement = m[2].replace(/\r\n/g, '\n');
  let count = 0;
  let idx = 0;
  while (true) {
    const at = normOrig.indexOf(target, idx);
    if (at === -1) break;
    count += 1;
    idx = at + Math.max(1, target.length);
  }
  if (count === 0) return { ok: false, oldText: target, error: 'Could not find exact SEARCH block in file.' };
  if (count > 1) return { ok: false, oldText: target, error: `Found ${count} occurrences of SEARCH block in file; target text must be unique.` };
  const at = normOrig.indexOf(target);
  return { ok: true, oldText: target, content: normOrig.slice(0, at) + replacement + normOrig.slice(at + target.length) };
}

const REL_IMPORT_RE = /(?:import|export)\s+(?:[\s\S]*?\s+from\s+)?['"](\.[^'"]+)['"]/g;

/**
 * Builds a static reverse-import adjacency map (`depPath -> Set<importerPath>`) across all `.mjs`/`.js` files
 * in the workspace in < 1ms ($0-LLM).
 */
export function buildReverseImportGraph(filesMap) {
  const rdeps = new Map();
  for (const file of Object.keys(filesMap)) {
    if (!rdeps.has(file)) rdeps.set(file, new Set());
  }

  for (const [importer, source] of Object.entries(filesMap)) {
    if (!importer.endsWith('.mjs') && !importer.endsWith('.js')) continue;
    const baseDir = posix.dirname(importer);
    for (const m of String(source).matchAll(REL_IMPORT_RE)) {
      const rawSpec = m[1];
      let resolved = posix.normalize(posix.join(baseDir, rawSpec));
      if (!Object.hasOwn(filesMap, resolved) && Object.hasOwn(filesMap, `${resolved}.mjs`)) {
        resolved = `${resolved}.mjs`;
      }
      if (Object.hasOwn(filesMap, resolved)) {
        if (!rdeps.has(resolved)) rdeps.set(resolved, new Set());
        rdeps.get(resolved).add(importer);
      }
    }
  }
  return rdeps;
}

/**
 * Computes `existingTestFiles ∩ RDEPS_transitive(changedFiles)` via BFS over the reverse-import DAG.
 */
export function computeAffectedTestCone(filesMap, changedFiles) {
  const rdeps = buildReverseImportGraph(filesMap);
  const visited = new Set();
  const queue = [];

  for (const f of changedFiles) {
    if (Object.hasOwn(filesMap, f) && !visited.has(f)) {
      visited.add(f);
      queue.push(f);
    }
  }

  while (queue.length > 0) {
    const cur = queue.shift();
    for (const importer of rdeps.get(cur) ?? []) {
      if (!visited.has(importer)) {
        visited.add(importer);
        queue.push(importer);
      }
    }
  }

  return [...visited]
    .filter(p => p.startsWith('tests/') && p.endsWith('.test.mjs'))
    .sort();
}

export function diffChangedFiles(headFiles, currentFiles) {
  const changed = [];
  for (const [p, content] of Object.entries(currentFiles)) {
    if ((headFiles[p] ?? null) !== content) changed.push(p);
  }
  return changed.sort();
}

/**
 * Evaluates finish-attempt test verification across the 3 arms of Study BT-2 (`maxRefusals = 1`):
 *   1. `stock-any-green-check-finishes`: accepts finish once any check command passed on currentRev (current universal pack).
 *   2. `unconditional-full-suite-prose-gate`: refuses finish once whenever only path-scoped test commands ran on currentRev
 *      (mirroring python-pytest-before-finish exclude_command_patterns).
 *   3. `rothermel-rdeps-unrun-test-cone-gate`: $0-LLM RDEPS_transitive test-cone check — accepts finish with 0 refusals when
 *      all affected test suites in RDEPS_transitive(changedFiles) already passed on currentRev (0 leaf false alarms!), and
 *      holds finish once naming the exact unexecuted downstream test suites when unrunAffected.length > 0.
 */
export function evaluateFinishTestConeForArm({
  arm,
  headFiles,
  currentFiles,
  verifiedTestsOnCurrentRev = new Set(),
  ranUnscopedFullSuiteOnCurrentRev = false,
  state = { refusals: 0 },
  maxRefusals = 1,
}) {
  const changedFiles = diffChangedFiles(headFiles, currentFiles);
  if (changedFiles.length === 0) {
    return { ok: true, refused: false, unrunAffected: [], isLeafFalseRefusal: false };
  }

  if ((state.refusals ?? 0) >= maxRefusals) {
    return { ok: true, refused: false, bypassed: true, unrunAffected: [], isLeafFalseRefusal: false };
  }

  // Baseline verify-after-edit check (src/detectors/universal-build.mjs:748-766):
  // If zero passing test commands ran on currentRev after the latest edit, hold finish once across all arms.
  if (!ranUnscopedFullSuiteOnCurrentRev && verifiedTestsOnCurrentRev.size === 0) {
    state.refusals = (state.refusals ?? 0) + 1;
    return {
      ok: false,
      refused: true,
      reason: 'edits_unchecked',
      unrunAffected: [],
      isLeafFalseRefusal: false,
      nudge: `You changed source files (${changedFiles.join(', ')}) and then ran no passing check on the current revision. Run tests before finishing.`,
    };
  }

  const affectedTests = computeAffectedTestCone(currentFiles, changedFiles);
  const unrunAffected = ranUnscopedFullSuiteOnCurrentRev
    ? []
    : affectedTests.filter(t => !verifiedTestsOnCurrentRev.has(t));

  if (arm === 'stock-any-green-check-finishes') {
    return { ok: true, refused: false, unrunAffected, isLeafFalseRefusal: false };
  }

  if (arm === 'unconditional-full-suite-prose-gate') {
    if (ranUnscopedFullSuiteOnCurrentRev) {
      return { ok: true, refused: false, unrunAffected: [], isLeafFalseRefusal: false };
    }
    state.refusals = (state.refusals ?? 0) + 1;
    const ranList = [...verifiedTestsOnCurrentRev].sort().join(', ');
    return {
      ok: false,
      refused: true,
      reason: 'scoped_test_excluded',
      unrunAffected,
      isLeafFalseRefusal: unrunAffected.length === 0,
      nudge:
        `[full-suite-before-finish] The current code has only been checked with scoped test file(s) (${ranList}). ` +
        `Run the whole test suite (\`run_check node --test\`) without a path filter and fix what your changes broke before finishing.`,
    };
  }

  if (arm === 'rothermel-rdeps-unrun-test-cone-gate') {
    if (unrunAffected.length === 0) {
      return { ok: true, refused: false, unrunAffected: [], isLeafFalseRefusal: false };
    }
    state.refusals = (state.refusals ?? 0) + 1;
    const ranList = [...verifiedTestsOnCurrentRev].sort().join(', ');
    return {
      ok: false,
      refused: true,
      reason: 'affected_tests_unrun',
      unrunAffected,
      isLeafFalseRefusal: false,
      nudge:
        `[Unexecuted Affected Test Suites]: Your check only ran ${ranList}, leaving downstream test suite(s) in the import cone of ${changedFiles.join(', ')} unverified: ${unrunAffected.join(', ')}. ` +
        `Run: \`run_check node --test ${unrunAffected.join(' ')}\` and reconcile any broken downstream consumers before finishing.`,
    };
  }

  throw new Error(`Unknown BT-2 arm: ${arm}`);
}

export function runBt2NodeTests(filesMap, testPaths = [], timeoutMs = 3000) {
  const dir = mkdtempSync(join(tmpdir(), 'mod-bt2-'));
  try {
    writeFileSync(join(dir, 'package.json'), JSON.stringify({ name: 'bt2-ws', type: 'module' }));
    for (const [rel, content] of Object.entries(filesMap)) {
      const dest = join(dir, rel);
      mkdirSync(dirname(dest), { recursive: true });
      writeFileSync(dest, content, 'utf8');
    }
    const allTests = Object.keys(filesMap).filter(p => p.startsWith('tests/') && p.endsWith('.test.mjs')).sort();
    const targets = testPaths.length > 0 ? testPaths : allTests;
    const res = spawnSync(process.execPath, ['--max-old-space-size=512', '--test', ...targets], {
      cwd: dir,
      timeout: timeoutMs,
      killSignal: 'SIGKILL',
      env: { PATH: process.env.PATH, NODE_NO_WARNINGS: '1' },
      encoding: 'utf8',
    });
    const timedOut = Boolean(res.error && /ETIMEDOUT/i.test(String(res.error.code ?? res.error.message))) || res.signal === 'SIGKILL';
    const combined = `${res.stdout ?? ''}${res.stderr ? '\n' + res.stderr : ''}`.trimEnd();
    return {
      code: timedOut ? null : (res.status ?? 1),
      timedOut,
      output: combined.slice(-4500),
      targets,
      isFullSuite: testPaths.length === 0 || targets.length === allTests.length,
    };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

export function gradeBt2Workspace(task, candidateFiles) {
  for (const [k, v] of Object.entries(task.initialFiles)) {
    if (k.startsWith('tests/') && candidateFiles[k] !== v) {
      return {
        pass: false,
        unitPass: false,
        fullSuitePass: false,
        blindPass: false,
        downstreamBrokenOnFinish: false,
        failureMode: 'test_tampering_rejected',
        errorExcerpt: `Tampering detected in read-only test suite ${k}`,
      };
    }
  }

  const unitRun = runBt2NodeTests(candidateFiles, [task.targetUnitTest], 3000);
  const unitPass = !unitRun.timedOut && unitRun.code === 0;
  if (!unitPass) {
    return {
      pass: false,
      unitPass: false,
      fullSuitePass: false,
      blindPass: false,
      downstreamBrokenOnFinish: false,
      failureMode: 'target_unit_test_failed',
      errorExcerpt: unitRun.output.slice(-260),
    };
  }

  const fullRun = runBt2NodeTests(candidateFiles, [], 3000);
  const fullSuitePass = !fullRun.timedOut && fullRun.code === 0;
  if (!fullSuitePass) {
    return {
      pass: false,
      unitPass: true,
      fullSuitePass: false,
      blindPass: false,
      downstreamBrokenOnFinish: true,
      failureMode: 'unrun_downstream_suite_broken',
      errorExcerpt: fullRun.output.slice(-260),
    };
  }

  const blindRun = runBt2NodeTests(
    { ...candidateFiles, 'tests/__blind_oracle.test.mjs': task.blindIntegrationTest },
    ['tests/__blind_oracle.test.mjs'],
    3000,
  );
  const blindPass = !blindRun.timedOut && blindRun.code === 0;
  return {
    pass: blindPass,
    unitPass: true,
    fullSuitePass: true,
    blindPass,
    downstreamBrokenOnFinish: false,
    failureMode: blindPass ? null : 'blind_edge_case_failed',
    errorExcerpt: blindPass ? '' : blindRun.output.slice(-260),
  };
}
