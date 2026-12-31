import { score } from '../../trials/paired.mjs';

// A failed request can leave a passing control completely untouched.
export function sessionOutcome(res, cutoff, grade) {
  const spend = res.usage?.spend_usd;
  const costUsd = Number.isFinite(spend) && spend >= 0 ? Number(spend.toFixed(6)) : null;
  if (cutoff || res.error === 'aborted') return { status: 'C', costUsd, error: 'Session cutoff' };
  if (res.error) return { status: 'I', costUsd, error: 'Session failed' };
  if (costUsd === null) return { status: 'I', costUsd, error: 'Missing session cost' };
  const result = grade();
  return { status: result.ok ? 'P' : 'F', costUsd, error: result.ok ? null : result.error };
}

export function scoreEpisodes(plan, episodes) {
  const { date, planHash } = episodes[0] ?? {};
  if (episodes.some(row => row.date !== date || row.planHash !== planHash)) {
    throw new Error('Mixed trial dates or plan hashes');
  }
  const run = score(plan, {
    date, planHash,
    outcomes: episodes.map(row => ({
      ...row, mark: row.status, usd: row.costUsd, elapsedMs: row.durationMs,
    })),
  });
  // Episode charges are recorded to six decimal places.
  for (const row of run.scores) row.usd = Number(row.usd.toFixed(6));
  return run;
}
