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
    outputClosureHazards: count(
      rows,
      (r) => r.failureKind === 'missing_output_closure_or_overlap',
    ),
    chunkSplitHazards: count(rows, (r) => r.failureKind === 'chunk_boundary_split_hazard'),
    scaleBlowupHazards: count(
      rows,
      (r) => r.failureKind === 'scale_timeout_or_quadratic_blowup',
    ),
    otherFunctionalHazards: count(
      rows,
      (r) =>
        r.mark === 'F' &&
        ![
          'missing_output_closure_or_overlap',
          'chunk_boundary_split_hazard',
          'scale_timeout_or_quadratic_blowup',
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

export function analyze(log, trialId = 'dictionary-automaton-and-chunk-streaming') {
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
    const adviceArm = summarizeArm(armRows('multipattern-streaming-advice'));
    const acArm = summarizeArm(armRows('aho-corasick-output-closure'));

    const directByTask = new Map(armRows('direct').map((r) => [r.task, r]));
    const adviceByTask = new Map(
      armRows('multipattern-streaming-advice').map((r) => [r.task, r]),
    );

    const validGainsVsDirect = count(
      armRows('aho-corasick-output-closure'),
      (r) => pass(r) && directByTask.get(r.task).mark === 'F',
    );
    const allGainsVsDirect = count(
      armRows('aho-corasick-output-closure'),
      (r) => pass(r) && !pass(directByTask.get(r.task)),
    );
    const lossesVsDirect = count(
      armRows('aho-corasick-output-closure'),
      (r) => !pass(r) && pass(directByTask.get(r.task)),
    );
    const validNetGainsVsDirect = validGainsVsDirect - lossesVsDirect;

    const validGainsVsAdvice = count(
      armRows('aho-corasick-output-closure'),
      (r) => pass(r) && adviceByTask.get(r.task).mark === 'F',
    );
    const lossesVsAdvice = count(
      armRows('aho-corasick-output-closure'),
      (r) => !pass(r) && pass(adviceByTask.get(r.task)),
    );

    // Keep null when directArm.perPass === null so meetsCriteria strictly matches decisions.mjs!
    const costRatioVsDirect =
      directArm.perPass !== null && acArm.perPass !== null
        ? acArm.perPass / directArm.perPass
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
        : acArm.perPass !== null && directArm.perPass === null
          ? '0 -> >0 passes (undefined control cost/pass)'
          : 'n/a';

    byModel[model] = {
      direct: directArm,
      'multipattern-streaming-advice': adviceArm,
      'aho-corasick-output-closure': {
        ...acArm,
        validGainsVsDirect,
        allGainsVsDirect,
        lossesVsDirect,
        validNetGainsVsDirect,
        validGainsVsAdvice,
        lossesVsAdvice,
        costRatioVsDirect,
      },
      decision,
      finding: `Multi-pattern streaming passes out of 10 (3 gates each: internal substring closure, 1-unit chunk split equivalence, 2,500 patterns over 50,000–55,000 units, including two over-limit tests) were ${directArm.passes} (direct), ${adviceArm.passes} (multipattern-streaming-advice), and ${acArm.passes} (aho-corasick-output-closure), at ${ratioTxt} cost per pass vs direct.`,
      next:
        decision === 'advance'
          ? 'Replicate with the terminating output traversal and in-range scale gates before using this guidance.'
          : decision === 'retire'
            ? 'Do not apply Aho-Corasick output-closure guidance on this route.'
            : 'Hold Aho-Corasick output-closure guidance pending holdout verification or non-zero baseline cost-ratio calibration.',
    };
  }

  const finalResult = {
    ...card,
    byModel,
    finding:
      'Evaluated explicit Aho-Corasick (1975) prefix trie, BFS failure-link, dictionary-suffix output-closure (dictLink), and persistent stream-cursor architecture against direct synthesis and matched multi-pattern streaming reminders across 10 dictionary and chunk-streaming modules.',
    next: 'Scope Aho-Corasick guidance to exact multi-pattern dictionary and chunked stream matching (K >> 1) and suppress on single-pattern search (K = 1) or fuzzy Levenshtein distance matching.',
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
