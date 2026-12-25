# When does a previous check still count?

Retrospective decision study · Go and Rust · [PR #259](https://github.com/PathGuided/modulator/pull/259) · [Study findings](../../../../behavior/verification/findings.md)

**Problem.** An agent can order another job after the right project has already passed on its latest inputs. An instruction to run checks can reinforce that mistake.

**Intervention.** The revised reminder explains how to recognize sufficient coverage and when a previous pass expires. The comparison used the previous wording. The stopping rule interpretation comes from this retrospective entry.

**Evidence.** Five synthetic decisions repeated four times per wording. HY4.1 Flash went from 15/20 to 20/20 accepted proposals. The prior wording had two redundant checks, one premature finish and two cutoffs. Muse Ember 1.1 passed 20/20 with both. The [schedule](../../../../behavior/verification/schedule.tsv) records the study as `check-freshness`. The public summary gives no separate dollar total for this comparison.

**Decision.** Keep the clarification. These tasks were selected after observing failures. Test on fresh histories before claiming a broader benefit. Separate the effect of a reminder from the effect of explicit evidence about which inputs each job covered.
