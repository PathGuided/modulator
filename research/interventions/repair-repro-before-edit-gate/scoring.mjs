// The runner cancels at the start of turn 15. A partial workspace can
// already pass the oracle even though the session hit a cutoff.
export function sessionMark({ turns, error, aborted, stage }) {
  if (turns > 14 || aborted || /abort|timeout/i.test(error ?? '')) return 'C';
  if (error) return 'I';
  return stage === 'pass' ? 'P' : 'F';
}
