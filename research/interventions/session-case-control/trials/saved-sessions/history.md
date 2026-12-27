# Do features of a build session separate rejected from accepted builds?

Retrospective offline check · 126 saved Pi build sessions of the development tasks by `openrouter-meta/meta/muse-ember-1.1` and `openrouter-tencent/tencent/hy4.1-flash` · no model call

**Problem.** A review session after every build doubles the cost. A score computed from the build session's own record could limit reviews to the builds likely to be rejected.

**Intervention.** None was run on a builder. Each saved session was reduced to 25 features of its record, among them minutes, time-out, counts of edits and tool calls, runs of the builder's own tests and the share of those runs that showed a failure. Sessions were grouped by task and model. The 11 groups that hold both accepted and rejected builds contain 117 sessions, 55 of them accepted. Each feature was compared between accepted and rejected sessions by permuting the verdicts within groups.

**Evidence.**

The share of the builder's own test runs that showed a failure has a median of 0.17 in accepted sessions and 0.47 in rejected ones (p = 0.02). Session minutes (p = 0.03) and hitting the time limit (p = 0.04) also differ between the two. No other feature reached the 5% level.

**Limits.** Twenty-five comparisons at the 5% level yield one or two such results by chance, and no correction was applied. The sessions come from trials with different arms, which the grouping by task and model does not remove. Nothing was tested on sessions outside the 117.

**Decision.** No score and no paid trial. The three differences are too weak, at this number of features, to act on.
