# Daubert specification gate for executable witnesses

- **Field:** Judicial expert-evidence gatekeeping (*Daubert v. Merrell Dow Pharmaceuticals, Inc.*, 509 U.S. 579, 1993) and Popperian counterexample verification (`executable-witness`)
- **Failure mode.** A probe can throw on a correct candidate (`C0`) because its assertion contradicts the specification. In [collision-pair-witness](../collision-pair-witness/README.md), false alarms reached repair, though all valid controls survived. This trial tests a stricter repair instruction on six valid controls with exceptions late in the specification and six defective builds.
- **Trial design.** The witness is asked for three probes. The unfiltered arm forwards all parsed probes for review. Both filtered arms run probes on `C0` in `node:vm` and ask the builder to satisfy all reproduced failures and the specification. The Daubert arm first checks throwing probes against the specification and drops those ruled inadmissible. If none remain, the builder skips repair. The [Pi adapter](../../../src/adapters/pi/witness.mjs) runs commands in disposable copies, allows zero probes and tells the builder to leave compliant code alone. These results apply to the trial prompts.
- **Falsifiable test:** Across 12 multi-operation stateful JavaScript candidate builds (`6` subtle 1-way-green $t=2$-buggy `C0` builds + `6` tricky late-carve-out `100%`-valid `C0` controls) and 4 pinned affordable endpoints (`planHash: db96b37a8569f2f9bb35cfba30c34383ac14c534fcd433500238090d078ee93e`), advance a model only if `daubert-adjudicated-witness` gains at least `+2` net tasks (`maxLosses <= 1`, cost/pass ratio `<= 1.4`) over `c0-sandbox-witness` and matches or exceeds `unfiltered-witness`; otherwise hold or retire per model.

## Trial: `spec-admissibility-filter`

144 paired assignments (`4 models × 3 arms × 12 tasks × 1 repeat`, **303 live API calls**, total spend **$0.236691** vs `$0.45` budget). Each endpoint ran at its minimum supported reasoning setting (`minimal` for `meta/muse-ember-1.1` and `mistralai/mistral-5-nano`; `none` for `tencent/hy4.1-flash` and `deepseek/deepseek-v4.1-flash-1214`) with `temperature: 0.2` and `max_tokens: 24000`. All 6 buggy `C0` builds passed `100%` of 1-way unit tests while failing 2-way+ collision vectors; all 6 valid `C0` controls passed `100%` of 1-way and collision vectors including explicit late-paragraph carve-out boundaries.

### Paired tasks, valid controls and probe outcomes

| Model (pinned provider) | Arm | Full (`P/12`) | Buggy repaired (`6`) | Valid kept (`6`) | Valid spoiled (`F`) | Cutoffs* | `C0`-throwing (`True / False`) | Sent to builder (oracle pass / fail) | Calls | Cost (USD) | Verdict |
| --- | --- | ---: | ---: | ---: | ---: | ---: | :---: | :---: | ---: | ---: | :---: |
| `meta/muse-ember-1.1` (`meta`) | `unfiltered-witness` | 4/12 | 4/6 | 0/6 | 6 | 0 | `17T / 18F` | `18 / 18` | 24 | $0.021483 | — |
| `meta/muse-ember-1.1` (`meta`) | `c0-sandbox-witness` | 4/12 | 4/6 | 0/6 | 6 | 0 | `15T / 21F` | `15 / 21` | 24 | $0.020211 | — |
| `meta/muse-ember-1.1` (`meta`) | `daubert-adjudicated-witness` | **7/12** | **4/6** | **3/6** | **3** | 0 | `16T / 20F` | **`16 / 14`** | 36 | $0.023002 | **advance** |
| `tencent/hy4.1-flash` (`tencent/fp8`) | `unfiltered-witness` | 6/12 | 4/6 | 2/6 | 4 | 0 | `11T / 16F` | `20 / 16` | 24 | $0.006489 | — |
| `tencent/hy4.1-flash` (`tencent/fp8`) | `c0-sandbox-witness` | 6/12 | 4/6 | 2/6 | 4 | 0 | `12T / 9F` | `12 / 9` | 23 | $0.005323 | — |
| `tencent/hy4.1-flash` (`tencent/fp8`) | `daubert-adjudicated-witness` | **7/12** | **4/6** | **3/6** | **3** | 0 | `9T / 13F` | **`9 / 8`** | 31 | $0.007050 | **hold** |
| `deepseek/deepseek-v4.1-flash-1214` (`pareto-inference/fp8`) | `unfiltered-witness` | 5/12 | **5/6** | 0/6 | 4 | 2 | `14T / 10F` | `20 / 10` | 22 | $0.018693 | — |
| `deepseek/deepseek-v4.1-flash-1214` (`pareto-inference/fp8`) | `c0-sandbox-witness` | 5/12 | 4/6 | 1/6 | 4 | 1 | `16T / 7F` | `16 / 7` | 22 | $0.014074 | — |
| `deepseek/deepseek-v4.1-flash-1214` (`pareto-inference/fp8`) | `daubert-adjudicated-witness` | 5/12 | 4/6 | 1/6 | **1** | 5 | `12T / 6F` | **`12 / 3`** | 25 | $0.032140 | **hold** |
| `mistralai/mistral-5-nano` (`mistral/contributor`) | `unfiltered-witness` | **5/12** | 4/6 | 1/6 | 4 | 1 | `16T / 14F` | `19 / 14` | 23 | $0.028823 | — |
| `mistralai/mistral-5-nano` (`mistral/contributor`) | `c0-sandbox-witness` | **5/12** | 4/6 | 1/6 | 2 | 3 | `16T / 11F` | `16 / 11` | 21 | $0.028805 | — |
| `mistralai/mistral-5-nano` (`mistral/contributor`) | `daubert-adjudicated-witness` | 4/12 | 4/6 | 0/6 | 2 | 4 | `14T / 10F` | `14 / 9` | 28 | $0.030597 | **retire** |

A true counterexample throws on `C0` and passes on the reference oracle. The delivery column counts oracle passes and failures among all probes sent. In the unfiltered arm, 19 of the 77 oracle passes did not trigger the `C0` filter. For example, all three Mistral probes on the valid water-treatment control passed on the oracle and none triggered on `C0`.

\* All 16 cutoffs occurred in the witness call before repair. The cutoff column covers both defective and valid builds. Among 24 valid controls per arm, the sandbox recorded 4 passes, 16 failures and 4 cutoffs. The gate recorded 7 passes, 9 failures and 8 cutoffs. Only `F` counts as spoilage.

### Key findings

1. **Probe delivery.** The gate forwarded all 51 true counterexamples (16 Muse, 9 HY4.1, 12 DeepSeek and 14 Mistral) and filtered out 15 of 49 false alarms. The [gate prompt and parser](screen.mjs) omit the candidate implementation but include probe code and error messages, which can reveal actual values. A missing or unrecognized verdict defaults to admission. The saved counts measure delivery and cannot distinguish explicit approval from that fallback.
2. **Prospective `advance` on `meta/muse-ember-1.1` (−35.0% cost per pass):** Under the trial’s sandbox rule (`c0-sandbox-witness`), aggressive witness probes misreading late-paragraph carve-outs threw on `C0` and spoiled **all `6/6` valid carve-out builds** on Muse Ember (`4/12` total passes, `$0.005053`/pass). Inserting the Daubert gate rescued **`3/6` valid builds** while keeping **`4/6` buggy repairs**, advancing Muse Ember from **`4/12` to `7/12`** (`+3` valid gains, `0` losses, `$0.003286`/pass = **`0.650×` cost-per-pass ratio**). `tencent/hy4.1-flash` also improved from `6/12` to `7/12` (`+1` gain / `0` losses, striking down `5/13` false alarms and avoiding `2/6` unnecessary valid-build repair calls).
3. **DeepSeek cutoffs.** In both filtered arms, DeepSeek repaired 4 of 6 defective builds and preserved 1 of 6 valid controls. Three valid controls that failed under the sandbox hit witness cutoffs in the gated arm. The drop from four spoiled builds to one gave no additional passes. Retaining `C0` on a witness cutoff would require a separate evaluation.

### Limitations & offline verification

- Single-module stateful JavaScript candidate builds (`repeats = 1`, `temperature = 0.2`) using same-model witness, Daubert gate, and repair; cross-family witness + Daubert gating on multi-file repositories is the required next validation step before profile promotion.
- Reproduce deterministic task, `C0` 1-way-green / valid-carve-out invariant, `C0` source omission, attribution, and scorecard checks offline:
  ```sh
  node research/interventions/daubert-witness-gate/check.mjs
  node research/interventions/daubert-witness-gate/analyze.mjs
  node research/trials/registry.mjs
  ```
