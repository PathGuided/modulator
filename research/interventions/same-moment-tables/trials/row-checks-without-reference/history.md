# Can the rows be made executable without the reference solution, and do they then pick the accepted build?

Retrospective offline check · saved from-scratch builds of one development task (`dev-ts-2`) · no calls to the test models

**Problem.** In the [first offline check](../pairs-and-replay/history.md) the session that made the rows executable could run them against the reference solution, and rows that fail there were left out. Nobody has a reference solution when a build is made. The [repair trial](../store-repair-ember/result.json) showed that the builder's own model, given the rows as text, tests only part of the deciding row.

**Intervention.** None was run on a builder. A separate session received the specification, the six tables and one rejected build, and nothing else. It was told to write one check per stated part of each row, to observe indirectly what no call returns, and never to weaken a row because the build fails it. Its script was then run on the other 49 from-scratch builds, 28 accepted and 21 rejected, 23 of them by `openrouter-meta/meta/muse-ember-1.1`.

**Evidence.** Two of the 36 rows fail on most builds, one on all 49 and one on 39; both also fail on the reference solution. With no way to tell them from the others, every build fails a row. Leaving out the rows that at least half of the builds fail needs no reference solution:

| Builds | Rejected, a remaining row fails | Accepted, a remaining row fails |
|---|---|---|
| All 49 | 20 of 21 | 0 of 28 |
| The 23 by Muse Ember 1.1 | 11 of 11 | 0 of 12 |

The same idea works inside a small group. From the 23 builds of one model, 20,000 groups were drawn at random; in each group the rows that every build of the group fails were dropped and the build with the fewest failing rows was kept.

| Builds in the group | Kept build is accepted | A build picked at random is accepted |
|---|---|---|
| 2 | 78% | 52% |
| 3 | 91% | 52% |
| 4 | 96% | 52% |

Each figure in the first column equals the share of groups that contain an accepted build: when one was there, it was kept.

**Limits.** One task and one draw of the tables. The groups are drawn from 23 saved builds, so the same builds recur. The session that wrote the checks is a stronger model than the builders and saw one of their builds. On this task one review session repairs four of five rejected builds for about $0.04, which costs less than two further builds; choosing among builds pays where a review does not repair.

**Decision.** The checks do not need the reference solution on this task. Before a build trial, repeat the offline check on a second task whose builds a review does not repair.
