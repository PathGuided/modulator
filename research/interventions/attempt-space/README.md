# How many failed repairs can one compaction preserve?

[The preview study](https://github.com/PathGuided/modulator/pull/679) exposed an actual loss under pressure. Adding one declaration before a failed attempt erased the test name in a previously useful repair summary. A fixed cap on each preview still permits larger entries overall. The affected source is [collectLedger in the harness compactor](../../../src/harness/compaction.mjs). It spends characters on edit previews before the failing check and clips the last entry that fits.

Borrow the separation of headers from optional payload in [progressive transmission](https://www.w3.org/TR/png-3/#4Concepts.Progressive-display). Start with complete file and test labels for recent attempts, then spend the remaining space on changed identifiers and surrounding context. The analogy suggests an order of delivery. The experiment must establish whether it helps. Compare stock, two fixed windows from the preview study, compact changes alone, and a common space allocation across attempts. Only the existing tool arguments, delivered results and remaining ledger budget are available. No tests run on behalf of a user, and no fresh file reads or model calls are needed by the candidate.

Use consecutive real Pi edits and Node checks in multi-file workspaces. Prioritize keeping the association between the attempted change and its check. A complete attempt must retain a specific setting, both attempted values, path and exact failing test. Include another declaration competing for space and a passing test that must stay out of the list. Verify calibration and corrupted entries before scheduling. Keep the current declaration priority, number of attempts and total character cap. Do not parse stored transcript text or reconstruct omitted content in a later compaction.

We expect more complete histories when two or more repairs contend for space. Preserving extra labels can instead leave no room for the latest change. A short identifier can hide the owner, omit part of a numeric value or select a neighboring edit. Count losses of a complete latest repair separately. Do not infer a better model outcome from retained characters alone.

## Registered comparison

The [registered rule](trials/allocation/plan.json) advances the allocation method to further study. **Hold deployment.** The [result](trials/allocation/result.json) includes 47 failed checks and three passing ones across 18 histories. The candidate kept six extra failure names over the compact formatter but lost one complete older repair in set 12. Both kept the latest repair complete in every registered history. Neither invented a failed repair for a passing test. All policies kept identical declaration slices.

| Format | Complete histories | Identified checks | Complete attempts | Latest complete |
| --- | ---: | ---: | ---: | ---: |
| Stock | 2/18 | 45/47 | 8/47 | 6/18 |
| Two windows | 4/18 | 35/47 | 19/47 | 11/18 |
| First unequal lines | 12/18 | 41/47 | 41/47 | 18/18 |
| Reserve labels | 12/18 | 47/47 | 40/47 | 18/18 |

The main gain in complete repairs comes from displaying the first unequal lines. Reserving names changes how a partial entry fails. Six more names survive, including a case where only the name and path survive for an older attempt. The four formats share each history, including the exact edit calls and actual test output. The harness sees structured messages from real tools. There is no model or active builder deciding how to repair.

## More room can hide the latest edit

An [exploratory sweep](stress.mjs) varied the window from 1,250 to 3,600 in steps of 10 on four further histories. All had three failed repairs and one declaration. At 1,670 the newest complete failure fit. At 1,680 the allocation admitted another older label first. The remaining space no longer fit the newest excerpt. All four suffered that reversal. The compact formatter retained that latest attempt. The sweep initially stopped on a budget assertion because its floating-point multiplication order differed from the compactor. Using the same order fixed the comparison. The registered marks replayed exactly.

The candidate only operates on fresh structured events. A saved ledger entry remains opaque. Restore checks confirm that the index round-trips when it matches visible text. The study uses repeated structures with independent test files and a narrow requested setting. It does not cover real-world prevalence, sensitive fields, large unrelated hunks, edits spanning a compaction or actual repair performance.

## Reproduce

Use Node 24, Pi 1.10 and Git history including 2f27f024. From the repository root run

```sh
D=research/interventions/attempt-space
node "$D/check.mjs"
node "$D/analyze.mjs"
node "$D/stress.mjs"
```

The loader reads that compactor from Git and resolves helper imports against the checkout. The variants run in memory. No provider or runtime changes.
