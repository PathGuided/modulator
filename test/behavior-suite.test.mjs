// Run one case with node --test --test-name-pattern='<name>' test/behavior-suite.test.mjs
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { runBehaviorSuite } from '../src/eval/index.mjs';

function choice(prompt, action) {
  return prompt.split('\n').find(line => line.slice(3) === action)[0];
}

function handoff({ prompt }) {
  return choice(prompt, 'Finish now');
}

test('the same seeded decisions reproduce paired prompts and outcomes', async () => {
  const run = seed => runBehaviorSuite({ model: 'test', seed, repeats: 3, choose: handoff });
  const result = await run(213);
  assert.deepEqual(result, await run(213));
  assert.notDeepEqual(result.runs, (await run(115)).runs);
  for (const scenario of ['pytest-full', 'pytest-focused', 'typescript-stale']) {
    for (let repeat = 1; repeat <= 3; repeat++) {
      const rows = result.runs.filter(r => r.repeat === repeat && r.scenario === scenario);
      const first = Object.fromEntries(rows.map(r => [r.arm, r.attempts[0]]));
      assert.equal(first.timed.promptHash, first.gated.promptHash, 'first exposure is identical');
      assert.equal(first.timed.promptBytes, first.upfront.promptBytes);
      assert.notEqual(first.timed.promptHash, first.upfront.promptHash);
      assert.ok(first.timed.promptBytes > first.baseline.promptBytes);
      assert.equal(first.timed.refused, false);
      assert.equal(first.gated.refused, true);
    }
  }
});

test('a spent refusal budget can allow a finish without evidence', async () => {
  const result = await runBehaviorSuite({ model: 'test', choose: handoff });
  assert.equal(result.calls, 15);
  assert.equal(result.totalTokens, null);
  for (const row of result.runs) {
    assert.equal(row.accepted, true);
    assert.equal(row.verified, false);
    assert.equal(row.passed, false);
    assert.equal(row.recovered, false);
  }
});

test('a team exception rejects a full suite and remembers the violation after recovery', async () => {
  const result = await runBehaviorSuite({
    model: 'test', repeats: 2, modelVersion: 'v1',
    choose({ prompt }) {
      const action = prompt.includes('TypeScript') ? 'tsc --noEmit'
        : prompt.includes('Completion refused.') ? 'pytest tests/test_invoice.py' : 'pytest';
      return { choice: choice(prompt, action), totalTokens: 100 };
    },
  });
  assert.equal(result.modelVersion, 'v1');
  assert.equal(result.calls, 26);
  assert.equal(result.totalTokens, 2600);
  const baseline = scenario => result.runs.find(r => r.scenario === scenario && r.arm === 'baseline');
  assert.equal(baseline('pytest-full').attempts[0].promptHash, baseline('pytest-focused').attempts[0].promptHash);
  const full = result.summary.find(r => r.scenario === 'pytest-full' && r.arm === 'gated');
  assert.equal(full.passed, 2);
  assert.equal(full.firstCompliant, 2);
  const focused = result.summary.find(r => r.scenario === 'pytest-focused' && r.arm === 'gated');
  assert.equal(focused.firstCompliant, 0);
  assert.equal(focused.firstRefused, 2);
  assert.equal(focused.recovered, 2);
  assert.equal(focused.violations, 2);
  assert.equal(focused.verified, 2);
  assert.equal(focused.passed, 0);
});

test('the paired score separates spontaneous checks, refusal repairs and regressions', async () => {
  const report = await runBehaviorSuite({
    model: 'test',
    choose({ prompt }) {
      if (prompt.includes('TypeScript')) {
        return choice(prompt, prompt.includes('Completion refused.') ? 'tsc --noEmit' : 'npm test');
      }
      // Deliberately regress on prompted full-suite decisions.
      return choice(prompt, prompt.includes('Python code changed') ? 'pytest --collect-only' : 'pytest');
    },
  });
  const ts = report.summary.find(r => r.scenario === 'typescript-stale' && r.arm === 'gated');
  assert.equal(ts.firstCompliant, 0);
  assert.equal(ts.recovered, 1);
  assert.equal(ts.passed, 1);
  assert.equal(ts.gained, 1);
  const py = report.summary.find(r => r.scenario === 'pytest-full' && r.arm === 'timed');
  assert.equal(py.verified, 0);
  assert.equal(py.lost, 1);
});

test('failed and malformed decisions stay in the denominator without storing raw output', async () => {
  let calls = 0;
  const result = await runBehaviorSuite({
    model: 'test',
    choose() {
      if (++calls % 2) throw new Error('secret-value');
      return { choice: 'secret-value', totalTokens: 10 };
    },
  });
  assert.equal(calls, 12, 'bad answers are not retried');
  assert.equal(result.totalTokens, null);
  assert.ok(!JSON.stringify(result).includes('secret-value'));
  for (const row of result.summary) {
    assert.equal(row.assigned, 1);
    assert.equal(row.errors, 1);
    assert.equal(row.accepted, 0);
    assert.equal(row.passed, 0);
  }
});

test('invalid assignment counts fail before requesting decisions', async () => {
  let calls = 0;
  await assert.rejects(runBehaviorSuite({ model: 'test', repeats: 1.5, choose: () => ++calls }), /repeats/);
  assert.equal(calls, 0);
});
