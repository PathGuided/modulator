import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { runDemo } from '../demo/run-demo.mjs';

const DEMO_SCRIPT = fileURLToPath(new URL('../demo/run-demo.mjs', import.meta.url));

test('v2 demo runs cleanly at $0 via CLI and prints explain + active/silent scorecard', () => {
  const output = execFileSync(process.execPath, [DEMO_SCRIPT], {
    encoding: 'utf8',
    timeout: 15_000,
  });

  assert.match(output, /Pi Modulator Rule Resolution \(`explain`\)/);
  assert.match(output, /pathguided-universal/);
  assert.match(output, /pathguided-stack-typescript-node/);
  assert.match(output, /demo-team-rules/);
  assert.match(output, /Overridden Rules \(\d+\):/);
  assert.match(output, /Disabled Rules \(\d+\):/);
  assert.match(output, /edit-mismatch/);
  assert.match(output, /offload-large-output/);
  assert.match(output, /ts-typecheck-before-finish/);
  assert.match(output, /RULE MEASUREMENT SCORECARD/);
  assert.match(output, /Demo check passed:/);
});

test('runDemo returns validated active and silent scorecards', async () => {
  const res = await runDemo({ quiet: true });

  assert.equal(res.explain.ok, true);
  assert.ok(res.explain.summary.active > 0);
  assert.ok(res.explain.summary.overridden >= 1);
  assert.ok(res.explain.summary.disabled >= 1);

  assert.ok(res.active.scorecard.overall.delivery.delivered >= 5);
  assert.ok(res.active.scorecard.overall.injected_bytes.total > 0);
  assert.equal(res.silent.scorecard.overall.delivery.delivered, 0);
  assert.equal(res.silent.scorecard.overall.injected_bytes.total, 0);
});
