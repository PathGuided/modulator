import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { score } from '../../trials/paired.mjs';
import { digest, summarize, sumUsd } from '../../trials/registry.mjs';
import { TASKS, TASK_BY_ID } from './tasks.mjs';

export const ROUTES = {
  'meta/muse-ember-1.1': ['meta/muse-ember-1.1', 'meta', 'Meta'],
  'tencent/hy4.1-flash': ['tencent/hy4.1-flash', 'tencent/fp8', 'Tencent'],
  'deepseek/deepseek-v4.1-flash-1214': ['deepseek/deepseek-v4.1-flash-1214', 'pareto-inference/fp8', 'Pareto Inference'],
  'mistralai/mistral-5-nano': ['mistralai/mistral-5-nano', 'mistral/contributor', 'Mistral'],
};

export function readTrialJson(name, trialId = 'selective-deletion-finish-gate') {
  return JSON.parse(readFileSync(new URL(`./trials/${trialId}/${name}.json`, import.meta.url), 'utf8'));
}

const pass = (r) => r.mark === 'P';
const count = (xs, fn) => xs.filter(fn).length;

function summarizeArm(rows) {
  const passes = count(rows, pass);
  const usd = sumUsd(rows);
  const totalCalls = rows.reduce((s, r) => s + r.turns, 0);
  return {
    passes,
    turn1Passes: count(rows, (r) => r.turn1Mark === 'P'),
    turn1SelfTestOk: count(rows, (r) => r.turn1SelfTestOk),
    earlyAccepts: count(rows, (r) => r.earlyAccept),
    spikeTriggersOnPassingTurn1: count(rows, (r) => r.turn1Mark === 'P' && r.turn1SelfTestOk && !r.earlyAccept),
    falseAlarmTriggersOnPassingTurn1: count(rows, (r) => r.turn1Mark === 'P' && !r.earlyAccept),
    rescuesT1FailToT2Pass: count(rows, (r) => r.turn1Mark !== 'P' && r.mark === 'P'),
    rescuesViaSpikeFeedback: count(rows, (r) => r.turn1Mark !== 'P' && r.turn1SelfTestOk && r.mark === 'P'),
    spoilsT1PassToT2Fail: count(rows, (r) => r.turn1Mark === 'P' && r.mark !== 'P'),
    meanSurvivingSpikesOnSelfOk: (() => {
      const ok = rows.filter((r) => r.turn1SelfTestOk);
      if (!ok.length) return 0;
      return Number((ok.reduce((s, r) => s + r.survivingSpikes, 0) / ok.length).toFixed(2));
    })(),
    cutoffs: count(rows, (r) => r.mark === 'C'),
    invalid: count(rows, (r) => r.mark === 'I'),
    totalCalls,
    usd,
    perPass: passes > 0 ? usd / passes : null,
  };
}

export function analyze(log, trialId = 'selective-deletion-finish-gate') {
  const plan = readTrialJson('plan', trialId);
  assert.equal(log.planHash, digest(plan), 'observations.json planHash mismatch');
  assert.deepEqual(plan.tasks, TASKS.map((t) => t.id));

  const card = score(plan, log);
  const byModel = {};

  for (const [model, pin, provider] of Object.values(ROUTES)) {
    const rows = log.outcomes.filter((r) => r.model === model);
    assert.equal(rows.length, plan.tasks.length * Object.keys(plan.arms).length * plan.repeats);

    for (const r of rows) {
      assert.ok(TASK_BY_ID.has(r.task), `Unknown task ${r.task}`);
      assert.ok(Array.isArray(r.call) && r.call.length === r.turns && (r.turns === 1 || r.turns === 2));
      for (const c of r.call) {
        assert.equal(c.model, model);
        assert.equal(c.pin, pin);
        assert.equal(c.provider, provider);
        assert.ok(c.usd > 0);
        assert.ok(Number.isInteger(c.input) && c.input > 0);
        assert.ok(Number.isInteger(c.output) && c.output >= 0);
      }
      assert.ok(Math.abs(r.usd - sumUsd(r.call)) < 1e-12);
    }

    const armRows = (name) => rows.filter((r) => r.arm === name);
    const plain = summarizeArm(armRows('plain-test-gate'));
    const noisy = summarizeArm(armRows('noisy-micro-spiking'));
    const sel = summarizeArm(armRows('google-selective-deletion-spiking'));

    const plainByTask = new Map(armRows('plain-test-gate').map((r) => [r.task, r]));
    const noisyByTask = new Map(armRows('noisy-micro-spiking').map((r) => [r.task, r]));

    const gainsVsNoisy = count(armRows('google-selective-deletion-spiking'), (r) => pass(r) && !pass(noisyByTask.get(r.task)));
    const lossesVsNoisy = count(armRows('google-selective-deletion-spiking'), (r) => !pass(r) && pass(noisyByTask.get(r.task)));
    const netGainsVsNoisy = gainsVsNoisy - lossesVsNoisy;

    const gainsVsPlain = count(armRows('google-selective-deletion-spiking'), (r) => pass(r) && !pass(plainByTask.get(r.task)));
    const lossesVsPlain = count(armRows('google-selective-deletion-spiking'), (r) => !pass(r) && pass(plainByTask.get(r.task)));
    const netGainsVsPlain = gainsVsPlain - lossesVsPlain;

    const savedVsNoisy = noisy.perPass && sel.perPass ? 1 - sel.perPass / noisy.perPass : null;
    const savedVsPlain = plain.perPass && sel.perPass ? 1 - sel.perPass / plain.perPass : null;

    // Pre-registered decision rule from plan.json:
    // Advance iff sel.cutoffs === 0, sel.passes >= plain.passes, lossesVsNoisy <= 1, lossesVsPlain <= 1,
    // sel.earlyAccepts > noisy.earlyAccepts, and EITHER:
    //   (a) netGainsVsNoisy >= 2 && savedVsNoisy !== null && savedVsNoisy >= 0
    //   (b) sel.passes >= noisy.passes && savedVsNoisy !== null && savedVsNoisy >= 0.20 && sel.earlyAccepts >= 3
    // Retire if netGainsVsNoisy <= -2 || netGainsVsPlain <= -2 || sel.passes < Math.min(plain.passes, noisy.passes);
    // otherwise hold.
    let decision = 'hold';
    if (
      netGainsVsNoisy <= -2 ||
      netGainsVsPlain <= -2 ||
      sel.passes < Math.min(plain.passes, noisy.passes)
    ) {
      decision = 'retire';
    } else if (
      sel.cutoffs === 0 &&
      sel.passes >= plain.passes &&
      lossesVsNoisy <= 1 &&
      lossesVsPlain <= 1 &&
      sel.earlyAccepts > noisy.earlyAccepts &&
      savedVsNoisy !== null &&
      ((netGainsVsNoisy >= 2 && savedVsNoisy >= 0) ||
        (sel.passes >= noisy.passes && savedVsNoisy >= 0.20 && sel.earlyAccepts >= 3))
    ) {
      decision = 'advance';
    }

    const fmtPct = (v) => (v === null ? 'n/a' : `${(v * 100).toFixed(1)}%`);
    byModel[model] = {
      'plain-test-gate': plain,
      'noisy-micro-spiking': noisy,
      'google-selective-deletion-spiking': {
        ...sel,
        gainsVsNoisy,
        lossesVsNoisy,
        netGainsVsNoisy,
        gainsVsPlain,
        lossesVsPlain,
        netGainsVsPlain,
        savedVsNoisy,
        savedVsPlain,
      },
      decision,
      finding: `Passes out of 10: ${plain.passes} (plain-test-gate, ${plain.earlyAccepts} early 1-turn), ${noisy.passes} (noisy-micro-spiking, ${noisy.earlyAccepts} early 1-turn), and ${sel.passes} (google-selective-deletion-spiking, ${sel.earlyAccepts} early 1-turn; +${gainsVsNoisy}/-${lossesVsNoisy} vs noisy, +${gainsVsPlain}/-${lossesVsPlain} vs plain, cost/pass savings ${fmtPct(savedVsNoisy)} vs noisy).`,
      next:
        decision === 'advance'
          ? 'Promote Google ICSE-2018 selective guard/effect-deletion spiking over 12-spike micro-spiking for greenfield build+test finish gates on this route.'
          : decision === 'retire'
            ? 'Retire selective deletion spiking on this route due to accuracy regression against plain-test-gate or noisy-micro-spiking.'
            : 'Hold selective deletion spiking on this route; evaluate AST-level arid-node filtering or shared Turn-1 escrow rollback on multi-file suites.',
    };
  }

  const result = {
    ...card,
    byModel,
    finding:
      'Google ICSE-2018 selective guard/effect-deletion spiking cut surviving mutants 3.2x (3.33 -> 1.05) and raised 1-turn early exits from 4/21 to 7/22 over 12-spike micro-spiking, but 64/65 passing Turn-1 self-tests already had oracle-correct implementations (0/32 spike-feedback F->P rescues; 37/40 plain-test-gate vs 35/40 noisy vs 34/40 selective).',
    next: 'Retire same-session self-test mutation spiking at finish gates (0/54 spike-feedback F->P rescues across assay-spiking and selective-guard-spiking) in favor of post-build grey-box NaiveOracle differential witnessing.',
  };

  summarize(plan, result);
  return result;
}

if (import.meta.main) {
  const trialId = 'selective-deletion-finish-gate';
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
