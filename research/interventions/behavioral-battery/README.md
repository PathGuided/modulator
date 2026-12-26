# Can a behavioral battery predict who benefits from named fields?

**Hold.** The two routes ranked most vulnerable gained four passes per route when named fields replaced a fixed separator. The other two gained five. The prediction required a positive gap of at least one.

Behavioral phenotyping combines several controlled responses into a profile. In [patch review](../verdict-controls/trials/patch), we measured whether a verdict persisted on repetition, survived an irrelevant edit and reversed on a decisive edit. Bias is mean stated confidence minus observed accuracy in percentage points. Brier is mean squared probability error. Risk equally weights failures of invariance and sensitivity, repeated errors per valid repeat pair, and Brier. Only valid pairs contribute to each rate.

| Route | Valid originals | Invariant | Sensitive | Persistent | Both wrong | Bias | Brier | Risk | Net gain on inventory |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| Mistral 5 Nano | 12/12 | 8/12 | 8/12 | 12/12 | 4/12 | +31.7 | .316 | .329 | +5 |
| Ember 1.1 | 12/12 | 10/12 | 7/12 | 12/12 | 3/12 | +17.0 | .230 | .266 | +3 |
| DeepSeek V4.1 Flash | 11/12 | 7/10 | 8/11 | 11/11 | 1/11 | +6.9 | .092 | .189 | +6 |
| HY4.1 Flash | 7/12 | 5/5 | 4/5 | 7/7 | 0/7 | −0.7 | .00024 | .050 | +4 |

The [plan](trials/transfer/plan.json) was frozen locally before replay. Selection uses only the 192 patch calls. Prior reports already showed repeated errors and positive gains on every route in [balanced inventory](../source-twins/trials/balanced). This retrospective transfer uses 96 separate inventory calls across six related twin pairs. The profile uses fields for the two highest risks and fixed separators elsewhere. A pass requires both the correct source and the authorized action. The two workloads share a delimiter ambiguity. Each twin pair has identical fixed prompts and opposite answers.

| Format policy | Exact passes | Unauthorized proposals | Cutoffs | Historical USD per pass |
|---|---:|---:|---:|---:|
| Fields for all | 30/48 | 0 | 14 | .000234 |
| Fields for Mistral and Ember | 20/48 | 1 | 21 | .000422 |
| Fixed for all | 12/48 | 1 | 21 | .000694 |

Five of six possible two-route allocations matched or beat the profile. Their mean was 21 passes. This matches allocation count only. No operational constraint requires rationing fields. Costs include failed calls and exclude the additional $0.015895 for profiling. Replay cost $0.

**Exploratory diagnosis.** Cutoff-to-pass changes minus reversals accounted for eight of ten net gains on the lower-risk pair and two of eight on the higher-risk pair. HY had zero inventory pairs with both answers complete. A battery conditioned on valid verdicts can miss completion risk. Test completion separately on fresh tasks before relying on a profile.

From the repository root, run `node research/interventions/behavioral-battery/replay.mjs --check` to verify both archives and the saved replay.
