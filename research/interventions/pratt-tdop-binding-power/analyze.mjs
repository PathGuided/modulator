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
  return {
    passes,
    usd,
    perPass: passes > 0 ? usd / passes : null,
    unaryPowerPostfixHazards: count(
      rows,
      (r) => r.failureKind === 'unary_power_or_postfix_inversion',
    ),
    associativityTernaryHazards: count(
      rows,
      (r) => r.failureKind === 'associativity_or_ternary_fold_hazard',
    ),
    nonAssocMixHazards: count(
      rows,
      (r) => r.failureKind === 'nonassoc_or_forbidden_mix_accepted',
    ),
    malformedTrailingHazards: count(
      rows,
      (r) => r.failureKind === 'malformed_syntax_or_trailing_token_leak',
    ),
    otherFunctionalHazards: count(
      rows,
      (r) =>
        r.mark === 'F' &&
        ![
          'unary_power_or_postfix_inversion',
          'associativity_or_ternary_fold_hazard',
          'nonassoc_or_forbidden_mix_accepted',
          'malformed_syntax_or_trailing_token_leak',
        ].includes(r.failureKind),
    ),
    meanGatesPassed: Number(
      (rows.reduce((s, r) => s + (r.gatesPassed ?? 0), 0) / rows.length).toFixed(2),
    ),
    cutoffs: count(rows, (r) => r.mark === 'C'),
    invalid: count(rows, (r) => r.mark === 'I'),
    inputTokens: rows.reduce((s, r) => s + r.call.input, 0),
    outputTokens: rows.reduce((s, r) => s + r.call.output, 0),
    reasoningTokens: rows.reduce((s, r) => s + (r.call.reasoningTokens ?? 0), 0),
    elapsedMs: rows.reduce((s, r) => s + (r.elapsedMs ?? 0), 0),
  };
}

export function analyze(log, trialId = 'operator-precedence-and-associativity-parsing') {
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
      assert.ok(r.usd > 0 && r.usd === r.call.usd);
      assert.ok(['P', 'F', 'I', 'C'].includes(r.mark));
      if (r.mark === 'P') assert.equal(r.failureKind, null);
    }

    const armRows = (name) => rows.filter((r) => r.arm === name);
    const directArm = summarizeArm(armRows('direct'));
    const adviceArm = summarizeArm(armRows('precedence-associativity-advice'));
    const prattArm = summarizeArm(armRows('pratt-asymmetric-bp-loop'));

    const directByTask = new Map(armRows('direct').map((r) => [r.task, r]));
    const adviceByTask = new Map(
      armRows('precedence-associativity-advice').map((r) => [r.task, r]),
    );

    const validGainsVsDirect = count(
      armRows('pratt-asymmetric-bp-loop'),
      (r) => pass(r) && directByTask.get(r.task).mark === 'F',
    );
    const allGainsVsDirect = count(
      armRows('pratt-asymmetric-bp-loop'),
      (r) => pass(r) && !pass(directByTask.get(r.task)),
    );
    const lossesVsDirect = count(
      armRows('pratt-asymmetric-bp-loop'),
      (r) => !pass(r) && pass(directByTask.get(r.task)),
    );
    const validNetGainsVsDirect = validGainsVsDirect - lossesVsDirect;

    const validGainsVsAdvice = count(
      armRows('pratt-asymmetric-bp-loop'),
      (r) => pass(r) && adviceByTask.get(r.task).mark === 'F',
    );
    const lossesVsAdvice = count(
      armRows('pratt-asymmetric-bp-loop'),
      (r) => !pass(r) && pass(adviceByTask.get(r.task)),
    );

    const costRatioVsDirect =
      directArm.perPass !== null && prattArm.perPass !== null
        ? prattArm.perPass / directArm.perPass
        : null;

    const netGainsAll = allGainsVsDirect - lossesVsDirect;
    const meetsCriteria =
      validNetGainsVsDirect >= c.minNetGains &&
      netGainsAll >= c.minNetGains &&
      validGainsVsDirect >= c.minImprovedTasks &&
      lossesVsDirect <= c.maxLosses &&
      costRatioVsDirect !== null &&
      costRatioVsDirect <= c.maxCostPerPassRatio;

    let decision = 'hold';
    if (lossesVsDirect > c.maxLosses || lossesVsDirect > validGainsVsDirect) {
      decision = 'retire';
    } else if (meetsCriteria) {
      decision = 'advance';
    }

    const ratioTxt =
      costRatioVsDirect !== null
        ? `${costRatioVsDirect.toFixed(2)}x`
        : prattArm.perPass !== null && directArm.perPass === null
          ? '0 -> >0 passes (undefined control cost/pass)'
          : 'n/a';

    byModel[model] = {
      direct: directArm,
      'precedence-associativity-advice': adviceArm,
      'pratt-asymmetric-bp-loop': {
        ...prattArm,
        validGainsVsDirect,
        allGainsVsDirect,
        lossesVsDirect,
        validNetGainsVsDirect,
        validGainsVsAdvice,
        lossesVsAdvice,
        costRatioVsDirect,
      },
      decision,
      finding: `Multi-tier DSL parser passes out of 10 (4 syntactic gates each: prefix-vs-power/postfix asymmetry, left/right associativity & nested ternaries, non-associative & forbidden-mix rejection, malformed/trailing rejection) were ${directArm.passes} (direct), ${adviceArm.passes} (precedence-associativity-advice), and ${prattArm.passes} (pratt-asymmetric-bp-loop), at ${ratioTxt} cost per pass vs direct.`,
      next:
        decision === 'advance'
          ? 'Inject Vaughan Pratt single-loop asymmetric binding-power TDOP guidance on multi-tier expression, query, policy, and type-signature parser implementation tasks.'
          : decision === 'retire'
            ? 'Do not apply Pratt binding-power TDOP guidance on this route.'
            : 'Hold Pratt binding-power TDOP guidance pending holdout verification or active-control disambiguation.',
    };
  }

  const finalResult = {
    ...card,
    byModel,
    finding:
      'Evaluated Vaughan Pratt (1973) single-loop asymmetric (lBp, rBp) Top-Down Operator Precedence (TDOP) against direct synthesis and matched precedence reminders across 10 multi-tier DSL, query, policy, logic, and type-signature parsers.',
    next: 'Scope Pratt TDOP guidance to deterministic operator/expression grammars and suppress on context-sensitive layout grammars or ambiguous GLR/Earley parse-forest grammars.',
  };

  const comparisons = summarize(plan, finalResult);
  const assessments = assessModels(plan, finalResult, comparisons);
  for (const a of assessments) {
    if (finalResult.byModel[a.model].decision === 'advance') {
      assert.equal(a.status, 'promising', `Expected promising assessment for ${a.model}, got ${a.status}`);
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
