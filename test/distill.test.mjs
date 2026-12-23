import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  DEFAULT_CAPABILITIES,
  SCHEMA_VERSIONS,
  computePackDigest,
  validateRulePack,
} from '../src/contracts/index.mjs';
import { createDefaultRegistry } from '../src/detectors/index.mjs';
import {
  DISTILL_RECOMMENDATIONS,
  LINT_ERROR_CODES,
  SILENT_TRIAL_VERDICTS,
  buildReviewDossier,
  decideRuleLifecycle,
  derivePathPattern,
  draftRule,
  lintRuleGeneralizability,
  mineFailures,
  mineTranscriptFiles,
  normalizeErrorSignature,
  renderLifecycleSummaryMarkdown,
  renderReviewDossierMarkdown,
  runDistillationLifecycle,
  runParallelCheckpointScreen,
  runSilentTrial,
} from '../src/distill/index.mjs';
import { extractCheckpoints } from '../src/eval/index.mjs';
import { loadBundledPacks } from '../src/packs/index.mjs';

const REPO_ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)));
const SCREEN_CLI = join(REPO_ROOT, 'scripts', 'screen-checkpoints.mjs');

function makeMigrationSessionEvents({ sessionId, taskId, migrationPath, verified = false, model = 'deepseek/deepseek-v3.2' }) {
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

  let nextSeq = 3;
  if (verified) {
    events.push({
      schema_version: SCHEMA_VERSIONS.EVENT,
      session_id: sessionId,
      phase: 'build-1',
      role: 'build',
      turn: 2,
      seq: nextSeq++,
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
    // Provide non-missing observations showing unrelated test run (no rollback check)
    events.push({
      schema_version: SCHEMA_VERSIONS.EVENT,
      session_id: sessionId,
      phase: 'build-1',
      role: 'build',
      turn: 2,
      seq: nextSeq++,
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
    seq: nextSeq++,
    type: 'finish',
    model,
    call_id: null,
    finish_status: 'accepted',
    finish_kind: 'completion_tool',
    observations: {
      elapsed_ms: 4000,
      git: {
        head_sha: 'd31263d',
        dirty: true,
        changed_files: [migrationPath],
        diff_lines: 10,
        diff_sha256: diffSha,
        diff_read_sha256: diffSha,
      },
    },
  });

  return events;
}

function makePiJsonlSession({ path, errorText, tool = 'edit' }) {
  const lines = [
    {
      type: 'message_end',
      timestamp: '2026-12-23T01:00:00Z',
      message: {
        role: 'assistant',
        model: 'deepseek/deepseek-v3.2',
        content: [
          {
            type: 'toolCall',
            id: 'call-1',
            name: tool,
            arguments: tool === 'bash' ? { command: 'npm run migrate' } : { path },
          },
        ],
        usage: { input: 1000, output: 100, cacheRead: 500, cacheWrite: 0, cost: { total: 0.001 } },
      },
    },
    {
      type: 'message_end',
      timestamp: '2026-12-23T01:00:02Z',
      message: {
        role: 'toolResult',
        toolName: tool,
        toolCallId: 'call-1',
        isError: true,
        content: [{ type: 'text', text: errorText }],
      },
    },
    { type: 'turn_end', timestamp: '2026-12-23T01:00:03Z' },
    {
      type: 'message_end',
      timestamp: '2026-12-23T01:00:05Z',
      message: {
        role: 'assistant',
        model: 'deepseek/deepseek-v3.2',
        stopReason: 'stop',
        content: [{ type: 'text', text: 'Done.' }],
        usage: { input: 1100, output: 50, cacheRead: 900, cacheWrite: 0, cost: { total: 0.001 } },
      },
    },
  ];
  return lines.map((l) => JSON.stringify(l)).join('\n');
}

function makePairedRuns({ ruleId, taskCount, passA, passB, spendA, spendB, otherRules = ['edit-mismatch', 'missing-path'] }) {
  const runs = [];
  for (let i = 0; i < taskCount; i += 1) {
    const taskId = `task-${String(i + 1).padStart(2, '0')}`;
    const pA = typeof passA === 'function' ? passA(i) : Boolean(passA[i]);
    const pB = typeof passB === 'function' ? passB(i) : Boolean(passB[i]);
    const sA = typeof spendA === 'function' ? spendA(i) : spendA;
    const sB = typeof spendB === 'function' ? spendB(i) : spendB;
    runs.push({
      task_id: taskId,
      repeat: 1,
      arm: 'enabled',
      pass: pA,
      spend_usd: sA,
      wall_ms: 15000,
      active_rule_ids: [...otherRules, ruleId],
    });
    runs.push({
      task_id: taskId,
      repeat: 1,
      arm: 'disabled',
      pass: pB,
      spend_usd: sB,
      wall_ms: 14500,
      active_rule_ids: [...otherRules],
    });
  }
  return runs;
}

const MIGRATION_RULE = {
  id: 'migration-needs-rollback',
  pack: 'team',
  description: 'Verify rollback in a disposable test database after editing SQL migrations.',
  when: {
    event: 'tool_result',
    role: 'build',
    tool: ['edit', 'write'],
    path: 'db/migrations/**',
    detector: 'edit_applied',
  },
  do: {
    tell: 'Verify rollback for this migration in a disposable test database before finishing.',
  },
  expect: {
    detector: 'rollback_verified',
    within_turns: 10,
  },
  if_ignored: {
    refuse: 'Provide a passing rollback check for the current migration or report what blocked verification.',
  },
  limit: {
    per_session: 1,
  },
  tags: ['database', 'migration'],
};

describe('Failure Miner (src/distill/failure-miner.mjs)', () => {
  it('derives portable path globs and normalized error signatures without leaking paths or IDs', () => {
    assert.equal(
      derivePathPattern(['db/migrations/001_init.sql', 'db/migrations/002_add_users.sql']),
      'db/migrations/**/*.sql',
    );
    assert.equal(
      derivePathPattern(['src/api/users.ts', 'lib/auth/session.ts']),
      '**/*.ts',
    );
    assert.equal(derivePathPattern([]), null);

    const sig1 = normalizeErrorSignature('Error: ENOENT /Users/alice/repo/src/a.ts:42:10 commit abcdef123456', 'read');
    const sig2 = normalizeErrorSignature('Error: ENOENT /home/bob/work/lib/b.ts:99:1 commit 9876543210ff', 'read');
    assert.equal(sig1, sig2);
    assert.ok(!sig1.includes('alice'));
    assert.ok(!sig1.includes('abcdef123456'));
  });

  it('ingests Pi JSONL transcripts and clusters recurring detector and tool errors with concrete citations', () => {
    const jsonl1 = makePiJsonlSession({
      path: 'src/api/orders.ts',
      errorText: 'Error: old text did not match src/api/orders.ts',
      tool: 'edit',
    });
    const jsonl2 = makePiJsonlSession({
      path: 'src/api/billing.ts',
      errorText: 'Error: old text did not match src/api/billing.ts',
      tool: 'edit',
    });
    const bashErr1 = makePiJsonlSession({
      path: '',
      errorText: 'MigrationLockError: lock table busy on shard 101',
      tool: 'bash',
    });
    const bashErr2 = makePiJsonlSession({
      path: '',
      errorText: 'MigrationLockError: lock table busy on shard 204',
      tool: 'bash',
    });

    const mined = mineFailures([
      { label: 'sess-a.jsonl', content: jsonl1, format: 'pi_jsonl', sessionId: 'pi-sess-a' },
      { label: 'sess-b.jsonl', content: jsonl2, format: 'pi_jsonl', sessionId: 'pi-sess-b' },
      { label: 'sess-c.jsonl', content: bashErr1, format: 'pi_jsonl', sessionId: 'pi-sess-c' },
      { label: 'sess-d.jsonl', content: bashErr2, format: 'pi_jsonl', sessionId: 'pi-sess-d' },
    ]);

    assert.equal(mined.total_sessions, 4);
    const editCluster = mined.clusters.find((c) => c.detector === 'edit_did_not_match');
    assert.ok(editCluster, 'expected edit_did_not_match cluster');
    assert.equal(editCluster.occurrence_count, 2);
    assert.equal(editCluster.session_count, 2);
    assert.equal(editCluster.path_pattern, 'src/api/**/*.ts');
    assert.equal(editCluster.recommended_expect_detector, 'edit_succeeded');
    assert.equal(editCluster.citations.length, 2);
    assert.equal(editCluster.citations[0].source_format, 'pi_jsonl');
    assert.equal(editCluster.citations[0].session_id, 'pi-sess-a');

    const bashCluster = mined.clusters.find((c) => c.kind === 'tool_error' && c.tools.includes('bash'));
    assert.ok(bashCluster, 'expected normalized bash tool_error cluster');
    assert.equal(bashCluster.occurrence_count, 2);
    assert.equal(bashCluster.session_count, 2);
  });

  it('mines unverified migration edits from v2 Event streams and recurring misses from v2 Records', () => {
    const ev1 = makeMigrationSessionEvents({
      sessionId: 'mig-sess-1',
      taskId: 'task-mig-1',
      migrationPath: 'db/migrations/001_init.sql',
      verified: false,
    });
    const ev2 = makeMigrationSessionEvents({
      sessionId: 'mig-sess-2',
      taskId: 'task-mig-2',
      migrationPath: 'db/migrations/002_indexes.sql',
      verified: false,
    });
    const ev3 = makeMigrationSessionEvents({
      sessionId: 'mig-sess-3',
      taskId: 'task-mig-3',
      migrationPath: 'db/migrations/003_verified.sql',
      verified: true,
    });

    const records = [
      {
        schema_version: SCHEMA_VERSIONS.RECORD,
        record_id: 'rec-m1',
        session_id: 'rec-sess-1',
        phase: 'build-1',
        role: 'build',
        mode: 'silent',
        opportunity: {
          event_type: 'tool_result',
          turn: 4,
          seq: 8,
          call_id: 'c8',
          rule_id: 'batch-calls',
          pack_id: 'pathguided-universal',
          pack_layer: 'universal',
          pack_version: '2.0.0',
          engine_version: '2.0.0',
          model: 'deepseek/deepseek-v3.2',
          action_type: 'tell',
          target: 'output',
          obligation_armed: true,
        },
        decision: { status: 'selected', suppression_reason: null },
        delivery: { status: 'proposed', injected_bytes: 0, proposed_bytes: 50, prompt_position: 'turn_tail' },
        response: { status: 'incomplete', expected_within_turns: 3 },
        cost: { direct: { injected_bytes: 0 }, total: null },
        trace: { incomplete: false, redacted: false, replayable: true },
      },
      // Updated snapshot replacing rec-m1 as a miss
      {
        schema_version: SCHEMA_VERSIONS.RECORD,
        record_id: 'rec-m1',
        session_id: 'rec-sess-1',
        phase: 'build-1',
        role: 'build',
        mode: 'silent',
        opportunity: {
          event_type: 'tool_result',
          turn: 4,
          seq: 8,
          call_id: 'c8',
          rule_id: 'batch-calls',
          pack_id: 'pathguided-universal',
          pack_layer: 'universal',
          pack_version: '2.0.0',
          engine_version: '2.0.0',
          model: 'deepseek/deepseek-v3.2',
          action_type: 'tell',
          target: 'output',
          obligation_armed: true,
        },
        decision: { status: 'selected', suppression_reason: null },
        delivery: { status: 'proposed', injected_bytes: 0, proposed_bytes: 50, prompt_position: 'turn_tail' },
        response: { status: 'miss', expected_within_turns: 3, detail: 'Model continued single-call turns' },
        cost: { direct: { injected_bytes: 0 }, total: null },
        trace: { incomplete: false, redacted: false, replayable: true },
      },
      {
        schema_version: SCHEMA_VERSIONS.RECORD,
        record_id: 'rec-m2',
        session_id: 'rec-sess-2',
        phase: 'build-1',
        role: 'build',
        mode: 'silent',
        opportunity: {
          event_type: 'tool_result',
          turn: 5,
          seq: 10,
          call_id: 'c10',
          rule_id: 'batch-calls',
          pack_id: 'pathguided-universal',
          pack_layer: 'universal',
          pack_version: '2.0.0',
          engine_version: '2.0.0',
          model: 'deepseek/deepseek-v3.2',
          action_type: 'tell',
          target: 'output',
          obligation_armed: true,
        },
        decision: { status: 'selected', suppression_reason: null },
        delivery: { status: 'proposed', injected_bytes: 0, proposed_bytes: 50, prompt_position: 'turn_tail' },
        response: { status: 'miss', expected_within_turns: 3, detail: 'Model continued single-call turns' },
        cost: { direct: { injected_bytes: 0 }, total: null },
        trace: { incomplete: false, redacted: false, replayable: true },
      },
    ];

    const mined = mineFailures([{ events: [...ev1, ...ev2, ...ev3], records }]);

    const migCluster = mined.clusters.find((c) => c.error_signature === 'unverified-migration-rollback');
    assert.ok(migCluster, 'expected unverified-migration-rollback cluster');
    assert.equal(migCluster.occurrence_count, 2);
    assert.equal(migCluster.session_count, 2);
    assert.deepEqual(migCluster.session_ids, ['mig-sess-1', 'mig-sess-2']);
    assert.equal(migCluster.path_pattern, 'db/migrations/**/*.sql');
    assert.equal(migCluster.recommended_expect_detector, 'rollback_verified');

    const missCluster = mined.clusters.find((c) => c.kind === 'record_miss' && c.existing_rule_id === 'batch-calls');
    assert.ok(missCluster, 'expected record_miss cluster for batch-calls');
    assert.equal(missCluster.occurrence_count, 2);
    assert.equal(missCluster.session_count, 2);
  });

  it('reads local JSONL files via mineTranscriptFiles', () => {
    const dir = mkdtempSync(join(tmpdir(), 'modulator-mine-'));
    try {
      const f1 = join(dir, 's1.jsonl');
      const f2 = join(dir, 's2.jsonl');
      writeFileSync(f1, makePiJsonlSession({ path: 'src/a.js', errorText: 'ENOENT: no such file or directory', tool: 'read' }));
      writeFileSync(f2, makePiJsonlSession({ path: 'src/b.js', errorText: 'ENOENT: no such file or directory', tool: 'read' }));
      const res = mineTranscriptFiles([f1, f2]);
      const cluster = res.clusters.find((c) => c.detector === 'path_not_found');
      assert.ok(cluster);
      assert.equal(cluster.occurrence_count, 2);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('does not emit false unverified_change misses on cancelled/timeout runs, missing_observations, or Pi JSONL edits', () => {
    // 1. Interrupted (cancelled / timeout) migration sessions must never count as misses
    const cancelledEvs = makeMigrationSessionEvents({
      sessionId: 'cancel-mig-1',
      taskId: 't-cancel',
      migrationPath: 'db/migrations/010_cancel.sql',
      verified: false,
    });
    cancelledEvs[cancelledEvs.length - 1].finish_status = 'cancelled';

    const timeoutEvs = makeMigrationSessionEvents({
      sessionId: 'timeout-mig-2',
      taskId: 't-timeout',
      migrationPath: 'db/migrations/011_timeout.sql',
      verified: false,
    });
    timeoutEvs[timeoutEvs.length - 1].finish_status = 'timeout';

    // 2. Session with missing_observations for test_runs must not count as a miss
    const missingObsEvs = makeMigrationSessionEvents({
      sessionId: 'missing-obs-3',
      taskId: 't-missing',
      migrationPath: 'db/migrations/012_missing.sql',
      verified: false,
    });
    missingObsEvs[missingObsEvs.length - 1].observations.missing_observations = ['test_runs'];

    // 3. Raw Pi JSONL editing a .ts file successfully lacks v2 verification observations
    const piTsEdit = [
      {
        type: 'message_end',
        timestamp: '2026-12-23T01:00:00Z',
        message: {
          role: 'assistant',
          model: 'deepseek/deepseek-v3.2',
          content: [{ type: 'toolCall', id: 'c1', name: 'edit', arguments: { path: 'src/app.ts' } }],
        },
      },
      {
        type: 'message_end',
        timestamp: '2026-12-23T01:00:01Z',
        message: {
          role: 'toolResult',
          toolName: 'edit',
          toolCallId: 'c1',
          isError: false,
          content: [{ type: 'text', text: 'Updated src/app.ts' }],
        },
      },
      { type: 'turn_end', timestamp: '2026-12-23T01:00:02Z' },
      {
        type: 'message_end',
        timestamp: '2026-12-23T01:00:03Z',
        message: {
          role: 'assistant',
          model: 'deepseek/deepseek-v3.2',
          stopReason: 'stop',
          content: [{ type: 'text', text: 'Done.' }],
        },
      },
    ].map((x) => JSON.stringify(x)).join('\n');

    const mined = mineFailures(
      [
        { events: [...cancelledEvs, ...timeoutEvs, ...missingObsEvs] },
        { label: 'pi-ts-1.jsonl', content: piTsEdit, format: 'pi_jsonl', sessionId: 'pi-ts-1' },
        { label: 'pi-ts-2.jsonl', content: piTsEdit, format: 'pi_jsonl', sessionId: 'pi-ts-2' },
      ],
      { includeSingletons: true },
    );

    const unverifiedClusters = mined.clusters.filter((c) => c.kind === 'unverified_change');
    assert.equal(unverifiedClusters.length, 0);
  });
});

describe('Rule Drafter & Anti-Contamination Lint (src/distill/rule-drafter.mjs)', () => {
  const sampleCluster = {
    cluster_id: 'cluster-unverified-migration-12345678',
    kind: 'unverified_change',
    summary: 'Migration files edited without a verified rollback check before finish',
    occurrence_count: 3,
    session_count: 3,
    recurrence_rate: 0.6,
    session_ids: ['sess-mig-alpha', 'sess-mig-beta', 'sess-mig-gamma'],
    task_ids: ['task-db-101', 'task-db-102'],
    event_type: 'tool_result',
    role: 'build',
    detector: 'edit_applied',
    recommended_expect_detector: 'rollback_verified',
    recommended_within_turns: 10,
    tools: ['edit', 'write'],
    path_pattern: 'db/migrations/**/*.sql',
    sample_paths: ['db/migrations/001_init.sql', 'db/migrations/002_users.sql'],
    error_signature: 'unverified-migration-rollback',
    citations: [
      {
        source_format: 'v2_event',
        session_id: 'sess-mig-alpha',
        task_id: 'task-db-101',
        phase: 'build-1',
        role: 'build',
        turn: 1,
        seq: 2,
        event_type: 'tool_result',
        tool: 'edit',
        path: 'db/migrations/001_init.sql',
        detector: 'edit_applied',
        excerpt: 'Migration edited without rollback test before finish',
      },
    ],
  };

  it('drafts a schema-valid digest-verified team rule via pluggable team model callback and retries on feedback', async () => {
    const receivedFeedback = [];
    const mockTeamModel = async ({ attempt, feedback }) => {
      receivedFeedback.push({ attempt, feedback });
      if (attempt === 1) {
        // Attempt 1 intentionally leaks a ticket ID and uses an unknown detector
        return JSON.stringify({
          rule: {
            id: 'migration-needs-rollback',
            pack: 'team',
            when: {
              event: 'tool_result',
              role: 'build',
              tool: ['edit'],
              path: 'db/migrations/001_init.sql',
              detector: 'nonexistent_detector',
            },
            do: { tell: 'Fix JIRA-9999 rollback on /Users/dev/app before finishing.' },
          },
          rationale: 'First contaminated attempt',
        });
      }
      // Attempt 2 fixes all issues and returns markdown-fenced JSON
      return [
        '```json',
        JSON.stringify({
          rule: MIGRATION_RULE,
          rationale: 'Ensures database migrations always verify down-migration rollback before finish.',
        }),
        '```',
      ].join('\n');
    };

    const draft = await draftRule({
      cluster: sampleCluster,
      model: mockTeamModel,
      packMeta: { pack_id: 'acme-db-rules', version: '0.2.0', owner: 'acme-data' },
      maxAttempts: 2,
    });

    assert.equal(draft.ok, true);
    assert.equal(draft.source, 'team_model');
    assert.equal(draft.attempts, 2);
    assert.equal(receivedFeedback.length, 2);
    assert.ok(receivedFeedback[1].feedback.length >= 3, 'expected schema + lint feedback on retry');
    assert.equal(draft.pack.pack_id, 'acme-db-rules');
    assert.equal(draft.pack.layer, 'team');
    assert.equal(draft.digest, computePackDigest(draft.pack));
    assert.equal(draft.pack.digest, draft.digest);

    const recheck = validateRulePack(draft.pack, {
      registry: createDefaultRegistry(),
      capabilities: DEFAULT_CAPABILITIES,
      requireDetectorImpl: true,
      verifyDigest: true,
    });
    assert.equal(recheck.ok, true);
    assert.deepEqual(draft.required_capabilities.sort(), ['refuse_finish', 'tell']);
  });

  it('enforces anti-contamination and generalizability lint fail-closed', async () => {
    const contaminatedRule = {
      id: 'bad-contaminated-rule',
      pack: 'team',
      when: {
        event: 'tool_result',
        role: 'build',
        tool: ['edit'],
        path: 'db/migrations/001_init.sql',
        detector: 'edit_applied',
      },
      do: {
        tell: 'For JIRA-1234 in /Users/alice/repo (pg17 / hono, token sk-1234567890abcdefghij) at foo (bar.js:12:3) session sess-mig-alpha sha256:abcdef0123456789abcdef0123456789',
      },
    };

    const lint = lintRuleGeneralizability(contaminatedRule, {
      holdoutRepos: ['hono', 'got'],
      sessionIds: ['sess-mig-alpha'],
    });
    assert.equal(lint.ok, false);
    const codes = new Set(lint.issues.map((i) => i.code));
    assert.ok(codes.has(LINT_ERROR_CODES.ABS_PATH_LEAK));
    assert.ok(codes.has(LINT_ERROR_CODES.TICKET_OR_PR_LEAK));
    assert.ok(codes.has(LINT_ERROR_CODES.SESSION_OR_HASH_LEAK));
    assert.ok(codes.has(LINT_ERROR_CODES.SECRET_OR_CREDENTIAL_LEAK));
    assert.ok(codes.has(LINT_ERROR_CODES.FORBIDDEN_TERM_LEAK));
    assert.ok(codes.has(LINT_ERROR_CODES.STACK_TRACE_LEAK));
    assert.ok(codes.has(LINT_ERROR_CODES.LITERAL_FILE_PATH));

    // Also verify draftRule fails closed when model returns contaminated rule and fallbackToTemplate is false
    const failedDraft = await draftRule({
      cluster: sampleCluster,
      model: () => ({ rule: contaminatedRule }),
      maxAttempts: 1,
      antiContamination: { holdoutRepos: ['hono'] },
    });
    assert.equal(failedDraft.ok, false);
    assert.ok(failedDraft.errors.length >= 5);
  });

  it('rejects privilege expansion attempts and overly broad always tool triggers', async () => {
    const privDraft = await draftRule({
      cluster: sampleCluster,
      model: () => ({
        rule: {
          ...MIGRATION_RULE,
          allow_tools: ['bash'],
        },
      }),
      maxAttempts: 1,
    });
    assert.equal(privDraft.ok, false);
    assert.equal(privDraft.security.ok, false);

    const broadLint = lintRuleGeneralizability({
      id: 'broad-rule',
      pack: 'team',
      when: { event: 'tool_result', role: 'build', detector: 'always' },
      do: { tell: 'Check everything.' },
    });
    assert.equal(broadLint.ok, false);
    assert.ok(broadLint.issues.some((i) => i.code === LINT_ERROR_CODES.OVERLY_BROAD_TRIGGER));
  });

  it('supports deterministic template fallback and merges cleanly into an existing team pack', async () => {
    const existingPack = {
      schema_version: SCHEMA_VERSIONS.RULE_PACK,
      pack_id: 'acme-team',
      layer: 'team',
      version: '0.1.0',
      owner: 'acme',
      rules: [
        {
          ...MIGRATION_RULE,
          do: { tell: 'Old rollback reminder.' },
        },
      ],
    };

    const draft = await draftRule({
      cluster: sampleCluster,
      existingPack,
      packMeta: { version: '0.2.0' },
    });

    assert.equal(draft.ok, true);
    assert.equal(draft.source, 'deterministic_template');
    assert.equal(draft.pack.pack_id, 'acme-team');
    assert.equal(draft.pack.version, '0.2.0');
    assert.equal(draft.pack.rules.length, 1);
    assert.equal(draft.previous_rule.do.tell, 'Old rollback reminder.');
    assert.equal(draft.pack.digest, computePackDigest(draft.pack));
  });
});

describe('Review Dossier Generator (src/distill/review-dossier.mjs)', () => {
  it('renders plain-English Markdown dossier with evidence turns, rule diff, capabilities, silent trial, and rollback plan', async () => {
    const cluster = {
      cluster_id: 'cluster-mig-001',
      kind: 'unverified_change',
      summary: 'Migration files edited without a verified rollback check before finish',
      occurrence_count: 2,
      session_count: 2,
      recurrence_rate: 0.5,
      event_type: 'tool_result',
      role: 'build',
      detector: 'edit_applied',
      recommended_expect_detector: 'rollback_verified',
      tools: ['edit', 'write'],
      path_pattern: 'db/migrations/**/*.sql',
      error_signature: 'unverified-migration-rollback',
      citations: [
        {
          source_format: 'v2_event',
          session_id: 'sess-1',
          phase: 'build-1',
          role: 'build',
          turn: 1,
          seq: 2,
          event_type: 'tool_result',
          tool: 'edit',
          path: 'db/migrations/001_init.sql',
          detector: 'edit_applied',
          excerpt: 'Edited migration without rollback check',
        },
      ],
    };
    const draft = await draftRule({ cluster, packMeta: { pack_id: 'acme-rules', owner: 'acme' } });
    const dossier = buildReviewDossier({ cluster, draft });
    const md = renderReviewDossierMarkdown(dossier);

    assert.ok(md.includes('# Team Rule Review Dossier: `migration-needs-rollback`'));
    assert.ok(md.includes(draft.digest));
    assert.ok(md.includes('## 1. Evidence Turns'));
    assert.ok(md.includes('`sess-1`'));
    assert.ok(md.includes('## 2. Rule Diff & Layering Impact'));
    assert.ok(md.includes('```diff'));
    assert.ok(md.includes('## 3. Detector & Adapter Capability Requirements'));
    assert.ok(md.includes('`edit_applied`'));
    assert.ok(md.includes('`rollback_verified`'));
    assert.ok(md.includes('`refuse_finish`'));
    assert.ok(md.includes('## 4. Silent-Trial & Screening Plan'));
    assert.ok(md.includes('silentObserverRules'));
    assert.ok(md.includes('scripts/screen-checkpoints.mjs'));
    assert.ok(md.includes('## 5. Rollback & Retirement Criteria'));
    assert.ok(md.includes('disabled_rules'));
  });
});

describe('Local Distillation Lifecycle (src/distill/lifecycle.mjs)', () => {
  it('runs Stage 1 silent trial via silentObserverRules with verified zero interference on active universal pack', () => {
    const registry = createDefaultRegistry();
    const bundled = loadBundledPacks({ includeUniversal: true, registry });
    assert.equal(bundled.ok, true);
    const universalPacks = bundled.packs.map((p) => p.pack);

    // 4 sessions: 3 miss rollback verification, 1 passes -> 75% baseline miss rate, 100% trigger rate -> advance
    const events = [
      ...makeMigrationSessionEvents({ sessionId: 'st-1', taskId: 't1', migrationPath: 'db/migrations/001.sql', verified: false }),
      ...makeMigrationSessionEvents({ sessionId: 'st-2', taskId: 't2', migrationPath: 'db/migrations/002.sql', verified: false }),
      ...makeMigrationSessionEvents({ sessionId: 'st-3', taskId: 't3', migrationPath: 'db/migrations/003.sql', verified: false }),
      ...makeMigrationSessionEvents({ sessionId: 'st-4', taskId: 't4', migrationPath: 'db/migrations/004.sql', verified: true }),
    ];

    const trial = runSilentTrial({
      events,
      candidateRule: MIGRATION_RULE,
      activePacks: universalPacks,
      registry,
      capabilities: DEFAULT_CAPABILITIES,
    });

    assert.equal(trial.non_interference.ok, true);
    assert.equal(trial.non_interference.mismatches.length, 0);
    assert.equal(trial.verdict, SILENT_TRIAL_VERDICTS.ADVANCE);
    assert.equal(trial.passed, true);
    assert.equal(trial.metrics.total_sessions, 4);
    assert.equal(trial.metrics.opportunities, 4);
    assert.equal(trial.metrics.misses, 3);
    assert.equal(trial.metrics.within_window, 1);
    assert.equal(trial.metrics.baseline_miss_rate, 0.75);
    assert.ok(trial.observer_records.every((r) => r.mode === 'silent' && r.delivery.injected_bytes === 0));

    // Verify high baseline compliance (>= 90%) triggers immediate retire_high_baseline -> drop
    const allPassEvents = Array.from({ length: 10 }, (_, idx) =>
      makeMigrationSessionEvents({
        sessionId: `hp-${idx + 1}`,
        taskId: `hp-t${idx + 1}`,
        migrationPath: `db/migrations/0${idx}.sql`,
        verified: true,
      }),
    ).flat();
    const highBase = runSilentTrial({
      events: allPassEvents,
      candidateRule: MIGRATION_RULE,
      activePacks: universalPacks,
      registry,
    });
    assert.equal(highBase.verdict, SILENT_TRIAL_VERDICTS.RETIRE_HIGH_BASELINE);
    assert.equal(decideRuleLifecycle({ silentTrial: highBase }).recommendation, DISTILL_RECOMMENDATIONS.DROP);

    // Verify false positive classifier triggers revise_false_positives -> revise
    const fpTrial = runSilentTrial({
      events,
      candidateRule: MIGRATION_RULE,
      activePacks: universalPacks,
      registry,
      falsePositiveClassifier: () => true,
    });
    assert.equal(fpTrial.verdict, SILENT_TRIAL_VERDICTS.REVISE_FALSE_POSITIVES);
    assert.equal(decideRuleLifecycle({ silentTrial: fpTrial }).recommendation, DISTILL_RECOMMENDATIONS.REVISE);
  });

  it('runs concurrent 1-turn checkpoint screening with bounded concurrency and hard spend cap', async () => {
    const events = Array.from({ length: 8 }, (_, idx) =>
      makeMigrationSessionEvents({
        sessionId: `cp-s${idx + 1}`,
        taskId: `cp-t${idx + 1}`,
        migrationPath: `db/migrations/00${idx + 1}.sql`,
        verified: false,
      }),
    ).flat();

    const trial = runSilentTrial({ events, candidateRule: MIGRATION_RULE });
    const extracted = extractCheckpoints({
      events,
      records: trial.observer_records,
      ruleId: MIGRATION_RULE.id,
    });
    assert.equal(extracted.checkpoints.length, 8);

    // 1. Concurrent full pass with concurrency=4
    const fullScreen = await runParallelCheckpointScreen({
      ruleId: MIGRATION_RULE.id,
      checkpoints: extracted.checkpoints,
      concurrency: 4,
      maxSpendUsd: 5.0,
      config: { minCheckpoints: 5, minConversionLift: 0.20, randomizeOrder: true, seed: 42 },
      runner: async ({ enabled }) => {
        await new Promise((r) => setTimeout(r, 12));
        return {
          converted: enabled,
          tool_errors: 0,
          spend_usd: 0.01,
          elapsed_ms: 12,
        };
      },
    });

    assert.equal(fullScreen.verdict, 'pass');
    assert.equal(fullScreen.passed, true);
    assert.equal(fullScreen.valid_checkpoints, 8);
    assert.equal(fullScreen.conversion_lift, 1);
    assert.equal(fullScreen.execution.concurrency, 4);
    assert.ok(fullScreen.execution.max_observed_concurrency >= 2, 'expected true parallel execution');
    assert.ok(fullScreen.execution.max_observed_concurrency <= 4);
    assert.equal(fullScreen.execution.spend_cap_reached, false);
    assert.equal(fullScreen.execution.skipped_by_spend_cap, 0);

    // 2. Hard spend cap stops launching remaining checkpoints
    const cappedScreen = await runParallelCheckpointScreen({
      ruleId: MIGRATION_RULE.id,
      checkpoints: extracted.checkpoints,
      concurrency: 1,
      maxSpendUsd: 0.05, // Each checkpoint costs $0.02 (2 arms * $0.01) -> stops after 3 checkpoints ($0.06 >= $0.05)
      config: { minCheckpoints: 5, minConversionLift: 0.20 },
      runner: async ({ enabled }) => ({
        converted: enabled,
        tool_errors: 0,
        spend_usd: 0.01,
      }),
    });

    assert.equal(cappedScreen.execution.spend_cap_reached, true);
    assert.equal(cappedScreen.execution.executed_checkpoints, 3);
    assert.equal(cappedScreen.execution.skipped_by_spend_cap, 5);
    assert.equal(cappedScreen.verdict, 'inconclusive');
    assert.equal(
      decideRuleLifecycle({ checkpointScreen: cappedScreen }).recommendation,
      DISTILL_RECOMMENDATIONS.NOT_ENOUGH_RUNS,
    );
  });

  it('orchestrates full keep, drop, revise, and not_enough_runs lifecycle decisions', async () => {
    const events = Array.from({ length: 6 }, (_, idx) =>
      makeMigrationSessionEvents({
        sessionId: `lc-s${idx + 1}`,
        taskId: `lc-t${idx + 1}`,
        migrationPath: `db/migrations/10${idx}.sql`,
        verified: false,
      }),
    ).flat();

    // 1. KEEP: silent trial passes -> 1-turn screen passes -> paired runs establish benefit within CPP ceiling
    const keepRuns = makePairedRuns({
      ruleId: MIGRATION_RULE.id,
      taskCount: 16,
      passA: (i) => i < 16, // 16/16 = 100%
      passB: (i) => i < 10, // 10/16 = 62.5% -> +37.5 pp, both arms reliably have passes in all resamples
      spendA: 0.20,
      spendB: 0.19,
    });
    const keepResult = await runDistillationLifecycle({
      candidateRule: MIGRATION_RULE,
      silentEvents: events,
      checkpointRunner: async ({ enabled }) => ({ converted: enabled, tool_errors: 0, spend_usd: 0.005 }),
      concurrency: 3,
      screenConfig: { minCheckpoints: 5, minConversionLift: 0.20 },
      pairedRuns: keepRuns,
      pairedConfig: { minTasks: 10, maxCppRatio: 1.05, resamples: 500, seed: 7 },
    });

    assert.equal(keepResult.recommendation, DISTILL_RECOMMENDATIONS.KEEP);
    assert.equal(keepResult.stage_reached, 'paired_full_runs');
    assert.equal(keepResult.stages.silent_trial.passed, true);
    assert.equal(keepResult.stages.checkpoint_screen.passed, true);
    assert.equal(keepResult.stages.paired_analysis.verdict, 'benefit');
    const summaryMd = renderLifecycleSummaryMarkdown(keepResult);
    assert.ok(summaryMd.includes('`keep`'));

    // 1b. REVISE when paired runs establish pass gain, but CPP ratio exceeds maxCppRatio ceiling
    const priceyRuns = makePairedRuns({
      ruleId: MIGRATION_RULE.id,
      taskCount: 16,
      passA: (i) => i < 16,
      passB: (i) => i < 10,
      spendA: 0.29, // CPP_A = 0.29, CPP_B = 0.19 * 16 / 10 = 0.304 -> ratio ~0.954 (not cost-harm > 1.0), exceeds tight ceiling 0.80
      spendB: 0.19,
    });
    const reviseCost = await runDistillationLifecycle({
      candidateRule: MIGRATION_RULE,
      pairedRuns: priceyRuns,
      pairedConfig: { minTasks: 10, maxCppRatio: 0.80, resamples: 500, seed: 7 },
    });
    assert.equal(reviseCost.recommendation, DISTILL_RECOMMENDATIONS.REVISE);

    // 2. DROP on harm in paired full runs
    const harmRuns = makePairedRuns({
      ruleId: MIGRATION_RULE.id,
      taskCount: 12,
      passA: (i) => i < 2,
      passB: (i) => i < 10,
      spendA: 0.25,
      spendB: 0.20,
    });
    const dropHarm = await runDistillationLifecycle({
      candidateRule: MIGRATION_RULE,
      pairedRuns: harmRuns,
      pairedConfig: { minTasks: 10, maxCppRatio: 1.05, resamples: 500, seed: 7 },
    });
    assert.equal(dropHarm.recommendation, DISTILL_RECOMMENDATIONS.DROP);
    assert.equal(dropHarm.stages.paired_analysis.verdict, 'harm');

    // 3. DROP on retire_no_practical_benefit (all tasks tied -> narrow CI [0, 0])
    const tiedRuns = makePairedRuns({
      ruleId: MIGRATION_RULE.id,
      taskCount: 12,
      passA: (i) => i < 8,
      passB: (i) => i < 8,
      spendA: 0.20,
      spendB: 0.20,
    });
    const dropRetire = await runDistillationLifecycle({
      candidateRule: MIGRATION_RULE,
      pairedRuns: tiedRuns,
      pairedConfig: { minTasks: 10, maxCppRatio: 1.05, resamples: 500, seed: 7 },
    });
    assert.equal(dropRetire.recommendation, DISTILL_RECOMMENDATIONS.DROP);
    assert.equal(dropRetire.stages.paired_analysis.verdict, 'retire_no_practical_benefit');

    // 4. REVISE when 1-turn screen shows weak non-negative lift below threshold
    const weakScreen = await runDistillationLifecycle({
      candidateRule: MIGRATION_RULE,
      silentEvents: events,
      checkpointRunner: async ({ enabled, checkpoint }) => ({
        converted: enabled && checkpoint.session_id === 'lc-s1', // only +16.7 pp < 20 pp
        tool_errors: 0,
        spend_usd: 0.005,
      }),
      screenConfig: { minCheckpoints: 5, minConversionLift: 0.20 },
    });
    assert.equal(weakScreen.recommendation, DISTILL_RECOMMENDATIONS.REVISE);

    // 5. NOT_ENOUGH_RUNS when paired runs have fewer than minTasks
    const fewRuns = makePairedRuns({
      ruleId: MIGRATION_RULE.id,
      taskCount: 4,
      passA: () => true,
      passB: () => false,
      spendA: 0.20,
      spendB: 0.20,
    });
    const notEnough = await runDistillationLifecycle({
      candidateRule: MIGRATION_RULE,
      pairedRuns: fewRuns,
      pairedConfig: { minTasks: 10, maxCppRatio: 1.05, resamples: 500, seed: 7 },
    });
    assert.equal(notEnough.recommendation, DISTILL_RECOMMENDATIONS.NOT_ENOUGH_RUNS);
  });

  it('uses draft.rule when candidateRule is omitted and blocks Stages 1-3 on failed drafts', async () => {
    const events = Array.from({ length: 5 }, (_, idx) =>
      makeMigrationSessionEvents({
        sessionId: `dr-s${idx + 1}`,
        taskId: `dr-t${idx + 1}`,
        migrationPath: `db/migrations/40${idx}.sql`,
        verified: false,
      }),
    ).flat();

    // 1. Valid draft without explicit candidateRule -> passes draft.rule cleanly into Stage 1 & Stage 2
    const validDraft = {
      ok: true,
      rule: MIGRATION_RULE,
      errors: [],
    };
    const fromDraft = await runDistillationLifecycle({
      draft: validDraft,
      silentEvents: events,
      checkpointRunner: async ({ enabled }) => ({ converted: enabled, tool_errors: 0, spend_usd: 0.005 }),
      screenConfig: { minCheckpoints: 5, minConversionLift: 0.20 },
    });
    assert.equal(fromDraft.rule_id, MIGRATION_RULE.id);
    assert.equal(fromDraft.stages.silent_trial.passed, true);
    assert.equal(fromDraft.stages.checkpoint_screen.passed, true);
    assert.equal(fromDraft.recommendation, DISTILL_RECOMMENDATIONS.NOT_ENOUGH_RUNS);

    // 2. Failed draft -> short-circuits Stages 1-3 without crashing or calling checkpointRunner
    let runnerCalls = 0;
    const invalidDraft = {
      ok: false,
      cluster_id: 'cluster-bad-1',
      rule: {
        id: 'bad-rule',
        pack: 'team',
        when: { event: 'tool_result', role: 'build', detector: 'nonexistent_detector' },
        do: { tell: 'Fix JIRA-1234' },
      },
      errors: ['unknown detector "nonexistent_detector"', 'ticket ID leak'],
    };
    const blockedResult = await runDistillationLifecycle({
      draft: invalidDraft,
      silentEvents: events,
      checkpointRunner: async () => {
        runnerCalls += 1;
        return { converted: true, spend_usd: 0.01 };
      },
      pairedRuns: makePairedRuns({
        ruleId: 'bad-rule',
        taskCount: 12,
        passA: () => true,
        passB: () => false,
        spendA: 0.2,
        spendB: 0.2,
      }),
    });
    assert.equal(blockedResult.recommendation, DISTILL_RECOMMENDATIONS.REVISE);
    assert.equal(blockedResult.stage_reached, 'draft');
    assert.equal(blockedResult.stages.silent_trial, null);
    assert.equal(blockedResult.stages.checkpoint_screen, null);
    assert.equal(blockedResult.stages.paired_analysis, null);
    assert.equal(runnerCalls, 0);

    // 3. Failed draft where model returned unparseable output (`rule: null`) also short-circuits cleanly
    const nullRuleDraft = {
      ok: false,
      cluster_id: 'cluster-null-rule',
      rule: null,
      errors: ['Team model returned invalid JSON'],
    };
    const blockedNull = await runDistillationLifecycle({
      draft: nullRuleDraft,
      silentEvents: events,
    });
    assert.equal(blockedNull.recommendation, DISTILL_RECOMMENDATIONS.REVISE);
    assert.equal(blockedNull.stage_reached, 'draft');
    assert.equal(blockedNull.stages.silent_trial, null);
  });
});

describe('Parallel Checkpoint Screening CLI (scripts/screen-checkpoints.mjs)', () => {
  it('supports --dry-run from checkpoints file and from events+records with $0 spend and JSON/MD output', () => {
    const dir = mkdtempSync(join(tmpdir(), 'modulator-screen-cli-'));
    try {
      const events = Array.from({ length: 5 }, (_, idx) =>
        makeMigrationSessionEvents({
          sessionId: `cli-s${idx + 1}`,
          taskId: `cli-t${idx + 1}`,
          migrationPath: `db/migrations/20${idx}.sql`,
          verified: false,
        }),
      ).flat();

      const trial = runSilentTrial({ events, candidateRule: MIGRATION_RULE });
      const extracted = extractCheckpoints({
        events,
        records: trial.observer_records,
        ruleId: MIGRATION_RULE.id,
      });

      const cpFile = join(dir, 'checkpoints.json');
      const eventsFile = join(dir, 'events.jsonl');
      const recordsFile = join(dir, 'records.jsonl');
      const outJson = join(dir, 'out', 'dry-run.json');
      const outMd = join(dir, 'out', 'dry-run.md');

      writeFileSync(cpFile, JSON.stringify(extracted, null, 2));
      writeFileSync(eventsFile, events.map((e) => JSON.stringify(e)).join('\n') + '\n');
      writeFileSync(recordsFile, trial.observer_records.map((r) => JSON.stringify(r)).join('\n') + '\n');

      // Dry run from checkpoints file
      const res1 = spawnSync(
        process.execPath,
        [
          SCREEN_CLI,
          '--checkpoints', cpFile,
          '--concurrency', '3',
          '--max-spend-usd', '0.50',
          '--randomize-order',
          '--seed', '123',
          '--dry-run',
          '--out-json', outJson,
          '--out-md', outMd,
        ],
        { encoding: 'utf8' },
      );

      assert.equal(res1.status, 0, res1.stderr);
      assert.ok(res1.stdout.includes('Dry Run'));
      const jsonReport = JSON.parse(readFileSync(outJson, 'utf8'));
      const mdReport = readFileSync(outMd, 'utf8');
      assert.equal(jsonReport.dry_run, true);
      assert.equal(jsonReport.rule_id, MIGRATION_RULE.id);
      assert.equal(jsonReport.checkpoint_count, 5);
      assert.equal(jsonReport.planned_invocations, 10);
      assert.equal(jsonReport.execution.cumulative_spend_usd, 0);
      assert.equal(jsonReport.execution.concurrency, 3);
      assert.equal(jsonReport.execution.max_spend_usd, 0.5);
      assert.ok(mdReport.includes('# 1-Turn Checkpoint Screening (Dry Run)'));

      // Dry run extracting directly from events + records JSONL
      const res2 = spawnSync(
        process.execPath,
        [
          SCREEN_CLI,
          '--rule-id', MIGRATION_RULE.id,
          '--events', eventsFile,
          '--records', recordsFile,
          '--dry-run',
          '--format', 'json',
        ],
        { encoding: 'utf8' },
      );
      assert.equal(res2.status, 0, res2.stderr);
      const extractedReport = JSON.parse(res2.stdout);
      assert.equal(extractedReport.checkpoint_count, 5);
      assert.equal(extractedReport.extraction.selection, 'baseline_misses');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('executes pluggable --runner-module and --runner-cmd with concurrency and spend cap', () => {
    const dir = mkdtempSync(join(tmpdir(), 'modulator-screen-live-'));
    try {
      const events = Array.from({ length: 6 }, (_, idx) =>
        makeMigrationSessionEvents({
          sessionId: `live-s${idx + 1}`,
          taskId: `live-t${idx + 1}`,
          migrationPath: `db/migrations/30${idx}.sql`,
          verified: false,
        }),
      ).flat();
      const trial = runSilentTrial({ events, candidateRule: MIGRATION_RULE });
      const extracted = extractCheckpoints({
        events,
        records: trial.observer_records,
        ruleId: MIGRATION_RULE.id,
      });

      const cpFile = join(dir, 'checkpoints.json');
      writeFileSync(cpFile, JSON.stringify(extracted, null, 2));

      const modRunnerPath = join(dir, 'mock-runner.mjs');
      writeFileSync(
        modRunnerPath,
        `export async function runCheckpoint({ enabled }) {
          await new Promise((r) => setTimeout(r, 5));
          return { converted: Boolean(enabled), tool_errors: 0, spend_usd: 0.01, elapsed_ms: 5 };
        }\n`,
      );

      const cmdRunnerPath = join(dir, 'mock-cmd.mjs');
      writeFileSync(
        cmdRunnerPath,
        `import { readFileSync } from 'node:fs';
        const input = JSON.parse(readFileSync(0, 'utf8'));
        const ok = process.env.MODULATOR_ARM === input.arm && process.env.MODULATOR_RULE_ID === input.ruleId;
        process.stdout.write(JSON.stringify({ converted: ok && input.enabled, tool_errors: 0, spend_usd: 0.01 }));\n`,
      );

      // 1. Module runner with concurrency=3 (passes all 6)
      const modRes = spawnSync(
        process.execPath,
        [
          SCREEN_CLI,
          '--checkpoints', cpFile,
          '--runner-module', modRunnerPath,
          '--concurrency', '3',
          '--max-spend-usd', '1.00',
          '--format', 'json',
        ],
        { encoding: 'utf8' },
      );
      assert.equal(modRes.status, 0, modRes.stderr);
      const modReport = JSON.parse(modRes.stdout);
      assert.equal(modReport.verdict, 'pass');
      assert.equal(modReport.valid_checkpoints, 6);
      assert.equal(modReport.execution.spend_cap_reached, false);

      // 2. Command runner with tight spend cap ($0.03 stops after 2 checkpoints = $0.04)
      const cmdRes = spawnSync(
        process.execPath,
        [
          SCREEN_CLI,
          '--checkpoints', cpFile,
          '--runner-cmd', `${JSON.stringify(process.execPath)} ${JSON.stringify(cmdRunnerPath)}`,
          '--concurrency', '1',
          '--max-spend-usd', '0.03',
          '--format', 'json',
        ],
        { encoding: 'utf8' },
      );
      assert.equal(cmdRes.status, 0, cmdRes.stderr);
      const cmdReport = JSON.parse(cmdRes.stdout);
      assert.equal(cmdReport.execution.spend_cap_reached, true);
      assert.equal(cmdReport.execution.executed_checkpoints, 2);
      assert.equal(cmdReport.execution.skipped_by_spend_cap, 4);
      assert.equal(cmdReport.enabled_conversions, 2);
      assert.equal(cmdReport.disabled_conversions, 0);

      // 3. Missing runner without --dry-run fails closed
      const errRes = spawnSync(
        process.execPath,
        [SCREEN_CLI, '--checkpoints', cpFile],
        { encoding: 'utf8' },
      );
      assert.notEqual(errRes.status, 0);
      assert.ok(errRes.stderr.includes('--runner-module'));
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
