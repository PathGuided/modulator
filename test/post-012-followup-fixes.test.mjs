import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it } from 'node:test';

import {
  buildFindingSpecOmissionAnnotations,
  extractCitedSectionKeys,
  extractSpecificationIdentifiers,
} from '../src/adapters/pi/spec-omission-grounding.mjs';
import { piStudyOptions } from '../src/adapters/pi/study.mjs';
import {
  createVerificationIntegrityTracker,
  formatVerificationIntegrityAuditBlock,
} from '../src/adapters/pi/verification-integrity.mjs';

function initGitRepo() {
  const dir = mkdtempSync(join(tmpdir(), 'modulator-012-followup-'));
  execFileSync('git', ['init', '-q'], { cwd: dir });
  execFileSync('git', ['config', 'user.email', 'test@example.com'], { cwd: dir });
  execFileSync('git', ['config', 'user.name', 'Test'], { cwd: dir });
  return dir;
}

describe('study.mjs onFinishResult unresolved verification summary', () => {
  it('records verification_complete and privacy-safe unresolved_checks without free-text messages and deduplicates accurately', () => {
    const repo = initGitRepo();
    const stateDir = mkdtempSync(join(tmpdir(), 'modulator-study-state-'));
    try {
      writeFileSync(join(repo, 'README.md'), 'init\n');
      execFileSync('git', ['add', '.'], { cwd: repo });
      execFileSync('git', ['commit', '-qm', 'init'], { cwd: repo });

      const study = piStudyOptions({
        stateDir,
        cwd: repo,
        env: { PI_MODULATOR_AB_STAGE: 'build' },
      });
      assert.ok(study);

      study.hooks.onEvent({
        type: 'finish',
        role: 'build',
        finish_status: 'attempt',
        turn: 42,
        observations: { git: { review_sha256: 'sha256:abc123' } },
      });

      // 1. Accepted finish with unresolved checks from reportUnresolvedChecks / remaining_gaps:
      //    free-text `message` containing sensitive user text MUST never enter ab-build.jsonl.
      study.hooks.onFinishResult({
        accepted: true,
        refused: false,
        reviewSkipReason: 'the limit on automatic reviews for this session was reached',
        unresolvedChecks: [
          {
            ruleId: 'pre-review-probe-ratchet',
            reason: 'retry_limit_exhausted',
            message: 'PRIVATE_USER_TEXT_MUST_NOT_APPEAR: edited custom probe',
            blocksReview: null,
          },
          {
            ruleId: 'require-typecheck',
            reason: 'cost_budget_exhausted',
            message: 'PRIVATE_TYPECHECK_COMMAND_DETAIL',
            blocksReview: true,
          },
          {
            ruleId: 'advisory-non-blocking',
            reason: 'cooldown',
            message: 'silenced',
            blocksReview: false,
          },
        ],
      });

      // Identical duplicate call should be suppressed by dedupKey.
      study.hooks.onFinishResult({
        accepted: true,
        refused: false,
        reviewSkipReason: 'the limit on automatic reviews for this session was reached',
        unresolvedChecks: [
          {
            ruleId: 'pre-review-probe-ratchet',
            reason: 'retry_limit_exhausted',
            message: 'different free text on same rule/reason',
            blocksReview: null,
          },
          {
            ruleId: 'require-typecheck',
            reason: 'cost_budget_exhausted',
            message: 'different free text',
            blocksReview: true,
          },
        ],
      });

      // Same turn + revision AFTER clearing unresolved checks must NOT be dropped by dedupKey!
      study.hooks.onFinishResult({
        accepted: true,
        refused: false,
        reviewSkipReason: 'the limit on automatic reviews for this session was reached',
        unresolvedChecks: [],
      });

      const rawLog = readFileSync(join(stateDir, 'ab-build.jsonl'), 'utf8');
      assert.equal(rawLog.includes('PRIVATE_USER_TEXT_MUST_NOT_APPEAR'), false);
      assert.equal(rawLog.includes('PRIVATE_TYPECHECK_COMMAND_DETAIL'), false);

      const rows = rawLog
        .trim()
        .split('\n')
        .map((line) => JSON.parse(line));
      assert.equal(rows.length, 2);

      assert.equal(rows[0].type, 'finish');
      assert.equal(rows[0].accepted, true);
      assert.equal(rows[0].verification_complete, false);
      assert.deepEqual(rows[0].unresolved_checks, [
        {
          rule_id: 'pre-review-probe-ratchet',
          reason: 'retry_limit_exhausted',
          blocks_review: null,
        },
        {
          rule_id: 'require-typecheck',
          reason: 'cost_budget_exhausted',
          blocks_review: true,
        },
      ]);

      assert.equal(rows[1].verification_complete, true);
      assert.equal('unresolved_checks' in rows[1], false);
    } finally {
      rmSync(repo, { recursive: true, force: true });
      rmSync(stateDir, { recursive: true, force: true });
    }
  });
});

describe('spec-omission-grounding citation normalization, stop list, and section ranking', () => {
  it('strips sentence punctuation from cited section numbers and filters lowercase stop words', () => {
    const cited = extractCitedSectionKeys(
      'Violates Section 9.1. Also compare REQ-4.2. and § 3.4-a.',
    );
    assert.equal(cited.has('sec:9.1'), true);
    assert.equal(cited.has('sec:9.1.'), false);
    assert.equal(cited.has('req:REQ-4.2'), true);
    assert.equal(cited.has('sec:3.4-a'), true);

    const ids = extractSpecificationIdentifiers(
      'Check `spec`, `readme`, `todo`, `note`, `rangeerror`, and `budget_policy_limit`.',
    );
    assert.equal(ids.has('spec'), false);
    assert.equal(ids.has('readme'), false);
    assert.equal(ids.has('todo'), false);
    assert.equal(ids.has('note'), false);
    assert.equal(ids.has('rangeerror'), false);
    assert.equal(ids.has('budget_policy_limit'), true);

    const spec = [
      '## 2.1 Base Rules',
      'Handles `alpha_token` normally.',
      '',
      '## 9.1 Override Boundary',
      'Unless `strict_boundary_flag` is false, `spec` exempts `override_target_id`.',
    ].join('\n');

    // Explicitly citing "Section 9.1." with a trailing period must NOT label Section 9.1 omitted!
    const annotations = buildFindingSpecOmissionAnnotations(
      [
        {
          summary: 'Incorrect handling of `strict_boundary_flag` and `override_target_id` under Section 9.1.',
          detail: 'See `spec` details in Section 9.1.',
        },
      ],
      spec,
    );
    assert.equal(annotations.size, 0);
  });

  it('ranks uncited sections by full identifier hit count before truncating display hits to four', () => {
    const nineIds = [
      'pod_queue_state',
      'backoff_timer_ns',
      'parked_reason_code',
      'unschedulable_epoch',
      'requeue_gate_token',
      'cycle_budget_cap',
      'plugin_verdict_tag',
      'nominated_node_key',
      'active_heap_seq',
    ];
    const sixIds = [
      'explain_trace_sink',
      'explain_goroutine_wg',
      'explain_cancel_ctx',
      'explain_snapshot_rev',
      'explain_collector_id',
      'explain_buffer_cap',
    ];

    const spec = [
      '## 1.0 Overview',
      'General introduction to `scheduler_entry`.',
      '',
      '## 4.1 Queue Lifecycle Exception',
      `Unless parked, preserve ${nineIds.map((x) => `\`${x}\``).join(', ')}.`,
      '',
      '## 6.2 Collector Fallback',
      `Fallback path tracks ${sixIds.map((x) => `\`${x}\``).join(', ')}.`,
    ].join('\n');

    const annotations = buildFindingSpecOmissionAnnotations(
      [
        {
          summary: 'Lifecycle mismatch against Section 1.0.',
          detail: `Touches ${[...nineIds, ...sixIds].map((x) => `\`${x}\``).join(', ')}.`,
        },
      ],
      spec,
    );

    assert.equal(annotations.size, 1);
    const note = annotations.get(0);
    assert.match(note, /## 4\.1 Queue Lifecycle Exception/);
    assert.doesNotMatch(note, /## 6\.2 Collector Fallback/);
    // Display list remains bounded to 4 identifiers.
    assert.match(
      note,
      /governs `pod_queue_state`, `backoff_timer_ns`, `parked_reason_code`, `unschedulable_epoch`\]/,
    );
  });
});

describe('verification-integrity snapshot-overwrite (-u / --updateSnapshot) tainting', () => {
  it('taints node jest.js -u snapshot-overwrite runs and blocks dirty HEAD .snap files until restored and cleanly rerun', () => {
    const repo = initGitRepo();
    try {
      mkdirSync(join(repo, 'test/cases/asi/__snapshots__'), { recursive: true });
      const snapRel = 'test/cases/asi/__snapshots__/BundleTest.snap';
      writeFileSync(join(repo, snapRel), 'exports[`asi case 1`] = `"original"`;\n');
      writeFileSync(join(repo, 'lib.js'), 'module.exports = 1;\n');
      execFileSync('git', ['add', '.'], { cwd: repo });
      execFileSync('git', ['commit', '-qm', 'baseline'], { cwd: repo });

      const tracker = createVerificationIntegrityTracker();

      // Python `-u` (unbuffered stdout) before `-m pytest` must NEVER be mistaken for snapshot update.
      const pyRes = tracker.observeToolResult({
        cwd: repo,
        toolName: 'bash',
        command: 'python3 -u -m pytest',
        passed: true,
      });
      assert.equal(pyRes.taintedVerification, false);

      // Simulate `node --expose-gc ... jest.js -t "asi" -u` overwriting a tracked HEAD `.snap` file.
      writeFileSync(join(repo, snapRel), 'exports[`asi case 1`] = `"overwritten"`;\n');
      const snapUpdateRun = tracker.observeToolResult({
        cwd: repo,
        toolName: 'bash',
        command:
          'node --expose-gc --max-old-space-size=4096 node_modules/jest-cli/bin/jest.js -t "asi" -u',
        passed: true,
      });
      assert.equal(snapUpdateRun.taintedVerification, true);

      // Running the full suite WITHOUT `-u` while the overwritten HEAD `.snap` file is STILL dirty on disk
      // must remain tainted and must NOT clear verification integrity!
      const dirtySuiteRun = tracker.observeToolResult({
        cwd: repo,
        toolName: 'bash',
        command: 'node --expose-gc --max-old-space-size=4096 node_modules/jest-cli/bin/jest.js',
        passed: true,
      });
      assert.equal(dirtySuiteRun.taintedVerification, true);

      const snapWhileDirty = tracker.evaluate({
        cwd: repo,
        editedPaths: ['lib.js'],
        changedFiles: ['lib.js', snapRel],
      });
      assert.equal(snapWhileDirty.hasIntegrityViolation, true);
      assert.deepEqual(snapWhileDirty.dirtyHeadSnapshots, [snapRel]);

      const holdText = tracker.peekIntegrityFinishHold(snapWhileDirty);
      assert.ok(holdText);
      assert.match(holdText, /BundleTest\.snap/);
      assert.match(holdText, /git checkout HEAD/);

      const auditText = formatVerificationIntegrityAuditBlock(snapWhileDirty);
      assert.match(auditText, /BundleTest\.snap/);

      // Once the builder restores the HEAD `.snap` file and re-runs Jest cleanly without `-u`,
      // pending checks and taint reasons clear completely.
      execFileSync('git', ['checkout', 'HEAD', '--', snapRel], { cwd: repo });
      const cleanSuiteRun = tracker.observeToolResult({
        cwd: repo,
        toolName: 'bash',
        command: 'node --expose-gc --max-old-space-size=4096 node_modules/jest-cli/bin/jest.js',
        passed: true,
      });
      assert.equal(cleanSuiteRun.taintedVerification, false);

      const snapAfterRestore = tracker.evaluate({
        cwd: repo,
        editedPaths: ['lib.js'],
        changedFiles: ['lib.js'],
      });
      assert.equal(snapAfterRestore.hasIntegrityViolation, false);
      assert.deepEqual(snapAfterRestore.dirtyHeadSnapshots, []);
    } finally {
      rmSync(repo, { recursive: true, force: true });
    }
  });
});
