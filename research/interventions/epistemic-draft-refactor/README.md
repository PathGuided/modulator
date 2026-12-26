# Fresh-context epistemic draft-then-refactor for happy-path-first specifications

- **Field:** Cognitive science of epistemic actions ([Kirsh & Maglio, *Cognitive Science* 1994](https://doi.org/10.1207/s15516709cog1804_1)) and reflective back-talk of externalized design artifacts ([Schön, *The Reflective Practitioner*, 1983](https://isbnsearch.org/isbn/9780465068784))
- **Failure mode.** An early return can skip an independent state update or a later override. In [collision-pair-witness](../collision-pair-witness/README.md), a single static review repaired 35 of 36 seeded defects. This trial asks whether the same models can repair their own drafts in a fresh context.
- **Runtime change:** `fresh-epistemic-refactor` externalizes an initial pragmatic draft `C0` directly in Call 1, then opens a **fresh context** (zero Call-1 reasoning carryover) receiving only `(Spec, C0)` to perform an **Orthogonal State-Field & Late-Override Audit** (`< 80` words) and emit the refactored implementation. Tested directly against `single-call-two-draft` (`primary[0]`, writing Draft 1, running the identical `< 80`-word audit, and emitting Draft 2 inside one response) and 1-call `direct` synthesis.
- **Falsifiable test:** Across 12 fresh happy-path-first multi-column stateful JavaScript reducers (~143 multi-step sequences per task) and 4 pinned affordable endpoints (`planHash: 5b9530c1bff4b06575b0f965430533774fe47a17a2c2203c06968545a6e03869`), advance a model only if `fresh-epistemic-refactor` achieves at least `+2` net task gains (`maxLosses <= 1`, cost/pass ratio `<= 1.5`) over `single-call-two-draft` and strictly exceeds `direct`; otherwise hold or retire per model.

## Trial: `fresh-vs-instream-refactor`

144 paired assignments (`4 models × 3 arms × 12 tasks × 1 repeat`, **192 live API calls**, total spend **$0.115223** vs `$0.45` budget; `1` cutoff out of `144` jobs). Each endpoint ran at its minimum supported reasoning setting (`minimal` for `meta/muse-ember-1.1` and `mistralai/mistral-5-nano`; `none` for `tencent/hy4.1-flash` and `deepseek/deepseek-v4.1-flash-1214`) with `temperature: 0.2` and `max_tokens: 24000`.

### Paired task, Draft-1 rescue/spoilage, and collision sub-vector results

| Model (pinned provider) | Arm | Final (`P/12`) | Draft 1 (`P/12`) | Rescued / Spoiled | vs `two-draft` (`+G / -L`) | 2-way+ collision vectors | Calls | Cost (USD) | Verdict |
| --- | --- | ---: | ---: | :---: | :---: | ---: | ---: | ---: | :---: |
| `meta/muse-ember-1.1` (`meta`) | `direct` | **6/12** | — | — | +1 / −1 | 1,554/1,680 (92.5%) | 12 | $0.008217 | — |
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

1. **One rescue in 23 failed drafts.** Fresh-context review raised passes from 25/48 to 26/48 and spoiled none of the 25 passing drafts. Muse Ember repaired `battery-bms-precharge`. Collision totals stayed at 1,565 for HY4.1 Flash, 1,517 for DeepSeek and 1,558 for Mistral. In the earlier study, static review repaired 35/36 defective builds (97.2%) and preserved 12/12 valid controls, for 47/48 total passes. The two studies used different tasks and different sources of defects, so the comparison cannot isolate why the repair rates differed.
2. **Cost and pass rate.** Fresh-context review cost 2.05–2.93 times as much as direct synthesis per model and passed 26/48 tasks against 28/48 for direct synthesis. Testing a different reviewer model or adding execution feedback could help distinguish possible causes of the missed repairs.
3. **In-stream rough-draft scaffolding on Mistral 5 Nano:** On `mistralai/mistral-5-nano`, `single-call-two-draft` emitted a fast rough sketch in Draft 1 (`3/12`) and used Draft 2 to reach `9/12` (vs `7/12` in `direct`), though at `2.92×` `direct`'s cost (`$0.020395` vs `$0.006988`) and `1` cutoff.

### Limitations & offline verification

- Single-function happy-path-first stateful JavaScript reducers (`repeats = 1`, `temperature = 0.2`) using same-model Call 1 and Call 2 without live test execution between drafts.
- Reproduce deterministic task, mutant, extractor, attribution, and scorecard checks offline:
  ```sh
  node research/interventions/epistemic-draft-refactor/check.mjs
  node research/interventions/epistemic-draft-refactor/analyze.mjs
  node research/trials/registry.mjs
  ```
