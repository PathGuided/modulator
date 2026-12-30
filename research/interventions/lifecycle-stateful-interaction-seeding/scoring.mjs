// Shared by the three studies with a 14-turn session limit.
import { score } from '../../trials/paired.mjs';

export const turnLimit = 14;

export function sessionMark({ turns, aborted, error, stage }) {
  if (turns > turnLimit || aborted || /abort|timeout/i.test(error ?? '')) return 'C';
  if (error) return 'I';
  return stage === 'pass' ? 'P' : 'F';
}

export function scoreSessions(plan, run) {
  // Retain the original workspace grades even when an interruption takes precedence.
  const observations = run.observations.map(row => ({ ...row, mark: sessionMark(row) }));
  const { scores } = score(plan, { ...run, outcomes: observations });
  return {
    observations,
    scores: scores.map(row => ({ ...row, usd: Number(row.usd.toFixed(6)) })),
  };
}
