// CLI integration tests for private rule authoring and local distillation.

import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import { SCHEMA_VERSIONS, computePackDigest } from '../src/contracts/index.mjs';
import { createDefaultRegistry } from '../src/detectors/index.mjs';
import { runCli } from '../src/cli/modulator.mjs';
import * as distillModule from '../src/distill/index.mjs';

const REPO_ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)));
const CLI_PATH = join(REPO_ROOT, 'src', 'cli', 'modulator.mjs');
const PG17_REPORT = join(REPO_ROOT, 'docs', 'pg17-sysver', 'index.html');

function runCliProcess(args, { cwd = REPO_ROOT, env = {} } = {}) {
  const res = spawnSync(process.execPath, [CLI_PATH, ...args], {
    cwd,
    encoding: 'utf8',
    env: {
      ...process.env,
      PI_MODULATOR_TRUST_STORE: '',
      PI_MODULATOR_STATE_DIR: '',
      PI_MODULATOR_RECORDS_DIR: '',
      ...env,
    },
  });
  return {
    code: res.status,
    stdout: res.stdout ?? '',
    stderr: res.stderr ?? '',
  };
}

function makeTempWorkspace(prefix = 'pi-modulator-cli-distill-') {
  const outer = mkdtempSync(join(tmpdir(), prefix));
  const repo = join(outer, 'team-repo');
  const stateDir = join(outer, 'state');
  mkdirSync(repo, { recursive: true });
  mkdirSync(stateDir, { recursive: true });
  return {
    outer,
    repo,
    stateDir,
    cleanup() {
      rmSync(outer, { recursive: true, force: true });
    },
  };
}

function makeMigrationSessionEvents({
  sessionId,
  taskId,
  migrationPath,
  verified = false,
  model = 'deepseek/deepseek-v3.2',
}) {
  const diffSha = 'sha256:2222222222222222222222222222222222222222222222222222222222222222';
  const events = [
    {
      schema_version: SCHEMA_VERSIONS.EVENT,
      session_id: sessionId,
      phase: 'build-1',
      role: 'build',
      turn: 0,
      seq: 0,
      type: 'start',
      model,
      call_id: null,
      start: { mode: 'active', task_id: taskId, parent_session_id: null, review_depth: 0 },
      observations: { elapsed_ms: 0, facts: { facts: 'node v22.19.0; postgres 17' } },
    },
    {
      schema_version: SCHEMA_VERSIONS.EVENT,
      session_id: sessionId,
      phase: 'build-1',
      role: 'build',
      turn: 1,
      seq: 1,
      type: 'tool_call',
      model,
      call_id: `${sessionId}-c1`,
      tool: 'edit',
      path: migrationPath,
      input: { path: migrationPath, old_text: 'a', new_text: 'b' },
      call_index: 0,
      turn_call_count: 1,
      observations: { elapsed_ms: 1000 },
    },
    {
      schema_version: SCHEMA_VERSIONS.EVENT,
      session_id: sessionId,
      phase: 'build-1',
      role: 'build',
      turn: 1,
      seq: 2,
      type: 'tool_result',
      model,
      call_id: `${sessionId}-c1`,
      tool: 'edit',
      path: migrationPath,
      is_error: false,
      exit_code: null,
      output_excerpt: `Updated ${migrationPath}`,
      output_bytes: 32,
      output_lines: 1,
      truncated: false,
      call_index: 0,
      turn_call_count: 1,
      observations: {
        elapsed_ms: 1200,
        git: {
          head_sha: 'd31263d',
          branch: 'feat/migrations',
          dirty: true,
          changed_files: [migrationPath],
          untracked_files: [],
          diff_lines: 10,
          diff_sha256: diffSha,
          diff_read_sha256: diffSha,
        },
      },
    },
  ];

  if (verified) {
    events.push({
      schema_version: SCHEMA_VERSIONS.EVENT,
      session_id: sessionId,
      phase: 'build-1',
      role: 'build',
      turn: 2,
      seq: 3,
      type: 'tool_result',
      model,
      call_id: `${sessionId}-c2`,
      tool: 'bash',
      command: `npm run db:test-rollback -- ${migrationPath}`,
      is_error: false,
      exit_code: 0,
      output_excerpt: 'Migration up OK\nRollback down OK',
      output_bytes: 33,
      output_lines: 2,
      truncated: false,
      call_index: 0,
      turn_call_count: 1,
      observations: {
        elapsed_ms: 2500,
        git: {
          head_sha: 'd31263d',
          dirty: true,
          changed_files: [migrationPath],
          diff_lines: 10,
          diff_sha256: diffSha,
          diff_read_sha256: diffSha,
        },
        test_runs: [
          {
            command: `npm run db:test-rollback -- ${migrationPath}`,
            passed: true,
            exit_code: 0,
            target: migrationPath,
            revision_sha256: diffSha,
            passed_cases: ['up', 'down'],
            failed_cases: [],
          },
        ],
      },
    });
  } else {
    events.push({
      schema_version: SCHEMA_VERSIONS.EVENT,
      session_id: sessionId,
      phase: 'build-1',
      role: 'build',
      turn: 2,
      seq: 3,
      type: 'tool_result',
      model,
      call_id: `${sessionId}-c2`,
      tool: 'bash',
      command: 'npm test',
      is_error: false,
      exit_code: 0,
      output_excerpt: 'unit tests passed',
      output_bytes: 17,
      output_lines: 1,
      truncated: false,
      call_index: 0,
      turn_call_count: 1,
      observations: {
        elapsed_ms: 2500,
        git: {
          head_sha: 'd31263d',
          dirty: true,
          changed_files: [migrationPath],
          diff_lines: 10,
          diff_sha256: diffSha,
          diff_read_sha256: diffSha,
        },
        test_runs: [
          {
            command: 'npm test',
            passed: true,
            exit_code: 0,
            target: 'test/unit.test.mjs',
            revision_sha256: diffSha,
            passed_cases: ['unit'],
            failed_cases: [],
          },
        ],
      },
    });
  }

  events.push({
    schema_version: SCHEMA_VERSIONS.EVENT,
    session_id: sessionId,
    phase: 'build-1',
    role: 'build',
    turn: 3,
    seq: 4,
    type: 'finish',
    model,
    finish_status: 'accepted',
    finish_kind: 'completion_tool',
    observations: {
      elapsed_ms: 3500,
      git: {
        head_sha: 'd31263d',
        dirty: true,
        changed_files: [migrationPath],
        diff_lines: 10,
        diff_sha256: diffSha,
        diff_read_sha256: diffSha,
      },
      test_runs: verified
        ? [
            {
              command: `npm run db:test-rollback -- ${migrationPath}`,
              passed: true,
              exit_code: 0,
              target: migrationPath,
              revision_sha256: diffSha,
              passed_cases: ['up', 'down'],
              failed_cases: [],
            },
          ]
        : [
            {
              command: 'npm test',
              passed: true,
              exit_code: 0,
              target: 'test/unit.test.mjs',
              revision_sha256: diffSha,
              passed_cases: ['unit'],
              failed_cases: [],
            },
          ],
    },
  });

  return events;
}

test('package.json exports ./distill cleanly alongside intact package metadata', async () => {
  const pkg = JSON.parse(readFileSync(join(REPO_ROOT, 'package.json'), 'utf8'));
  assert.equal(pkg.name, '@pathguided/modulator');
  assert.equal(pkg.license, 'Apache-2.0');
  assert.equal(pkg.bin.modulator, './src/cli/modulator.mjs');
  assert.equal(pkg.bin['pi-modulator'], './src/cli/modulator.mjs');
  assert.deepEqual(pkg.pi, {
    extensions: ['./extensions/modulator.ts'],
    skills: ['./skills'],
  });
  assert.equal(pkg.exports['./distill'], './src/distill/index.mjs');
  assert.equal(pkg.exports['./cli'], './src/cli/modulator.mjs');
  assert.equal(pkg.exports['.'], './extensions/modulator.ts');

  const resolvedDistill = await import('@pathguided/modulator/distill');
  for (const fnName of [
    'mineTranscriptFiles',
    'mineFailures',
    'draftRule',
    'lintRuleGeneralizability',
    'buildReviewDossier',
    'renderReviewDossierMarkdown',
    'runSilentTrial',
    'decideRuleLifecycle',
  ]) {
    assert.equal(typeof resolvedDistill[fnName], 'function', `expected ./distill export ${fnName}`);
    assert.equal(resolvedDistill[fnName], distillModule[fnName]);
  }
});

test('pi-modulator detectors, transforms, and facts match createDefaultRegistry() in JSON and text', () => {
  const registry = createDefaultRegistry();

  // detectors --json & plain text
  const detJsonRes = runCliProcess(['detectors', '--json']);
  assert.equal(detJsonRes.code, 0, detJsonRes.stderr);
  const detJson = JSON.parse(detJsonRes.stdout);
  assert.equal(detJson.ok, true);
  assert.equal(detJson.count, registry.listDetectors().length);
  assert.deepEqual(
    detJson.detectors.map((d) => d.name),
    registry.listDetectors(),
  );
  const rollbackDet = detJson.detectors.find((d) => d.name === 'rollback_verified');
  assert.equal(rollbackDet.supports_expect, true);
  assert.deepEqual(rollbackDet.events, ['tool_result', 'finish']);
  const pathNotFoundDet = detJson.detectors.find((d) => d.name === 'path_not_found');
  assert.deepEqual(pathNotFoundDet.provides_facts, ['nearby']);
  const outputOverDet = detJson.detectors.find((d) => d.name === 'output_over');
  assert.ok(Object.hasOwn(outputOverDet.params, 'kb'));

  const detTextRes = runCliProcess(['detectors']);
  assert.equal(detTextRes.code, 0, detTextRes.stderr);
  assert.match(detTextRes.stdout, /Trusted Detectors \(\d+\):/);
  assert.match(detTextRes.stdout, /rollback_verified/);
  assert.match(detTextRes.stdout, /\{nearby\}/);

  // transforms --json & plain text
  const trJsonRes = runCliProcess(['transforms', '--json']);
  assert.equal(trJsonRes.code, 0, trJsonRes.stderr);
  const trJson = JSON.parse(trJsonRes.stdout);
  assert.equal(trJson.ok, true);
  assert.equal(trJson.count, registry.listTransforms().length);
  assert.deepEqual(
    trJson.transforms.map((t) => t.name),
    registry.listTransforms(),
  );
  const compactTr = trJson.transforms.find((t) => t.name === 'compact_output');
  assert.deepEqual(compactTr.targets, ['output']);
  assert.ok(Object.hasOwn(compactTr.params, 'max_lines'));

  const trTextRes = runCliProcess(['transforms']);
  assert.equal(trTextRes.code, 0, trTextRes.stderr);
  assert.match(trTextRes.stdout, /Built-in Transforms \(\d+\):/);
  assert.match(trTextRes.stdout, /compact_output/);

  // facts --json & plain text
  const factsJsonRes = runCliProcess(['facts', '--json']);
  assert.equal(factsJsonRes.code, 0, factsJsonRes.stderr);
  const factsJson = JSON.parse(factsJsonRes.stdout);
  assert.equal(factsJson.ok, true);
  assert.equal(factsJson.count, registry.listFacts().length);
  assert.deepEqual(
    factsJson.facts.map((f) => f.name),
    registry.listFacts(),
  );
  for (const f of factsJson.facts) {
    assert.equal(f.placeholder, `{${f.name}}`);
    assert.ok(typeof f.description === 'string' && f.description.length > 10);
  }

  const factsTextRes = runCliProcess(['facts']);
  assert.equal(factsTextRes.code, 0, factsTextRes.stderr);
  assert.match(factsTextRes.stdout, /Built-in Facts \(\d+\):/);
  assert.match(factsTextRes.stdout, /\{nearby\}/);
  assert.match(factsTextRes.stdout, /\{review_brief\}/);
});

test('rule init, rule digest, and rule validate enforce overwrite protection and fail-closed diagnostics', (t) => {
  const ws = makeTempWorkspace('pi-modulator-rule-cli-');
  t.after(ws.cleanup);

  // 1. rule init creates valid .modulator/pack.json + .modulator/config.json
  const initRes = runCliProcess(['rule', 'init', '--repo', ws.repo, '--id', 'acme-team', '--json']);
  assert.equal(initRes.code, 0, initRes.stderr);
  const initJson = JSON.parse(initRes.stdout);
  assert.equal(initJson.ok, true);
  assert.equal(initJson.pack_id, 'acme-team');
  assert.equal(initJson.config_created, true);
  const packPath = join(ws.repo, '.modulator', 'pack.json');
  const configPath = join(ws.repo, '.modulator', 'config.json');
  assert.ok(existsSync(packPath));
  assert.ok(existsSync(configPath));
  assert.equal('stacks' in JSON.parse(readFileSync(configPath, 'utf8')), false, 'the starter file must not turn automatic stack packs off');

  // Customize config.json to prove --force preserves existing config.json
  writeFileSync(
    configPath,
    JSON.stringify({ schema_version: 'pathguided-modulator-config/v2', stacks: ['typescript-node'] }, null, 2),
  );

  // 2. Second rule init without --force refuses to overwrite (exit 1)
  const refuseOverwrite = runCliProcess(['rule', 'init', '--repo', ws.repo, '--id', 'other-team', '--json']);
  assert.equal(refuseOverwrite.code, 1);
  assert.equal(JSON.parse(refuseOverwrite.stdout).ok, false);
  assert.equal(JSON.parse(readFileSync(packPath, 'utf8')).pack_id, 'acme-team');

  // 3. rule init with --force overwrites pack.json while keeping config.json intact
  const forceInit = runCliProcess(['rule', 'init', '--repo', ws.repo, '--id', 'acme-team-v2', '--force', '--json']);
  assert.equal(forceInit.code, 0, forceInit.stderr);
  const forceJson = JSON.parse(forceInit.stdout);
  assert.equal(forceJson.pack_overwritten, true);
  assert.equal(forceJson.config_created, false);
  assert.deepEqual(JSON.parse(readFileSync(configPath, 'utf8')).stacks, ['typescript-node']);

  // 4. rule validate passes on freshly scaffolded pack
  const valOk = runCliProcess(['rule', 'validate', '.modulator/pack.json', '--repo', ws.repo, '--json']);
  assert.equal(valOk.code, 0, valOk.stderr);
  const valOkJson = JSON.parse(valOk.stdout);
  assert.equal(valOkJson.ok, true);
  assert.equal(valOkJson.digest.matched, true);
  assert.equal(valOkJson.checks.schema_and_registry, true);
  assert.equal(valOkJson.checks.privilege_boundary, true);
  assert.equal(valOkJson.checks.generalizability_lint, true);

  // 5. Editing pack without restamping digest fails rule validate -> rule digest --write repairs it
  const editedPack = JSON.parse(readFileSync(packPath, 'utf8'));
  editedPack.rules[0].do.tell = 'Verify rollback for this migration in a disposable test database before finishing work.';
  delete editedPack.digest;
  writeFileSync(packPath, JSON.stringify(editedPack, null, 2));

  const valMissingDigest = runCliProcess(['rule', 'validate', packPath, '--json']);
  assert.equal(valMissingDigest.code, 1);
  const missingJson = JSON.parse(valMissingDigest.stdout);
  assert.equal(missingJson.checks.digest, false);
  assert.ok(missingJson.issues.some((i) => i.code === 'MISSING_DIGEST'));

  // Digest check without --write does not mutate file
  const digReadOnly = runCliProcess(['rule', 'digest', packPath, '--json']);
  assert.equal(digReadOnly.code, 0);
  const digRoJson = JSON.parse(digReadOnly.stdout);
  assert.equal(digRoJson.written, false);
  assert.equal(digRoJson.changed, true);
  assert.equal(JSON.parse(readFileSync(packPath, 'utf8')).digest, undefined);

  // Digest with --write stamps canonical SHA-256 digest atomically
  const digWrite = runCliProcess(['rule', 'digest', packPath, '--write', '--json']);
  assert.equal(digWrite.code, 0);
  const digWriteJson = JSON.parse(digWrite.stdout);
  assert.equal(digWriteJson.written, true);
  assert.equal(digWriteJson.digest, JSON.parse(readFileSync(packPath, 'utf8')).digest);

  const valAfterStamp = runCliProcess(['rule', 'validate', packPath, '--json']);
  assert.equal(valAfterStamp.code, 0, valAfterStamp.stderr);

  // 6. rule validate rejects unregistered detector, privilege expansion, and contaminated text with exact rule diagnostics
  const badPackPath = join(ws.outer, 'bad-pack.json');
  const badPack = {
    schema_version: SCHEMA_VERSIONS.RULE_PACK,
    pack_id: 'bad-team-pack',
    layer: 'team',
    version: '0.1.0',
    owner: 'team',
    rules: [
      {
        id: 'bad-unregistered-detector',
        pack: 'team',
        when: {
          event: 'tool_result',
          role: 'build',
          detector: 'invented_detector_name',
        },
        do: {
          tell: 'Fix JIRA-999 in /Users/dev/project for pg17.',
        },
      },
      {
        id: 'bad-priv-escalation',
        pack: 'team',
        allow_tools: ['bash'],
        when: {
          event: 'tool_result',
          role: 'build',
          tool: ['edit'],
          path: 'db/migrations/001_init.sql',
          detector: 'edit_applied',
        },
        do: {
          tell: 'Check migration.',
        },
      },
    ],
  };
  badPack.digest = computePackDigest(badPack);
  writeFileSync(badPackPath, JSON.stringify(badPack, null, 2));

  const badVal = runCliProcess(['rule', 'validate', badPackPath, '--json']);
  assert.equal(badVal.code, 1);
  const badValJson = JSON.parse(badVal.stdout);
  assert.equal(badValJson.ok, false);
  assert.equal(badValJson.checks.schema_and_registry, false);
  assert.equal(badValJson.checks.privilege_boundary, false);
  assert.equal(badValJson.checks.generalizability_lint, false);

  const diag1 = badValJson.rule_diagnostics.find((d) => d.rule_id === 'bad-unregistered-detector');
  assert.equal(diag1.ok, false);
  assert.ok(diag1.issues.some((i) => i.code === 'UNKNOWN_DETECTOR'));
  assert.ok(diag1.issues.some((i) => i.code === 'TICKET_OR_PR_LEAK'));
  assert.ok(diag1.issues.some((i) => i.code === 'ABS_PATH_LEAK'));
  assert.ok(diag1.issues.some((i) => i.code === 'FORBIDDEN_TERM_LEAK'));

  const diag2 = badValJson.rule_diagnostics.find((d) => d.rule_id === 'bad-priv-escalation');
  assert.equal(diag2.ok, false);
  assert.ok(diag2.issues.some((i) => i.code === 'LITERAL_FILE_PATH'));
  assert.ok(diag2.errors.some((e) => e.includes('allow_tools')));
});

test('CLI drafts a rule, audits silent trials and decides from screened paired results', (t) => {
  const ws = makeTempWorkspace('pi-modulator-authoring-');
  t.after(ws.cleanup);

  const stateArgs = ['--state-dir', ws.stateDir];

  // Step A: Discover trusted vocabulary strictly via CLI
  assert.equal(runCliProcess(['detectors', '--json']).code, 0);
  assert.equal(runCliProcess(['transforms', '--json']).code, 0);
  assert.equal(runCliProcess(['facts', '--json']).code, 0);

  // Step B: Scaffold a private team rule pack, stamp digest, validate, approve trust, and explain
  assert.equal(runCliProcess(['rule', 'init', '--repo', ws.repo, '--id', 'team-private', '--json']).code, 0);
  const repoPackPath = join(ws.repo, '.modulator', 'pack.json');

  // Customize rule text, re-stamp digest, validate
  const packData = JSON.parse(readFileSync(repoPackPath, 'utf8'));
  assert.equal(packData.rules[0].expect.detector, 'executed');
  assert.equal(packData.rules[0].if_ignored, undefined);
  packData.rules[0].do.tell = 'Verify down-migration rollback in a disposable test DB before finishing.';
  writeFileSync(repoPackPath, JSON.stringify(packData, null, 2));

  assert.equal(runCliProcess(['rule', 'digest', repoPackPath, '--write', '--json']).code, 0);
  assert.equal(runCliProcess(['rule', 'validate', repoPackPath, '--repo', ws.repo, '--json']).code, 0);

  // Before approval, explain skips team pack fail-closed
  const explainBefore = JSON.parse(
    runCliProcess(['explain', '--repo', ws.repo, ...stateArgs, '--json']).stdout,
  );
  assert.ok(explainBefore.warnings.some((w) => w.status === 'unapproved'));

  // Approve repository pack digest and verify active in explain
  const approveRes = runCliProcess(['trust', 'approve', '--repo', ws.repo, ...stateArgs, '--json']);
  assert.equal(approveRes.code, 0, approveRes.stderr);
  const explainAfter = JSON.parse(
    runCliProcess(['explain', '--repo', ws.repo, ...stateArgs, '--json']).stdout,
  );
  assert.ok(
    explainAfter.explain.grouped.active.some(
      (r) => r.rule_id === 'migration-needs-rollback' && r.pack_id === 'team-private',
    ),
    'approved team rule must appear active in explain',
  );

  // Step C: Prepare two local sessions with recurring unverified migration edits + one verified session
  const sess1Path = join(ws.outer, 'session-1.jsonl');
  const sess2Path = join(ws.outer, 'session-2.jsonl');
  const trialEventsPath = join(ws.outer, 'trial-events.jsonl');

  const sess1Events = makeMigrationSessionEvents({
    sessionId: 'sess-alpha',
    taskId: 'task-101',
    migrationPath: 'db/migrations/001_users.sql',
    verified: false,
  });
  const sess2Events = makeMigrationSessionEvents({
    sessionId: 'sess-beta',
    taskId: 'task-102',
    migrationPath: 'db/migrations/002_orders.sql',
    verified: false,
  });
  const sess3Events = makeMigrationSessionEvents({
    sessionId: 'sess-gamma',
    taskId: 'task-103',
    migrationPath: 'db/migrations/003_invoices.sql',
    verified: true,
  });

  writeFileSync(sess1Path, `${sess1Events.map((e) => JSON.stringify(e)).join('\n')}\n`);
  writeFileSync(sess2Path, `${sess2Events.map((e) => JSON.stringify(e)).join('\n')}\n`);
  writeFileSync(
    trialEventsPath,
    `${[...sess1Events, ...sess2Events, ...sess3Events].map((e) => JSON.stringify(e)).join('\n')}\n`,
  );

  // Step D: distill mine -> clusters recurring failures with evidence turns
  const minedOutPath = join(ws.outer, 'mined.json');
  const mineRes = runCliProcess([
    'distill',
    'mine',
    sess1Path,
    sess2Path,
    '--min-occurrences',
    '2',
    '--out',
    minedOutPath,
    '--json',
  ]);
  assert.equal(mineRes.code, 0, mineRes.stderr);
  const mineJson = JSON.parse(mineRes.stdout);
  assert.equal(mineJson.ok, true);
  assert.ok(mineJson.clusters.length >= 1);
  assert.equal(mineJson.clusters[0].error_signature, 'unverified-migration-rollback');
  assert.equal(mineJson.clusters[0].occurrence_count, 2);
  assert.equal(mineJson.clusters[0].session_count, 2);
  assert.equal(mineJson.clusters[0].citations.length, 2);
  assert.ok(existsSync(minedOutPath));

  // Also test plain-text distill mine output
  const mineText = runCliProcess(['distill', 'mine', sess1Path, sess2Path]);
  assert.equal(mineText.code, 0, mineText.stderr);
  assert.match(mineText.stdout, /Distill Mine:/);
  assert.match(mineText.stdout, /evidence:/);

  // Step E: distill draft (deterministic fallback) -> writes schema-valid team pack + Markdown dossier
  const draftedPackPath = join(ws.outer, 'drafted-pack.json');
  const draftedDossierPath = join(ws.outer, 'drafted-dossier.md');
  const draftRes = runCliProcess([
    'distill',
    'draft',
    sess1Path,
    sess2Path,
    '--cluster',
    '0',
    '--pack-id',
    'distilled-db-pack',
    '--repo',
    ws.repo,
    '--pack-out',
    draftedPackPath,
    '--dossier-out',
    draftedDossierPath,
    '--json',
  ]);
  assert.equal(draftRes.code, 0, draftRes.stderr);
  const draftJson = JSON.parse(draftRes.stdout);
  assert.equal(draftJson.ok, true);
  assert.equal(draftJson.draft.source, 'deterministic_template');
  assert.equal(draftJson.draft.pack.pack_id, 'distilled-db-pack');
  assert.equal(draftJson.draft.pack.digest, computePackDigest(draftJson.draft.pack));
  assert.ok(existsSync(draftedPackPath));
  assert.ok(existsSync(draftedDossierPath));
  const dossierMd = readFileSync(draftedDossierPath, 'utf8');
  assert.match(dossierMd, /# Team Rule Review Dossier:/);
  assert.match(dossierMd, /## 1\. Evidence Turns/);
  assert.match(dossierMd, /## 4\. Silent-Trial & Screening Plan/);

  // Validate drafted pack via `rule validate`
  assert.equal(runCliProcess(['rule', 'validate', draftedPackPath, '--json']).code, 0);

  // Step E2: distill draft with pluggable ESM --model-runner module
  const runnerPath = join(ws.outer, 'custom-model-runner.mjs');
  writeFileSync(
    runnerPath,
    `export default async function draftModel({ cluster, allowedDetectors, allowedExpectDetectors, allowedFacts }) {
  if (!allowedDetectors.includes('edit_applied') || !allowedExpectDetectors.includes('rollback_verified') ||
      allowedExpectDetectors.includes('always') || !allowedFacts.includes('current')) {
    throw new Error('Missing or invalid trusted vocabulary');
  }
  return {
    rule: {
      id: 'custom-migration-rollback',
      pack: 'team',
      description: 'Require rollback verification for SQL migrations.',
      when: {
        event: 'tool_result',
        role: 'build',
        tool: ['edit', 'write'],
        path: cluster.path_pattern ?? 'db/migrations/**',
        detector: 'edit_applied',
      },
      do: {
        tell: 'Run the disposable database rollback check before finishing this migration.',
      },
      expect: {
        detector: 'rollback_verified',
        within_turns: 10,
      },
      if_ignored: {
        refuse: 'Provide a passing rollback verification or explain what blocked it.',
      },
      limit: { per_session: 1 },
      tags: ['team', 'migration'],
    },
    rationale: 'Drafted by pluggable ESM team model runner.',
  };
}
`,
  );
  const modelPackOut = join(ws.outer, 'model-draft-pack.json');
  const modelDraftRes = runCliProcess([
    'distill',
    'draft',
    sess1Path,
    sess2Path,
    '--cluster',
    'unverified-migration-rollback',
    '--pack-id',
    'model-db-pack',
    '--pack-out',
    modelPackOut,
    '--model-runner',
    runnerPath,
    '--json',
  ]);
  assert.equal(modelDraftRes.code, 0, modelDraftRes.stderr);
  const modelDraftJson = JSON.parse(modelDraftRes.stdout);
  assert.equal(modelDraftJson.ok, true);
  assert.equal(modelDraftJson.draft.source, 'team_model');
  assert.equal(modelDraftJson.draft.rule.id, 'custom-migration-rollback');
  assert.equal(runCliProcess(['rule', 'validate', modelPackOut, '--json']).code, 0);

  // Contaminated model runner fails closed and does NOT write --pack-out
  const badRunnerPath = join(ws.outer, 'bad-model-runner.mjs');
  writeFileSync(
    badRunnerPath,
    `export default function () {
  return {
    rule: {
      id: 'leaky-rule',
      pack: 'team',
      when: { event: 'tool_result', role: 'build', tool: ['edit'], detector: 'edit_applied' },
      do: { tell: 'Fix pg17 issue JIRA-500 in /Users/alice/secret/repo.' },
    },
  };
}
`,
  );
  const rejectedPackOut = join(ws.outer, 'should-not-exist.json');
  const badDraftRes = runCliProcess([
    'distill',
    'draft',
    sess1Path,
    sess2Path,
    '--pack-out',
    rejectedPackOut,
    '--model-runner',
    badRunnerPath,
    '--json',
  ]);
  assert.equal(badDraftRes.code, 1);
  assert.equal(JSON.parse(badDraftRes.stdout).ok, false);
  assert.equal(existsSync(rejectedPackOut), false);

  // Step F: distill trial -> Stage 1 zero-interference silent trial against v2 events (Pass 1: unlabelled -> audit_required)
  const silentOutPath = join(ws.outer, 'silent-trial.json');
  const trialRes = runCliProcess([
    'distill',
    'trial',
    '--rule',
    draftedPackPath,
    '--rule-id',
    'migration-needs-rollback',
    '--events',
    trialEventsPath,
    '--repo',
    ws.repo,
    ...stateArgs,
    '--out',
    silentOutPath,
    '--json',
  ]);
  assert.equal(trialRes.code, 0, trialRes.stderr);
  const trialJson = JSON.parse(trialRes.stdout);
  assert.equal(trialJson.ok, true);
  assert.equal(trialJson.non_interference.ok, true);
  assert.equal(trialJson.non_interference.mismatches.length, 0);
  assert.equal(trialJson.rule_id, 'migration-needs-rollback');
  assert.equal(trialJson.metrics.total_sessions, 3);
  assert.equal(trialJson.metrics.opportunities, 3);
  assert.equal(trialJson.observer_records[0].opportunity.pack_digest, draftJson.draft.pack.digest);
  assert.equal(trialJson.metrics.within_window, 1);
  assert.equal(trialJson.metrics.misses, 2);
  assert.ok(trialJson.proposed_actions_count >= 3);
  assert.equal(trialJson.verdict, 'audit_required');
  assert.equal(trialJson.passed, false);
  assert.equal(trialJson.audit_sample_ids.length, 3);
  assert.ok(existsSync(silentOutPath));

  // Step F2: Two-pass audit with --labels (rejects non-boolean, keeps audit_required if incomplete, advances when complete)
  const badLabelsPath = join(ws.outer, 'bad-labels.json');
  writeFileSync(badLabelsPath, JSON.stringify({ [trialJson.audit_sample_ids[0]]: 'false' }));
  const badLabelsRes = runCliProcess([
    'distill',
    'trial',
    '--rule',
    draftedPackPath,
    '--events',
    trialEventsPath,
    '--labels',
    badLabelsPath,
    ...stateArgs,
    '--json',
  ]);
  assert.equal(badLabelsRes.code, 1);
  assert.equal(JSON.parse(badLabelsRes.stdout).ok, false);

  const partialLabelsPath = join(ws.outer, 'partial-labels.json');
  writeFileSync(partialLabelsPath, JSON.stringify({ [trialJson.audit_sample_ids[0]]: false }));
  const partialRes = runCliProcess([
    'distill',
    'trial',
    '--rule',
    draftedPackPath,
    '--events',
    trialEventsPath,
    '--labels',
    partialLabelsPath,
    ...stateArgs,
    '--json',
  ]);
  assert.equal(partialRes.code, 0, partialRes.stderr);
  assert.equal(JSON.parse(partialRes.stdout).verdict, 'audit_required');

  // Complete false-positive audit transitions audit_required -> advance AND writes JSONL for Stage 2 screening
  const completeLabelsPath = join(ws.outer, 'complete-labels.json');
  const completeLabels = Object.fromEntries(trialJson.audit_sample_ids.map((id) => [id, false]));
  writeFileSync(completeLabelsPath, JSON.stringify({ labels: completeLabels }, null, 2));

  const auditedSilentPath = join(ws.outer, 'silent-advance.json');
  const recordsOutPath = join(ws.outer, 'observer-records.jsonl');
  const eventsOutPath = join(ws.outer, 'silent-events.jsonl');
  const trialAdvanceRes = runCliProcess([
    'distill',
    'trial',
    '--rule',
    draftedPackPath,
    '--rule-id',
    'migration-needs-rollback',
    '--events',
    trialEventsPath,
    '--labels',
    completeLabelsPath,
    '--repo',
    ws.repo,
    ...stateArgs,
    '--out',
    auditedSilentPath,
    '--records-out',
    recordsOutPath,
    '--events-out',
    eventsOutPath,
    '--json',
  ]);
  assert.equal(trialAdvanceRes.code, 0, trialAdvanceRes.stderr);
  const trialAdvanceJson = JSON.parse(trialAdvanceRes.stdout);
  assert.equal(trialAdvanceJson.verdict, 'advance');
  assert.equal(trialAdvanceJson.passed, true);
  assert.equal(trialAdvanceJson.metrics.audited_sample_count, 3);
  assert.equal(trialAdvanceJson.metrics.false_positive_rate, 0);
  assert.ok(existsSync(recordsOutPath));
  assert.ok(existsSync(eventsOutPath));
  if (process.platform !== 'win32') {
    for (const file of [eventsOutPath, recordsOutPath, auditedSilentPath, draftedDossierPath, minedOutPath]) {
      assert.equal(statSync(file).mode & 0o077, 0, 'evidence must stay private');
    }
  }

  // Verify --events-out and --records-out hand off directly to scripts/screen-checkpoints.mjs --dry-run
  const screenDryRun = spawnSync(
    process.execPath,
    [
      join(REPO_ROOT, 'scripts', 'screen-checkpoints.mjs'),
      '--rule-id',
      'migration-needs-rollback',
      '--events',
      eventsOutPath,
      '--records',
      recordsOutPath,
      '--dry-run',
      '--format',
      'json',
    ],
    { cwd: REPO_ROOT, encoding: 'utf8' },
  );
  assert.equal(screenDryRun.status, 0, screenDryRun.stderr);
  const dryRunJson = JSON.parse(screenDryRun.stdout);
  assert.equal(dryRunJson.rule_id, 'migration-needs-rollback');
  assert.equal(dryRunJson.checkpoint_count, 2, 'should extract the 2 baseline-miss opportunities for Stage 2 screening');

  // High false-positive labels fail the false-positive gate -> revise_false_positives
  const fpLabelsPath = join(ws.outer, 'fp-labels.json');
  writeFileSync(
    fpLabelsPath,
    JSON.stringify(Object.fromEntries(trialJson.audit_sample_ids.map((id) => [id, true]))),
  );
  const fpTrialRes = runCliProcess([
    'distill',
    'trial',
    '--rule',
    draftedPackPath,
    '--events',
    trialEventsPath,
    '--labels',
    fpLabelsPath,
    ...stateArgs,
    '--json',
  ]);
  assert.equal(fpTrialRes.code, 0, fpTrialRes.stderr);
  assert.equal(JSON.parse(fpTrialRes.stdout).verdict, 'revise_false_positives');

  // Verify distill trial also works cleanly on Pi JSONL and a PG17 HTML report
  const piJsonlPath = join(ws.outer, 'pi-transcript.jsonl');
  writeFileSync(
    piJsonlPath,
    `${[
      {
        type: 'message_end',
        message: {
          role: 'assistant',
          stopReason: 'toolUse',
          content: [{ type: 'toolCall', id: 'tc1', name: 'edit', arguments: { path: 'db/migrations/004_audit.sql' } }],
        },
      },
      {
        type: 'message_end',
        message: {
          role: 'toolResult',
          toolCallId: 'tc1',
          toolName: 'edit',
          isError: false,
          content: [{ type: 'text', text: 'Updated db/migrations/004_audit.sql' }],
        },
      },
      {
        type: 'message_end',
        message: { role: 'assistant', stopReason: 'stop', content: [{ type: 'text', text: 'Done.' }] },
      },
    ].map((l) => JSON.stringify(l)).join('\n')}\n`,
  );
  const piTrialRes = runCliProcess([
    'distill',
    'trial',
    '--rule',
    draftedPackPath,
    '--events',
    piJsonlPath,
    ...stateArgs,
    '--json',
  ]);
  assert.equal(piTrialRes.code, 0, piTrialRes.stderr);
  const piTrialJson = JSON.parse(piTrialRes.stdout);
  assert.equal(piTrialJson.source_format, 'pi-events-jsonl');
  assert.equal(piTrialJson.non_interference.ok, true);

  const pg17TrialRes = runCliProcess([
    'distill',
    'trial',
    '--rule',
    draftedPackPath,
    '--events',
    PG17_REPORT,
    '--run',
    'vanilla-1',
    ...stateArgs,
  ]);
  assert.equal(pg17TrialRes.code, 0, pg17TrialRes.stderr);
  assert.match(pg17TrialRes.stdout, /Silent Trial: rule="migration-needs-rollback" \(pg17-report\)/);
  assert.match(pg17TrialRes.stdout, /non_interference: PASS/);

  // Step G: distill decide -> structured verdicts across silent-only, screen, and paired stages
  // G1. Direct unlabelled silent-trial JSON (audit_required -> not_enough_runs)
  const decideSilentRes = runCliProcess(['distill', 'decide', '--silent', silentOutPath, '--json']);
  assert.equal(decideSilentRes.code, 0, decideSilentRes.stderr);
  const decideSilentJson = JSON.parse(decideSilentRes.stdout);
  assert.equal(decideSilentJson.ok, true);
  assert.equal(decideSilentJson.rule_id, 'migration-needs-rollback');
  assert.equal(decideSilentJson.recommendation, 'not_enough_runs');
  assert.equal(decideSilentJson.stage_reached, 'silent_trial');

  // G2. Audited advancing silent trial (produced by real --labels pass above) + passing screen + paired analysis -> keep / drop
  const screenPassPath = join(ws.outer, 'screen-pass.json');
  const pairedKeepPath = join(ws.outer, 'paired-keep.json');
  const pairedDropPath = join(ws.outer, 'paired-drop.json');

  writeFileSync(
    screenPassPath,
    JSON.stringify({
      rule_id: 'migration-needs-rollback',
      verdict: 'pass',
      passed: true,
      conversion_lift: 0.4,
      new_tool_errors: 0,
      reason: 'Next-turn conversion lift +40.0 pp with 0 new tool errors',
    }),
  );
  writeFileSync(
    pairedKeepPath,
    JSON.stringify({
      candidate_rule_id: 'migration-needs-rollback',
      verdict: 'benefit',
      verdict_order: 6,
      verdict_reasons: ['Positive task pass rate lift with cost-per-pass within ceiling'],
      integrity: { ok: true },
      thresholds: { practical_benefit_margin: 0.05, max_cpp_ratio: 1.1 },
      primary: {
        pass_difference: { point_estimate: 0.2, ci95: { low: 0.08, high: 0.32 } },
        cost_comparison: { cpp_ratio_ci95: { available: true, low: 0.85, high: 1.02 } },
      },
    }),
  );
  writeFileSync(
    pairedDropPath,
    JSON.stringify({
      primary_comparison: {
        candidate_rule_id: 'migration-needs-rollback',
        verdict: 'harm',
        verdict_order: 4,
        verdict_reasons: ['Negative task pass difference across paired fresh tasks'],
        integrity: { ok: true },
      },
    }),
  );

  const skippedScreen = runCliProcess(['distill', 'decide', '--silent', auditedSilentPath, '--paired', pairedKeepPath, '--json']);
  assert.equal(skippedScreen.code, 1);
  assert.match(JSON.parse(skippedScreen.stdout).error, /requires --screen/);
  const decideKeepRes = runCliProcess([
    'distill',
    'decide',
    '--silent',
    auditedSilentPath,
    '--screen',
    screenPassPath,
    '--paired',
    pairedKeepPath,
    '--json',
  ]);
  assert.equal(decideKeepRes.code, 0, decideKeepRes.stderr);
  const decideKeepJson = JSON.parse(decideKeepRes.stdout);
  assert.equal(decideKeepJson.recommendation, 'keep');
  assert.equal(decideKeepJson.stage_reached, 'paired_full_runs');
  assert.ok(decideKeepJson.next_actions.length >= 1);

  const decideDropRes = runCliProcess([
    'distill',
    'decide',
    '--silent',
    auditedSilentPath,
    '--screen',
    screenPassPath,
    '--paired',
    pairedDropPath,
  ]);
  assert.equal(decideDropRes.code, 0, decideDropRes.stderr);
  assert.match(decideDropRes.stdout, /recommendation: drop/);
  assert.match(decideDropRes.stdout, /stage_reached:\s+paired_full_runs/);
  writeFileSync(screenPassPath, JSON.stringify({ verdict: 'pass', passed: true, new_tool_errors: 0, conversion_lift: 0.4 }));
  const unboundScreen = runCliProcess([
    'distill', 'decide', '--silent', auditedSilentPath, '--screen', screenPassPath, '--paired', pairedKeepPath, '--json',
  ]);
  assert.equal(unboundScreen.code, 1);
  assert.match(JSON.parse(unboundScreen.stdout).error, /same rule/);
});

test('new CLI commands reject invalid flags, missing required arguments, and input clobbering', async (t) => {
  const ws = makeTempWorkspace('pi-modulator-cli-errors-');
  t.after(ws.cleanup);

  const samplePath = join(ws.outer, 'sample.jsonl');
  writeFileSync(samplePath, `${JSON.stringify(makeMigrationSessionEvents({ sessionId: 's1', taskId: 't1', migrationPath: 'db/migrations/001_a.sql' })[0])}\n`);

  for (const args of [
    ['detectors', '--write'],
    ['rule'],
    ['rule', 'unknown'],
    ['rule', 'validate'],
    ['rule', 'digest'],
    ['rule', 'init', '--write'],
    ['distill'],
    ['distill', 'unknown'],
    ['distill', 'mine'],
    ['distill', 'habits'],
    ['distill', 'draft'],
    ['distill', 'trial'],
    ['distill', 'trial', '--rule', samplePath],
    ['distill', 'decide'],
    ['distill', 'decide', '--screen', samplePath],
  ]) {
    const code = await runCli(args, { stdout() {}, stderr() {} });
    assert.equal(code, 2, `expected exit 2 for: ${args.join(' ')}`);
  }

  // Bad --min-occurrences and attempting to overwrite input transcript with --out fail closed (exit 1)
  assert.equal(
    await runCli(['distill', 'mine', samplePath, '--min-occurrences', '0'], { stdout() {}, stderr() {} }),
    1,
  );
  assert.equal(
    await runCli(['distill', 'mine', samplePath, '--out', samplePath], { stdout() {}, stderr() {} }),
    1,
  );

  const quiet = { stdout() {}, stderr() {} };
  assert.equal(await runCli(['distill', 'habits', samplePath, '--min-turns', '0'], quiet), 1);
  assert.equal(await runCli(['distill', 'habits', samplePath, '--out', samplePath], quiet), 1);

  // --help lists all new commands
  let helpOut = '';
  assert.equal(await runCli(['--help'], { stdout: (s) => { helpOut += s; }, stderr() {} }), 0);
  for (const needle of ['detectors', 'transforms', 'facts', 'rule <init|validate|digest>', 'distill <mine|habits|draft|trial|decide>']) {
    assert.ok(helpOut.includes(needle), `expected --help to document "${needle}"`);
  }
});

// node --test --test-name-pattern='distill output' test/cli-distill.test.mjs
test('distill output conflicts leave existing files intact, even before a runner import', async t => {
  const ws = makeTempWorkspace();
  t.after(ws.cleanup);
  const input = join(ws.outer, 'events.json');
  const output = join(ws.outer, 'result.json');
  const rule = join(REPO_ROOT, 'test/fixtures/pack.team.valid.json');
  const runner = join(ws.outer, 'runner.mjs');
  const marker = join(ws.outer, 'loaded');
  writeFileSync(runner, `import { writeFileSync } from 'node:fs'; writeFileSync(${JSON.stringify(marker)}, 'loaded')`);
  writeFileSync(input, JSON.stringify(makeMigrationSessionEvents({
    sessionId: 'trial', taskId: 'migration', migrationPath: 'db/migrations/add.sql',
  })));
  writeFileSync(output, 'preserve');
  const trial = ['trial', '--rule', rule, '--events', input];
  const draft = ['draft', input, '--min-occurrences', '1', '--model-runner', runner];
  for (const args of [
    [...trial, '--records-out', output, '--events-out', output],
    [...trial, '--events-out', output, '--out', input],
    [...trial, '--trust-store', output, '--out', output],
    [...draft, '--pack-out', output, '--dossier-out', output],
    [...draft, '--pack-out', runner],
  ]) {
    let message = '';
    const status = await runCli(['distill', ...args, '--state-dir', ws.stateDir], {
      stdout: assert.fail, stderr: text => { message += text; },
    });
    assert.equal(status, 1, args.join(' '));
    assert.match(message, /Refusing to overwrite/);
    assert.equal(readFileSync(output, 'utf8'), 'preserve');
    assert.equal(existsSync(marker), false);
  }
});

// node --test --test-name-pattern='invalid sibling' test/cli-distill.test.mjs
test('repository checks reject an invalid sibling and drafting preserves a rejected pack', async t => {
  const ws = makeTempWorkspace();
  t.after(ws.cleanup);
  const invoke = (...args) => runCli([...args, '--repo', ws.repo, '--state-dir', ws.stateDir], {
    stdout() {}, stderr() {},
  });
  assert.equal(await invoke('rule', 'init'), 0);
  const pack = join(ws.repo, '.modulator/pack.json');
  const sibling = join(ws.repo, '.modulator/rules.json');
  writeFileSync(sibling, '{"rules":"invalid"}');
  assert.equal(await invoke('rule', 'validate', pack), 1);
  rmSync(sibling);
  const input = join(ws.outer, 'events.json');
  writeFileSync(input, JSON.stringify(makeMigrationSessionEvents({
    sessionId: 'draft', taskId: 'migration', migrationPath: 'db/migrations/add.sql',
  })));
  const draft = join(ws.outer, 'candidate.json');
  writeFileSync(pack, '{}');
  assert.equal(await invoke('distill', 'draft', input, '--min-occurrences', '1', '--pack-out', draft), 1);
  assert.equal(existsSync(draft), false);
  assert.equal(readFileSync(pack, 'utf8'), '{}');
});

// node --test --test-name-pattern='trial baseline' test/cli-distill.test.mjs
test('trial baseline respects repository disablements and observes only the candidate copy', async t => {
  const ws = makeTempWorkspace();
  t.after(ws.cleanup);
  const state = ['--repo', ws.repo, '--state-dir', ws.stateDir];
  const store = ['--trust-store', join(ws.stateDir, 'trust.json')];
  const invoke = async (...args) => {
    let output = '';
    assert.equal(await runCli([...args, ...state, '--json'], { stdout: s => { output += s; }, stderr: assert.fail }), 0, output);
    return JSON.parse(output);
  };
  const { pack_path, config_path } = await invoke('rule', 'init', '--id', 'test-private');
  const pack = JSON.parse(readFileSync(pack_path, 'utf8'));
  pack.rules.push({ ...pack.rules[0], id: 'second-reminder' });
  pack.digest = computePackDigest(pack);
  writeFileSync(pack_path, JSON.stringify(pack));
  await invoke('trust', 'approve', '--pack-id', pack.pack_id, ...store);
  const input = join(ws.outer, 'events.json');
  writeFileSync(input, JSON.stringify(makeMigrationSessionEvents({
    sessionId: 'trial', taskId: 'migration', migrationPath: 'db/migrations/add.sql',
  })));
  const trial = async disabled_rules => {
    writeFileSync(config_path, JSON.stringify({ schema_version: 'pathguided-modulator-config/v2', use_universal: false, disabled_rules }));
    return invoke('distill', 'trial', '--rule', pack_path, '--rule-id', pack.rules[0].id, '--events', input, ...store);
  };
  assert.ok((await trial([])).non_interference.control_record_count > 0);
  const result = await trial(['second-reminder']);
  assert.equal(result.non_interference.control_record_count, 0);
  assert.equal(result.metrics.opportunities, 1);
  assert.equal(result.non_interference.ok, true);

  // A rule can ship turned off until a trial supports it, so naming it must still measure it.
  const off = { ...pack, pack_id: 'off-by-default', rules: [{ ...pack.rules[0], enabled: false }] };
  off.digest = computePackDigest(off);
  const offPath = join(ws.outer, 'off.json');
  writeFileSync(offPath, JSON.stringify(off));
  const measured = await invoke('distill', 'trial', '--rule', offPath, '--events', input, ...store);
  assert.equal(measured.metrics.opportunities, 1);
});
