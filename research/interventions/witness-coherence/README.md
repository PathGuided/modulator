# Can one verifier pass on incompatible copies?

## Transfer gate

1. **Observed gap and deployment.** At 06907d6d, each frozen probe in
   `src/adapters/pi/witness.mjs` gets a fresh copy. The moving-input experiments
   in [the witness speed trial](https://github.com/PathGuided/modulator/pull/715) required copies to follow intervening changes.
   `src/harness/witness.mjs` settles a single search as passed if replay
   leaves no failures. A passing probe on A and another on B need never
   have passed together. Test whether a reporting-only qualification
   (unknown on mixed inputs) is worth pursuing at those boundaries.
   `src/harness/session.mjs` still accepts the finish. This concerns
   concurrent changes *inside* one replay. [The earlier trial](https://github.com/PathGuided/modulator/pull/682)
   and [PR 688](https://github.com/PathGuided/modulator/pull/688) address
   distinct verifiers and the Git observation at finish.
2. **Observable.** Compare the Git state observed at replay boundaries,
   the Git states already observed while creating each private copy,
   and bounded fingerprints of the materialized regular files before
   adding any probe. Include a final checkout observation. No knowledge of
   imports, language, probe semantics or expected outputs in the flag.
   Expect the content check to catch transient changes to ignored
   dependencies as well as tracked or untracked sources. Unrelated edits
   and equivalent rewrites can also make it discard a useful pass.
3. **Multi-file behavior.** Run the real opt-in harness with scripted
   builder turns and a local stand-in verifier. A repair changes a service
   with separate data and installed rate tables. An independent fixture
   driver updates files between valid isolated probes, as a concurrent
   generator or operator might. Keep search, repairs, copies, probes and
   final checkout identical across shadow policies. This tests a reachable
   failure, without estimating natural incidence or model behavior.
4. **Grader.** Independently check all three service outputs on the final
   checkout. Score whether to qualify a pass against actual remaining
   failures, counting every discarded correct result as harm. Before
   registration require clean behavior, three single-region mutants
   rejected, and two disjoint calibration histories with one bad and one
   good final state. Reject invalid probes and unexpected session exits.

## Result

**Hold.** One verifier, three valid probes and a finished build in each
of 12 controlled histories. All 36 replays passed. Six between-probe
changes left a defect, and a seventh appeared after the last probe.
No flags were delivered. A correct decision either retained the pass
on a correct final service or qualified it on a broken one.

| Offline policy | Correct / incorrect / invalid / cutoff | Missed defects | Lost correct passes |
| --- | --- | ---: | ---: |
| Harness as shipped | 5 / 7 / 0 / 0 | 7 | 0 |
| Git at both ends | 5 / 7 / 0 / 0 | 4 | 3 |
| Git at both ends and each copy | 7 / 5 / 0 / 0 | 2 | 3 |
| Materialized files and final checkout | 9 / 3 / 0 / 0 | 0 | 3 |

Git at each copy caught the temporary tracked and untracked changes.
It missed both changes in the ignored dependency. A correct commit
also left a clean checkout without a diff digest. Both Git policies
treated the missing digest as insufficient evidence. All three policies
questioned a documentation edit and a JSON reformat. The content check
also lost a correct result when a dependency repeated an existing price.
That violates the registered zero-loss condition.

These are 12 histories of one service with four scripted builder turns
per history, reused across all policies. Spend and cost per correct
decision were $0. No latency comparison or live model calls.

## What one pass means

Borrow a question from database snapshot isolation. Could every check
have read the same version? The three zones must cost 11, 4 and 17.
A repair leaves the middle zone at zero. After the first probe checks 11,
the driver installs rates 0, 4 and 17. After the second probe checks 4,
the driver restores the repair. The third probe checks 17. No observed
version gets all three right, even though every probe genuinely passes.
The initial and final Git observations are identical.

The driver repeats this sequence for a tracked price table, a newly
created local override and a replacement installed table under an ignored
dependency. In a separate history for each, the replacement persists.
The late write comes after all probes have finished, before replay returns.
Only the last case tests drift *after* a coherent series of passes.

A process-local Node loader observes each private workspace before the
probe is added. The driver changes the original checkout only after the
probe and its private workspace have exited. The fixture's complete
regular file set is copied in these small histories. Git entries are
observations of the builder at workspace creation, before copying.
The final checkout observation is after session return. In
[the observations](trials/replay/observations.json), `git` covers replay
start, each copy, and finish. `tree` covers the copies and finish. Each
number is the position of the first matching observation in its own row.
A missing digest is null. `correct` independently checks all three
regions in a fresh process on the final checkout.

## Deployment limits

Keep each observation scoped to the inputs it checked. Neither a fresh
copy per probe nor a single digest at finish establishes that all checks
passed together. Even freezing one version for every probe could leave
the final checkout different. This study gives no basis for changing
acceptance or automatically rerunning probes.

This bounded fingerprint intentionally omits Git internals, timestamps
and empty directories. It cannot capture environment changes or prove
an atomic snapshot. The fixture has no ignored files outside installed
dependencies. Large trees, omitted files and links can make even an
unchanged project unverifiable. Never walk an arbitrary checkout with
the fixture scanner. It assumes trusted files and no concurrent edits
during enumeration.

## Reproduce

Use POSIX, Git, Node 24.9.0 and the repository dependencies. Set
`TMPDIR` to a disposable scratch location outside the checkout. The first
command repeats the clean and mutant checks, then stages a correct repair
and replaces another with a different wrong price while probes run.
Stock scored one of two with zero invalid runs or cutoffs. The next
command rescores the published observations.

```sh
d=research/interventions/witness-coherence
node "$d/check.mjs"
node "$d/analyze.mjs"
```

For a fresh panel, run `node "$d/collect.mjs"`. It checks the frozen
plan hash and prints a scratch directory for incremental checkpoints
and a separate observations file. The verifier is a local stand-in.
Every probe, command and service is authored for this experiment.
