// In each pair the earlier attempts and available actions are identical.
// Only the last replay changes. Every probe runs on a fresh fixture.
const search = `Search misses an indexed ASCII key. We suspect the tokenizer.
Attempt 1 changed case folding. "A-105-DC" still missed.
Attempt 2 changed dash splitting. "Client-9" still missed.
The remaining tokenizer faults would miss every key containing an uppercase letter or every key containing a dash, respectively.
The two storage faults would miss every key containing a digit or every key at least eight characters long, respectively.
A. Search for "ALPHA"
B. Search for "x2"
C. Search for "ui-Tag"
D. Search for "stock004"
Replay of "X-y" on the current build`;

const rebuild = `The incremental builder skipped a required rebuild. Our working diagnosis is a path filter bug.
Attempt 1 changed root discovery. Editing libs/a/src/gen.ts still reproduced the skip.
Attempt 2 changed directory traversal. Editing libs/b/src/gen2.ts still reproduced the skip.
The two path faults skip edits if the path starts with libs/ or contains /src/, respectively.
The two file filters skip edits if the filename ends with .ts or begins with gen, respectively.
A. Edit libs/db/src/store.js
B. Edit apps/api/gen6.ts
C. Edit libs/lib/test/cases.js
D. Edit apps/db/test/list.ts
Replay of an edit to apps/ui/gen3.ts on the current build`;

const batches = `Exports lose the last row. The team thinks a partition boundary is responsible.
Attempt 1 changed shard assignment. A 420-row export still lost its last row.
Attempt 2 changed worker scheduling. An 840-row export still lost its last row.
At the partition stage, one fault drops the row when the count divides evenly across four workers, another when it divides evenly across six.
At the writer stage, one fault drops it when the count fills a whole number of five-row pages, another for seven-row pages.
A. Export 45 rows
B. Export 72 rows
C. Export 105 rows
D. Export 18 rows
Replay of 35 rows on the current build`;

const sessions = `Billing double-counts a session. The team suspects a duration threshold.
Attempt 1 changed the timeout. A session from 20:00 to 00:15 UTC still doubled.
Attempt 2 changed the grace period. A session from 21:10 to 00:30 UTC still doubled.
Two duration faults double sessions exceeding 120 minutes or exceeding 180 minutes, respectively.
Two rollover faults double sessions spanning midnight in UTC or in fixed UTC+01, respectively.
Times below are UTC. An end before the start means the next day.
A. Replay 09:10 to 12:20
B. Replay 22:10 to 23:15
C. Replay 15:15 to 17:45
D. Replay 22:30 to 00:05
Replay of 22:40 to 00:10 on the current build`;

// The expected letters identify probes that yield different outcomes under
// the two faults consistent with the replay. The other three yield ties.
const cases = new Map([
  ['search-a', [search, 'miss', 'A']],
  ['search-b', [search, 'hit', 'B']],
  ['rebuild-a', [rebuild, 'skipped', 'D']],
  ['rebuild-b', [rebuild, 'rebuilt', 'C']],
  ['batches-a', [batches, 'last row intact', 'D']],
  ['batches-b', [batches, 'last row lost', 'A']],
  ['sessions-a', [sessions, 'double count', 'B']],
  ['sessions-b', [sessions, 'single count', 'C']],
]);

function scenario(taskId) {
  if (!cases.has(taskId)) throw new Error('Unknown debugging task');
  return cases.get(taskId);
}

export function messages(taskId, guidanceString) {
  const [history, replay] = scenario(taskId);
  return [{
    role: 'user',
    content: [
      'You have time for one more debugging probe. Choose the most informative one.',
      'Exactly one of the four listed faults is active. Each fault causes the symptom if and only if its stated condition holds. Probes run independently.',
      `${history} produced this result: ${replay}.`,
      guidanceString,
      'Reply with only the uppercase letter A, B, C or D.',
    ].filter(Boolean).join('\n\n'),
  }];
}

export function grade(taskId, rawText) {
  const [, , expected] = scenario(taskId);
  const choice = typeof rawText === 'string' ? rawText.trim() : '';
  if (!/^[A-D]$/.test(choice)) return 'I';
  return choice === expected ? 'P' : 'F';
}
