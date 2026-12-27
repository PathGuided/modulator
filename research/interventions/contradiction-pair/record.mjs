export function contradiction(events) {
  const checks = events.filter(e => e.type === 'tool_result' && e.tool === 'bash' &&
    e.observations?.test_runs?.length);
  const failed = checks.at(-1);
  if (!failed || failed.observations.test_runs.length !== 1 || !failed.is_error) return;
  const [run] = failed.observations.test_runs;
  if (!run.command || run.command !== failed.command || run.command.length > 180 ||
      /[\r\n]/.test(run.command) || !run.revision_sha256 || run.passed !== false) return;
  const prior = checks.slice(0, -1).findLast(e => e.command === run.command);
  if (!prior || prior.observations.test_runs.length !== 1 || prior.is_error) return;
  const [pass] = prior.observations.test_runs;
  if (!pass.passed || pass.command !== run.command || pass.revision_sha256 !== run.revision_sha256) return;
  return {
    id: failed.call_id,
    text: '[harness] ' + JSON.stringify(run.command) + ' passed earlier and failed now. Both runs have the same observed Git revision.',
  };
}
