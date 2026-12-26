# Trace a pairwise feature-collision matrix before synthesizing stateful code

In the [deviation guide-words trials](../deviation-guide-words/README.md), builds that ran every operation to completion on valid single-feature inputs still failed hidden checks where two rules of the specification met. In our disjoint calibration probe on stateful multi-command engines, all four pinned models passed 100% of single-feature (`1-way`) command sequences on the cold-chain monitor while failing 2-way and 3-way rule intersections. When an agent mentally walks through examples one requirement at a time before writing code, every example holds the remaining modifiers at benign defaults—leaving pairwise feature collisions unexamined.

Empirical fault-interaction studies at NIST across medical devices, browsers, servers, and NASA Goddard flight software found that 70%–95% of software defects are triggered by 1-way or 2-way ($t=2$) parameter interactions ([Kuhn, Wallace & Gallo, IEEE TSE 2004](https://doi.org/10.1109/TSE.2004.24); building on Taguchi orthogonal arrays in industrial experimental design). Combinatorial testing executes $t=2$ covering arrays against an existing system under test; asking a coding model to construct and resolve a 6-row $t=2$ collision matrix in prose *before* emitting its implementation is an analogy whose effect against a matched 6-scenario single-factor trace must be measured.

Before synthesizing a stateful multi-operation JavaScript engine, the `pairwise-covering-trace` arm instructs the model to extract the specification's interacting modifiers and trace a 6-row $t=2$ Pairwise Collision Matrix (under 350 words) where every row simultaneously activates at least two potentially conflicting modifiers or lifecycle states, resolving each expected return value and post-state before emitting a fenced JavaScript block. The matched active control (`single-factor-trace`, primary baseline) traces 6 concrete 1-factor scenarios under the same 350-word cap before coding, and `direct` emits code immediately. The [specifications](cases.mjs), model routes, token cap (`24000`), and deterministic `node:vm` [oracle grader](screen.mjs) stay fixed across all arms.

We predict `pairwise-covering-trace` will increase full-suite pass rates and 2-way+ collision sub-vector accuracy relative to `single-factor-trace` without degrading 1-way accuracy. Potential harms include hallucinating an erroneous resolution at an unfamiliar 2-way intersection and hard-coding that misreading into the engine, neglecting basic 1-way return shapes while focusing on exotic pairs, and higher completion token cost per pass.

## Result

**Hold on Muse Ember 1.1, DeepSeek V4.1 Flash 1214, and Mistral 5 Nano; retire unverified pre-code pairwise tracing on Tencent HY4.1 Flash.** Across 144 pinned OpenRouter calls costing $0.096146 ([plan](trials/combinatorial-covering-traces/plan.json), [result](trials/combinatorial-covering-traces/result.json), [observations](trials/combinatorial-covering-traces/observations.json)), zero length cutoffs occurred. The pairwise arm passed **14/48** tasks overall against **15/48** for the single-factor control. Across model and arm combinations, pass rates were **87.5%–96.9%** on the sequences labeled 1-way and **35.9%–41.6%** on those labeled 2-way+.

| Route | `direct` | `single-factor-trace` (control) | `pairwise-covering-trace` | Paired gains / losses vs control | 1-way vectors (`control` → `pairwise`) | 2-way+ collision vectors (`control` → `pairwise`) | Cost / pass (`control` → `pairwise`) | Verdict |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- |
| Muse Ember 1.1 | 4/12 ($0.0084) | 4/12 ($0.0103) | 4/12 ($0.0106) | +0 / −0 | 31/32 → 31/32 | 707/1699 → 707/1699 | $0.00259 → $0.00266 (+2.8%) | **hold** |
| HY4.1 Flash | 4/12 ($0.0028) | 4/12 ($0.0037) | 2/12 ($0.0037) | +0 / −2 | 28/32 → 31/32 | 612/1699 → 702/1699 | $0.00092 → $0.00185 (+101.1%) | **retire** |
| DeepSeek V4.1 Flash 1214 | 3/12 ($0.0044) | 4/12 ($0.0056) | 4/12 ($0.0054) | +0 / −0 | 31/32 → 28/32 | 707/1699 → 610/1699 | $0.00141 → $0.00136 (−3.5%) | **hold** |
| Mistral 5 Nano | 4/12 ($0.0064) | 3/12 ($0.0158) | 4/12 ($0.0189) | +1 / −0 | 31/32 → 31/32 | 705/1699 → 707/1699 | $0.00527 → $0.00471 (−10.5%) | **hold** |

### Paired task outcomes

- On HY4.1 Flash, the pairwise arm passed 90 more collision sequences (612 to 702) and three more 1-way sequences (28 to 31) than the control. It lost two full tasks, `delegation-acl` and `cache-singleflight`. A single mismatch fails a task regardless of gains elsewhere.
- On DeepSeek V4.1 Flash, both traces gained `delegation-acl` over direct synthesis (3/12 to 4/12). The pairwise response for `saga-orchestrator` lacked the target function (`missing_target_fn`).
- On Mistral 5 Nano, the pairwise arm recovered `cache-singleflight` against the control (3/12 to 4/12), matching direct synthesis at 2.92 times its cost. One gain fell short of the registered two-gain threshold.

### Limitations & next step

The [generator](cases.mjs) adds long random command sequences to the collision suite without checking how many features interact. More steps also give more opportunities for a mismatch. These rates describe the two suites. They cannot establish how often a feature interaction caused a failure.

The [grader](screen.mjs) compares complete state and reply objects. For example, the saga oracle expects `{ fp, replyBase }` for replay records and the FX oracle expects both `settledDeficit` and `closeOutOnly` in a successful `POST_COLLAT` reply. The specifications omit those details. Seven tasks with rejection replies omit the required `code` key from their prompts. All seven failed on every route and arm. The recorded counts cannot distinguish a representation mismatch from a logic error or show how a trace influenced the code. A replication should specify the graded fields and verify which features each sequence exercises.

Each task evaluates single-turn synthesis of a self-contained stateful engine (~144 multi-step sequences per task) at each endpoint's minimum supported thinking level (`minimal` for Meta and Mistral, `none` for Tencent and DeepSeek) with `repeats = 1` at temperature 0.2. Because mental $t=2$ resolution without an oracle risks encoding wrong collision assumptions, the constructive follow-up is to test $t=2$ covering-array generation inside an **executable test-and-repair turn** where candidate assertions are checked against runtime behavior rather than trusted unverified before coding.

## Reproduce offline

Run these commands from the repository root:

```sh
node research/interventions/pairwise-collisions/check.mjs
node research/interventions/pairwise-collisions/analyze.mjs
node research/trials/registry.mjs
```
