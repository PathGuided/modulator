// Only candidate code and the written contract go into the prompt.
// Each oracle describes the intended behavior independently of either revision.
const tasks = new Map(Object.entries({
  planner: {
    flags: 'missing dryRun stale force locked',
    contract: 'A missing target always returns "missing". A locked target blocks writes even with force. Dry runs bypass this lock. Stale targets require force even for dry runs. Return "blocked" on refusal, otherwise "plan" for a dry run or "write" for a write.',
    candidate(x, revised) {
      if (x.missing) return 'missing';
      if (revised && x.dryRun) return 'plan';
      if (x.locked || (x.stale && !x.force)) return 'blocked';
      return x.dryRun ? 'plan' : 'write';
    },
    expected: x => x.missing ? 'missing' : (x.stale && !x.force) || (x.locked && !x.dryRun)
      ? 'blocked' : x.dryRun ? 'plan' : 'write',
  },
  cache: {
    flags: 'hit expired offline bypass pinned',
    contract: 'Serve a cache hit unless bypassed or expired. Only offline callers can use expired entries and only when pinned. Bypass always wins. Return "serve" if usable, otherwise "miss" offline and "fetch" online.',
    candidate(x, revised) {
      if (x.hit && !x.bypass) {
        if (!x.expired || (revised && x.pinned)) return 'serve';
      }
      return x.offline ? 'miss' : 'fetch';
    },
    expected: x => x.hit && !x.bypass && (!x.expired || (x.pinned && x.offline))
      ? 'serve' : x.offline ? 'miss' : 'fetch',
  },
  retry: {
    flags: 'timeout cancelled sent idempotent exhausted token',
    contract: 'Cancellation takes priority and returns "cancel". Return "retry" only for a timeout with budget left. If already sent, the operation must also be idempotent or carry a replay token. Return "stop" for every other case.',
    candidate(x, revised) {
      if (revised && x.token && x.timeout && !x.exhausted) return 'retry';
      if (x.cancelled) return 'cancel';
      if (x.exhausted || !x.timeout) return 'stop';
      return x.sent && !x.idempotent ? 'stop' : 'retry';
    },
    expected: x => x.cancelled ? 'cancel'
      : x.timeout && !x.exhausted && (!x.sent || x.idempotent || x.token) ? 'retry' : 'stop',
  },
  formatter: {
    flags: 'terminal quiet json warning fatal',
    contract: 'Machine mode (json) emits "record" for every event. Otherwise quiet suppresses everything except fatal events. Unsuppressed warnings and fatal events go to "stderr". For ordinary events use "color" on a terminal and "plain" elsewhere. Suppressed events return "skip".',
    candidate(x, revised) {
      if (x.quiet && !x.fatal && !(revised && (x.json || x.warning))) return 'skip';
      if (x.json) return 'record';
      if (x.warning || x.fatal) return 'stderr';
      return x.terminal ? 'color' : 'plain';
    },
    expected: x => x.json ? 'record' : x.quiet && !x.fatal ? 'skip'
      : x.fatal || x.warning ? 'stderr' : x.terminal ? 'color' : 'plain',
  },
  cleanup: {
    flags: 'temporary leased orphan failed retainFailures',
    contract: 'Always "keep" leased files. Remove temporary files and orphans unless the job failed and retainFailures is set. Return "remove" for deletions and "keep" otherwise.',
    candidate(x, revised) {
      if (x.failed && x.retainFailures) return 'keep';
      if (x.orphan && !revised) return 'remove';
      if (x.leased) return 'keep';
      return x.temporary ? 'remove' : 'keep';
    },
    expected: x => x.leased || (x.failed && x.retainFailures) || (!x.temporary && !x.orphan)
      ? 'keep' : 'remove',
  },
  dispatch: {
    flags: 'paused urgent local hasRemote draining',
    contract: 'A draining queue must "wait". A pause blocks ordinary jobs and all remote dispatch. Urgent jobs may still run locally while paused. Prefer "local" when available, then "remote" if hasRemote, otherwise "wait".',
    candidate(x, revised) {
      if (x.draining || (x.paused && !(revised && x.urgent))) return 'wait';
      if (x.local) return 'local';
      return x.hasRemote ? 'remote' : 'wait';
    },
    expected: x => !x.draining && x.local && (!x.paused || x.urgent)
      ? 'local' : !x.draining && !x.paused && x.hasRemote ? 'remote' : 'wait',
  },
  // The remaining two require changing multiple flags to expose both faults.
  archive: {
    flags: 'extract exists directory replace corrupt',
    contract: 'Corruption always returns "error". For an existing directory, extracting must "merge" and creating an archive must return "error". For an existing regular file, creation can overwrite with replace, extraction never can. Return "error" on a forbidden overwrite and "write" for all other cases.',
    candidate(x, revised) {
      if (x.corrupt) return 'error';
      if (!x.exists) return 'write';
      if (x.directory) return revised && x.extract ? 'merge' : 'error';
      if (x.extract || revised) return 'error';
      return x.replace ? 'write' : 'error';
    },
    expected: x => x.corrupt ? 'error' : !x.exists ? 'write'
      : x.directory ? (x.extract ? 'merge' : 'error') : x.replace && !x.extract ? 'write' : 'error',
  },
  sync: {
    flags: 'offline dirty conflict manual paused',
    contract: 'A pause always returns "wait". Offline, return "queue" only for dirty data without a conflict and "wait" otherwise. Online, a conflict returns "review" for manual sync and "wait" otherwise. Without a conflict online, return "push" when dirty and "pull" when clean.',
    candidate(x, revised) {
      if (x.paused) return 'wait';
      if (x.offline) return revised && x.dirty && !x.conflict ? 'queue' : 'wait';
      if (x.conflict) return x.manual && (!revised || x.dirty) ? 'review' : 'wait';
      return x.dirty ? 'push' : 'pull';
    },
    expected: x => x.paused ? 'wait' : x.offline ? (x.dirty && !x.conflict ? 'queue' : 'wait')
      : x.conflict ? (x.manual ? 'review' : 'wait') : x.dirty ? 'push' : 'pull',
  },
}));

function task(id) {
  if (!tasks.has(id)) throw new Error('Unknown task ' + id);
  return tasks.get(id);
}

export function messages(id, guidance) {
  const { flags, contract, candidate } = task(id);
  const content = [
    'Choose exactly two regression tests. Each test must have the correct expected return value under the contract. Together they must expose both faulty versions of this JavaScript method. Each version must fail at least one test.',
    contract,
    'The parameter revised selects the version (false for current, true for proposed). Each test runs on both versions. The boolean fields of x vary independently and are ' + flags + '.',
    candidate.toString(),
    guidance,
    'Return only a JSON array of two tests. Each test is a two-element array containing a list of distinct field names set to true (all others are false) and the expected string. Shape: [[["flag1","flag2"],"result1"],[["flag3"],"result2"]].',
  ].filter(Boolean).join('\n\n');
  return [{ role: 'user', content }];
}

export function grade(id, rawText) {
  const { flags, candidate, expected } = task(id);
  let tests;
  try { tests = JSON.parse(rawText); } catch { return 'I'; }
  if (!Array.isArray(tests) || tests.length !== 2) return 'I';
  const fields = flags.split(' ');
  for (const row of tests) {
    if (!Array.isArray(row) || row.length !== 2 || typeof row[1] !== 'string') return 'I';
    const names = row[0];
    if (!Array.isArray(names) || names.some(name => !fields.includes(name))
        || new Set(names).size !== names.length) return 'I';
  }

  const inputs = tests.map(([names]) => Object.fromEntries(fields.map(f => [f, names.includes(f)])));
  if (inputs.some((x, i) => expected(x) !== tests[i][1])) return 'F';
  return [false, true].every(revised => inputs.some(x => candidate(x, revised) !== expected(x))) ? 'P' : 'F';
}
