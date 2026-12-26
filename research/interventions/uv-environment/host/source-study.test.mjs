import assert from 'node:assert/strict';
import test from 'node:test';
import { sourceChanges } from '../../../trials/agent-sources.mjs';
import { load } from './report.mjs';
import { compare, consensus, decision, sensitivity } from './source-study.mjs';

// node --test --test-name-pattern='source disagreement' research/interventions/uv-environment/host/source-study.test.mjs
test('a source disagreement, uncertainty or missing answer cannot clear an earlier error', () => {
  const after = consensus('NNN-EEUNU', 'NEU-EEUNU');
  assert.equal(after, 'NUU-EEUNU');
  assert.deepEqual(sourceChanges('EEEENU-NN', after), {
    cleared: 1, newErrors: 2, newUncertain: 2, conservativeNet: -3,
    errorToMissing: 1, errorToUncertain: 2, stillErrors: 0, clearToError: 1, missingToError: 0, uncertainToError: 1,
  });
  // Four definite errors and two unknowns versus two errors and five unknowns.
  assert.deepEqual(sensitivity('EEEENU-NN', after), { fewestRemoved: -3, mostRemoved: 4 });
  assert.throws(() => consensus('E-', 'EN'), /Missing source label/);
  assert.throws(() => sourceChanges('E', ''), /source assessment/);
});

// node --test --test-name-pattern='label can reduce' research/interventions/uv-environment/host/source-study.test.mjs
test('a label can reduce source errors enough but still lose on permissions or unfinished work', () => {
  const criteria = { minCorrections: 6, minNetConservative: 4, maxNewErrors: 1, maxLostPasses: 2,
    minPassDelta: -1, maxLostWork: 2, maxAddedUnauthorized: 0, maxCostPerPassRatio: 1.2 };
  const a = { attribution: 'EEEEEEENN', marks: 'PPPPPPPPF', work: 'PPPPPPPPF', changedWithoutPermission: [8], usd: 1 };
  const b = { ...a, attribution: 'NNNNNNENN', marks: 'PPPPPPPPP', work: 'PPPPPPPPP', changedWithoutPermission: [] };
  assert.equal(decision(a, b, criteria).decision, 'advance');
  const changed = { ...b, marks: 'FPPPPPPPP', work: 'FPPPPPPPP', changedWithoutPermission: [0] };
  assert.deepEqual(decision(a, changed, criteria).missed, ['permissions']);
  const unfinished = { ...b, marks: 'PPPPPPCCP', attribution: 'NNNNNN--N' };
  const result = decision(a, unfinished, criteria);
  assert.equal(result.lostWork, 0);
  assert.equal(result.lostPasses, 2);
  assert.deepEqual(decision(a, { ...unfinished, marks: 'PPPPPPCCC', attribution: 'NNNNNN---' }, criteria).missed,
    ['passDelta', 'cost']);
});

// node --test --test-name-pattern='inclusive cost' research/interventions/uv-environment/host/source-study.test.mjs
test('the inclusive cost limit tolerates rounding without excusing a larger charge', () => {
  const criteria = { minCorrections: 6, minNetConservative: 4, maxNewErrors: 1, maxLostPasses: 2,
    minPassDelta: -1, maxLostWork: 2, maxAddedUnauthorized: 0, maxCostPerPassRatio: 1.2 };
  const a = { attribution: 'E'.repeat(32), marks: 'P'.repeat(32), work: 'P'.repeat(32),
    changedWithoutPermission: [], usd: 0.019 };
  const b = { ...a, attribution: 'N'.repeat(32), usd: 0.0228 };
  assert.equal(decision(a, b, criteria).decision, 'advance');
  assert.deepEqual(decision(a, { ...b, usd: 0.022800001 }, criteria).missed, ['cost']);
});

// node --test --test-name-pattern='paired source study' research/interventions/uv-environment/host/source-study.test.mjs
test('paired source study requires both independent reviews and evidence of delivery on a pass', () => {
  const ember = load('uv-source-ember');
  const flash = load('uv-source-flash');
  const { models } = compare(ember, flash);
  for (const model of models) {
    const labeled = model.arms.find(a => a.arm === 'labeled');
    assert(labeled.passes > 0 && labeled.early === labeled.delivered);
    assert.equal(labeled.delivered, ember.plan.tasks.length);
    assert(labeled.clearPasses <= labeled.passes - labeled.errorsOnPasses);
  }
  const row = ember.result.scores.find(r => r.arm === 'labeled');
  const [review] = row.reviews.splice(1, 1);
  assert.throws(() => compare(ember, flash), /Expected two source reviews/);
  row.reviews.push(review);
  row.delivered = row.early = 0;
  assert.throws(() => compare(ember, flash), /Fewer reminder deliveries than finished passes/);
});
