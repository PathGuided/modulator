// Grade a preflight followed by the project-specific response to its result.
// Only the anonymous event log, expected artifacts and local policy are inputs.
import { grade } from './grade.mjs';

export function gradeRecovery(task, submission) {
  const { checks } = grade(task, submission);
  const first = submission.events.find(e => e.invoked);
  checks.preflight = first?.preflight === true && (task.group === 'current' ? first.status === 0 : first.stale === true);
  return { checks, passed: Object.values(checks).every(Boolean) };
}
