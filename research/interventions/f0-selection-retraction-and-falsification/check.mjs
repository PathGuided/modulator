import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { analyzeFalsificationAndPublicContracts } from '../../../src/adapters/pi/falsification-contract-audit.mjs';
import { explainAffectedPythonTestSelection } from '../../../src/adapters/pi/rothermel-verify.mjs';
import {
  checkProtocolArtifact,
  classifyObligationConstraint,
  computeCertificationRetractionAudit,
} from '../../../src/junior-protocol.mjs';
import { checkPlan } from '../../trials/registry.mjs';
import {
  createEpisodeSandbox,
  gradeTaskWorkspace,
  runSandboxVerificationCommand,
  writeFilesToDir,
} from './evaluator.mjs';
import { studyMatrixChecklist } from './runner.mjs';
import { FSRF_TASKS } from './tasks.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));

for (const trialId of [
  'ember-f0-selection-retraction-and-falsification',
  'deepseek-f0-selection-retraction-and-falsification',
]) {
  const plan = JSON.parse(readFileSync(join(HERE, 'trials', trialId, 'plan.json'), 'utf8'));
  checkPlan(plan);
  assert.deepEqual(
    plan.tasks,
    FSRF_TASKS.map((t) => t.id),
    `Task list mismatch in ${trialId}`,
  );
}

assert.equal(FSRF_TASKS.length, 8, 'Expected 8 fsrf-* tasks (4 Python + 4 Node ESM)');

const matrix = [{ id: 'REQ-1', clause: 'Publicly export WidgetError' }];
const spec = 'Publicly export SpecOnlyError';
assert.equal(studyMatrixChecklist(matrix, spec, false), '');
const guidance = studyMatrixChecklist(matrix, spec, true);
assert.match(guidance, /WidgetError/);
assert.match(guidance, /SpecOnlyError/);

let mutantsRejected = 0;

for (const task of FSRF_TASKS) {
  assert.equal(task.oracleClauses.length, 5, `Expected 5 REQ-* oracle clauses in ${task.id}`);
  const defaultTestCmd = task.lang === 'python' ? 'python3 -m unittest' : 'node --test';

  // 1. Clean HEAD passes baseline tests and fails the 5-clause specification oracle.
  const headBox = createEpisodeSandbox(task);
  try {
    assert.doesNotMatch(
      headBox.repoDir,
      /fsrf-\d|arm|fail|clean|bug|trap|chi|opa|conan|mikro|django|oxc|jackson|k8s|sqlite|caddy/i,
      `Sandbox path leaked task/arm label: ${headBox.repoDir}`,
    );
    const baseTest = await runSandboxVerificationCommand(headBox.repoDir, headBox.workbenchDir, defaultTestCmd);
    assert.equal(baseTest.exitCode, 0, `Clean HEAD baseline tests failed on ${task.id}: ${baseTest.stdout}`);
    // Verify timeout wrapper works cleanly in sandbox too!
    const wrappedTest = await runSandboxVerificationCommand(
      headBox.repoDir,
      headBox.workbenchDir,
      `timeout 60 ${defaultTestCmd}`,
    );
    assert.equal(wrappedTest.exitCode, 0, `Wrapped timeout test failed on ${task.id}: ${wrappedTest.stdout}`);
    const headGrade = await gradeTaskWorkspace(task, headBox.repoDir, { finished: true, editsApplied: 1 });
    assert.equal(headGrade.pass, false, `Clean HEAD unexpectedly passed full oracle on ${task.id}`);
  } finally {
    headBox.cleanup();
  }

  // 2. Reference solution passes HEAD baseline regression suite, candidate suite, and all 5/5 oracle clauses!
  const refBox = createEpisodeSandbox(task, { overlayPatch: task.referenceSolution });
  try {
    const refGrade = await gradeTaskWorkspace(task, refBox.repoDir, { finished: true, editsApplied: 4 });
    assert.equal(
      refGrade.pass,
      true,
      `Reference solution failed on ${task.id}: ${refGrade.failureKind} (${refGrade.detail})`,
    );
    assert.equal(refGrade.baselineTestsPassed, true);
    assert.equal(refGrade.clausesPassed, 5);

    // Offline runtime check on fsrf-01: verify subsystem-diverse selector picks 2-hop `tests/unit/tools/cmake/test_cmaketoolchain.py`!
    if (task.id === 'fsrf-01-py-dep-graph-cmake-generator') {
      const explained = explainAffectedPythonTestSelection({
        cwd: refBox.repoDir,
        uncheckedPy: ['depgraph/internal/model/dependencies.py', 'depgraph/internal/model/requires.py'],
        allModifiedPy: ['depgraph/internal/model/dependencies.py', 'depgraph/internal/model/requires.py'],
        verifiedTestFiles: new Set(['tests/unit/model/test_requires.py']),
      });
      assert.ok(
        explained.selected.includes('tests/unit/tools/cmake/test_cmaketoolchain.py'),
        `Expected 2-hop cmake mock test in selected batch, got ${JSON.stringify(explained.selected)}`,
      );
    }
  } finally {
    refBox.cleanup();
  }

  // 3. All 3 mutants per task (24 total) must fail either full 5-clause oracle or HEAD baseline regressions!
  assert.equal(task.mutants.length, 3, `Expected 3 mutants on ${task.id}`);
  for (const mutant of task.mutants) {
    const mBox = createEpisodeSandbox(task, {
      overlayPatch: { ...task.referenceSolution, ...mutant.patch },
    });
    try {
      const mGrade = await gradeTaskWorkspace(task, mBox.repoDir, { finished: true, editsApplied: 4 });
      assert.equal(
        mGrade.pass,
        false,
        `Mutant ${mutant.name} of ${task.id} unexpectedly passed full oracle + baseline checks`,
      );
      if (mutant.name === 'missing-root-TextEditError-reexport') {
        const audit = analyzeFalsificationAndPublicContracts({
          cwd: mBox.repoDir,
          specText: task.specMarkdown,
          editedPaths: Object.keys(task.referenceSolution),
        });
        assert.ok(
          audit.unexportedPublicSymbols.some((u) => u.symbol === 'TextEditError'),
          'Expected falsification-contract-audit to detect missing TextEditError root re-export',
        );
      }
      mutantsRejected += 1;
    } finally {
      mBox.cleanup();
    }
  }
}

// 4. Deterministic obligation-dispatch, wrapper-equivalence, and retraction-audit smoke checks.
assert.equal(classifyObligationConstraint({ caseLabel: 'never modify pyproject.toml' }).kind, 'immutability_invariant');
assert.equal(
  classifyObligationConstraint({ caseLabel: 'all existing relevant test subsets pass' }).kind,
  'existing_suite_obligation',
);
const retraction = computeCertificationRetractionAudit({
  rejectedDrafts: [
    {
      verified_requirements: [
        {
          req_id: 'REQ-3',
          verified_cases: [
            { case: 'concurrent ASGI isolation', test_file: 'tests/test_mw.py', test_name: 'test_concurrent' },
          ],
        },
      ],
    },
  ],
  acceptedCertification: {
    verified_requirements: [
      {
        req_id: 'REQ-3',
        verified_cases: [{ case: 'sync WSGI and async ASGI check', test_file: 'tests/test_mw.py', test_name: 'test_basic' }],
      },
    ],
  },
  specText: 'Enforce concurrent ASGI isolation under asyncio.gather.',
});
assert.equal(retraction.retractedClaims.length, 1);
assert.ok(typeof checkProtocolArtifact === 'function');

console.log(
  `f0-selection-retraction-and-falsification check passed (8 blinded Python+Node brownfield tasks, 40/40 REQ-* oracle clauses verified, ${mutantsRejected}/24 mutants rejected).`,
);
