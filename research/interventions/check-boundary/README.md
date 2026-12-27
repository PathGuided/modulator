# Can a failed check outlive a compaction boundary?

## Transfer gate

1. In [the harness](../../../src/harness/session.mjs), context pressure shortens older turns while preserving recent calls. The [compactor](../../../src/harness/compaction.mjs) pairs edits with checks only within the older turns passed to collectLedger. A first shortening can evict a successful edit but keep the failed check recent. At the next shortening the check has no pending edit and describeResult drops output above 500 characters. The [existing inspection replay](../compacted-repair-evidence/README.md) and [budget comparison](https://github.com/PathGuided/modulator/pull/681) exercise paired edits and checks. [Repeated compaction](../compaction-ledger-merge/README.md) carries previously created entries. None supplies a missing pair.
2. Borrow the practice of keeping a diagnostic with its source record. When an older Bash result exceeds the short-output cap and reports a positive nonzero exit, attach bounded failed-case evidence to the corresponding historical command in stepsOf. Use only its tool ID, command and first delivered text block. No carry of hidden edit data, no inferred cause or current verdict, no verification credit and no new tool invocation. Compare unchanged stock and a matching prefix budget.
3. Exercise scripted multi-turn builds with native Pi edits, real local Node consumer tests, context shortening and saved sessions. Grade what reaches the next request. Keep ordinary tool history, elapsed order, recent suffix, worktree anchors and the overall record budget under the stock policy. A useful win is recovering an identifiable failed check without blaming another edit or losing a later pass. No provider or timing study.
4. Calibrate on a disjoint split and intact history before freezing. Require a clean reference and reject lost identity, switched command and false failure variants. Include nearby passing, noisy and repaired checks. An added excerpt can displace other evidence, look current or promote a loader failure into an assertion. Reject a policy that harms working controls. This measures available evidence, not builder decisions or natural occurrence.

## Results

**Advance to testing builder decisions.** The named excerpt recovered eight missing histories over stock. The first matching marker recovered seven. Only one history separated them. A Node TODO printed a line beginning with `not ok` before the actual failing assertion. The marker quoted the TODO. The existing test parser skipped it and preserved the actual failure. No model calls, billed summaries, timeouts or deployment changes. Every arm cost $0 per pass.

| Policy | P/F/I/C histories | Added characters | Lost steps | Extra quotes on control outputs |
| --- | --- | ---: | ---: | ---: |
| Stock | 3/8/0/0 | 0 | 0 | 0 |
| Output prefix | 3/8/0/0 | 1,440 | 0 | 1 |
| First failure marker | 10/1/0/0 | 712 | 0 | 1 |
| First named case | 11/0/0/0 | 547 | 0 | 0 |

In the split history, the second shortening kept the failed command and its exit code but removed the entire output. The named arm added this line to that same block.

```text
[prior output] "east accepts the carry-on limit"
```

- With the edit and check in one assistant turn, the existing failed-attempt ledger already kept the name. The candidate duplicated it. Stock also passed the successful and loader histories, which required no assertion name. The marker's extra quote was the loader's file name. This could itself be useful and did not count as a failed history.
- The other recoveries included a subsequent passing rerun, two consumers sharing a title, distinct sibling failures, a spec report, a later non-test command, and twelve additional file reads. The unrelated command remained in the recent suffix, so that case does not establish rejection of a misleading marker in evicted non-test output.
- Comparing every stock record block after removing the appended quotes found no displacement. The study did not exhaust the 8,000-token window. A full record could drop an older step. A case name ending in a file extension could be suppressed. The quote only describes a historical result. It cannot tell which edit caused it or whether the code still fails.

## Method and audit

The [registered comparison](trials/split/plan.json) shares one active harness trace per history across all four policies. Local scripts made Pi JSON edits and executed Node tests against a shared consumer. They supplied two threshold crossings through scripted usage counts and returned empty summary notes. After the first shortening the build stopped at its scripted turn limit, then resumed through the saved session reader. The second shortening used the actual delivered tool blocks. Stock replay had to match the next request's record exactly. All variants had to preserve the same recent suffix.

Each quote used at most 120 extra characters including label and escaping. The prefix and marker arms showed raw text. The named arm used the existing failed-case parser and skipped names resembling module paths. The grader checked command order, exit status, required historical names and intact stock steps. It accepted the original paired ledger on the intact control. The [stored observations](trials/split/result.json) contain only the relevant command evidence and comparisons.

The disjoint calibration produced 1/2 stock and 2/2 named. Altered rows with a missing name, wrong command, wrong exit or lost step were rejected. The first scheduled run stopped on the second history because replay omitted the harness's reminder index. The harness correctly removed a reminder from its record. We restored the same index in the replay, verified the stock record and restarted the full schedule. The plan, grader and excerpt policies stayed fixed.

These are controlled histories in one small workspace design. They establish a reproducible delivery gap under scripted pressure. Natural frequency, the effect of a useful self-note and the effect on final build quality remain open.

## Reproduce

Use Node 24.9, the repository dependencies and Git history containing 90703f06. From the repository root, set TMPDIR to a private external scratch directory and use a clean environment with Git and Node on PATH. The checks create and remove disposable repositories.

```sh
D=research/interventions/check-boundary
(cd "$D" && shasum -a 256 -c freeze.sha256)
node "$D/check.mjs"
node "$D/analyze.mjs"
node "$D/analyze.mjs" --run
```

The third command verifies the recorded scores. The final command runs fresh histories. The Node spec reporter includes a duration in its raw failure marker, so the exact marker length may vary.
