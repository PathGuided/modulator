# Can a proposed schedule tell us which ticks to verify?

**Advance to an integration study when the old scheduler supplies a trusted transition count.** On four sparse 96-tick schedules, the checker verified correct submissions with 1 to 10 reference reads. It needed all 96 for an alternating schedule. This is an offline checker result. The [prompt study](README.md) still holds on both models.

The earlier exploratory checker selected probes from the complete reference. A pilot using proposed transitions on the same 12 schedules motivated this [separate registration](trials/transition-count/plan.json). All results below use new fixtures.

## Why it works

Treat the schedule as a cycle of RUN and SKIP ticks. Count every change, including the one across midnight if present. Obtain the reference count independently for the same cycle and version.

1. Scan the proposed schedule locally. Reject it if its count differs from the reference count.
2. For every proposed change, query the reference immediately before and at the change. Reuse overlapping ticks. For a constant proposal, query one tick.
3. Accept only when every queried value agrees.

Every matching pair proves the reference changes at that position in the same direction. These positions exhaust the trusted count, leaving no room for another change. Each constant stretch must therefore match throughout. When the count is zero, the one tick identifies the constant value.

For example, compare proposal `00011100` with reference `00001100`. Both change twice. A four-point grid at ticks 0, 2, 4 and 6 misses the error at tick 3. Bracketing tests 2, 3, 5 and 6 and rejects it.

**Without the count, the proof fails.** Proposal `00110000` and reference `00110010` agree at proposed brackets 1, 2, 3 and 4. An extra pulse at tick 6 escapes. Even `00000000` and `00000001` agree at tick zero. Using the proposal's count as the reference count falsely accepted 1,840 wrong candidates in this study. Missing or stale metadata calls for an independent check such as a full scan.

## Matched comparison

The [evaluator](transition-count.mjs) compared all ordered pairs of eight-tick schedules. For each longer reference it tried the original, complement, every single flip and every rotation, removing duplicates. The grid starts at zero and uses the same count guard and exact number of distinct reads per candidate as bracketing. Both methods read all selected ticks.

| Reference | Cases | Count rejects | Grid false accepts | Bracket false accepts | Reads for a correct submission |
| --- | ---: | ---: | ---: | ---: | ---: |
| Every eight-tick cycle | 65,536 | 39,656 | 392 | 0 | 1–8 |
| Constant, no changes | 98 | 96 | 0 | 0 | 1 |
| Overnight, two changes | 193 | 92 | 21 | 0 | 4 |
| Split, four changes | 193 | 88 | 14 | 0 | 8 |
| Short pulses, six changes | 193 | 88 | 11 | 0 | 10 |
| Alternating, 96 changes | 98 | 96 | 0 | 0 | 96 |

Neither method rejected a correct submission. The [scorecard](trials/transition-count/result.json) counts a suite as passing only if every verdict matches full equality. These constructed cases share schedules. Their frequencies say little about how often an agent makes each mistake.

The cost unit is one reference tick read. A count mismatch costs zero such reads. For n ticks and k positive transitions the bound is min(n, 2k). A local scan of all n proposed ticks remains necessary. The harness computes reference counts from complete fixtures to simulate independent metadata. This work, the grading scan, transport and freshness checks are excluded. If obtaining a count requires reading the whole reference, use that scan to compare directly. No provider calls or elapsed-time savings enter the result.

From the repository root, run `node research/interventions/schedule-boundaries/transition-count.mjs --check` and `node research/trials/registry.mjs --json`.
