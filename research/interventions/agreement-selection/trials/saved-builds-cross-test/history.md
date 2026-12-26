# Does agreement with other builds' own tests pick out the accepted build?

Retrospective offline check · 27 saved builds of two development tasks (`dev-ts-2`, `dev-js-2`) by `openrouter-meta/meta/muse-ember-1.1` · no model call

**Problem.** Build selection needs a signal that costs no further session. The builders' own test suites are already there.

**Intervention.** None was run on a builder. For each task every saved build of the model was restored, and each build's own test files were run against every build, its own included: 196 runs for `dev-ts-2` and 156 for `dev-js-2`, where one build has no test file. A build's score is the mean share of the other builds' tests that pass on it. All groups of two, three and four builds were then formed, and in each group the build with the highest score within the group was picked.

**Evidence.**

| Task | Builds accepted by the hidden grader | Other builds' tests passing, lowest and highest build | Picked build accepted, groups of three | A build picked at random | Group holds an accepted build |
|---|---|---|---|---|---|
| `dev-ts-2` | 7 of 14 | 96.8% to 99.2% | 57% | 50% | 90% |
| `dev-js-2` | 3 of 13 | 84.6% to 99.3% | 43% | 23% | 58% |

On `dev-ts-2` every rejected build fails the same hidden check, and the other builders' suites, 37 to 72 tests each, pass on it almost completely: none of them tests that rule. On `dev-js-2` the score ranks an accepted build above a rejected one in 77% of pairs. Every build that has tests passes its own.

**Limits.** One model, two tasks, and three accepted builds behind the `dev-js-2` figures. Scores inside a group of three rest on two test suites. Tests were run as written; no test was dropped for depending on one build's file layout. A second review session repaired two, none and one of four rejected `dev-js-2` builds in three trials, two of them on the same four builds ([first](../../../factorial-grids/trials/review-plus-grid-ember/result.json), [second](../../../risk-ranked-review/trials/top-section-review-ember/result.json), [third](https://github.com/PathGuided/modulator/pull/417)). From the same starting rate that reaches a similar share of accepted builds for two sessions' cost instead of three builds'.

**Decision.** No paid trial. Agreement between builds finds only rules that at least one builder tested, and the rules that reject these builds are mostly ones no builder tested.
