import assert from 'node:assert/strict';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { assessModels } from '../../trials/decisions.mjs';
import { checkPlan, digest, summarize, sumUsd } from '../../trials/registry.mjs';

const HERE = fileURLToPath(new URL('.', import.meta.url));

const EXPECTED_PROVIDERS = {
  'deepseek/deepseek-v4.1-flash-1214': 'Pareto Inference',
  'mistralai/mistral-5-nano': 'Mistral',
  'tencent/hy4.1-flash': 'Tencent',
};

const TRIAL_IDS = [
  'multifile-http-route-template-consumer-slice',
  'multifile-unprompted-http-route-consumer-tunnel-vision',
];

for (const trialId of TRIAL_IDS) {
  const trialDir = join(HERE, 'trials', trialId);
  const plan = JSON.parse(readFileSync(join(trialDir, 'plan.json'), 'utf8'));
  checkPlan(plan);
  const planHash = digest(plan);

  const obsPath = join(trialDir, 'observations.json');
  if (!existsSync(obsPath)) {
    console.log(`analyze.mjs [${trialId}]: observations.json not yet generated (planHash=${planHash}).`);
    continue;
  }

  const obsDoc = JSON.parse(readFileSync(obsPath, 'utf8'));
  assert.equal(obsDoc.planHash, planHash, `${trialId} observations.json planHash mismatch`);
  const rows = obsDoc.observations;
  assert.equal(rows.length, plan.models.length * plan.tasks.length * Object.keys(plan.arms).length);

  for (const r of rows) {
    assert.ok(['P', 'F', 'I', 'C'].includes(r.mark), `Invalid mark ${r.mark}`);
    const expectedProv = EXPECTED_PROVIDERS[r.model];
    assert.ok(expectedProv, `Unexpected model ${r.model}`);
    assert.ok(Array.isArray(r.providers) && r.providers.length >= 1, `Missing provider attribution on ${r.model}`);
    for (const p of r.providers) {
      assert.equal(p, expectedProv, `Provider drift on ${r.model}: expected ${expectedProv}, got ${p}`);
    }
  }

  const armNames = Object.keys(plan.arms);
  const scores = [];
  for (const model of plan.models) {
    for (const arm of armNames) {
      const cellRows = plan.tasks.map((taskId) => {
        const found = rows.find((r) => r.model === model && r.arm === arm && r.task === taskId && r.repeat === 1);
        assert.ok(found, `Missing observation for ${model} / ${arm} / ${taskId}`);
        return found;
      });
      scores.push({
        model,
        arm,
        marks: cellRows.map((r) => r.mark).join(''),
        usd: Number(sumUsd(cellRows).toFixed(6)),
        elapsedMs: Math.round(cellRows.reduce((s, r) => s + (r.elapsedMs ?? 0), 0)),
      });
    }
  }

  const provisionalResult = {
    planHash,
    date: obsDoc.date || new Date().toISOString().slice(0, 10),
    scores,
    finding: 'Provisional summary prior to per-model active-control audit.',
    next: 'Audit per-model criteria and active-control non-dominance.',
    byModel: Object.fromEntries(
      plan.models.map((m) => [m, { decision: 'hold', finding: 'pending', next: 'pending' }]),
    ),
  };

  const comparisons = summarize(plan, provisionalResult);
  const assessments = assessModels(plan, provisionalResult, comparisons);

  const byModel = {};
  let advances = 0;
  let retires = 0;

  for (const model of plan.models) {
    const assess = assessments.find((a) => a.model === model);
    const stockScore = scores.find((s) => s.model === model && s.arm === 'stock-edit-hook');
    const proseScore = scores.find((s) => s.model === model && s.arm === 'shipped-openapi-consumer-prose');
    const sliceScore = scores.find((s) => s.model === model && s.arm === 'fielding-route-template-consumer-slice');

    const stockPasses = stockScore.marks.split('P').length - 1;
    const prosePasses = proseScore.marks.split('P').length - 1;
    const slicePasses = sliceScore.marks.split('P').length - 1;

    const proseCpp = prosePasses > 0 ? proseScore.usd / prosePasses : Infinity;
    const sliceCpp = slicePasses > 0 ? sliceScore.usd / slicePasses : Infinity;
    const beatsOrCheaperThanProse =
      slicePasses > prosePasses || (slicePasses === prosePasses && sliceCpp <= proseCpp * 0.95);

    let decision = 'hold';
    if (assess.status === 'promising' && beatsOrCheaperThanProse) {
      decision = 'advance';
      advances++;
    } else if (slicePasses < stockPasses && stockPasses - slicePasses >= 2) {
      decision = 'retire';
      retires++;
    }

    const migratedConsumers = (arm) =>
      rows
        .filter((r) => r.model === model && r.arm === arm)
        .reduce((s, r) => s + (r.editedConsumersCount ?? 0), 0);

    byModel[model] = {
      decision,
      finding: `Stock edit hook passed ${stockPasses}/10 ($${stockScore.usd.toFixed(4)}, ${migratedConsumers('stock-edit-hook')}/20 decoupled consumers migrated), shipped OpenAPI consumer prose passed ${prosePasses}/10 ($${proseScore.usd.toFixed(4)}, ${migratedConsumers('shipped-openapi-consumer-prose')}/20 migrated), and Fielding URI-template consumer slice passed ${slicePasses}/10 ($${sliceScore.usd.toFixed(4)}, ${migratedConsumers('fielding-route-template-consumer-slice')}/20 migrated; gains=${assess.validGains}, losses=${assess.losses}).`,
      next:
        decision === 'advance'
          ? 'Graduate $0-LLM canonical (METHOD, URI-template) HTTP route-to-consumer slice advisory into src/adapters/pi/pi-hooks.mjs and src/adapters/openapi-signals.mjs for this endpoint.'
          : decision === 'retire'
            ? 'Do not attach URI-template consumer slices on this endpoint.'
            : prosePasses >= slicePasses && prosePasses > stockPasses
              ? 'Hold slice dose; lightweight HTTP contract prose trigger suffices or matches accuracy at lower/comparable cost on this endpoint.'
              : 'Keep under observation; positive/ceiling baseline did not clear the >=2 net-gain advancement threshold over active control.',
    };
  }

  const totalStock = scores
    .filter((s) => s.arm === 'stock-edit-hook')
    .reduce((acc, s) => acc + (s.marks.split('P').length - 1), 0);
  const totalProse = scores
    .filter((s) => s.arm === 'shipped-openapi-consumer-prose')
    .reduce((acc, s) => acc + (s.marks.split('P').length - 1), 0);
  const totalSlice = scores
    .filter((s) => s.arm === 'fielding-route-template-consumer-slice')
    .reduce((acc, s) => acc + (s.marks.split('P').length - 1), 0);
  const totalUsd = sumUsd(rows);

  const finalResult = {
    planHash,
    date: obsDoc.date || new Date().toISOString().slice(0, 10),
    scores,
    finding: `In ${trialId} across 30 paired 14-file full-stack HTTP contract migrations per arm (90 episodes, $${totalUsd.toFixed(4)} total, zero ESM import edges between API and SDK/BFF), stock-edit-hook passed ${totalStock}/30, shipped-openapi-consumer-prose passed ${totalProse}/30, and fielding-route-template-consumer-slice passed ${totalSlice}/30 (${advances} advance, ${3 - advances - retires} hold, ${retires} retire).`,
    next:
      advances > 0
        ? 'Integrate canonical (METHOD, /seg/*) URI-template route-to-consumer contract matching into src/adapters/pi/pi-hooks.mjs and src/adapters/openapi-signals.mjs with endpoint-appropriate dose.'
        : retires === plan.models.length
          ? 'Retire URI-template consumer slice injection across the tested low-cost cohort.'
          : trialId === 'multifile-http-route-template-consumer-slice'
            ? 'Isolate realistic unprompted Green-Route-Unit-Test Tunnel Vision in multifile-unprompted-http-route-consumer-tunnel-vision without user-prompt consumer-audit spoilers.'
            : 'Hold slice graduation; evaluate lightweight HTTP contract trigger dose where prose active control matched slice accuracy.',
    byModel,
  };

  summarize(plan, finalResult);
  const resultPath = join(trialDir, 'result.json');
  if (!existsSync(resultPath) || process.argv.includes('--write')) {
    writeFileSync(resultPath, JSON.stringify(finalResult, null, 2) + '\n');
  }

  console.log(
    `analyze.mjs [${trialId}] OK: stock=${totalStock}/30 | prose=${totalProse}/30 | slice=${totalSlice}/30 | spend=$${totalUsd.toFixed(4)} | decisions=${JSON.stringify(Object.fromEntries(Object.entries(byModel).map(([k, v]) => [k, v.decision])))}`,
  );
}
