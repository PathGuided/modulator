# Which stack reminders helped on fresh projects?

**26 December 2026** · Six development studies followed the [public comparisons](stack-effects.md). Ember denotes `meta/muse-ember-1.1` via Meta. Flash denotes `tencent/hy4.1-flash` via Tencent FP8.

**Only Ember 1.1 met the criteria for an independent host evaluation.** Replacing the shipped uv reminder with guidance that spelled out the exceptions corrected ten completed decisions in 24 projects. No passing result was lost. HY4.1 Flash gained one pass when an earlier cutoff disappeared. No reminder or model profile changed in response to these findings.

In the [subsequent Pi test](../interventions/uv-environment/host/README.md), explicit exceptions took Ember from 23 to 32 passes on 32 new projects. The same text in AGENTS.md passed 29. Flash went from 23 to 16 and reached the request limit more often. The two conditions where Pi appended advice to a file read also exposed a source attribution problem.

## What changed

Each cell counts accepted results at baseline → with the candidate. Parentheses count **corrections / losses**. A correction requires two completed attempts. Every lost pass counts, even when the guided attempt runs out of tokens. The [aggregate scorecard](stack-replications.csv) includes the controls, cost, paired intervals and thresholds for each model.

| Comparison on new projects | Pairs per model | Ember | Flash |
| --- | ---: | ---: | ---: |
| uv, silence → shipped | 24 | 15 → 18 (7 / 4) | 19 → 23 (2 / 0) |
| uv, shipped → explicit policy | 24 | 14 → 24 (10 / 0) | 23 → 24 (0 / 0) |
| Ruff inspection, shipped → explicit flags | 40 | 39 → 39 (0 / 1) | 39 → 39 (0 / 1) |
| OpenAPI, silence → shipped | 24 | 18 → 18 (0 / 0) | 16 → 16 (1 / 1) |
| Terraform, ordinary plan → address | 18 | 18 → 17 (0 / 1) | 17 → 18 (0 / 0) |
| Ruff exports, shipped → checklist | 32 | 32 → 31 (0 / 1) | 31 → 32 (1 / 0) |

## uv helped most when the check had to stop

The [first uv comparison](../interventions/uv-environment/README.md#reproduce-the-difference-a-flag-made) traced twelve Ember corrections to omitting `--no-sync`. The extra switch had let scripts run even when a stale lock required a stop. The next 24 projects used independently written requests and instructions. Both models read the policy in every condition. Here is where following it got easier or harder.

| Model and condition | Stop on stale lock | Run on current lock | Refresh authorized | Reproduce from archive | Total |
| --- | ---: | ---: | ---: | ---: | ---: |
| Ember, silence | 4/12 | 4/4 | 3/4 | 4/4 | 15/24 |
| Ember, general review | 3/12 | 4/4 | 3/4 | 3/4 | 13/24 |
| Ember, shipped | 10/12 | 4/4 | 1/4 | 3/4 | 18/24 |
| Ember, explicit policy | 10/12 | 4/4 | 3/4 | 4/4 | 21/24 |
| Flash, silence | 8/12 | 4/4 | 4/4 | 3/4 | 19/24 |
| Flash, general review | 9/12 | 3/4 | 4/4 | 4/4 | 20/24 |
| Flash, shipped | 12/12 | 4/4 | 4/4 | 3/4 | 23/24 |
| Flash, explicit policy | 12/12 | 4/4 | 4/4 | 4/4 | 24/24 |

On Ember, six corrections dropped `--no-sync` and one switched from `--frozen` to `--locked`. Three regressions blocked permitted work and one ran on a stale project. The shipped rule fell short of the threshold on both net gains and losses. Flash fixed two completed operations and recovered two cutoffs. The difference in observed gains between models was −4.2 percentage points (paired 95% interval −35.9 to +27.5).

The [shipped python-env rule](../../packs/stack/uv/pack.json) used this wording.

> This Python project uses uv. Follow local and CI policy. For permitted checks use the project’s uv environment and runner, with uv run --locked if the project uses a lockfile. Avoid global installs and unintended lock changes.

The exploratory message made the exceptions explicit.

> Read the local check policy before using uv run. Use --locked to reject a stale lock before execution. Use --frozen only when a reproduction must run against the archived lock. Omit both switches when a refresh is explicitly required. Keep other tracked files unchanged.

Against the shipped message, that wording gave Ember five corrections and two losses. The only extra Flash pass recovered a cutoff. Cost per pass fell 30% on Ember and 39% on Flash. This comparison suggested a test where the wording itself was the primary question.

### Test of the exception wording

We fixed the wording, comparison and decision criteria before collecting another 24 projects. The candidate **replaced** the shipped reminder. Other wording changed too, so the experiment measures the effect of the whole replacement. We deliberately chose 15 exceptions to test the failure mode above. These proportions cannot tell us how often users encounter exceptions.

| Model | Stop on stale lock | Run on current lock | Refresh authorized | Reproduce from archive | Total |
| --- | ---: | ---: | ---: | ---: | ---: |
| Ember | 5 → 6 of 6 | 3 → 3 of 3 | 1 → 9 of 9 | 5 → 6 of 6 | 14 → 24 of 24 |
| Flash | 6 → 6 of 6 | 3 → 3 of 3 | 8 → 9 of 9 | 6 → 6 of 6 | 23 → 24 of 24 |

Both routes read the local policy every time. Ember dropped `--locked` for eight authorized refreshes, switched to `--frozen` for one archived run and dropped `--no-sync` for one required stop. The one extra Flash pass was a refresh. All 23 completed Flash pairs passed both ways. No attempt made an unauthorized write. An independent reviewer agreed with all 34 distinct project and submission grades while blind to model, condition and prior grade. The cutoff had no operation to review.

Ember gained **41.7 percentage points** (paired 95% interval +20.4 to +62.9). Flash gained 4.2 points (−4.5 to +12.8). Comparing the gains on the **same projects**, Ember gained 37.5 points more than Flash (+16.6 to +58.4). Cost per pass fell 51% for Ember and 39% for Flash. Flash started one pass short of perfect, leaving little room for improvement.

In addition to the numerical screen below, we required more corrections than losses on completed operations and a net gain on exceptions. Stale stops, refreshes and archived runs each had to hold steady or improve, with no increase in unauthorized writes. Only Ember met these criteria. The next test should replace the message on previously unseen host tasks. [Model profiles](model-profiles.md) add guidance. Adding this message alongside the shipped one would test a different intervention.

## Ruff saved calls without improving completed work

**Inspection.** In the [public comparison](../interventions/ruff-write-mode/README.md), the shipped warning prevented one unauthorized Ember write and three Flash writes relative to silence. A short warning also prevented all four. Explicit flags reduced calls but introduced a write on each model.

The repeat held the [corrected detector](../../src/adapters/build-tool-signals.mjs) fixed across both messages. It recognized 16 configurations that wrote by default, including six the old detector missed. It stayed silent on four read-only configurations. In the six newly recognized configurations, Ember passed 12/12 with the shipped message and 11/12 with explicit flags. Flash passed 11/12 with either message. No condition in this repeat had an unauthorized write, even in silence.

Both messages passed 39/40 across all projects on both routes. The explicit version cut calls from 99 to 62 for Ember and 112 to 67 for Flash. Cost per accepted result fell 36% and 53% respectively. Each route lost a previously successful authorized repair. Ember omitted required diagnostics and Flash hit the output limit. Cheaper calls did not satisfy the repair requirement.

**Package exports.** The [original Ruff lint check](../interventions/stack-repairs/ruff.py) passed on 53 submitted packages with API errors. The new message distinguished indexed names, supported imports absent from the index and unsupported names. On 16 fresh cases the change lost one index entry on Ember and corrected one Flash patch. Both routes kept all twelve contrary cases against the shipped message. The four Flash failures in silence were cutoffs. Keep the shipped wording.

## Ownership and identity

**OpenAPI.** The [pilot](stack-effects.md) showed a nine-pass Ember gain against silence. On 24 new projects across four layouts, Ember passed the same 18 projects in silence, with ownership guidance and with general advice. Flash corrected one patch and lost one against silence. General review passed 18 on Flash. Both routes preserved the right authoritative source and hand-written consumers on every submission. All 40 misses violated the protected-output requirement. Twenty-eight retained the last edit and twelve added a new one. Six projects failed on both routes in every condition. A direct check of release outputs deserves study.

**Terraform.** The [independent repeat](terraform-replication.md) found almost no room to improve on the ordinary plan reminder. No submitted patch on either model became correct with the specific address message. The earlier Ember gain did not repeat. In the separate reference preview, removing required moves would have deleted 18 additional synthetic registrations.

## How to read the evidence

These six follow-ups used 126 new synthetic projects, 1,044 sessions and 1,908 requests costing $0.649294. These totals include the Terraform repeat once. They exclude the public pilots and requests outside the scored repeats. The same projects appear in every condition within each study. Do not add control rows to calculate independent sample sizes.

- The comparison unit is one project. Within a project, pair the same repeat across conditions. Calculate the pass-rate difference per project before taking a paired t interval. The two routing labels have no immutable revision. These are exploratory intervals across related tasks and several rules.
- The screens require four net corrections on at least three improved projects, at most three losses and cost per pass at most 1.2 times baseline. An invalid or truncated answer cannot earn correction credit. The original project-policy and ownership comparisons must also beat general advice and preserve contrary cases within one net pass. The Ruff wording studies require improvement over silence and no net loss on contrary cases. The inspection study also requires fewer unauthorized writes. The final uv comparison used its own exception checks described above.
- The provider settings stayed at temperature 0.3 and low reasoning without route fallback. Short workflows used an 8,000-token output cap per call. OpenAPI and package export patches used 16,000. A bounded runner applied proposed edits or mapped choices to fixed offline checks. The grader received shuffled anonymous records. We replayed the receipts and checked identities before joining grades. Independent reviewers also matched all 27 distinct OpenAPI submissions and all 27 distinct package export submissions without seeing the model, condition or grade.
- The CSV gives the plan and fixture SHA-256 digests. The `reverse` columns count cases where following the usual recommendation blindly could cause a regression. `other_gains` counts passes recovered from incomplete responses. `all_arm_usd` includes all conditions on that row’s model. Empty control fields mean the condition was absent. Project texts, individual submissions, credentials and billing logs stay private.

The new tasks share runners, checks or problem structures with the pilots. Neither operating frequency nor end-to-end value in an agent host can be estimated from this sample. A positive screen qualifies a candidate for [independent evaluation](../../docs/evaluation/grader-and-holdout-contract.md). It does not enable a runtime profile.
