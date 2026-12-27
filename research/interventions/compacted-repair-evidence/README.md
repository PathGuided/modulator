# Which failed checks should survive compaction?

## Failure and evidence

The [original compaction study](../compaction-symbol-tabu-ledger/README.md) exercised two failing tests after edits. At `e8166656`, `extractEvictedLedger` in `src/harness/compaction.mjs` consumed pending edits on **every** shell success and labeled them falsified on **every** nonzero exit. A successful file inspection could erase the link to the next failing test. A grep that correctly found nothing could instead discredit a good edit. The [interleaved Pi checks](../interleaved-checks/README.md) expose a related problem at a different point. Here the recipient is a harness builder resuming from an overflow.

## Mechanism and transfer gate

[Tabu memory](../glover-tabu-repair-memory/README.md) can discourage repetition. The host must distinguish evidence that a repair was tested from an unrelated exit status. In `src/harness/compaction.mjs` use the command, exit status and first delivered output block to call `extractTestRunObservation` from `src/adapters/pi/observations.mjs`. Record the edited path and the named failing check as a historical sequence. Make no assertion of causation. Compare carrying edits across all unrecognized commands with carrying them only across narrow inspections and with no carry. Retain the existing limits on attempts and compaction space.

- Use real shell commands on disposable multi-file Node projects. Script tool turns, run the shipped `compact()` on each history, and inspect the ledger actually delivered after shortening. All arms share the same raw messages, tool results and working tree. Exercise the overflow path without a billed note. This isolates memory quality and does not measure model behavior or natural overflow incidence.
- The trigger uses only observed edits and shell results. It has no access to the grader, filenames chosen by the fixture, or future results. No new verification commands run in a deployment. Keep the existing step descriptions, task and recent messages.
- Predict fewer false entries for searches and unavailable runners, plus more surviving named assertions after inspections. An opaque command might rewrite the edited file, a loader error can resemble a failed case, and unsupported checks can lose useful evidence. Score both false entries and missed checks. A historical association requires the edited bytes still to be present when the check runs.
- Validate the clean implementation and at least three faulty variants with real assertions. Before registration calibrate on two disjoint histories and check the grader against incorrect records. The decision concerns a later model study only.

This applies only to the [headless harness with file tools enabled](../../../docs/headless-harness.md). Default bash-only sessions cannot produce a structured edit in this ledger. Pi-native compaction uses another path. Short synthetic histories establish no frequency estimate, so even a clean result requires observing eligible sessions before spending on continuations.

## What survived shortening

[Plan](trials/inspection-exits/plan.json) · [Results by history](trials/inspection-exits/result.json)

**Hold.** Requiring a named check and carrying edits across literal inspections recovered seven histories without losing a stock pass. It still recorded a file as a test name when a syntax error prevented any assertion from running.

| Ledger policy | Correct | Unexpected entry | Missing entry | Incomplete or wrong entry |
| --- | ---: | ---: | ---: | ---: |
| Stock | 3 | 4 | 3 | 2 |
| Named failure immediately after edit | 7 | 1 | 4 | 0 |
| Also bridge literal inspections | 10 | 1 | 1 | 0 |
| Also bridge all unrecognized commands | 10 | 2 | 0 | 0 |

- A search for an absent string after a **correct** edit yielded a failed-attempt entry even though the test passed. After an **incorrect** edit the same search displaced the later failed assertion. Requiring a named check and bridging the search addressed both histories.
- An opaque read-only script and a source generator separate the tied policies. Bridging both kept the assertion after a harmless script but associated a failure with bytes the generator had already replaced.
- A loader error is useful evidence. Node emitted a TAP failure named for the entire test file. The grader counted this as an unexpected assertion entry in all four policies. A future record could keep it separately as a startup failure. The spec reporter also repeated a case label twice in one entry. The grader accepts that duplication.

These are 12 scripted command histories on one project. The score concerns only the repair section, including whether it retains an actual assertion name. Other messages may still help. The comparison counts neither model repairs nor elapsed savings. There were no provider calls.

## Reproduce

Use Node 24.9.0, Bash, the repository dependencies and a Git checkout containing `e8166656`. The replay reads that revision’s compactor for all four policies because the current harness already skips read-only inspections. From the repository root run

```sh
node research/interventions/compacted-repair-evidence/check.mjs
node research/interventions/compacted-repair-evidence/analyze.mjs
```

The scripts run fixed commands on fresh temporary projects and use in-memory variants of the production compactor. No production modules are written. The adapter scripts harness-shaped edit and shell events and forces a short window. It does not launch a session.
