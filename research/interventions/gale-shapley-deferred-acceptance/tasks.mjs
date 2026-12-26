import { readFileSync } from 'node:fs';
import { evaluateStableMatchingCandidate } from './verifier.mjs';
import { TASKS_A } from './tasks-a.mjs';
import { TASKS_B } from './tasks-b.mjs';

export const ROUTES = {
  'tencent/hy4.1-flash': ['tencent/hy4.1-flash', 'tencent/fp8', 'Tencent'],
  'deepseek/deepseek-v4.1-flash-1214': ['deepseek/deepseek-v4.1-flash-1214', 'pareto-inference/fp8', 'Pareto Inference'],
  'mistralai/mistral-5-nano': ['mistralai/mistral-5-nano', 'mistral/contributor', 'Mistral'],
};

export const TASKS = [...TASKS_A, ...TASKS_B];

export const MATCHING_STABILITY_ADVICE =
  'Ensure the matching respects mutual eligibility, capacity quotas, deterministic tie-breaking, and stability so no proposer and receptor both prefer each other over their current outcome.';

export const DEFERRED_ACCEPTANCE_EVICTION_LOOP_RULE = [
  'Structure two-sided capacity matching using Many-to-One Proposer-Proposing Deferred Acceptance (Gale & Shapley 1962; Roth 1984):',
  '1. **Pre-Filter Mutual Individual Rationality & Total Integer Rank Index:** For each active receptor `r` with `quota > 0`, filter all active proposers `p` that include `r.id` in `p`\'s preference list AND satisfy every hard mutual-eligibility constraint; sort those eligible proposers once by `r`\'s strict total comparator (including deterministic tie-breakers) and store `receptorRank[r.id] = new Map(sortedEligible.map((p, idx) => [p.id, idx]))`. Then build each active proposer\'s deduplicated preference list `cleanPrefs[p.id]` keeping ONLY receptors `r.id` where `receptorRank.get(r.id)?.has(p.id)` (deduplicating repeated receptor IDs in first-seen order).',
  '2. **Tentative Engagement & Worst-Incumbent Displacement Loop:** Never greedily lock assignments or sort `(p, r)` pairs globally, and never have receptors propose when proposer-optimality is required. Initialize `nextCursor[p.id] = 0`, `held[r.id] = []`, and `freeQueue` with all active proposers having `cleanPrefs[p.id].length > 0`. While `freeQueue.length > 0`, pop `pid`, read `rid = cleanPrefs[pid][nextCursor[pid]++]`, and inspect `cur = held[rid]` against `quota[rid]`: if `cur.length < quota[rid]`, push `pid` into `cur`; otherwise find `worstIdx = argmax_{i} receptorRank[rid].get(cur[i])` (the single lowest-priority current incumbent, NOT the most recently added!). If `receptorRank[rid].get(pid) < receptorRank[rid].get(cur[worstIdx])`, evict `q = cur[worstIdx]`, set `cur[worstIdx] = pid`, and if `nextCursor[q] < cleanPrefs[q].length` push `q` back onto `freeQueue`; else if `nextCursor[pid] < cleanPrefs[pid].length` push `pid` back onto `freeQueue`.',
  '3. **Canonical Roster & Output Assembly:** Initialize every proposer (including inactive/unmatched proposers) to `null` in the proposer match map and every receptor (including inactive/`0`-quota receptors) to `[]` in the roster map; sort each `held[r.id]` ascending by `receptorRank[r.id].get(pid)` so every roster is emitted in strict receptor priority order and populate the matched receptor IDs.',
].join('\n');

export function buildGaleShapleyPrompt(task, arm) {
  const lines = [
    `Implement \`${task.fnName}\` in JavaScript satisfying every requirement below.`,
    'Keep internal reasoning concise and emit complete, self-contained standard JavaScript.',
    `Return ONLY a single fenced \`\`\`js ... \`\`\` code block containing \`${task.fnName}\` (no prose before or after).`,
    '',
    '### Specification',
    task.spec,
  ];
  if (arm === 'matching-stability-advice') {
    lines.push('', '### Matching Guidance', MATCHING_STABILITY_ADVICE);
  } else if (arm === 'deferred-acceptance-eviction-loop') {
    lines.push('', '### Deferred-Acceptance Architecture', DEFERRED_ACCEPTANCE_EVICTION_LOOP_RULE);
  } else if (arm !== 'direct') {
    throw new Error(`Unknown arm ${arm}`);
  }
  return lines.join('\n');
}

export function gradeGaleShapleySubmission(task, code) {
  return evaluateStableMatchingCandidate(code, task.fnName, task.verifierSource, 500);
}

export function readTrialJson(name, trialId = 'blocking-pair-free-quota-matching') {
  return JSON.parse(
    readFileSync(new URL(`./trials/${trialId}/${name}.json`, import.meta.url), 'utf8')
  );
}
