import { detectModifiedExportSymbols, scanUntouchedCallSites } from '../caller-impact-radar-transform/caller-radar.mjs';

// Restricted to simple named ESM declarations and calls in the small fixture.
// Include files with unrelated edits. A touched file can still have an old call.
function residuals(path, symbol, head, files) {
  const signature = text => text.split('\n').find(line => line.startsWith('export function ' + symbol + '('));
  if (!/\(\s*\w+\s*,\s*\w+\s*\)/.test(signature(head[path]) ?? '') ||
      !/\(\s*\{[^}]*\}\s*\)/.test(signature(files[path]) ?? '')) return [];
  const matches = scanUntouchedCallSites(path, symbol, files, new Set());
  return matches.filter(line => /\b\w+\(\s*\w+\s*,\s*\w+\s*\)/.test(line))
    .map(line => line.match(/^\s*- (.+?):(\d+): /)[1]);
}

export function decide({ head, trace }, arm) {
  const scans = { extraSnapshots: 0, sourceChecks: 0, callerScans: 0 };
  const silent = { turn: null, sites: [], scans };
  if (arm === 'stock') return silent;
  const wait = arm.startsWith('green');
  for (const { event, files } of trace) {
    if (event.is_error || event.cancelled || event.timed_out) continue;
    const { git, test_runs: runs } = event.observations;
    if (wait && !(runs?.length && runs.every(r => r.passed === true) && git?.diff_sha256)) continue;
    // Give the early controls a Git-equivalent snapshot even when Pi omits it.
    if (!git) scans.extraSnapshots++;
    const changed = git?.changed_files ?? Object.keys(head).filter(path => head[path] !== files[path]);
    for (const path of changed) {
      if (!head[path] || !files[path]) continue;
      scans.sourceChecks++;
      for (const symbol of detectModifiedExportSymbols(head[path], files[path])) {
        if (arm.endsWith('Header')) return { turn: event.turn, sites: [], scans };
        scans.callerScans++;
        const sites = residuals(path, symbol, head, files);
        if (sites.length) return { turn: event.turn, sites, scans };
      }
    }
  }
  return silent;
}
