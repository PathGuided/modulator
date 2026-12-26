import assert from 'node:assert/strict';
import { score } from '../../trials/paired.mjs';
import { sumUsd } from '../../trials/registry.mjs';
import { ROUTES, TASKS, gradeReview, readTrialJson } from './review.mjs';

const pass = r => r.mark === 'P';
const count = (xs, fn) => xs.filter(fn).length;

function summarizeArm(rows) {
  const passes = count(rows, pass);
  const usd = sumUsd(rows);
  const inputTokens = rows.reduce((s, r) => s + r.call.input, 0);
  const outputTokens = rows.reduce((s, r) => s + r.call.output, 0);
  return {
    passes,
    usd,
    perPass: passes > 0 ? usd / passes : null,
    falseAccepts: count(rows, r => r.errorKind === 'false_accept'),
    falseRejects: count(rows, r => r.errorKind === 'false_reject'),
    wrongClause: count(rows, r => r.errorKind === 'wrong_clause'),
    cutoffs: count(rows, r => r.mark === 'C'),
    invalid: count(rows, r => r.mark === 'I'),
    inputTokens,
    outputTokens,
  };
}

export function analyze(log, trialId = 'cone-review') {
  const plan = readTrialJson('plan', trialId);
  assert.deepEqual(plan.tasks, TASKS.map(t => t.id));
  const card = score(plan, log);
  const byModel = {};

  for (const [model, pin, provider] of Object.values(ROUTES)) {
    const rows = log.outcomes.filter(r => r.model === model);
    for (const r of rows) {
      assert.equal(r.call.model, model);
      assert.equal(r.call.pin, pin);
      assert.equal(r.call.provider, provider);
      assert.ok(r.usd > 0 && r.usd === r.call.usd);
      assert.ok(Number.isInteger(r.call.input) && r.call.input > 0);
      assert.ok(Number.isInteger(r.call.output) && r.call.output >= 0);

      if (r.mark === 'C' || r.mark === 'I') {
        assert.equal(r.verdict, undefined);
        assert.equal(r.clause, undefined);
      } else {
        const expectedGrade = gradeReview(r.task, JSON.stringify({ verdict: r.verdict, clause: r.clause }), false);
        assert.deepEqual(expectedGrade, {
          mark: r.mark,
          verdict: r.verdict,
          clause: r.clause,
          errorKind: r.errorKind,
        });
      }
    }

    const armRows = name => rows.filter(r => r.arm === name);
    const full = summarizeArm(armRows('full-module'));
    const hunk = summarizeArm(armRows('diff-hunk'));
    const cone = summarizeArm(armRows('cone-slice'));

    const fullByTask = new Map(armRows('full-module').map(r => [r.task, r]));
    const hunkByTask = new Map(armRows('diff-hunk').map(r => [r.task, r]));

    const gainsVsFull = count(armRows('cone-slice'), r => pass(r) && !pass(fullByTask.get(r.task)));
    const lossesVsFull = count(armRows('cone-slice'), r => !pass(r) && pass(fullByTask.get(r.task)));
    const netGainsVsFull = gainsVsFull - lossesVsFull;

    const gainsVsHunk = count(armRows('cone-slice'), r => pass(r) && !pass(hunkByTask.get(r.task)));
    const lossesVsHunk = count(armRows('cone-slice'), r => !pass(r) && pass(hunkByTask.get(r.task)));
    const netGainsVsHunk = gainsVsHunk - lossesVsHunk;

    const savedVsFull = (full.perPass && cone.perPass) ? (1 - cone.perPass / full.perPass) : null;
    const inputSavedVsFull = full.inputTokens > 0 ? (1 - cone.inputTokens / full.inputTokens) : 0;

    // Pre-registered decision rule from plan.json:
    // Advance iff cone.passes >= 9, cone.cutoffs === 0, cone.passes >= hunk.passes + 2,
    // and either (netGainsVsFull >= 2 && lossesVsFull <= 1 && savedVsFull >= 0)
    // or (cone.passes >= full.passes && lossesVsFull <= 1 && savedVsFull >= 0.25).
    // Retire if cone.passes < full.passes - 1 or cone.passes < hunk.passes; otherwise hold.
    let decision = 'hold';
    if (cone.passes < full.passes - 1 || cone.passes < hunk.passes) {
      decision = 'retire';
    } else if (
      cone.passes >= 9 &&
      cone.cutoffs === 0 &&
      cone.passes >= hunk.passes + 2 &&
      savedVsFull !== null &&
      lossesVsFull <= 1 &&
      ((netGainsVsFull >= 2 && savedVsFull >= 0) || (cone.passes >= full.passes && savedVsFull >= 0.25))
    ) {
      decision = 'advance';
    }

    const pctStr = savedVsFull === null ? 'n/a' : `${(savedVsFull * 100).toFixed(1)}%`;
    byModel[model] = {
      'full-module': full,
      'diff-hunk': hunk,
      'cone-slice': {
        ...cone,
        gainsVsFull,
        lossesVsFull,
        netGainsVsFull,
        gainsVsHunk,
        lossesVsHunk,
        netGainsVsHunk,
        savedVsFull,
        inputSavedVsFull,
      },
      decision,
      finding: `Correct verdicts out of 12 were ${full.passes} (full-module), ${hunk.passes} (diff-hunk), and ${cone.passes} (cone-slice), with ${pctStr} change in cost per correct verdict vs full-module.`,
      next: decision === 'advance'
        ? 'Advance 1-hop Cone-of-Influence slicing to multi-file build/review sessions with import-boundary fallback.'
        : decision === 'retire'
          ? 'Do not use 1-hop lexical slicing on this route without transitive callee expansion.'
          : 'Test 2-hop callee closure and multi-file export resolution on larger modules.',
    };
  }

  return {
    ...card,
    byModel,
    finding: 'Deterministic 1-hop Cone-of-Influence slicing (slicer.mjs) compares cross-function patch review accuracy and cost per correct verdict against full-module review and ±5-line diff hunks.',
    next: 'Evaluate multi-hop and cross-file dependency cones in full coding-agent review gates.',
  };
}

if (import.meta.main) {
  const result = analyze(readTrialJson('observations'));
  assert.deepEqual(result, readTrialJson('result'));
  for (const [model, row] of Object.entries(result.byModel)) {
    console.log(model, row.decision, row.finding);
  }
}
