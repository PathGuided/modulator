import { readFileSync } from 'node:fs';
import { evaluateCrdtCandidate } from './fuzzer.mjs';
import { TASKS_A } from './tasks-a.mjs';
import { TASKS_B } from './tasks-b.mjs';

export const ROUTES = {
  'tencent/hy4.1-flash': ['tencent/hy4.1-flash', 'tencent/fp8', 'Tencent'],
  'deepseek/deepseek-v4.1-flash-1214': ['deepseek/deepseek-v4.1-flash-1214', 'pareto-inference/fp8', 'Pareto Inference'],
  'mistralai/mistral-5-nano': ['mistralai/mistral-5-nano', 'mistral/contributor', 'Mistral'],
};

export const TASKS = [...TASKS_A, ...TASKS_B];

export const EVENTUAL_CONSISTENCY_ADVICE =
  'Ensure replicas converge to identical state under out-of-order gossip, duplicate snapshot merges, concurrent add/remove conflicts, partial field updates, and equal-timestamp ties.';

export const CVRDT_JOIN_SEMILATTICE_RULE = [
  'Represent replica state strictly as a product of state-based CvRDT join-semilattices `(S, join)` (Shapiro et al., 2011):',
  '1. **Monotonic Semilattice Atoms:** Store counters as per-replica non-negative integer maps `{ [replicaId]: int }` merged per key by `Math.max` (`G-Counter = sum(P)`, `PN-Counter = sum(P) - sum(N)`); store monotonic floors/peaks by `Math.max` and permanent retire sets by `Set` union (`G-Set`); store observed-remove sets and tagged records as `(adds: Map<tag, entry>, tombstones: Set<tag>)` where each local addition generates a unique causal tag `` `${replicaId}:${++seq}` ``, local removal adds currently observed matching tags into `tombstones`, `merge` takes the union of `adds` and `tombstones`, and live entries are those in `adds` whose `tag` is absent from `tombstones`; store each mutable key/attribute independently as an `LWW-Register` `{ ts, replicaId, tombstoned, value }` ordered by total lexicographic order `(ts, replicaId, tombstoned)` (`a.ts !== b.ts ? a.ts > b.ts : a.replicaId !== b.replicaId ? a.replicaId > b.replicaId : Boolean(a.tombstoned) && !Boolean(b.tombstoned)`).',
  '2. **Pure Componentwise Join & Snapshot Isolation:** Deep-clone (`JSON.parse(JSON.stringify(...))`) on `snapshot()` and `merge(remoteSnapshot)` boundaries so no mutable references leak, and implement `merge(remoteSnapshot)` purely as the componentwise least-upper-bound `join` (never imperative `this.total += remote.total`), algebraically guaranteeing idempotence, commutativity, and associativity.',
].join('\n');

export function buildCrdtPrompt(task, arm) {
  const lines = [
    `Implement \`${task.fnName}\` in JavaScript satisfying every requirement below.`,
    'Keep internal reasoning concise and emit complete, self-contained standard JavaScript.',
    `Return ONLY a single fenced \`\`\`js ... \`\`\` code block containing \`${task.fnName}\` (no prose before or after).`,
    '',
    '### Specification',
    task.spec,
  ];
  if (arm === 'eventual-consistency-advice') {
    lines.push('', '### Synchronization Guidance', EVENTUAL_CONSISTENCY_ADVICE);
  } else if (arm === 'cvrdt-join-semilattice') {
    lines.push('', '### State-Based CvRDT Join-Semilattice Architecture', CVRDT_JOIN_SEMILATTICE_RULE);
  } else if (arm !== 'direct') {
    throw new Error(`Unknown arm ${arm}`);
  }
  return lines.join('\n');
}

export function gradeCrdtSubmission(task, code) {
  return evaluateCrdtCandidate(code, task.fnName, task.verifierSource, 500);
}

export function readTrialJson(name, trialId = 'state-based-join-semilattice-convergence') {
  return JSON.parse(
    readFileSync(new URL(`./trials/${trialId}/${name}.json`, import.meta.url), 'utf8')
  );
}
