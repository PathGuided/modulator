# Hoist late override guards into a linear dominator chain via a reverse specification scan

- **Field:** Cognitive psychology of serial-position primacy ([Murdock, J. Exp. Psychol. 1962](https://doi.org/10.1037/h0045106)) and compiler control-flow dominator trees ([Cytron et al., ACM TOPLAS 1991](https://doi.org/10.1145/115372.115320))
- **Agent failure:** When multi-clause prose specifications place terminal latches and safety guards in the opening paragraphs, affordable coding models pass over 95% of state-machine tasks in direct synthesis; when equivalent specifications follow happy-path-first document ordering (normal operations first, cross-cutting telemetry counters and emergency lockouts in late paragraphs), direct pass rates drop sharply. Full $O(2^k)$ SCR condition tables recover override precedence on non-thinking DeepSeek V4.1 Flash, but Cartesian row expansion inflates output tokens or induces row-compression drops on other endpoints.
- **Runtime change:** Before writing code, `bottom-up-dominator-hoist` scans the specification backward from the final paragraph to the first and emits a compact $O(k)$ 6-to-8 line Dominator Precedence Chain (`Rank 1 > Rank 2 > ... > Normal Happy Path`, `< 160` words) hoisting late overrides, cross-cutting counters, and narrow carve-outs (`unless X`) ahead of normal flow, then emits a fenced JavaScript block. Evaluated against a length-matched 6-to-8 bullet `top-down-checklist` (`< 160` words, `primary[0]`) and `direct` synthesis.
- **Falsifiable test:** Across 12 fresh happy-path-first stateful JavaScript reducers (~143 multi-step sequences per task) and 4 pinned affordable endpoints (`planHash: f7aeba4eb303b39dc9274302da6662fa2fc984b132676dc7e3c52c2b88c0442b`), `bottom-up-dominator-hoist` must achieve at least `+2` net task gains (`maxLosses <= 1`, cost/pass ratio `<= 1.35`) over `top-down-checklist` and at least match `direct`, or else be held or retired per model.

## Trial: `reverse-scan-precedence`

144 paired requests (`4 models × 3 arms × 12 tasks × 1 repeat`, total live spend **$0.111860** vs `$0.35` budget). Each endpoint ran at its minimum supported thinking setting (`minimal` for `meta/muse-ember-1.1` and `mistralai/mistral-5-nano`; `none` for `tencent/hy4.1-flash` and `deepseek/deepseek-v4.1-flash-1214`) with `temperature: 0.2` and `max_tokens: 24000`.

### Paired task & sub-vector results

These scores use the original trial oracle. On `wind-turbine-pitch`, the prompt requires `FEATHER_HOLD` while already latched, but the oracle returns `STORM_FEATHER` again if storm conditions recur. This affects 67 of 140 collision sequences. All 12 responses failed that task against the oracle. The saved observations lack the replies needed to rescore it. Excluding the task leaves the paired task differences unchanged, with 18/44 passes for direct synthesis, 14/44 for the checklist and 13/44 for hoisting. Correct the oracle before using this task in a new trial.

| Model (pinned provider) | Arm | Full tasks (`P/12`) | Gains / Losses vs `top-down` | 1-way vectors | 2-way+ collision vectors | Mean out tokens | Cutoffs | Cost (USD) | Verdict |
| --- | --- | ---: | :---: | ---: | ---: | ---: | ---: | ---: | :---: |
| `meta/muse-ember-1.1` (`meta`) | `direct` | **6/12** | +2 / −0 | 37/37 (100.0%) | **1,488/1,680 (88.6%)** | 2,288 | 0 | $0.009881 | — |
| `meta/muse-ember-1.1` (`meta`) | `top-down-checklist` | 4/12 | — | 37/37 (100.0%) | 1,479/1,680 (88.0%) | 2,398 | 0 | $0.010643 | — |
| `meta/muse-ember-1.1` (`meta`) | `bottom-up-dominator-hoist` | 5/12 | +1 / −0 | 37/37 (100.0%) | 1,481/1,680 (88.2%) | 2,465 | 0 | $0.010841 | **hold** |
| `tencent/hy4.1-flash` (`tencent/fp8`) | `direct` | 2/12 | +1 / −2 | 34/37 (91.9%) | **1,054/1,680 (62.7%)** | 1,283 | 0 | $0.002699 | — |
| `tencent/hy4.1-flash` (`tencent/fp8`) | `top-down-checklist` | **3/12** | — | 34/37 (91.9%) | 977/1,680 (58.2%) | 1,421 | 0 | $0.002947 | — |
| `tencent/hy4.1-flash` (`tencent/fp8`) | `bottom-up-dominator-hoist` | 0/12 | +0 / −3 | **37/37 (100.0%)** | 942/1,680 (56.1%) | 1,649 | 0 | $0.003354 | **retire** |
| `deepseek/deepseek-v4.1-flash-1214` (`pareto-inference/fp8`) | `direct` | **4/12** | +2 / −0 | 36/37 (97.3%) | 1,207/1,680 (71.8%) | 1,306 | 0 | $0.003963 | — |
| `deepseek/deepseek-v4.1-flash-1214` (`pareto-inference/fp8`) | `top-down-checklist` | 2/12 | — | 37/37 (100.0%) | 1,186/1,680 (70.6%) | 1,559 | 0 | $0.004932 | — |
| `deepseek/deepseek-v4.1-flash-1214` (`pareto-inference/fp8`) | `bottom-up-dominator-hoist` | 3/12 | +2 / −1 | 37/37 (100.0%) | **1,345/1,680 (80.1%)** | 1,546 | 0 | $0.004643 | **hold** |
| `mistralai/mistral-5-nano` (`mistral/contributor`) | `direct` | **6/12** | +1 / −0 | 35/37 (94.6%) | **1,367/1,680 (81.4%)** | 9,992 | 1 | $0.015015 | — |
| `mistralai/mistral-5-nano` (`mistral/contributor`) | `top-down-checklist` | 5/12 | — | 35/37 (94.6%) | 1,353/1,680 (80.5%) | 13,576 | 1 | $0.020144 | — |
| `mistralai/mistral-5-nano` (`mistral/contributor`) | `bottom-up-dominator-hoist` | 5/12 | +0 / −0 | 29/37 (78.4%) | 1,161/1,680 (69.1%) | 15,365 | 3 | $0.022798 | **hold** |

### Key findings

1. **Order matters inside matched $O(k)$ length, especially on non-thinking DeepSeek:** At similar output lengths (`1,546` vs `1,559` mean output tokens), reversing the scan direction from top-down to bottom-up on `deepseek/deepseek-v4.1-flash-1214` jumped 2-way+ collision accuracy by **+9.5 percentage points** (`1,186/1,680 = 70.6%` $\rightarrow$ `1,345/1,680 = 80.1%`, also beating `direct`'s `1,207/1,680 = 71.8%`) and cut cost per pass by `37.2%` (`$0.002466` $\rightarrow$ `$0.001548`), solving `furnace-purge-ignition` and `grain-silo-aeration` where both `direct` and `top-down-checklist` failed.
2. **Full-task results.** Direct synthesis passed 18/48 tasks (37.5%), the top-down checklist passed 14/48 (29.2%) and bottom-up hoisting passed 13/48 (27.1%). On HY4.1 Flash, hoisting passed all 37 single-feature sequences but dropped from 3/12 full tasks with the checklist to 0/12. DeepSeek gained two tasks and lost `lithography-wafer-chuck` relative to the checklist.
3. **Possible explanation.** A ranked list may encourage early returns that skip updates required across multiple modes. The scores alone cannot identify which updates a model missed. In particular, the wafer-stage sequences never exceed the 60-degree limit after cooling, so they cannot test the `driftPauses` increment during `VAC_HOLD`.

### Limitations & offline verification

- Single-function stateful JavaScript reducers (`repeats = 1`, `temperature = 0.2`) without repository file edits or execution feedback during generation.
- Reproduce deterministic task, mutant, attribution, and scorecard checks offline:
  ```sh
  node research/interventions/dominator-guard-hoisting/check.mjs
  node research/interventions/dominator-guard-hoisting/analyze.mjs
  node research/trials/registry.mjs
  ```
