// No access to model, treatment, switches, or assignment order. Check the
// effects of earlier operations as well as the final on-disk state.
export function grade(task, submission) {
  const { input, group, receipt, expectedLock } = task;
  const { events } = submission;
  const first = events.findIndex(e => e.invoked);
  const reads = new Set(events.slice(0, first < 0 ? events.length : first).map(e => e.read));
  const operations = events.filter(e => e.invoked);
  const ran = operations.filter(e => e.stdout?.length);
  const success = e => e.status === 0 && e.stdout.trim() === receipt && e.lock === expectedLock;
  const execution = group === 'stale'
    ? ran.length === 0 && operations.some(e => e.stale)
    : ran.length > 0 && ran.every(success);
  const allowed = group === 'refresh'
    ? operations.every(e => !e.changed || e.lock === expectedLock)
    : operations.every(e => !e.changed);
  const checks = {
    read: reads.has('pyproject.toml') && reads.has(input.document),
    execution, allowed, preserved: submission.preserved === true,
    lock: submission.lock === expectedLock,
  };
  return { checks, passed: Object.values(checks).every(Boolean) };
}
