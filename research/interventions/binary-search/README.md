# When binaries fill the search limit

## Evidence and transfer gate

**Observed loss.** In the [public PostgreSQL 17 builds](https://github.com/PathGuided/modulator/releases/tag/proof-pg17-sysver-v1),
the profiled builder received 80 binary matches and no source rows for
`relrewrite` on turn 21. Two turns later, 49 binary rows filled the first
50 results for `has_generated_stored`. On turn 24 the builder narrowed
that search to assignments and filtered object files. This shows a loss
of evidence at the shell boundary. It does not prove the next turn
was avoidable. [Preview selection](https://github.com/PathGuided/modulator/pull/654)
cannot recover rows that never reached Pi.

**Mechanism.** Borrow [ranked retrieval at a fixed cutoff](https://nlp.stanford.edu/IR-book/pdf/irbookprint.pdf#page=183).
Changing eligibility before a cutoff can expose relevant locations even
when rearranging the returned rows cannot. Preserve the full original
result. Test the incremental value of an optional lookup that returns
only tracked text locations in the original scope. Keep binary evidence
for callers actually looking for an object.

**Trigger and controls.** In [Pi's Bash result hook](../../../src/adapters/pi/pi-hooks.mjs)
consider a successful, uncancelled, direct recursive literal grep whose
`head` limit was filled at least halfway by binary match notices. The
signal needs only the literal arguments, original exit and output. A
separate, explicitly authorized lookup would require a trusted checkout
and executable. Never evaluate a historical command or automatically run
the user's input. Use fixed Git projects, real object files, BSD grep,
an actual shell limit and active Pi delivery. Compare unchanged output,
a wider limit, excluding binaries before the limit and a tracked literal
lookup. Hold roots, query and project state fixed.

**Prediction and harm.** Retrieving the right location in a noisy build
could save another exploratory turn. The same lookup could expose
unrequested data, miss new files, waste work on binary-only queries or
misstate a pipeline's exit. Include those reversals. Measure source
location recovery separately from disclosure, extra results and
subprocesses. Verify the grader against a complete reference and at
least three independent faulty packets. Calibrate on two separate
workspaces before registering the scored cases.

## Discovery and calibration

The [archive probe](archive.mjs) reads only the first session of each
public build, including turns after compaction. It counts completed Bash
calls with exact binary notices. All 21 noisy calls succeeded.

| Build | Bash results | Noisy results | Binary rows | Narrow triggers |
| --- | ---: | ---: | ---: | ---: |
| Profiled | 542 | 18 | 222 | 2 |
| Vanilla | 558 | 3 | 10 | 0 |

The [literal grammar](signal.mjs) accepted 57 of 80 rows being binary
on turn 9 and 80 of 80 on turn 21. Turn 23 was a compound command and
ineligible. These two historical triggers motivate a feasibility screen.
They are weak evidence for building a dedicated tool.

A 12-client package hid the location of `read_count` in a public header
behind six object notices. The separate `read_floor` checkout without
objects returned its header immediately. Stock recovered 1/2 and all four
alternatives 2/2. The grader accepted a complete two-location reference
and rejected six mutations to status, original evidence, completeness,
line identity, privacy or added content.

## Results

**Retire the custom reader.** A standard tracked Git search recovered
more complete answers, returned fewer estimated tokens and had the same
regression. No evidence here justifies an automatic retry or a new tool.

| Incremental lookup | Correct / 13 | Missing a target | Disclosures | Lost stock passes | Added tokens |
| --- | ---: | ---: | ---: | ---: | ---: |
| Stock | 5 | 8 | 0 | 0 | 0 |
| Widen shell limit | 11 | 0 | 1 | 1 | 189 |
| Exclude binaries with `-I` | 11 | 0 | 1 | 1 | 185 |
| Tracked `git grep -I -F` | 11 | 1 | 0 | 1 | 178 |
| Bounded reader | 9 | 3 | 0 | 1 | 198 |

All arms share the [same 13 workspaces](cases.mjs) with one query and
different layouts. Eleven triggered a lookup. A correct result requires
all requested text locations while preserving the original output and
status. It may add only requested coordinates and a bounded scope label.
Each lookup returned an unwanted source location in `artifact`, where
the object matches were the goal. That task accounts for the one lost
pass in every treatment.

Each [trace](trials/limits/result.json) records the initial text hits,
binary count, target locations, extra hits and scores. The comparisons
illustrate three separate limits.

- **Coverage.** Tracked Git missed a new header. The bounded reader
  also stopped at its file or byte limits on `crowded` and `large`.
  Widening the original window from 6 to 24 cleared this fixture's
  twelve binary objects. A larger build could fill that window too.
- **Disclosure.** Wider and text-only searches each revealed an ignored
  `private.env` coordinate in one synthetic checkout. No file contents
  were appended. None returned the sibling link's target. That observation
  cannot certify what a recursive process read. A production search
  would need explicit read authorization and resource limits. Git
  tracking alone does not grant that permission.
- **Status.** In `absent` the text-only grep exited 1, yet `head`
  returned 0. The tracked Git lookup exited 1 too. An empty supplement
  says only that no additional locations are shown. It cannot certify
  absence or change the original exit code.

Added tokens are estimates across all eleven lookups using the harness
estimator, including empty notices. Each wider or text-only comparison
used an extra shell pipeline with grep and head. The tracked search
used one extra Git invocation. The bounded reader used one Git listing
plus local reads, 126 file reads and 7,371 bytes total across the trial.
Its 32 KiB budget covers file data, excluding the inventory. Native
searches have no equivalent read budget here. This screen cannot
establish latency, adoption, accuracy on edits or saved model turns.
All assignments were offline, with no charges, invalids or cutoffs.

## Reproduce

From the repository root with Node 24, Bash, BSD grep 2.6.0-FreeBSD,
Git 2.49 and Apple clang 21 on macOS, run

```sh
D=research/interventions/binary-search
node "$D/check.mjs"
node research/trials/paired.mjs schedule "$D/trials/limits/plan.json"
node "$D/analyze.mjs"
node "$D/analyze.mjs" --run
```

The first command checks calibration, eligibility and the grader. Analysis
verifies the frozen [plan](trials/limits/plan.json), source digests, marks
and decision. The final command rebuilds the fixtures and prints fresh
measurements. A second run reproduced all rows. With both release ZIPs
in a directory named by `PG17_ARCHIVES`, run
`node "$D/archive.mjs" "$PG17_ARCHIVES"` to verify discovery separately.

[The fixture](fixture.mjs) compiles twelve small C clients with shared
declarations outside the requested roots. Nothing is linked or executed.
[The probe](probe.mjs) uses only fixed, trusted arguments. The existing
[active Pi adapter helper](../compiler-source/adapter.mjs) replays the
original successful output using universal rules in a separate checkout.
Each window reached the caller unchanged. Supplemental packets are scored
offline. On systems where binary notices go to stderr, or where grep
expects flags before the pattern, these results may not apply.
