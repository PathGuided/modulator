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
    degenerateSymbolHazards: count(
      rows,
      (r) => r.failureKind === 'degenerate_empty_or_single_symbol_hazard',
    ),
    kraftOverflowHazards: count(
      rows,
      (r) => r.failureKind === 'kraft_overflow_or_length_limit_violation',
    ),
    nonCanonicalHeaderHazards: count(
      rows,
      (r) => r.failureKind === 'non_canonical_codebook_or_header_mismatch',
    ),
    paddingOrSuboptimalHazards: count(
      rows,
      (r) => r.failureKind === 'padding_overread_or_suboptimal_coding',
    ),
    otherFunctionalHazards: count(
      rows,
      (r) =>
        r.mark === 'F' &&
        ![
          'degenerate_empty_or_single_symbol_hazard',
          'kraft_overflow_or_length_limit_violation',
          'non_canonical_codebook_or_header_mismatch',
          'padding_overread_or_suboptimal_coding',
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

export function analyze(log, trialId = 'length-limited-kraft-canonical-prefix-codes') {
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
    const adviceArm = summarizeArm(armRows('prefix-code-edge-case-advice'));
    const kraftArm = summarizeArm(armRows('schwartz-kallick-kraft-redistribution'));

    const directByTask = new Map(armRows('direct').map((r) => [r.task, r]));
    const adviceByTask = new Map(
      armRows('prefix-code-edge-case-advice').map((r) => [r.task, r]),
    );

    const validGainsVsDirect = count(
      armRows('schwartz-kallick-kraft-redistribution'),
      (r) => pass(r) && directByTask.get(r.task).mark === 'F',
    );
    const allGainsVsDirect = count(
      armRows('schwartz-kallick-kraft-redistribution'),
      (r) => pass(r) && !pass(directByTask.get(r.task)),
    );
    const lossesVsDirect = count(
      armRows('schwartz-kallick-kraft-redistribution'),
      (r) => !pass(r) && pass(directByTask.get(r.task)),
    );
    const validNetGainsVsDirect = validGainsVsDirect - lossesVsDirect;

    const validGainsVsAdvice = count(
      armRows('schwartz-kallick-kraft-redistribution'),
      (r) => pass(r) && adviceByTask.get(r.task).mark === 'F',
    );
    const lossesVsAdvice = count(
      armRows('schwartz-kallick-kraft-redistribution'),
      (r) => !pass(r) && pass(adviceByTask.get(r.task)),
    );

    const costRatioVsDirect =
      directArm.perPass !== null && kraftArm.perPass !== null
        ? kraftArm.perPass / directArm.perPass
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
        : kraftArm.perPass !== null && directArm.perPass === null
          ? '0 -> >0 passes (undefined control cost/pass)'
          : 'n/a';

    byModel[model] = {
      direct: directArm,
      'prefix-code-edge-case-advice': adviceArm,
      'schwartz-kallick-kraft-redistribution': {
        ...kraftArm,
        validGainsVsDirect,
        allGainsVsDirect,
        lossesVsDirect,
        validNetGainsVsDirect,
        validGainsVsAdvice,
        lossesVsAdvice,
        costRatioVsDirect,
      },
      decision,
      finding: `Length-limited canonical prefix passes out of 10 (4 gates each: 0/1-symbol & overflow guards, Fibonacci Kraft redistribution, Schwartz-Kallick wire interoperability, padding & entropy efficiency) were ${directArm.passes} (direct), ${adviceArm.passes} (prefix-code-edge-case-advice), and ${kraftArm.passes} (schwartz-kallick-kraft-redistribution), at ${ratioTxt} cost per pass vs direct.`,
      next:
        decision === 'advance'
          ? 'Inject 4-step Huffman + Scaled-Integer Kraft Debt Redistribution + Schwartz-Kallick Canonical Codebook guidance on length-limited prefix-coding and wire bit-packing tasks.'
          : decision === 'retire'
            ? 'Do not apply length-limited canonical Kraft redistribution guidance on this route.'
            : 'Hold length-limited canonical Kraft redistribution guidance pending holdout verification or non-zero baseline cost-ratio calibration.',
    };
  }

  const finalResult = {
    ...card,
    byModel,
    finding:
      'Evaluated Huffman (1952) + Kraft-McMillan (1949/1956) + Schwartz-Kallick (1964) scaled-integer Kraft debt redistribution and canonical lengths-only wire encoding against direct synthesis and matched prefix-code edge-case advice across 10 length-limited bit-packing codecs.',
    next: 'Scope length-limited canonical prefix guidance to symbol-by-symbol prefix encoders/decoders with bounded table-lookup bit lengths, routing ultra-low-entropy (H << 1 bit/symbol) sources to Arithmetic Coding or ANS.',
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
