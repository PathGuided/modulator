# Trace a pairwise feature-collision matrix before synthesizing stateful code

In the [deviation guide-words trials](../deviation-guide-words/README.md), builds that ran every operation to completion on valid single-feature inputs still failed hidden checks where two rules of the specification met. In our disjoint calibration probe on stateful multi-command engines, all four pinned models passed 100% of single-feature (`1-way`) command sequences on the cold-chain monitor while failing 2-way and 3-way rule intersections. When an agent mentally walks through examples one requirement at a time before writing code, every example holds the remaining modifiers at benign defaults—leaving pairwise feature collisions unexamined.

Empirical fault-interaction studies at NIST across medical devices, browsers, servers, and NASA Goddard flight software found that 70%–95% of software defects are triggered by 1-way or 2-way ($t=2$) parameter interactions ([Kuhn, Wallace & Gallo, IEEE TSE 2004](https://doi.org/10.1109/TSE.2004.24); building on Taguchi orthogonal arrays in industrial experimental design). Combinatorial testing executes $t=2$ covering arrays against an existing system under test; asking a coding model to construct and resolve a 6-row $t=2$ collision matrix in prose *before* emitting its implementation is an analogy whose effect against a matched 6-scenario single-factor trace must be measured.

Before synthesizing a stateful multi-operation JavaScript engine, the `pairwise-covering-trace` arm instructs the model to extract the specification's interacting modifiers and trace a 6-row $t=2$ Pairwise Collision Matrix (under 350 words) where every row simultaneously activates at least two potentially conflicting modifiers or lifecycle states, resolving each expected return value and post-state before emitting a fenced JavaScript block. The matched active control (`single-factor-trace`, primary baseline) traces 6 concrete 1-factor scenarios under the same 350-word cap before coding, and `direct` emits code immediately. The [specifications](cases.mjs), model routes, token cap (`24000`), and deterministic `node:vm` [oracle grader](screen.mjs) stay fixed across all arms.

We predict `pairwise-covering-trace` will increase full-suite pass rates and 2-way+ collision sub-vector accuracy relative to `single-factor-trace` without degrading 1-way accuracy. Potential harms include hallucinating an erroneous resolution at an unfamiliar 2-way intersection and hard-coding that misreading into the engine, neglecting basic 1-way return shapes while focusing on exotic pairs, and higher completion token cost per pass.

## Result

**Hold on Muse Ember 1.1, DeepSeek V4.1 Flash 1214, and Mistral 5 Nano; retire unverified pre-code pairwise tracing on Tencent HY4.1 Flash.** Across 144 pinned OpenRouter calls costing $0.096146 ([plan](trials/combinatorial-covering-traces/plan.json), [result](trials/combinatorial-covering-traces/result.json), [observations](trials/combinatorial-covering-traces/observations.json)), zero length cutoffs occurred. The sub-vector telemetry confirmed the underlying fault-interaction asymmetry across every model and arm—1-way sequences passed at **87.5%–96.9%**, whereas 2-way+ collision sequences passed at **35.9%–41.6%**—but forcing the model to predict 2-way collision outcomes *in prose without an executable oracle* did not surpass `single-factor-trace` overall (14/48 versus 15/48 full-task passes).

| Route | `direct` | `single-factor-trace` (control) | `pairwise-covering-trace` | Paired gains / losses vs control | 1-way vectors (`control` → `pairwise`) | 2-way+ collision vectors (`control` → `pairwise`) | Cost / pass (`control` → `pairwise`) | Verdict |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- |
| Muse Ember 1.1 | 4/12 ($0.0084) | 4/12 ($0.0103) | 4/12 ($0.0106) | +0 / −0 | 31/32 → 31/32 | 707/1699 → 707/1699 | $0.00259 → $0.00266 (+2.8%) | **hold** |
| HY4.1 Flash | 4/12 ($0.0028) | 4/12 ($0.0037) | 2/12 ($0.0037) | +0 / −2 | 28/32 → 31/32 | 612/1699 → 702/1699 | $0.00092 → $0.00185 (+101.1%) | **retire** |
| DeepSeek V4.1 Flash 1214 | 3/12 ($0.0044) | 4/12 ($0.0056) | 4/12 ($0.0054) | +0 / −0 | 31/32 → 28/32 | 707/1699 → 610/1699 | $0.00141 → $0.00136 (−3.5%) | **hold** |
| Mistral 5 Nano | 4/12 ($0.0064) | 3/12 ($0.0158) | 4/12 ($0.0189) | +1 / −0 | 31/32 → 31/32 | 705/1699 → 707/1699 | $0.00527 → $0.00471 (−10.5%) | **hold** |

### Diagnostic findings

1. **Self-predicted collision tables cut both ways without runtime execution.** On HY4.1 Flash, `pairwise-covering-trace` raised aggregate 2-way+ collision sequence passes from 612/1699 (36.0%) to 702/1699 (41.3%, +90 sequences) and 1-way passes from 28/32 to 31/32, yet lost two previously passing engines (`delegation-acl` and `cache-singleflight`). Confirming the predicted harm, when a non-reasoning pass resolves a subtle 2-way intersection incorrectly in its pre-code table, it faithfully translates that faulty cell into the code.
2. **Active trace controls isolate structure from mere pre-code deliberation.** On DeepSeek V4.1 Flash, writing *either* 6-scenario trace rescued `delegation-acl` relative to `direct` (3/12 → 4/12), showing that the gain came from pre-code scenario enumeration rather than pairwise structure; `pairwise-covering-trace` also incurred one invalid syntax output (`I`) on `saga-orchestrator`. On Mistral 5 Nano, `single-factor-trace` regressed on `cache-singleflight` (4/12 → 3/12) while `pairwise-covering-trace` recovered it (4/12), short of the registered two-gain advancement threshold and at 2.92× the cost of `direct`.

### Limitations & next step

Each task evaluates single-turn synthesis of a self-contained stateful engine (~144 multi-step sequences per task) at each endpoint's minimum supported thinking level (`minimal` for Meta and Mistral, `none` for Tencent and DeepSeek) with `repeats = 1` at temperature 0.2. Because mental $t=2$ resolution without an oracle risks encoding wrong collision assumptions, the constructive follow-up is to test $t=2$ covering-array generation inside an **executable test-and-repair turn** where candidate assertions are checked against runtime behavior rather than trusted unverified before coding.

## Reproduce offline

Run these commands from the repository root:

```sh
node research/interventions/pairwise-collisions/check.mjs
node research/interventions/pairwise-collisions/analyze.mjs
node research/trials/registry.mjs
```
