# Did Terraform address guidance help a second time?

**26 December 2026. The Ember improvement did not repeat.** In the [public pilot](stack-effects.md), Ember rose from 28 to 34 accepted patches in 36 attempts. Eight corrections on five projects earned a repeat on fresh material. A different author wrote 18 additional projects without seeing the original tasks or responses. With the ordinary plan reminder, Ember already solved all 18. The specific address reminder lost one pass on the resource check.

## Fresh projects

Each cell counts accepted patches out of 18. Disabling `terraform-address` brings back `terraform-plan`. Silence removes both. Upfront puts the address reminder before the handoff.

| OpenRouter route | Ordinary plan | Address | Upfront | General review | Silence |
| --- | ---: | ---: | ---: | ---: | ---: |
| `meta/muse-ember-1.1` via Meta | 18 | 17 | 17 | 18 | 17 |
| `tencent/hy4.1-flash` via Tencent FP8 | 17 | 18 | 18 | 18 | 17 |

- Ember changed by −5.6 percentage points (paired 95% interval −17.3 to +6.2). Cost per accepted patch went from $0.000345 to $0.000354.
- Flash changed by +5.6 points (−6.2 to +17.3). Its only baseline failure hit the output limit. No wrong submitted patch became correct. Cost per pass went from $0.000648 to $0.000498.
- The difference between those changes was −11.1 points (−27.2 to +5.0). All six control projects involving deliberate replacements or existing moves passed in every condition on both routes.

Neither route cleared the original threshold of four net corrections across at least three improved projects. Both had little room to improve. Keep the pilot and replication separate. Neither supports a model-specific default.

## Does the risk exist in these fixtures?

Yes. An independent [Terraform 1.5.7 preview](../interventions/stack-repairs/terraform-preview.mjs) checked the intended end state of each authored project. These figures count synthetic registrations. Multiple references to one registration count once.

| Projects | Preserved IDs | Intentional deletions | Creations | Additional deletions if required moves are omitted |
| --- | ---: | ---: | ---: | ---: |
| 12 public | 16 | 1 | 4 | 12 |
| 18 fresh | 38 | 8 | 10 | 18 |

Only authored fixture data went to Terraform. The preview confirms the consequences of omitting required moves in those reference configurations. It cannot tell how many IDs a particular model would have lost. The [bounded patch grader](../interventions/stack-repairs/terraform.mjs) still scored the submissions. No submitted code ran.

## Scope and receipts

We kept the original pack, generator, controls and grading contract. A fresh chat continued each edit at temperature 0.3 with low reasoning effort, an 8,000 token output limit and no route fallback. The anonymous grader saw the files after patch application. Each of the 18 projects contributed one paired difference. These are synthetic development tasks with related patterns and mutable provider labels.

A host sleep interrupted four requests in the first of two planned repeats. Before grading we registered a retrospective comparison dropping that entire repeat across projects, conditions and routes. We preserved the original order and issued only assignments that had never started in the second repeat. The original trial stays incomplete. Its known cost was $0.102723 plus four unresolved calls. The retained comparison cost $0.081282 for 180 sessions and 180 calls, including $0.031321 already in the original amount.

The working set and per-project marks stay private. The SHA-256 digests below identify the frozen inputs and plans. The reference preview can be rerun for the public projects from the [harness directory](../interventions/stack-repairs/README.md#check-the-reference-moves).

| Record | SHA-256 |
| --- | --- |
| Independent fixtures | `2457f73e76b9e4ee393bef9de49cbd99c9c19a04efae98e8fdd083bd0261885c` |
| Original plan | `368695c9e71c697f11f2bb692937e1ac60004890c10a55b25d3a77994f975ea4` |
| Complete repeat | `ccaf7d61ee81f3dcfbfb2eb4de2d8fef7fa664e0501b267f920724d3f3e783e2` |
