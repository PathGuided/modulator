import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { score } from '../../trials/paired.mjs';
import { summarize, sumUsd } from '../../trials/registry.mjs';
import { assessModels } from '../../trials/decisions.mjs';
import {
  ROUTES,
  TASK_BY_ID,
  readTrialJson,
  gradeVerdict,
} from './fixtures.mjs';

const count = (rows, pred) => rows.filter(pred).length;

function armDiagnostics(rows, armName) {
  const passes = count(rows, (r) => r.mark === 'P');
  const bugPasses = count(rows, (r) => TASK_BY_ID.get(r.task).expected.verdict === 'reject' && r.mark === 'P');
  const okPasses = count(rows, (r) => TASK_BY_ID.get(r.task).expected.verdict === 'accept' && r.mark === 'P');
  const falseAccepts = count(rows, (r) => r.mark === 'F' && r.errorKind === 'false_accept');
  const falseRejects = count(rows, (r) => r.mark === 'F' && r.errorKind === 'false_reject');
  const wrongClauses = count(rows, (r) => r.mark === 'F' && r.errorKind === 'wrong_clause');
  const cutoffs = count(rows, (r) => r.mark === 'C');
  const invalid = count(rows, (r) => r.mark === 'I');
  const usd = sumUsd(rows);

  const extra = armName === 'prosecutor-judge'
    ? {
        prosecutorFilingsOnBugs: count(
          rows,
          (r) => TASK_BY_ID.get(r.task).expected.verdict === 'reject' && r.prosecutorFiled === true
        ),
        prosecutorFilingsOnOk: count(
          rows,
          (r) => TASK_BY_ID.get(r.task).expected.verdict === 'accept' && r.prosecutorFiled === true
        ),
        judgeOverruledFalseAlarms: count(
          rows,
          (r) => TASK_BY_ID.get(r.task).expected.verdict === 'accept' && r.judgeOverruled === true && r.mark === 'P'
        ),
        judgeWrongOverrules: count(
          rows,
          (r) => TASK_BY_ID.get(r.task).expected.verdict === 'reject' && r.judgeOverruled === true
        ),
      }
    : {};

  return {
    passes,
    // Some defects violate several clauses. Keep the registered grades for decisions.
    verdictMatches: count(rows, (r) => r.verdict === TASK_BY_ID.get(r.task).expected.verdict),
    bugPasses,
    okPasses,
    falseAccepts,
    falseRejects,
    wrongClauses,
    cutoffs,
    invalid,
    usd,
    costPerPass: passes > 0 ? usd / passes : null,
    ...extra,
  };
}

export function buildResult(plan, log) {
  const card = score(plan, log);

  for (const [model, pin, provider] of Object.values(ROUTES)) {
    const modelRows = log.outcomes.filter((r) => r.model === model);
    assert.equal(modelRows.length, plan.tasks.length * Object.keys(plan.arms).length);

    for (const row of modelRows) {
      assert.ok(Array.isArray(row.calls) && row.calls.length >= 1 && row.calls.length <= 2);
      if (row.arm === 'direct') {
        assert.equal(row.calls.length, 1);
      } else if (row.mark === 'P' || row.mark === 'F') {
        assert.equal(row.calls.length, 2);
      }
      for (const c of row.calls) {
        assert.deepEqual([c.model, c.pin, c.provider], [model, pin, provider]);
        assert.ok(Number.isFinite(c.usd) && c.usd > 0);
      }
      assert.ok(Math.abs(sumUsd(row.calls) - row.usd) <= 1e-12);

      const task = TASK_BY_ID.get(row.task);
      assert.ok(task, `Unknown task ${row.task}`);

      if (row.mark === 'C' || row.mark === 'I') {
        assert.equal(row.verdict, undefined);
        assert.equal(row.clause, undefined);
      } else {
        const regraded = gradeVerdict(
          task.expected,
          { verdict: row.verdict, clause: row.clause },
          false
        );
        assert.deepEqual(regraded, {
          mark: row.mark,
          verdict: row.verdict,
          clause: row.clause,
          errorKind: row.errorKind,
        });
      }
    }
  }

  const placeholderByModel = Object.fromEntries(
    plan.models.map((m) => [m, { decision: 'hold', finding: 'pending', next: 'pending' }])
  );
  const draftResult = {
    ...card,
    byModel: placeholderByModel,
    finding: 'pending',
    next: 'pending',
  };
  const comparisons = summarize(plan, draftResult);
  const assessments = assessModels(plan, draftResult, comparisons);

  const byModel = {};
  for (const model of plan.models) {
    const modelRows = log.outcomes.filter((r) => r.model === model);
    const arms = {
      direct: armDiagnostics(modelRows.filter((r) => r.arm === 'direct'), 'direct'),
      'double-neutral': armDiagnostics(modelRows.filter((r) => r.arm === 'double-neutral'), 'double-neutral'),
      'prosecutor-judge': armDiagnostics(modelRows.filter((r) => r.arm === 'prosecutor-judge'), 'prosecutor-judge'),
    };
    const row = assessments.find((a) => a.model === model);

    let decision = 'hold';
    if (row.status === 'promising') {
      decision = 'advance';
    } else if (row.validGains === 0 && row.losses >= 2) {
      decision = 'retire';
    }

    const dPass = arms.direct.passes;
    const dnPass = arms['double-neutral'].passes;
    const pjPass = arms['prosecutor-judge'].passes;
    const verdicts = Object.values(arms).map((arm) => arm.verdictMatches);
    const finding =
      `Registered label matches out of 12 were ${dPass} (direct), ${dnPass} (double-neutral), and ${pjPass} (prosecutor-judge). ` +
      `Counting only accept/reject because clauses overlap gives ${verdicts.join(', ')} out of 12 in the same order.`;

    const next =
      decision === 'advance'
        ? 'Replicate Prosecutor-Judge dry-tracing on multi-file static review adapters lacking bash execution.'
        : decision === 'retire'
          ? 'Do not deploy adversarial Prosecutor-Judge on this route; neutral verification was safer and cheaper.'
          : 'Hold until Judge dry-tracing is tested on larger diffs or paired with schema-checked concrete trace tables.';

    byModel[model] = {
      decision,
      status: row.status,
      validGains: row.validGains,
      losses: row.losses,
      improvedTasks: row.improvedTasks,
      reasons: row.reasons,
      arms,
      finding,
      next,
    };
  }

  const advancing = plan.models.filter((m) => byModel[m].decision === 'advance');
  const totalCalls = log.outcomes.reduce((n, r) => n + r.calls.length, 0);
  const totalUsd = sumUsd(card.scores);

  const finding =
    advancing.length > 0
      ? `Prosecutor-Judge separation with rhetoric stripping qualified to advance over matched two-call double-neutral review on ${advancing.length} of 4 routes (${advancing.join(', ')}) across ${totalCalls} pinned calls ($${totalUsd.toFixed(6)}).`
      : `Prosecutor-Judge separation did not clear the advancement thresholds over matched two-call double-neutral review on the 4 tested routes (${totalCalls} pinned calls, $${totalUsd.toFixed(6)}).`;

  const next =
    advancing.length > 0
      ? 'Test qualifying routes on real multi-file PR patches in non-bash review adapters while holding non-qualifying routes.'
      : 'Compare mental dry-tracing against lightweight static invariant checklists on non-bash hosts.';

  const finalResult = {
    ...card,
    byModel,
    finding,
    next,
  };

  summarize(plan, finalResult);
  return finalResult;
}

if (import.meta.main) {
  const plan = readTrialJson('plan');
  const log = readTrialJson('observations');
  const computed = buildResult(plan, log);

  if (process.argv.includes('--write')) {
    const outUrl = new URL('./trials/dialectical-dry-trace/result.json', import.meta.url);
    writeFileSync(outUrl, JSON.stringify(computed, null, 2) + '\n', 'utf8');
    console.log('Wrote trials/dialectical-dry-trace/result.json');
  } else {
    const saved = readTrialJson('result');
    assert.deepEqual(computed, saved);
  }

  for (const [model, info] of Object.entries(computed.byModel)) {
    console.log(`${model.padEnd(35)} | ${info.decision.padEnd(7)} | ${info.finding}`);
  }
}
