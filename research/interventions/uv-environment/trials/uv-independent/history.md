# The uv default improved stale checks and blocked some exceptions

Retrospective record · 26 December 2026 · [Pilot](../uv-environment/result.json) · [Fresh comparisons](../../../../trials/stack-replications.md)

**Question.** On fresh project policies, does the shipped uv reminder help compared with silence? General review and guidance naming the exceptions were additional conditions.

**Evidence.** Twenty-four projects, one attempt per condition, 192 sessions and 576 calls cost $0.151437. Ember 1.1 via Meta went from 15 to 18 passes with seven corrections and four regressions. The rule blocked three additional authorized exceptions. HY4.1 Flash via Tencent FP8 went from 19 to 23 with two corrections and two cutoff recoveries. The [aggregate scorecard](../../../../trials/stack-replications.csv) preserves failures and charges.

**Decision.** Hold both shipped-rule comparisons. The alternative message passed 21 on Ember and 24 on Flash. Test that wording directly against the shipped instruction. These cases exercise one runner decision under synthetic project policies.
