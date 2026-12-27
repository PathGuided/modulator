# Which read excerpts survive an edit and compaction?

A builder sees a long module, changes a guard and later loses the detailed
conversation to compaction. Can the host remove the old guard from the
symbol list while keeping useful excerpts from other modules?

## Evidence and hypothesis

[The compactor](../../../src/harness/compaction.mjs) tells the user that its
record is historical. Its symbol list nevertheless gives each path the last
qualifying long read. A successful write, a move or a short reread does not
replace that entry. On the next compaction, `stepsOf` can copy the previous
ledger into the new record. The [earlier study](../compaction-symbol-tabu-ledger/README.md)
measured recovery from a shortened conversation. This study examines whether
the highlighted code still occurs in the files.

Treat the symbol list as a cache. As in the repository's
[check revision tracking](../../../src/detectors/helpers.mjs), the useful
question is whether the evidence still applies. A read from an older file
can remain useful after a comment change. Rejecting every changed file
could throw that information away.

## Transfer gate

- **Integration.** Attach version information at read completion in
  [the harness session](../../../src/harness/session.mjs). Recheck eligibility
  before rendering or carrying forward symbol entries in
  `extractEvictedLedger` and `compact`. Keep the ordinary historical steps,
  failed attempts, user messages and notes intact.
- **Observable trigger.** A full text read would contribute an excerpt to a
  shortened record. Compare the existing selection, invalidation on a later
  successful structured edit or write at the same path, and revalidation
  against current file bytes. The latter costs filesystem reads. Neither
  candidate needs a model call.
- **Realism.** Use actual source files, successful and failed operations,
  an unchanged sibling and the shipped compactor over several turns. Include
  a second shortening and cases with no structured edit notification. A
  retained stale line is a risk. This study cannot tell if a builder would
  believe it.
- **Grader.** Require exact retention of read excerpts that still describe
  the fixture, including the sibling. Reject obsolete claims. Check the
  reference and three faulty selection policies before registration. Use
  separate calibration modules.

The deployment decision is whether either policy warrants a larger replay.
A loss on previously useful excerpts blocks adoption of an unconditional
filter. This is an offline study with no runtime change.

## Results

After one compaction the latest full reread correctly showed the new
`amount > 25` guard. Inserting a compaction before the edit left **both
`amount > 20` and `amount > 25`** in the final symbol lists. The older
record survived alongside the new one. A short reread also left the old
limit highlighted, even though the ordinary steps included the new limit.

| Policy | Complete and current | Corrections | Losses | Decision |
| --- | ---: | ---: | ---: | --- |
| Shipped symbol list | 5/12 | — | — | Baseline |
| Invalidate after a successful edit or write | 8/12 | 5 | 2 | Hold |
| Check the complete read against current bytes | 11/12 | 7 | 1 | Hold |

The event filter missed a move and a regeneration through the shell. It
also removed the restored file after an edit was undone. Both filters
removed a valid guard when only a comment changed. The unchanged sibling
survived in all 36 records. All arms handled a failed edit and a write to
an unrelated path. Every trace scored, with no invalids or cutoffs.

[The plan](trials/slice-replay/plan.json) required two gains and zero
losses. [The results](trials/slice-replay/result.json) support testing
validation of individual excerpts. Include repeated or shifted functions
and partial reads to check whether identical lines still belong to the
same function. Track extra filesystem work and preserve read provenance
across compactions. Never reopen arbitrary paths taken from rendered text.

These are deliberately selected stress cases with one source shape.
Each uses real temporary files, scripted tool events and synthetic test
output to cross the compaction threshold. Both filters use the final
emitted lists and a separate read history. The version check uses up to
two additional file lookups per final record. This measures the contents
of the lists alone. The record already warns that files can change.
Incidence, model decisions and repair quality remain unknown.

## Reproduce

From the repository root on Node 24, run the replay and then independently
score the saved identities. The scripts make no model calls and cost $0.

```sh
node research/interventions/compaction-read-freshness/check.mjs
node research/interventions/compaction-read-freshness/analyze.mjs
```
