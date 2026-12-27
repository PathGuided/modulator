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
