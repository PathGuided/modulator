import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { runDemo } from '../demo/run-demo.mjs';

const demoUrl = new URL('../demo/run-demo.mjs', import.meta.url);

// node --test --test-name-pattern='demo entry point' test/demo.test.mjs
test('demo entry point runs directly and stays idle when imported from stdin', () => {
  const output = execFileSync(process.execPath, [fileURLToPath(demoUrl)], { timeout: 15_000 });
  assert.ok(output.length > 0);

  const imported = execFileSync(process.execPath, ['--input-type=module', '-'], {
    input: `import { runDemo, loadHostPi } from ${JSON.stringify(demoUrl.href)};`,
    timeout: 15_000,
  });
  assert.equal(imported.length, 0);
});

// node --test --test-name-pattern='demo requires approval' test/demo.test.mjs
test('demo requires approval for the team override and keeps repository settings separate', async () => {
  const { beforeApproval, explain } = await runDemo({ quiet: true });
  const pack = beforeApproval.packs.find((p) => p.pack_id === 'demo-team-rules');
  assert.equal(pack.status, 'skipped_unapproved');
  assert.equal(beforeApproval.grouped.active.find((r) => r.rule_id === 'use-edit-tools').pack_layer, 'universal');
  assert.ok(beforeApproval.grouped.disabled.some((r) => r.rule_id === 'fresh-self-review'));

  assert.equal(explain.ok, true);
  const override = explain.grouped.active.find((r) => r.rule_id === 'use-edit-tools');
  assert.equal(override.pack_id, pack.pack_id);
  assert.equal(override.pack_digest, pack.digest);
  assert.ok(explain.grouped.overridden.some((r) => r.rule_id === 'use-edit-tools' && r.pack_layer === 'universal'));
});

// node --test --test-name-pattern='demo blocks' test/demo.test.mjs
test('demo blocks only active finish and reports zero spend for both sessions', async () => {
  const { active, silent } = await runDemo({ quiet: true });
  for (const session of [active, silent]) {
    assert.equal(session.scorecard.overall.cost.total.spend_usd, 0);
    assert.equal(session.scorecard.overall.cost.total.review_sessions, 0);
    const compact = session.records.find((r) => r.opportunity.rule_id === 'shell-output-compact');
    assert.equal(compact.decision.suppression_reason, 'conflict_single_change_per_target');
    assert.equal(compact.decision.superseded_by_rule_id, 'offload-large-output');
    assert.equal(session.steps.at(-1).finishStatus, 'accepted');
  }

  const attempts = active.steps.filter((s) => s.finishStatus === 'attempt');
  assert.deepEqual(attempts[0].ctx.finishRefusal.ruleIds, ['ts-typecheck-before-finish']);
  assert.equal(attempts[1].ctx.finishRefusal, null);
  assert.ok(active.scorecard.overall.delivery.delivered >= 5);
  assert.ok(active.scorecard.overall.injected_bytes.total > 0);
  const offload = active.steps.find((s) => s.ctx.toolResult?.storedArtifactPath);
  assert.equal(existsSync(offload.ctx.toolResult.storedArtifactPath), false, 'demo should clean up the log');

  assert.equal(silent.steps.at(-1).turn, 13);
  assert.equal(silent.steps.some((s) => s.ctx.toolResult?.storedArtifactPath), false);
  assert.equal(silent.scorecard.overall.delivery.delivered, 0);
  assert.equal(silent.scorecard.overall.injected_bytes.total, 0);
});
