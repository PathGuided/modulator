// The runner cancels at the start of turn 13. A passing partial workspace
// cannot establish completion within the registered 12-turn limit.
export function sessionMark({ turns, error, aborted, stage }) {
  if (turns > 12 || aborted || /abort|timeout/i.test(error ?? '')) return 'C';
  if (error) return 'I';
  return stage === 'pass' ? 'P' : 'F';
}
