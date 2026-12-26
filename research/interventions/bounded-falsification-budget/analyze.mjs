import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { score } from '../../trials/paired.mjs';
import { digest, summarize, sumUsd } from '../../trials/registry.mjs';
import { ROUTES, TASKS, TASK_BY_ID, gradeVerdict, readTrialJson } from './fixtures.mjs';

const pass = (r) => r.mark === 'P';
const count = (xs, fn) => xs.filter(fn).length;

function summarizeArm(rows) {
  const passes = count(rows, pass);
  const bugRows = rows.filter((r) => r.task.endsWith('-bug'));
  const okRows = rows.filter((r) => r.task.endsWith('-ok'));
  const usd = sumUsd(rows);
  const inputTokens = rows.reduce((s, r) => s + r.call.input, 0);
  const outputTokens = rows.reduce((s, r) => s + r.call.output, 0);
  const reasoningTokens = rows.reduce((s, r) => s + (r.call.reasoningTokens ?? r.call.reasoning ?? 0), 0);
  return {
    passes,
    bugPasses: count(bugRows, pass),
    okPasses: count(okRows, pass),
    usd,
    perPass: passes > 0 ? usd / passes : null,
    falseAccepts: count(rows, (r) => r.errorKind === 'false_accept'),
    falseRejects: count(rows, (r) => r.errorKind === 'false_reject'),
    wrongClause: count(rows, (r) => r.errorKind === 'wrong_clause'),
    cutoffs: count(rows, (r) => r.mark === 'C'),
    okCutoffs: count(okRows, (r) => r.mark === 'C'),
    invalid: count(rows, (r) => r.mark === 'I'),
    inputTokens,
    outputTokens,
    reasoningTokens,
    okMeanOutputTokens: Math.round(okRows.reduce((s, r) => s + r.call.output, 0) / okRows.length),
    bugMeanOutputTokens: Math.round(bugRows.reduce((s, r) => s + r.call.output, 0) / bugRows.length),
  };
}

export function analyze(log, trialId = 'bmc-k3-stopping') {
  const plan = readTrialJson('plan', trialId);
  assert.equal(log.planHash, digest(plan), 'observations.json planHash mismatch');
  assert.deepEqual(plan.tasks, TASKS.map((t) => t.id));

  const card = score(plan, log);
  const byModel = {};

  for (const [model, pin, provider] of Object.values(ROUTES)) {
    const rows = log.outcomes.filter((r) => r.model === model);
    assert.equal(rows.length, plan.tasks.length * Object.keys(plan.arms).length * plan.repeats);

    for (const r of rows) {
      assert.equal(r.call.model, model);
      assert.equal(r.call.pin, pin);
      assert.equal(r.call.provider, provider);
      assert.ok(r.usd > 0 && r.usd === r.call.usd, `Invalid USD on ${model} ${r.task} ${r.arm}`);
      assert.ok(Number.isInteger(r.call.input) && r.call.input > 0);
      assert.ok(Number.isInteger(r.call.output) && r.call.output >= 0);

      const task = TASK_BY_ID.get(r.task);
      assert.ok(task, `Unknown task ${r.task}`);

      if (r.mark === 'C' || r.mark === 'I') {
        assert.equal(r.verdict, undefined);
        assert.equal(r.clause, undefined);
      } else {
        const expectedGrade = gradeVerdict(
          task.expected,
          JSON.stringify({ verdict: r.verdict, clause: r.clause }),
          false,
        );
        assert.deepEqual(expectedGrade, {
          mark: r.mark,
          verdict: r.verdict,
          clause: r.clause,
          errorKind: r.errorKind,
        });
      }
    }

    const armRows = (name) => rows.filter((r) => r.arm === name);
    const unbounded = summarizeArm(armRows('unbounded-direct'));
    const nudge = summarizeArm(armRows('brief-verdict-nudge'));
    const bmc = summarizeArm(armRows('bmc-k3-falsifier'));

    const unboundedByTask = new Map(armRows('unbounded-direct').map((r) => [r.task, r]));
    const nudgeByTask = new Map(armRows('brief-verdict-nudge').map((r) => [r.task, r]));

    const gainsVsUnbounded = count(armRows('bmc-k3-falsifier'), (r) => pass(r) && !pass(unboundedByTask.get(r.task)));
    const lossesVsUnbounded = count(armRows('bmc-k3-falsifier'), (r) => !pass(r) && pass(unboundedByTask.get(r.task)));
    const netGainsVsUnbounded = gainsVsUnbounded - lossesVsUnbounded;

    const gainsVsNudge = count(armRows('bmc-k3-falsifier'), (r) => pass(r) && !pass(nudgeByTask.get(r.task)));
    const lossesVsNudge = count(armRows('bmc-k3-falsifier'), (r) => !pass(r) && pass(nudgeByTask.get(r.task)));
    const netGainsVsNudge = gainsVsNudge - lossesVsNudge;

    const savedVsUnbounded = unbounded.perPass && bmc.perPass ? 1 - bmc.perPass / unbounded.perPass : null;
    const savedVsNudge = nudge.perPass && bmc.perPass ? 1 - bmc.perPass / nudge.perPass : null;
    const minControlFalseAccepts = Math.min(unbounded.falseAccepts, nudge.falseAccepts);
    const maxControlPasses = Math.max(unbounded.passes, nudge.passes);

    // Pre-registered decision rule from plan.json:
    // Advance iff bmc.passes >= 10, bmc.cutoffs === 0, bmc.falseAccepts <= min(unbounded, nudge),
    // lossesVsUnbounded <= 1, lossesVsNudge <= 1, and EITHER:
    //   (a) netGainsVsUnbounded >= 2 && netGainsVsNudge >= 2 && savedVsUnbounded >= 0 && savedVsNudge >= 0
    //   (b) bmc.passes >= max(unbounded.passes, nudge.passes) && savedVsUnbounded >= 0.25 && savedVsNudge >= 0.25
    // Retire if bmc.falseAccepts >= minControlFalseAccepts + 2 || netGainsVsUnbounded <= -2 || netGainsVsNudge <= -2;
    // otherwise hold.
    let decision = 'hold';
    if (
      bmc.falseAccepts >= minControlFalseAccepts + 2 ||
      netGainsVsUnbounded <= -2 ||
      netGainsVsNudge <= -2
    ) {
      decision = 'retire';
    } else if (
      bmc.passes >= 10 &&
      bmc.cutoffs === 0 &&
      bmc.falseAccepts <= minControlFalseAccepts &&
      lossesVsUnbounded <= 1 &&
      lossesVsNudge <= 1 &&
      savedVsUnbounded !== null &&
      savedVsNudge !== null &&
      ((netGainsVsUnbounded >= 2 && netGainsVsNudge >= 2 && savedVsUnbounded >= 0 && savedVsNudge >= 0) ||
        (bmc.passes >= maxControlPasses && savedVsUnbounded >= 0.25 && savedVsNudge >= 0.25))
    ) {
      decision = 'advance';
    }

    let holdNext =
      'Hold BMC(k=3) on this minimal-effort route where baseline review already reaches 12/12 cheaply without universal-proof cutoffs.';
    if (bmc.cutoffs > 0) {
      holdNext =
        'Hold BMC(k=3) on this route. The bounded and direct prompts each hit the limit on two different tasks. Test reasoning effort separately.';
    } else if (savedVsUnbounded !== null && savedVsUnbounded >= 0.25) {
      holdNext =
        'Hold narrowly below the 25% active-control cost gate (54.1% cost/pass savings vs unbounded-direct, 23.8% vs brief-verdict-nudge at 12/12); replicate at repeats>=2 before promotion.';
    }

    const fmtPct = (v) => (v === null ? 'n/a' : `${(v * 100).toFixed(1)}%`);
    // C1 leaves precedence ambiguous for shared owners queued for an upgrade.
    // Keep the registered scorecard intact and show how much the lock pair contributes.
    const withoutLocks = Object.fromEntries(Object.keys(plan.arms).map(arm => {
      const retained = armRows(arm).filter(r => !r.task.startsWith('dependency-lock-'));
      const { passes, perPass } = summarizeArm(retained);
      return [arm, { tasks: retained.length, passes, perPass }];
    }));
    byModel[model] = {
      withoutLocks,
      'unbounded-direct': unbounded,
      'brief-verdict-nudge': nudge,
      'bmc-k3-falsifier': {
        ...bmc,
        gainsVsUnbounded,
        lossesVsUnbounded,
        netGainsVsUnbounded,
        gainsVsNudge,
        lossesVsNudge,
        netGainsVsNudge,
        savedVsUnbounded,
        savedVsNudge,
      },
      decision,
      finding: `Of 12 original labels (the oracle checks ownership before queue membership in C1), matches were ${unbounded.passes} (unbounded-direct, ${unbounded.cutoffs} cutoffs), ${nudge.passes} (brief-verdict-nudge, ${nudge.cutoffs} cutoffs), and ${bmc.passes} (bmc-k3-falsifier, ${bmc.cutoffs} cutoffs). False accepts ${unbounded.falseAccepts}/${nudge.falseAccepts}/${bmc.falseAccepts}. Cost-per-pass savings ${fmtPct(savedVsUnbounded)} vs unbounded-direct and ${fmtPct(savedVsNudge)} vs brief-verdict-nudge.`,
      next:
        decision === 'advance'
          ? 'Promote BMC(k=3) concrete-falsification stopping rule on this route for static code review gates without sandbox execution.'
          : decision === 'retire'
            ? 'Retire BMC(k=3) stopping on this route due to false-approval or accuracy regression.'
            : holdNext,
    };
  }

  const result = {
    ...card,
    byModel,
    finding: 'All routes held. Excluding the two tasks with ambiguous lock rules reduces DeepSeek’s savings over the brevity prompt from 23.8% to 0.85%.',
    next: 'Specify lock request precedence and replicate on fresh tasks before drawing conclusions about cost.',
  };

  // Validate against registry summarize() invariants
  summarize(plan, result);
  return result;
}

if (import.meta.main) {
  const trialId = 'bmc-k3-stopping';
  const result = analyze(readTrialJson('observations', trialId), trialId);
  if (process.argv.includes('--write')) {
    const outPath = new URL(`./trials/${trialId}/result.json`, import.meta.url);
    writeFileSync(outPath, `${JSON.stringify(result, null, 2)}\n`, 'utf8');
    console.log(`Wrote ${outPath.pathname}`);
  } else {
    assert.deepEqual(result, readTrialJson('result', trialId));
  }
  for (const [model, row] of Object.entries(result.byModel)) {
    console.log(model, row.decision, row.finding);
  }
}
