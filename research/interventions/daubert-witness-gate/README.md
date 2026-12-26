# Daubert C0-blinded specification-admissibility gate for executable witnesses

- **Field:** Judicial expert-evidence gatekeeping (*Daubert v. Merrell Dow Pharmaceuticals, Inc.*, 509 U.S. 579, 1993) and Popperian counterexample verification (`executable-witness`)
- **Agent failure:** Modulator's shipped `--modulator-witness` filters witness probes by executing them against candidate `C0` in `node:vm` and dropping passing probes. While `C0`-only execution filters out *execution hallucinations*, `collision-pair-witness` showed that *specification-oracle hallucinations*—false-alarm probes asserting behavior that contradicts a late-paragraph carve-out or subtle boundary—also throw on `C0`, survive the sandbox filter, and pressure builder repair into spoiling 100%-valid carve-outs (`spoilage`).
- **Runtime change:** Whenever $\ge 1$ witness probe throws on `C0` in `node:vm`, `daubert-adjudicated-witness` inserts a compact **`C0`-blinded Daubert Admissibility Gate** seeing **only `(Spec, ThrowingProbes)` (zero access to `C0`)**. Probes judged `INADMISSIBLE` against the specification's carve-outs and boundaries are dropped before repair; if zero `ADMISSIBLE` probes remain, builder repair is skipped and `C0` stays untouched. Evaluated against `c0-sandbox-witness` (`primary[0]`, shipped `C0`-only filter) and `unfiltered-witness` (no sandbox filter).
- **Falsifiable test:** Across 12 multi-operation stateful JavaScript candidate builds (`6` subtle 1-way-green $t=2$-buggy `C0` builds + `6` tricky late-carve-out `100%`-valid `C0` controls) and 4 pinned affordable endpoints (`planHash: db96b37a8569f2f9bb35cfba30c34383ac14c534fcd433500238090d078ee93e`), advance a model only if `daubert-adjudicated-witness` gains at least `+2` net tasks (`maxLosses <= 1`, cost/pass ratio `<= 1.4`) over `c0-sandbox-witness` and matches or exceeds `unfiltered-witness`; otherwise hold or retire per model.

## Trial: `spec-admissibility-filter`

144 paired assignments (`4 models × 3 arms × 12 tasks × 1 repeat`, **303 live API calls**, total spend **$0.236691** vs `$0.45` budget). Each endpoint ran at its minimum supported reasoning setting (`minimal` for `meta/muse-ember-1.1` and `mistralai/mistral-5-nano`; `none` for `tencent/hy4.1-flash` and `deepseek/deepseek-v4.1-flash-1214`) with `temperature: 0.2` and `max_tokens: 24000`. All 6 buggy `C0` builds passed `100%` of 1-way unit tests while failing 2-way+ collision vectors; all 6 valid `C0` controls passed `100%` of 1-way and collision vectors including explicit late-paragraph carve-out boundaries.

### Paired task, valid-build spoilage, and Daubert confusion-matrix results

| Model (pinned provider) | Arm | Full (`P/12`) | Buggy repaired (`6`) | Valid kept (`6`) | Valid spoiled (`F`) | Cutoffs* | `C0`-throwing (`True / False`) | Sent to builder (`True / False`) | Calls | Cost (USD) | Verdict |
| --- | --- | ---: | ---: | ---: | ---: | ---: | :---: | :---: | ---: | ---: | :---: |
| `meta/muse-ember-1.1` (`meta`) | `unfiltered-witness` | 4/12 | 4/6 | 0/6 | 6 | 0 | `17T / 18F` | `18T / 18F` | 24 | $0.021483 | — |
| `meta/muse-ember-1.1` (`meta`) | `c0-sandbox-witness` | 4/12 | 4/6 | 0/6 | 6 | 0 | `15T / 21F` | `15T / 21F` | 24 | $0.020211 | — |
| `meta/muse-ember-1.1` (`meta`) | `daubert-adjudicated-witness` | **7/12** | **4/6** | **3/6** | **3** | 0 | `16T / 20F` | **`16T / 14F`** | 36 | $0.023002 | **advance** |
| `tencent/hy4.1-flash` (`tencent/fp8`) | `unfiltered-witness` | 6/12 | 4/6 | 2/6 | 4 | 0 | `11T / 16F` | `20T / 16F` | 24 | $0.006489 | — |
| `tencent/hy4.1-flash` (`tencent/fp8`) | `c0-sandbox-witness` | 6/12 | 4/6 | 2/6 | 4 | 0 | `12T / 9F` | `12T / 9F` | 23 | $0.005323 | — |
| `tencent/hy4.1-flash` (`tencent/fp8`) | `daubert-adjudicated-witness` | **7/12** | **4/6** | **3/6** | **3** | 0 | `9T / 13F` | **`9T / 8F`** | 31 | $0.007050 | **hold** |
| `deepseek/deepseek-v4.1-flash-1214` (`pareto-inference/fp8`) | `unfiltered-witness` | 5/12 | **5/6** | 0/6 | 4 | 2 | `14T / 10F` | `20T / 10F` | 22 | $0.018693 | — |
| `deepseek/deepseek-v4.1-flash-1214` (`pareto-inference/fp8`) | `c0-sandbox-witness` | 5/12 | 4/6 | 1/6 | 4 | 1 | `16T / 7F` | `16T / 7F` | 22 | $0.014074 | — |
| `deepseek/deepseek-v4.1-flash-1214` (`pareto-inference/fp8`) | `daubert-adjudicated-witness` | 5/12 | 4/6 | 1/6 | **1** | 5 | `12T / 6F` | **`12T / 3F`** | 25 | $0.032140 | **hold** |
| `mistralai/mistral-5-nano` (`mistral/contributor`) | `unfiltered-witness` | **5/12** | 4/6 | 1/6 | 4 | 1 | `16T / 14F` | `19T / 14F` | 23 | $0.028823 | — |
| `mistralai/mistral-5-nano` (`mistral/contributor`) | `c0-sandbox-witness` | **5/12** | 4/6 | 1/6 | 2 | 3 | `16T / 11F` | `16T / 11F` | 21 | $0.028805 | — |
| `mistralai/mistral-5-nano` (`mistral/contributor`) | `daubert-adjudicated-witness` | 4/12 | 4/6 | 0/6 | 2 | 4 | `14T / 10F` | `14T / 9F` | 28 | $0.030597 | **retire** |

*\*Every single cutoff across the entire 144-assignment study (`16/16`) occurred in **Call 1 Witness** (`witness_cutoff`, before the Daubert gate ran); the `C0`-blinded Daubert gate itself had **`0` cutoffs across all calls**.*

### Key findings

1. **`100.0%` True-Counterexample Sensitivity (`51/51`) Across All Four Endpoints:** Across all 48 `daubert-adjudicated-witness` assignments, **zero** genuine counterexamples were erroneously rejected by the `C0`-blinded Daubert gate (`16/16` on Muse Ember, `9/9` on HY4.1 Flash, `12/12` on DeepSeek V4.1 Flash, `14/14` on Mistral 5 Nano = **`51/51` admitted**). Judging throwing probes against `Spec` alone without `C0` in context prevented the gatekeeper from rationalizing `C0`'s bugs.
2. **Prospective `advance` on `meta/muse-ember-1.1` (−35.0% cost per pass):** Under Modulator's `C0`-only sandbox rule (`c0-sandbox-witness`), aggressive witness probes misreading late-paragraph carve-outs threw on `C0` and spoiled **all `6/6` valid carve-out builds** on Muse Ember (`4/12` total passes, `$0.005053`/pass). Inserting the `C0`-blinded Daubert gate rescued **`3/6` valid builds** while keeping **`4/6` buggy repairs**, advancing Muse Ember from **`4/12` to `7/12`** (`+3` valid gains, `0` losses, `$0.003286`/pass = **`0.650×` cost-per-pass ratio**). `tencent/hy4.1-flash` also improved from `6/12` to `7/12` (`+1` gain / `0` losses, striking down `5/13` false alarms and avoiding `2/6` unnecessary valid-build repair calls).
3. **Production design rule on Call-1 witness cutoffs:** On `deepseek/deepseek-v4.1-flash-1214`, the Daubert gate struck down `50% (3/6)` of false alarms and cut valid-build false repairs from `4/6` down to `1/6`, yet Call 1 witness hit 24,000-token cutoffs on 5 tasks (scored `'C'` under the strict pre-registered outcome rule). In production `--modulator-witness`, treating a Call-1 witness cutoff as `0 confirmed counterexamples` (retaining `C0` untouched) preserves valid builds instead of failing the run.

### Limitations & offline verification

- Single-module stateful JavaScript candidate builds (`repeats = 1`, `temperature = 0.2`) using same-model witness, blinded Daubert gate, and repair; cross-family witness + Daubert gating on multi-file repositories is the required next validation step before profile promotion.
- Reproduce deterministic task, `C0` 1-way-green / valid-carve-out invariant, `C0`-blinding assertion, attribution, and scorecard checks offline:
  ```sh
  node research/interventions/daubert-witness-gate/check.mjs
  node research/interventions/daubert-witness-gate/analyze.mjs
  node research/trials/registry.mjs
  ```
