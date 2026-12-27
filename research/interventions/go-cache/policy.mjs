// Supported scope: one root package, no wrappers or shell expansion.
// Only remove a single top-level count flag. Never normalize a pattern.
export function key(command) {
  if (typeof command !== 'string') return null;
  const words = command.match(/'[^']*'|[^ ]+/g);
  if (!words || words.join(' ') !== command || words.shift() !== 'go' || words.shift() !== 'test') return null;
  let force = false, pattern = false, pkg = false, mod = false;
  const args = [];
  while (words.length) {
    const arg = words.shift();
    if (!force && (arg === '-count=1' || arg === '-count' && words.shift() === '1')) {
      force = true;
      continue;
    }
    args.push(arg);
    if (arg === '.' && !pkg) pkg = true;
    else if (arg === '-mod=readonly' && !mod) mod = true;
    else if (arg === '-run' && !pattern && /^'[\w|^$()]+'$/.test(words[0])) {
      pattern = true;
      args.push(words.shift());
    } else return null;
  }
  return pkg && pattern ? { args: args.join(' '), force } : null;
}

export function observe(command, output, event, before) {
  const args = key(command);
  const rev = event.observations.git?.diff_sha256;
  const run = event.observations.test_runs?.find(r => r.command === command);
  if (!args || !rev || before?.digest !== rev || !run || event.timed_out || event.cancelled || output.truncated)
    return null;
  const summaries = [...output.text.matchAll(/^(ok|FAIL)[ \t]+(\S+)[ \t]+(\(cached\)|[\d.]+s)$/gm)];
  if (summaries.length !== 1) return null;
  const [, status, pkg, time] = summaries[0];
  const cached = time === '(cached)';
  if (cached && (args.force || status !== 'ok')) return null;
  const pass = status === 'ok';
  if (pass !== run.passed || event.exit_code !== (pass ? 0 : 1)) return null;
  if (!pass && !/^--- FAIL: Test\w+ \(/m.test(output.text)) return null;
  return { identity: pkg + ' ' + args.args, command, rev, pass, cached, force: args.force };
}

export const arms = ['stock', 'blanket', 'recent', 'matched'];
// Evaluate one receipt at a time. An existing refusal earns no extra prompt.
function pending(history, command, assessment) {
  if (assessment.problem) return {};
  const cited = history.findLast(r => r?.command === command);
  const cached = cited?.cached && cited.rev === assessment.revision;
  const fresh = history.filter(r => r && !r.cached && r.identity === cited?.identity);
  const current = fresh.filter(r => r.rev === assessment.revision);
  const contradicted = r => Boolean(cached && r?.force && r.pass === false);
  return {
    stock: false, blanket: Boolean(cached),
    recent: contradicted(fresh.at(-1)),
    matched: contradicted(current.at(-1)),
  };
}

export function decisions() {
  const delivered = new Set();
  return (history, command, assessment) => {
    const flags = pending(history, command, assessment);
    return Object.fromEntries(arms.map(arm => {
      const ask = Boolean(flags[arm] && !delivered.has(arm));
      if (ask) delivered.add(arm);
      return [arm, ask];
    }));
  };
}

export function correct(asked, failed) {
  return asked === Number(failed);
}
