# Fresh-context epistemic draft-then-refactor for happy-path-first specifications

- **Field:** Cognitive science of epistemic actions ([Kirsh & Maglio, *Cognitive Science* 1994](https://doi.org/10.1207/s15516709cog1804_1)) and reflective back-talk of externalized design artifacts ([Schön, *The Reflective Practitioner*, 1983](https://isbnsearch.org/isbn/9780465068784))
- **Agent failure:** On happy-path-first multi-clause specifications, pre-code prose plans (`top-down-checklist`, `dominator-guard-hoisting`, `pairwise-collisions`) stall below `40%` because single-pass left-to-right synthesis commits prematurely to early `if (...) return` exits that short-circuit orthogonal state-column updates or invert late-paragraph latches—whereas side-by-side post-code inspection of exogenous buggy drafts reached `97.9%` (`collision-pair-witness`).
- **Runtime change:** `fresh-epistemic-refactor` externalizes an initial pragmatic draft `C0` directly in Call 1, then opens a **fresh context** (zero Call-1 reasoning carryover) receiving only `(Spec, C0)` to perform an **Orthogonal State-Field & Late-Override Audit** (`< 80` words) and emit the refactored implementation. Tested directly against `single-call-two-draft` (`primary[0]`, writing Draft 1, running the identical `< 80`-word audit, and emitting Draft 2 inside one response) and 1-call `direct` synthesis.
- **Falsifiable test:** Across 12 fresh happy-path-first multi-column stateful JavaScript reducers (~143 multi-step sequences per task) and 4 pinned affordable endpoints (`planHash: 5b9530c1bff4b06575b0f965430533774fe47a17a2c2203c06968545a6e03869`), advance a model only if `fresh-epistemic-refactor` achieves at least `+2` net task gains (`maxLosses <= 1`, cost/pass ratio `<= 1.5`) over `single-call-two-draft` and strictly exceeds `direct`; otherwise hold or retire per model.

## Trial: `fresh-vs-instream-refactor`

144 paired assignments (`4 models × 3 arms × 12 tasks × 1 repeat`, **192 live API calls**, total spend **$0.115223** vs `$0.45` budget; `1` cutoff out of `144` jobs). Each endpoint ran at its minimum supported reasoning setting (`minimal` for `meta/muse-ember-1.1` and `mistralai/mistral-5-nano`; `none` for `tencent/hy4.1-flash` and `deepseek/deepseek-v4.1-flash-1214`) with `temperature: 0.2` and `max_tokens: 24000`.

### Paired task, Draft-1 rescue/spoilage, and collision sub-vector results

| Model (pinned provider) | Arm | Final (`P/12`) | Draft 1 (`P/12`) | Rescued / Spoiled | vs `two-draft` (`+G / -L`) | 2-way+ collision vectors | Calls | Cost (USD) | Verdict |
| --- | --- | ---: | ---: | :---: | :---: | ---: | ---: | ---: | :---: |
| `meta/muse-ember-1.1` (`meta`) | `direct` | **6/12** | — | — | +2 / −2 | 1,554/1,680 (92.5%) | 12 | $0.008217 | — |
| `meta/muse-ember-1.1` (`meta`) | `single-call-two-draft` | **6/12** | 5/12 | +1 / −0 | — | **1,570/1,680 (93.5%)** | 12 | $0.011202 | — |
| `meta/muse-ember-1.1` (`meta`) | `fresh-epistemic-refactor` | 5/12 | 4/12 | +1 / −0 | +1 / −2 | 1,495/1,680 (89.0%) | 24 | $0.016836 | **retire** |
| `tencent/hy4.1-flash` (`tencent/fp8`) | `direct` | **8/12** | — | — | +1 / −0 | **1,628/1,680 (96.9%)** | 12 | $0.002153 | — |
| `tencent/hy4.1-flash` (`tencent/fp8`) | `single-call-two-draft` | 7/12 | 7/12 | +0 / −0 | — | 1,569/1,680 (93.4%) | 12 | $0.004006 | — |
| `tencent/hy4.1-flash` (`tencent/fp8`) | `fresh-epistemic-refactor` | 7/12 | 7/12 | +0 / −0 | +1 / −1 | 1,565/1,680 (93.2%) | 24 | $0.005339 | **hold** |
| `deepseek/deepseek-v4.1-flash-1214` (`pareto-inference/fp8`) | `direct` | **7/12** | — | — | +1 / −1 | **1,535/1,680 (91.4%)** | 12 | $0.003496 | — |
| `deepseek/deepseek-v4.1-flash-1214` (`pareto-inference/fp8`) | `single-call-two-draft` | **7/12** | 7/12 | +0 / −0 | — | **1,535/1,680 (91.4%)** | 12 | $0.006737 | — |
| `deepseek/deepseek-v4.1-flash-1214` (`pareto-inference/fp8`) | `fresh-epistemic-refactor` | 6/12 | 6/12 | +0 / −0 | +1 / −2 | 1,517/1,680 (90.3%) | 24 | $0.009390 | **retire** |
| `mistralai/mistral-5-nano` (`mistral/contributor`) | `direct` | 7/12 | — | — | +0 / −2 | **1,580/1,680 (94.0%)** | 12 | $0.006988 | — |
| `mistralai/mistral-5-nano` (`mistral/contributor`) | `single-call-two-draft` | **9/12** | 3/12 | **+6 / −0** | — | 1,489/1,680 (88.6%)* | 12 | $0.020395 | — |
| `mistralai/mistral-5-nano` (`mistral/contributor`) | `fresh-epistemic-refactor` | 8/12 | 8/12 | +0 / −0 | +0 / −1 | 1,558/1,680 (92.7%) | 24 | $0.020463 | **retire** |

*\*`mistralai/mistral-5-nano` `single-call-two-draft` had 1 length cutoff (`0/140` credited on `proton-cyclotron-beamline`); all other 143 assignments completed with 0 cutoffs.*

### Key findings

1. **Exogenous (`97.9%`) vs. Endogenous (`4.3%`) Self-Review Asymmetry:** Why did the exact same four models repair `97.9% (47/48)` of exogenous human-seeded defects in 1 static pass (`collision-pair-witness`), yet rescue **only `1 of 23` (`4.3%`) of their own failed Call-1 drafts** in `fresh-epistemic-refactor` (`25/48` $\rightarrow$ `26/48` overall, with `0/48` spoiled and **exact unchanged collision totals** on `HY4.1 Flash` `1,565` $\rightarrow$ `1,565`, `DeepSeek V4.1 Flash` `1,517` $\rightarrow$ `1,517`, and `Mistral 5 Nano` `1,558` $\rightarrow$ `1,558`)? Because Call-1 errors at `T = 0.2` are **endogenous clause-interpretation blindspots**, not random slips. Even in a brand-new context window with zero Call-1 reasoning carryover, waking the *same model* on `(Spec, C0)` re-triggers the identical prose interpretation and rubber-stamps `C0`.
2. **Direct mechanistic justification for cross-family heterosis & execution:** Clearing context history alone does not decorrelate semantic errors when builder and reviewer share weights. Breaking endogenous lock-in requires either **second-family model diversity** (`heterotic-fresh-context-repair`, `executable-witness`) or **executable environmental feedback** rather than same-model static refactoring (`2.05×–2.93×` `direct` spend for no net lift: `26/48` vs `28/48` `direct`).
3. **In-stream rough-draft scaffolding on Mistral 5 Nano:** On `mistralai/mistral-5-nano`, `single-call-two-draft` emitted a fast rough sketch in Draft 1 (`3/12`) and used Draft 2 to reach `9/12` (vs `7/12` in `direct`), though at `2.92×` `direct`'s cost (`$0.020395` vs `$0.006988`) and `1` cutoff.

### Limitations & offline verification

- Single-function happy-path-first stateful JavaScript reducers (`repeats = 1`, `temperature = 0.2`) using same-model Call 1 and Call 2 without live test execution between drafts.
- Reproduce deterministic task, mutant, extractor, attribution, and scorecard checks offline:
  ```sh
  node research/interventions/epistemic-draft-refactor/check.mjs
  node research/interventions/epistemic-draft-refactor/analyze.mjs
  node research/trials/registry.mjs
  ```
