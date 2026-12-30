import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import {
  checkProtocolArtifact,
  classifyVerificationCommandEvidence,
  evaluateReconstructedObligationGate,
  formatCertificationAuditBlock,
  formatObligationEvidenceAuditBlock,
  isNonTestArtifactFile,
  reconcileMatrixRevision,
  reconstructVerificationLedger,
} from '../src/junior-protocol.mjs';

function makeTempDir() {
  return mkdtempSync(join(tmpdir(), 'mod-immutable-ob-'));
}

test('certification rejects changelogs, docs, manifests, and .d.ts files as test_file', (t) => {
  const cwd = makeTempDir();
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  mkdirSync(join(cwd, 'test'), { recursive: true });
  writeFileSync(join(cwd, 'CHANGELOG.md'), '## 1.2.0\n- Fixed warm daemon cache invalidation\n');
  writeFileSync(join(cwd, 'README.md'), 'Handles warm daemon cache invalidation.\n');
  writeFileSync(join(cwd, 'types.d.ts'), 'export function invalidateWarmDaemonCache(): void;\n');
  writeFileSync(join(cwd, 'test', 'cache.test.mjs'), "import test from 'node:test';\ntest('warm daemon cache invalidation', () => {});\n");

  const matrixRows = [
    {
      id: 'REQ-1',
      clause: 'Invalidate warm daemon cache on schema change',
      edge_or_fault_cases: ['warm daemon cache invalidation'],
      planned_test_file: 'test/cache.test.mjs',
    },
  ];

  for (const badFile of ['CHANGELOG.md', 'README.md', 'types.d.ts']) {
    assert.equal(isNonTestArtifactFile(badFile), true, badFile);
    const res = checkProtocolArtifact(
      'certification',
      JSON.stringify({
        verified_requirements: [
          {
            req_id: 'REQ-1',
            status: 'verified',
            last_run_passed: true,
            last_run_command: 'node --test test/cache.test.mjs',
            verified_cases: [
              {
                case: 'warm daemon cache invalidation',
                test_file: badFile,
                test_name: 'warm daemon cache',
              },
            ],
          },
        ],
        self_review: {
          baseline_tests_intact: true,
          no_untested_clauses: true,
          boundary_and_fault_paths_checked: true,
        },
      }),
      {
        matrixRows,
        cwd,
        observedPassingCommands: ['node --test test/cache.test.mjs'],
        observedPassingCommandsSinceLastEdit: ['node --test test/cache.test.mjs'],
        hasEditedFile: true,
      },
    );
    assert.equal(res.ok, false, `Expected ${badFile} to be rejected`);
    assert.match(res.summary, /documentation, changelog, configuration, or declaration file/);
  }

  const good = checkProtocolArtifact(
    'certification',
    JSON.stringify({
      verified_requirements: [
        {
          req_id: 'REQ-1',
          status: 'verified',
          last_run_passed: true,
          last_run_command: 'node --test test/cache.test.mjs',
          verified_cases: [
            {
              case: 'warm daemon cache invalidation',
              test_file: 'test/cache.test.mjs',
              test_name: 'warm daemon cache invalidation',
            },
          ],
        },
      ],
      self_review: {
        baseline_tests_intact: true,
        no_untested_clauses: true,
        boundary_and_fault_paths_checked: true,
      },
    }),
    {
      matrixRows,
      cwd,
      observedPassingCommands: ['node --test test/cache.test.mjs'],
      observedPassingCommandsSinceLastEdit: ['node --test test/cache.test.mjs'],
      hasEditedFile: true,
    },
  );
  assert.equal(good.ok, true, good.summary);
});

test('certification separates static_check, workbench_probe, and permanent_test commands', (t) => {
  const cwd = makeTempDir();
  const workbenchDir = makeTempDir();
  t.after(() => {
    rmSync(cwd, { recursive: true, force: true });
    rmSync(workbenchDir, { recursive: true, force: true });
  });
  mkdirSync(join(cwd, 'test'), { recursive: true });
  writeFileSync(join(cwd, 'test', 'rule.test.ts'), "test('rejects ttl on deny rule', () => {});\n");

  const matrixRows = [
    {
      id: 'REQ-1',
      clause: 'Reject allow-only options when compiling deny rules',
      edge_or_fault_cases: ['deny rule rejects ttl option'],
      planned_test_file: 'test/rule.test.ts',
    },
  ];

  for (const staticCmd of [
    'npx tsc --noEmit',
    'tsc -p tsconfig.json --noEmit',
    'npm run typecheck',
    'pyright src/',
    'mypy src/',
    'cargo check',
    'mix compile',
    'eslint .',
  ]) {
    assert.equal(classifyVerificationCommandEvidence(staticCmd, { cwd, workbenchDir }), 'static_check', staticCmd);
    const res = checkProtocolArtifact(
      'certification',
      JSON.stringify({
        verified_requirements: [
          {
            req_id: 'REQ-1',
            status: 'verified',
            last_run_passed: true,
            last_run_command: staticCmd,
            verified_cases: [
              {
                case: 'deny rule rejects ttl option',
                test_file: 'test/rule.test.ts',
                test_name: 'rejects ttl on deny rule',
              },
            ],
          },
        ],
        self_review: {
          baseline_tests_intact: true,
          no_untested_clauses: true,
          boundary_and_fault_paths_checked: true,
        },
      }),
      {
        matrixRows,
        cwd,
        workbenchDir,
        observedPassingCommands: [staticCmd],
        observedPassingCommandsSinceLastEdit: [staticCmd],
        hasEditedFile: true,
      },
    );
    assert.equal(res.ok, false, `Expected static command "${staticCmd}" to be rejected for runtime verified_cases`);
    assert.match(res.summary, /static type, lint, or compile checking/);
    assert.doesNotMatch(res.summary, /Submit a new matrix first/);
  }

  // Combined static + runtime test chain succeeds because runtime tests ran too.
  const combined = 'npx tsc --noEmit && npx vitest run test/rule.test.ts';
  assert.equal(classifyVerificationCommandEvidence(combined, { cwd, workbenchDir }), 'permanent_test');

  // Workbench command is classified as workbench_probe and rejected as permanent_test unless explicitly typed.
  const wbCmd = `node ${join(workbenchDir, 'probe.mjs')}`;
  assert.equal(classifyVerificationCommandEvidence(wbCmd, { cwd, workbenchDir }), 'workbench_probe');
  const untypedWb = checkProtocolArtifact(
    'certification',
    JSON.stringify({
      verified_requirements: [
        {
          req_id: 'REQ-1',
          status: 'verified',
          last_run_passed: true,
          last_run_command: wbCmd,
          verified_cases: [
            {
              case: 'deny rule rejects ttl option',
              test_file: 'test/rule.test.ts',
              test_name: 'rejects ttl on deny rule',
            },
          ],
        },
      ],
      self_review: {
        baseline_tests_intact: true,
        no_untested_clauses: true,
        boundary_and_fault_paths_checked: true,
      },
    }),
    {
      matrixRows,
      cwd,
      workbenchDir,
      observedPassingCommands: [wbCmd],
      observedPassingCommandsSinceLastEdit: [wbCmd],
      hasEditedFile: true,
    },
  );
  assert.equal(untypedWb.ok, false);
  assert.match(untypedWb.summary, /ephemeral workbench/);

  const typedWb = checkProtocolArtifact(
    'certification',
    JSON.stringify({
      verified_requirements: [
        {
          req_id: 'REQ-1',
          status: 'verified',
          last_run_passed: true,
          last_run_command: wbCmd,
          verified_cases: [
            {
              case: 'deny rule rejects ttl option',
              evidence_kind: 'workbench_probe',
              permanent_test_gap_reason: 'Daemon socket harness only available in scratch directory',
            },
          ],
        },
      ],
      self_review: {
        baseline_tests_intact: true,
        no_untested_clauses: true,
        boundary_and_fault_paths_checked: true,
      },
    }),
    {
      matrixRows,
      cwd,
      workbenchDir,
      observedPassingCommands: [wbCmd],
      observedPassingCommandsSinceLastEdit: [wbCmd],
      hasEditedFile: true,
    },
  );
  assert.equal(typedWb.ok, true, typedWb.summary);
});

// node --test --test-name-pattern='certification preserves' test/immutable-obligations-and-evidence.test.mjs
test('certification preserves command context and requires matching static evidence', (t) => {
  const cwd = makeTempDir();
  const workbenchDir = makeTempDir();
  t.after(() => {
    rmSync(cwd, { recursive: true, force: true });
    rmSync(workbenchDir, { recursive: true, force: true });
  });
  writeFileSync(join(cwd, 'rule.test.mjs'), "test('rejects ttl', () => {});\n");
  const certify = (command, evidence, observed = command) => checkProtocolArtifact('certification', JSON.stringify({
    verified_requirements: [{
      req_id: 'R', status: 'verified', last_run_passed: true, last_run_command: command,
      verified_cases: [{ case: 'deny', ...evidence }],
    }],
    self_review: { baseline_tests_intact: true, no_untested_clauses: true, boundary_and_fault_paths_checked: true },
  }), {
    cwd, workbenchDir, matrixRows: [{ id: 'R', edge_or_fault_cases: ['deny'] }],
    observedPassingCommands: [observed],
  });
  const staticClaim = { evidence_kind: 'static_check', static_only_reason: 'Type declaration only' };
  assert.equal(certify('git status', staticClaim).ok, false);
  assert.equal(certify('node --check rule.test.mjs', staticClaim).ok, true);
  const runtime = { test_file: 'rule.test.mjs', test_name: 'rejects ttl' };
  assert.equal(certify('node --test', runtime, 'cd . && node --test').ok, true);
  assert.equal(certify('node --test', runtime, `cd "${workbenchDir}" && node --test`).ok, false);
});

// node --test --test-name-pattern='reconstruction excludes' test/immutable-obligations-and-evidence.test.mjs
test('reconstruction excludes masked runs and keeps inline values out of model messages', () => {
  const cwd = process.cwd();
  const workbenchDir = join(cwd, 'workbench');
  const commands = ['npm test || true', 'git status\ngit diff', 'cd workbench && ./probe.sh', 'EXAMPLE=privateValue npx tsc --noEmit'];
  const ledger = reconstructVerificationLedger({
    cwd, workbenchDir, initialMatrixRows: [{ id: 'R', edge_or_fault_cases: ['deny'] }],
    passingCommands: commands, passingCommandsSinceLastEdit: commands,
  });
  assert.equal(ledger.hasFreshPermanentTestRun, false);
  assert.deepEqual(ledger.workbenchProbes.all, ['cd workbench && ./probe.sh']);
  assert.deepEqual(ledger.staticChecks.all, [commands[3]]);
  assert.doesNotMatch(formatObligationEvidenceAuditBlock(ledger), /privateValue/);
  assert.doesNotMatch(evaluateReconstructedObligationGate(ledger, { hasEditedFile: true }).reason, /privateValue/);
});

// node --test --test-name-pattern='shared test excerpts' test/immutable-obligations-and-evidence.test.mjs
test('shared test excerpts leave room for later evidence while preserving each case', t => {
  const cwd = makeTempDir();
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const first = 'first.test.mjs';
  const second = 'second.test.mjs';
  const padding = ('// ' + 'x'.repeat(135) + '\n').repeat(12);
  writeFileSync(join(cwd, first), "test('accepts', () => {\n" + padding + '  assert.ok(isValid(value));\n});');
  writeFileSync(join(cwd, second), "test('accepts', () => {\n" + padding + '  assert.ok(isReady(value));\n});');
  const certification = { verified_requirements: [
    { req_id: 'valid', verified_cases: [
      { case: 'single', test_file: first, test_name: 'accepts' },
      { case: 'combined', test_file: first, test_name: 'accepts' },
      { case: 'nested', test_file: `./${first}`, test_name: 'accepts' },
    ] },
    { req_id: 'ready', verified_cases: [{ case: 'startup', test_file: second, test_name: 'accepts' }] },
  ] };

  for (const report of [
    formatCertificationAuditBlock(certification, [], cwd),
    formatObligationEvidenceAuditBlock(reconstructVerificationLedger(), { certification, cwd }),
  ]) {
    assert.match(report, /"single" -> first\.test\.mjs :: accepts/);
    assert.match(report, /"combined" -> first\.test\.mjs :: accepts/);
    assert.match(report, /"nested" -> \.\/first\.test\.mjs :: accepts/);
    assert.equal(report.match(/isValid\(value\)/g)?.length, 1);
    assert.match(report, /isReady\(value\)/);
  }
});

test('immutable obligation ledger blocks silent deletion and N-to-1 obligation collapse while allowing 1-to-1 reconciliation', () => {
  const initialMatrixRows = [
    {
      id: 'REQ-1',
      clause: 'Invalidate binary, JSON, and warm daemon caches on enum value updates',
      edge_or_fault_cases: [
        'warm daemon cache invalidation',
        'JSON metadata cache invalidation',
      ],
      planned_test_file: 'test/daemon_cache.test.py',
    },
    {
      id: 'REQ-2',
      clause: 'Validate allow vs deny rule options distinctly',
      edge_or_fault_cases: [
        'allow rule permits ttl and delegate',
        'deny rule rejects ttl with INVALID_DENY_OPTION',
      ],
      planned_test_file: 'test/policy.test.exs',
    },
  ];

  // 1) Silent deletion (mypy Event 3756 pattern: dropping warm daemon + JSON cache down to 1 alias check) -> rejected!
  const silentDrop = checkProtocolArtifact(
    'matrix',
    JSON.stringify({
      requirements: [
        {
          id: 'REQ-1',
          clause: 'Incremental alias check',
          edge_or_fault_cases: ['incremental alias check'],
          planned_test_file: 'test/alias.test.py',
        },
        initialMatrixRows[1],
      ],
    }),
    { initialMatrixRows },
  );
  assert.equal(silentDrop.ok, false);
  assert.match(silentDrop.summary, /warm daemon cache invalidation.*disappeared/);

  // 2) N-to-1 collapse (Elixir pattern: merging allow + deny into a single generic validation case) -> rejected!
  const collapsed = reconcileMatrixRevision(initialMatrixRows, {
    requirements: [
      initialMatrixRows[0],
      {
        id: 'REQ-2',
        clause: 'Validate rule options',
        edge_or_fault_cases: ['validates rule options'],
        planned_test_file: 'test/policy.test.exs',
      },
    ],
    reconciled_obligations: [
      {
        original_id: 'REQ-2',
        original_case: 'allow rule permits ttl and delegate',
        disposition: 'superseded_by',
        replacement_id: 'REQ-2',
        replacement_case: 'validates rule options',
      },
      {
        original_id: 'REQ-2',
        original_case: 'deny rule rejects ttl with INVALID_DENY_OPTION',
        disposition: 'superseded_by',
        replacement_id: 'REQ-2',
        replacement_case: 'validates rule options',
      },
    ],
  });
  assert.equal(collapsed.ok, false);
  assert.match(collapsed.issues.join('; '), /cannot collapse into REQ-2/);

  // 3) Valid 1-to-1 evolution + additive new obligation -> accepted!
  const evolved = checkProtocolArtifact(
    'matrix',
    JSON.stringify({
      requirements: [
        {
          id: 'REQ-1A',
          clause: 'Warm in-memory daemon session invalidation on enum value change',
          edge_or_fault_cases: ['warm in-memory daemon session invalidates cached AST'],
          planned_test_file: 'test/daemon.test.py',
        },
        {
          id: 'REQ-1B',
          clause: 'JSON metadata cache invalidation alongside binary cache',
          edge_or_fault_cases: ['JSON metadata cache invalidates on enum change', 'corrupt JSON cache fallback'],
          planned_test_file: 'test/json_cache.test.py',
        },
        initialMatrixRows[1],
      ],
      reconciled_obligations: [
        {
          original_id: 'REQ-1',
          original_case: 'warm daemon cache invalidation',
          disposition: 'superseded_by',
          replacement_id: 'REQ-1A',
          replacement_case: 'warm in-memory daemon session invalidates cached AST',
        },
        {
          original_id: 'REQ-1',
          original_case: 'JSON metadata cache invalidation',
          disposition: 'superseded_by',
          replacement_id: 'REQ-1B',
          replacement_case: 'JSON metadata cache invalidates on enum change',
        },
      ],
    }),
    { initialMatrixRows },
  );
  assert.equal(evolved.ok, true, evolved.summary);
  assert.equal(evolved.reconciliations.length, 2);
});

// node --test --test-name-pattern='inline Rust tests' test/immutable-obligations-and-evidence.test.mjs
test('the ledger checks inline Rust tests without crediting adjacent production code', t => {
  const cwd = makeTempDir();
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  mkdirSync(join(cwd, 'src'));
  writeFileSync(join(cwd, 'src/lib.rs'), `
    fn sum(a: u8, b: u8) -> u8 { a.saturating_add(b) }
    // #[test] fn overflow_protection() {}
    const EXAMPLE: &str = r#"#[test] fn overflow_protection() {}"#;
    #[cfg(test)]
    mod checks {
        use super::*;
        #[test]
        fn zero_identity() {
            if sum(0, 0) == 0 { assert_eq!("}", "}"); }
            assert_eq!(sum(0, 3), 3, "left neutral operand");
        }
        #[tokio::test]
        async fn swapped_arguments() { assert_eq!(sum(1, 2), sum(2, 1)); }
    }
    fn overflow_protection() {}
  `);
  const ledger = reconstructVerificationLedger({
    cwd, editedPaths: ['src/lib.rs'], passingCommandsSinceLastEdit: ['cargo test'],
    initialMatrixRows: [{
      id: 'arithmetic', edge_or_fault_cases: ['zero identity', 'neutral operand', 'swapped arguments', 'overflow protection'],
    }],
  });
  assert.deepEqual(ledger.uncoveredObligations.map(entry => entry.caseLabel), ['overflow protection']);
  assert.deepEqual(ledger.editedTestFiles[0].declaredTests, ['zero_identity', 'swapped_arguments']);
  assert.doesNotMatch(formatObligationEvidenceAuditBlock(ledger), /saturating_add|const EXAMPLE/);
});

test('reconstructVerificationLedger reconstructs categorized evidence and holds finish when only workbench or static checks ran', (t) => {
  const cwd = makeTempDir();
  const workbenchDir = makeTempDir();
  t.after(() => {
    rmSync(cwd, { recursive: true, force: true });
    rmSync(workbenchDir, { recursive: true, force: true });
  });
  mkdirSync(join(cwd, 'tests'), { recursive: true });
  writeFileSync(
    join(cwd, 'tests', 'daemon.test.mjs'),
    "import test from 'node:test';\ntest('invalidates warm daemon and JSON cache', () => {});\n",
  );
  writeFileSync(join(cwd, 'CHANGELOG.md'), '- Updated cache\n');

  const initialMatrixRows = [
    {
      id: 'REQ-1',
      clause: 'Invalidate warm daemon and JSON caches',
      edge_or_fault_cases: ['warm daemon cache', 'JSON metadata cache'],
      planned_test_file: 'tests/daemon.test.mjs',
    },
    {
      id: 'REQ-2',
      clause: 'Rollback savepoint restores collection items in place',
      edge_or_fault_cases: ['savepoint rollback collection restore'],
      planned_test_file: 'tests/daemon.test.mjs',
    },
  ];
  const wbProbe = `node ${join(workbenchDir, 'repro.mjs')}`;

  // Before running a checkout runtime test after the latest edit (only tsc + workbench probe ran):
  const staleLedger = reconstructVerificationLedger({
    initialMatrixRows,
    cwd,
    workbenchDir,
    passingCommands: ['npx tsc --noEmit', wbProbe],
    passingCommandsSinceLastEdit: ['npx tsc --noEmit', wbProbe],
    editedPaths: ['CHANGELOG.md', 'tests/daemon.test.mjs'],
  });
  assert.equal(staleLedger.hasFreshPermanentTestRun, false);
  assert.equal(staleLedger.onlyStaticOrWorkbenchSinceEdit, true);
  assert.equal(staleLedger.editedTestFiles.length, 1);
  assert.equal(staleLedger.editedTestFiles[0].path, 'tests/daemon.test.mjs');

  const gateBlocked = evaluateReconstructedObligationGate(staleLedger, { hasEditedFile: true });
  assert.equal(gateBlocked.ok, false);
  assert.match(gateBlocked.reason, /exploratory workbench probe.*static check/);

  // After running permanent checkout test, REQ-2 (savepoint rollback) still has zero coverage in tests/daemon.test.mjs!
  const partialLedger = reconstructVerificationLedger({
    initialMatrixRows,
    cwd,
    workbenchDir,
    passingCommands: ['npx tsc --noEmit', wbProbe, 'node --test tests/daemon.test.mjs'],
    passingCommandsSinceLastEdit: ['node --test tests/daemon.test.mjs'],
    editedPaths: ['CHANGELOG.md', 'tests/daemon.test.mjs'],
  });
  assert.equal(partialLedger.uncoveredObligations.length, 1);
  assert.equal(partialLedger.uncoveredObligations[0].id, 'REQ-2');
  const partialGate = evaluateReconstructedObligationGate(partialLedger, { hasEditedFile: true });
  assert.equal(partialGate.ok, false);
  assert.match(partialGate.reason, /REQ-2.*savepoint rollback collection restore/);
  assert.match(partialGate.reason, /first accepted matrix/i);
  assert.doesNotMatch(partialGate.reason, /pre-edit/i);

  // Add test covering REQ-2 and verify gate passes cleanly:
  writeFileSync(
    join(cwd, 'tests', 'daemon.test.mjs'),
    [
      "import test from 'node:test';",
      "test('invalidates warm daemon and JSON cache', () => {});",
      "test('savepoint rollback restores collection items', () => {});",
    ].join('\n') + '\n',
  );
  const greenLedger = reconstructVerificationLedger({
    initialMatrixRows,
    cwd,
    workbenchDir,
    passingCommands: ['npx tsc --noEmit', wbProbe, 'node --test tests/daemon.test.mjs'],
    passingCommandsSinceLastEdit: ['node --test tests/daemon.test.mjs'],
    editedPaths: ['CHANGELOG.md', 'tests/daemon.test.mjs'],
  });
  assert.equal(greenLedger.uncoveredObligations.length, 0);
  assert.equal(evaluateReconstructedObligationGate(greenLedger, { hasEditedFile: true }).ok, true);

  const auditBlock = formatObligationEvidenceAuditBlock(greenLedger, { cwd });
  assert.match(auditBlock, /Immutable verification obligations from the first accepted matrix/i);
  assert.match(auditBlock, /"warm daemon cache"/);
  assert.match(auditBlock, /"JSON metadata cache"/);
  assert.match(auditBlock, /Permanent repository runtime test commands \(since last edit\): "node --test tests\/daemon\.test\.mjs"/);
  assert.match(auditBlock, /Exploratory workbench probes/);
  assert.match(auditBlock, /Static \/ compile \/ type checks.*"npx tsc --noEmit"/);
  assert.match(auditBlock, /invalidates warm daemon and JSON cache/);
});
