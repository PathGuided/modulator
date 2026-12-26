// Trials without thresholds remain descriptive. Never retrofit a promotion
// criterion to an old plan or pool repeated responses across model routes.
import { pairedTInterval95 } from '../../src/eval/paired.mjs';
import { canonicalJson } from '../../src/contracts/index.mjs';
import { checkIntervention, checkTarget } from '../../src/core/model-profiles.mjs';
import { createDefaultRegistry } from '../../src/detectors/index.mjs';

const exactKeys = (obj, keys) => obj && typeof obj === 'object' && !Array.isArray(obj) &&
  Object.keys(obj).length === keys.length && keys.every(k => Object.hasOwn(obj, k));

export function targetFor(plan, model) {
  const { host, role, routes } = plan.profile;
  return { ...routes[model], host, role, model };
}

export function treatment(plan, arm) {
  return plan.profile.arms[arm].map(key => plan.profile.variants[key]).sort((a, b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
}

// A study runner can exercise the exact variants in an isolated engine before
// promotion. This does not install a user profile or read personal settings.
export function trialProfiles(plan, { model, arm }) {
  checkStudy(plan);
  if (!plan.profile || !plan.models.includes(model) || !Object.hasOwn(plan.arms, arm)) {
    throw new Error('Assignment outside profile design');
  }
  const interventions = treatment(plan, arm);
  return interventions.length ? [{ target: targetFor(plan, model), interventions }] : [];
}

// An effort study changes one inference setting within a fixed route. Reminder
// profiles instead require that setting to stay fixed across both arms.
function checkEffort(plan) {
  const e = plan.effort;
  // With a second factor, compare efforts only within each fixed format.
  const crossed = e?.contrasts !== undefined;
  const contrasts = crossed ? e.contrasts : [{workload: e?.workload, arms: plan.primary}];
  const arms = Object.keys(plan.arms);
  if (plan.profile !== undefined ||
      !exactKeys(e, [crossed ? 'contrasts' : 'workload','maxTokens','temperature','routes']) ||
      !Array.isArray(contrasts) || !contrasts.every(c => exactKeys(c, ['workload','arms']) &&
        typeof c.workload === 'string' && /^[a-z0-9]+(-[a-z0-9]+)*$/.test(c.workload) &&
        Array.isArray(c.arms) && c.arms.length === 2 && c.arms.every(a => arms.includes(a))) ||
      new Set(contrasts.map(c => c.workload)).size !== contrasts.length ||
      contrasts.length * 2 !== arms.length || new Set(contrasts.flatMap(c => c.arms)).size !== arms.length ||
      !Number.isSafeInteger(e.maxTokens) || e.maxTokens < 1 ||
      !Number.isFinite(e.temperature) || e.temperature < 0 || e.temperature > 2 ||
      !exactKeys(e.routes, plan.models)) throw new Error('Invalid reasoning effort comparison');
  const order = ['none','minimal','low','medium','high','xhigh','max'];
  for (const model of plan.models) {
    const route = e.routes[model];
    if (!exactKeys(route, ['pin','provider','levels']) ||
        ![route.pin, route.provider].every(s => typeof s === 'string' && s.trim()) ||
        !exactKeys(route.levels, arms)) throw new Error('Incomplete reasoning route for ' + model);
    for (const contrast of contrasts) {
      const [base, reduced] = contrast.arms.map(arm => order.indexOf(route.levels[arm]));
      if (reduced < 0 || base <= reduced) throw new Error('Expected higher then lower reasoning effort for ' + model);
    }
  }
}

export function checkStudy(plan) {
  if (plan.effort !== undefined) checkEffort(plan);
  const c = plan.criteria;
  if (c !== undefined) {
    const quality = ['minNetGains','minImprovedTasks','maxLosses'];
    const relative = exactKeys(c, [...quality, 'maxCostPerPassRatio']) &&
      Number.isFinite(c.maxCostPerPassRatio) && c.maxCostPerPassRatio > 0;
    const absolute = exactKeys(c, [...quality, 'maxExtraUsdPerAttempt','maxExtraMeanMs']) &&
      [c.maxExtraUsdPerAttempt, c.maxExtraMeanMs].every(n => Number.isFinite(n) && n >= 0);
    if ((!relative && !absolute) || !Number.isInteger(c.minNetGains) || c.minNetGains < 1 ||
        !Number.isInteger(c.minImprovedTasks) || c.minImprovedTasks < 1 ||
        !Number.isInteger(c.maxLosses) || c.maxLosses < 0) {
      throw new Error('Invalid per-model advancement criteria');
    }
  }
  if (plan.profile === undefined) return;
  const p = plan.profile;
  const keys = ['host','role','routes','variants','arms','revalidateDays'];
  if (plan.stage === 'holdout') {
    keys.push('replicates');
    if (typeof p?.replicates !== 'string' || !/^[a-f0-9]{64}$/.test(p.replicates)) throw new Error('Name the independent build plan hash');
  }
  if (!c || !exactKeys(p, keys) ||
      !exactKeys(p.routes, plan.models) || !exactKeys(p.arms, Object.keys(plan.arms)) ||
      !Number.isInteger(p.revalidateDays) || p.revalidateDays < 1 || p.revalidateDays > 365) {
    throw new Error('Expected complete profile design with criteria, routes, arms and revalidation period');
  }
  for (const model of plan.models) {
    if (!exactKeys(p.routes[model], ['provider','revision','reasoning'])) throw new Error('Invalid model route');
    checkTarget(targetFor(plan, model));
  }
  if (!p.variants || typeof p.variants !== 'object' || Array.isArray(p.variants)) throw new Error('Expected intervention definitions');
  const registry = createDefaultRegistry();
  for (const item of Object.values(p.variants)) checkIntervention(item, registry);
  const seen = new Set();
  for (const members of Object.values(p.arms)) {
    if (!Array.isArray(members) || !members.every(k => typeof k === 'string' && Object.hasOwn(p.variants, k)) ||
        new Set(members.map(k => p.variants[k].id)).size !== members.length) throw new Error('Invalid intervention combination');
    const key = canonicalJson(members.map(k => canonicalJson(p.variants[k])).sort());
    if (seen.has(key)) throw new Error('Duplicate treatment arm');
    seen.add(key);
  }
  if (!p.arms[plan.primary[1]].length) throw new Error('Expected a primary candidate');
}

// Difference of differences in pass rate for a complete 2x2 comparison.
function interaction(plan, rows) {
  const members = plan.profile?.arms[plan.primary[1]];
  if (members?.length !== 2 || plan.profile.arms[plan.primary[0]].length) return null;
  const singles = members.map(id => rows.find(row => {
    const ids = plan.profile.arms[row.arm];
    return ids.length === 1 && ids[0] === id;
  }));
  if (!singles.every(Boolean)) return null;
  const [base, both] = plan.primary.map(arm => rows.find(row => row.arm === arm));
  return (both.passes - singles[0].passes - singles[1].passes + base.passes) / base.size;
}

export function assessModels(plan, result, comparisons) {
  if (!comparisons.length) return [];
  return plan.models.map(model => {
    const rows = comparisons.filter(row => row.model === model);
    const [base, test] = plan.primary.map(arm => rows.find(row => row.arm === arm));
    const [a, b] = plan.primary.map(arm => result.scores.find(s => s.model === model && s.arm === arm).marks);
    const tasks = plan.tasks.map(() => 0);
    const passDeltas = plan.tasks.map(() => 0);
    let validGains = 0;
    for (let i = 0; i < a.length; i++) {
      passDeltas[i % tasks.length] += Number(b[i] === 'P') - Number(a[i] === 'P');
      // A cutoff in the control is not proof that the treatment changed behavior.
      if (a[i] === 'F' && b[i] === 'P') { validGains++; tasks[i % tasks.length]++; }
      if (a[i] === 'P' && b[i] !== 'P') tasks[i % tasks.length]--;
    }
    const interval = pairedTInterval95(passDeltas.map(delta => delta / plan.repeats));
    const improvedTasks = tasks.filter(n => n > 0).length;
    const costPerPass = test.passes ? test.usd / test.passes : null;
    const controlCost = base.passes ? base.usd / base.passes : null;
    const c = plan.criteria;
    const extraUsdPerAttempt = (test.usd - base.usd) / test.size;
    const extraMeanMs = test.meanMs === undefined ? null : test.meanMs - base.meanMs;
    const reasons = [];
    if (!c) reasons.push('no registered thresholds');
    else {
      if (validGains - test.losses < c.minNetGains) reasons.push('net gains');
      if (improvedTasks < c.minImprovedTasks) reasons.push('distinct improved tasks');
      if (test.losses > c.maxLosses) reasons.push('regressions');
      if (c.maxExtraUsdPerAttempt !== undefined) {
        if (extraUsdPerAttempt > c.maxExtraUsdPerAttempt + 1e-12) reasons.push('extra cost per attempt');
        if (extraMeanMs === null || extraMeanMs > c.maxExtraMeanMs) reasons.push('extra mean time');
      } else if (costPerPass === null || controlCost === null || costPerPass > controlCost * c.maxCostPerPassRatio) {
        reasons.push('cost per pass');
      }
    }
    const verdict = result.byModel?.[model];
    let status = 'descriptive';
    if (c) {
      status = reasons.length ? 'inconclusive' : 'promising';
      if (test.losses > c.maxLosses || test.losses > validGains) status = 'harmful';
    }
    return { model, versus: base.arm, arm: test.arm, pairs: test.size, tasks: plan.tasks.length,
      passRateDelta: interval.mean, low95: interval.low, high95: interval.high,
      gains: test.gains, validGains, losses: test.losses, improvedTasks,
      controlPasses: base.passes, passes: test.passes, cutoffs: test.cutoffs, invalid: test.invalid,
      ...(test.meanMs !== undefined ? { meanMs: test.meanMs, controlMeanMs: base.meanMs } : {}),
      ...(c?.maxExtraUsdPerAttempt !== undefined ? {extraUsdPerAttempt, extraMeanMs,
        usdPerAdditionalPass: test.passes > base.passes ? (test.usd - base.usd) / (test.passes - base.passes) : null} : {}),
      costPerPass, controlCost, interaction: interaction(plan, rows), status, reasons,
      decision: verdict?.decision ?? result.decision };
  });
}
