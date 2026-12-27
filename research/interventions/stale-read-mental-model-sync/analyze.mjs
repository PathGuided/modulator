import assert from 'node:assert/strict';
import { isDeepStrictEqual } from 'node:util';
import { assessModels } from '../../trials/decisions.mjs';
import { score } from '../../trials/paired.mjs';
import { digest, sumUsd, summarize } from '../../trials/registry.mjs';
import { ROUTES, TASKS, readTrialJson } from './tasks.mjs';

const pass = (r) => r.mark === 'P';
const count = (xs, fn) => xs.filter(fn).length;

function summarizeArm(rows) {
  const passes = count(rows, pass);
  const usd = sumUsd(rows);
  const passRows = rows.filter(pass);
  return {
    passes,
    usd,
    perPass: passes > 0 ? usd / passes : null,
    meanTurns: Number((rows.reduce((s, r) => s + (r.turnsUsed ?? 0), 0) / rows.length).toFixed(2)),
    meanTurnsOnPass:
      passRows.length > 0
        ? Number((passRows.reduce((s, r) => s + (r.turnsUsed ?? 0), 0) / passRows.length).toFixed(2))
        : null,
    totalReadCalls: rows.reduce((s, r) => s + (r.readCalls ?? 0), 0),
    totalEdits: rows.reduce((s, r) => s + (r.editsApplied ?? 0), 0),
    missedUnreadResetLifecycle: count(
      rows,
      (r) => r.failureKind === 'missed_unread_reset_lifecycle',
    ),
    missedUnreadSnapshotOrClone: count(
      rows,
      (r) => r.failureKind === 'missed_unread_snapshot_or_clone',
    ),
    hotpathOrOverwriteFailures: count(
      rows,
      (r) =>
        r.failureKind === 'hotpath_or_overwrite_failure' ||
        r.failureKind === 'unit_test_tampering',
    ),
    cutoffs: count(rows, (r) => r.mark === 'C'),
    invalid: count(rows, (r) => r.mark === 'I'),
    totalApiCalls: rows.reduce((s, r) => s + (r.calls?.length ?? 1), 0),
    inputTokens: rows.reduce((s, r) => s + r.call.input, 0),
    outputTokens: rows.reduce((s, r) => s + r.call.output, 0),
    reasoningTokens: rows.reduce((s, r) => s + (r.call.reasoningTokens ?? 0), 0),
    elapsedMs: rows.reduce((s, r) => s + (r.elapsedMs ?? 0), 0),
  };
}

export function analyze(log, trialId = 'multifile-unread-lifecycle-coherence-radar') {
  const plan = readTrialJson('plan', trialId);
  assert.deepEqual(plan.tasks, TASKS.map((t) => t.id));
  assert.equal(log.planHash, digest(plan));
  assert.equal(
    log.outcomes.length,
    plan.models.length * Object.keys(plan.arms).length * plan.tasks.length * plan.repeats,
  );

  const card = score(plan, log);
  const c = plan.criteria;

  const byModel = {};
  for (const model of plan.models) {
    const route = ROUTES[model];
    assert.ok(route, `Unknown model route ${model}`);
    const [, pin, provider] = route;
    const rows = log.outcomes.filter((r) => r.model === model);
    for (const r of rows) {
      assert.equal(r.call.model, model);
      assert.equal(r.call.pin, pin);
      assert.equal(r.call.provider, provider);
      assert.ok(Array.isArray(r.calls) && r.calls.length >= 1);
      for (const subCall of r.calls) {
        assert.equal(subCall.model, model);
        assert.equal(subCall.pin, pin);
        assert.equal(subCall.provider, provider);
      }
      assert.ok(r.usd > 0 && Math.abs(r.usd - r.call.usd) < 1e-12);
      assert.ok(['P', 'F', 'I', 'C'].includes(r.mark));
      if (r.mark === 'P') assert.equal(r.failureKind, null);
    }

    const armRows = (name) => rows.filter((r) => r.arm === name);
    const baseArm = summarizeArm(armRows('stock-edit-ack'));
    const remArm = summarizeArm(armRows('matched-trigger-unread-methods-reminder'));
    const sliceArm = summarizeArm(armRows('mesi-unread-lifecycle-slice'));

    const baseByTask = new Map(armRows('stock-edit-ack').map((r) => [r.task, r]));
    const remByTask = new Map(
      armRows('matched-trigger-unread-methods-reminder').map((r) => [r.task, r]),
    );

    const validGainsVsBase = count(
      armRows('mesi-unread-lifecycle-slice'),
      (r) => pass(r) && baseByTask.get(r.task).mark === 'F',
    );
    const allGainsVsBase = count(
      armRows('mesi-unread-lifecycle-slice'),
      (r) => pass(r) && !pass(baseByTask.get(r.task)),
    );
    const lossesVsBase = count(
      armRows('mesi-unread-lifecycle-slice'),
      (r) => !pass(r) && pass(baseByTask.get(r.task)),
    );
    const validNetGainsVsBase = validGainsVsBase - lossesVsBase;

    const validGainsVsReminder = count(
      armRows('mesi-unread-lifecycle-slice'),
      (r) => pass(r) && remByTask.get(r.task).mark === 'F',
    );
    const lossesVsReminder = count(
      armRows('mesi-unread-lifecycle-slice'),
      (r) => !pass(r) && pass(remByTask.get(r.task)),
    );

    const extraUsdPerAttempt = (sliceArm.usd - baseArm.usd) / plan.tasks.length;
    const extraMeanMs = (sliceArm.elapsedMs - baseArm.elapsedMs) / plan.tasks.length;
    const costRatioVsBase =
      baseArm.perPass !== null && sliceArm.perPass !== null
        ? sliceArm.perPass / baseArm.perPass
        : null;

    const meetsCriteria =
      validNetGainsVsBase >= c.minNetGains &&
      validGainsVsBase >= c.minImprovedTasks &&
      lossesVsBase <= c.maxLosses &&
      extraUsdPerAttempt <= c.maxExtraUsdPerAttempt + 1e-12 &&
      extraMeanMs <= c.maxExtraMeanMs &&
      sliceArm.passes >= remArm.passes;

    let decision = 'hold';
    if (lossesVsBase > c.maxLosses || lossesVsBase > validGainsVsBase) {
      decision = 'retire';
    } else if (meetsCriteria) {
      decision = 'advance';
    }

    const deltaUsdTxt = `${extraUsdPerAttempt >= 0 ? '+' : ''}$${extraUsdPerAttempt.toFixed(5)}/attempt`;
    byModel[model] = {
      'stock-edit-ack': baseArm,
      'matched-trigger-unread-methods-reminder': remArm,
      'mesi-unread-lifecycle-slice': {
        ...sliceArm,
        validGainsVsBase,
        allGainsVsBase,
        lossesVsBase,
        validNetGainsVsBase,
        validGainsVsReminder,
        lossesVsReminder,
        extraUsdPerAttempt,
        extraMeanMs,
        costRatioVsBase,
      },
      decision,
      finding: `Full-lifecycle state-coherence passes out of 10 (11-file ESM repos with ~265-line stateful domain modules, <=7 tool turns) were ${baseArm.passes} (stock-edit-ack, mean ${baseArm.meanTurns} turns), ${remArm.passes} (matched-trigger-unread-methods-reminder, mean ${remArm.meanTurns} turns), and ${sliceArm.passes} (mesi-unread-lifecycle-slice, mean ${sliceArm.meanTurns} turns), with ${deltaUsdTxt} vs baseline.`,
      next:
        decision === 'advance'
          ? 'Integrate the $0-LLM MESI partial-read state-coherence radar into src/adapters/pi/pi-hooks.mjs.'
          : decision === 'retire'
            ? 'Do not enable post-edit MESI state-coherence slicing on this route.'
            : 'Hold MESI state-coherence slicing pending multi-class inheritance evaluation.',
    };
  }

  const finalResult = {
    ...card,
    byModel,
    finding:
      'Evaluated a $0-LLM MESI Partial-Read State-Field Coherence Radar against stock edit_file acknowledgments and a matched-trigger 1-sentence unread-range reminder across 90 multi-turn episodes on 11-file repositories.',
    next: 'Track read_file line intervals per session in src/adapters/pi/pi-hooks.mjs and emit unread peer state-lifecycle method offsets strictly when an edit modifies this.<field> while >=35% of the file remains unread.',
  };

  const comparisons = summarize(plan, finalResult);
  const assessments = assessModels(plan, finalResult, comparisons);
  for (const a of assessments) {
    if (finalResult.byModel[a.model].decision === 'advance') {
      assert.equal(a.status, 'promising', `Expected promising status for ${a.model}, got ${a.status}`);
    }
  }
  return finalResult;
}

if (import.meta.main) {
  const result = analyze(readTrialJson('observations'));
  const saved = readTrialJson('result');
  assert.ok(isDeepStrictEqual(result, saved), 'analyze() output does not match saved result.json');
  for (const [model, row] of Object.entries(result.byModel)) {
    console.log(model, row.decision, row.finding);
  }
}
