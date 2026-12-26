# NIST t=2 collision-pair executable witness

- **Field:** Combinatorial interaction testing ([Kuhn, Wallace & Gallo, IEEE TSE 2004](https://doi.org/10.1109/TSE.2004.24)) and Popperian executable counterexample filtering (`executable-witness`)
- **Agent failure:** In `pairwise-collisions`, pre-code mental $t=2$ collision tracing failed to raise full-task pass rates because mispredicted prose collision cells were compiled directly into code without execution. Conversely, when a candidate build `C0` already passes 100% of single-feature (1-way) checks, an unstructured witness risks spending probes on passing happy paths or noisy edge guesses.
- **Runtime change:** Hold Modulator's zero-token `node:vm` reproduction filter and non-coercive Call 2 builder repair constant, and change only Call 1's witness targeting: `pairwise-collision-witness` lists 3–5 interacting modifier/override pairs (`< 100` words) and writes 3 self-contained executable probes (`probe1`, `probe2`, `probe3`) where each probe drives a multi-step sequence activating a distinct 2-way ($t=2$) modifier/operation collision. Passing, non-calling, and invalid probes are dropped in `node:vm` at zero token cost; if 0 probes throw on `C0`, `C0` is retained untouched at 1-call cost.
- **Falsifiable test:** Across 12 fixed stateful multi-command JavaScript candidate builds (`9` 1-way-green collision-buggy `C0` builds + `3` 100%-valid `C0` controls) and 4 pinned affordable endpoints (`planHash: c4806f9a69cf2d63c4e3ff8c757dd3ff5cd16393d969f96c54a18435933c4128`), compare `pairwise-collision-witness` directly against `freeform-executable-witness` (`primary`) and 1-call `static-self-repair`. Advance a model only if $t=2$ targeting gains at least `+2` net tasks (`maxLosses <= 1`, cost/pass ratio `<= 1.35`) and matches or exceeds `static-self-repair`; otherwise hold or retire per model.

## Trial: `executable-collision-probes`

144 paired assignments (`4 models × 3 arms × 12 tasks × 1 repeat`, **225 live API calls**, total spend **$0.102665** vs `$0.40` budget). Each endpoint ran at its minimum supported reasoning setting (`minimal` for `meta/muse-ember-1.1` and `mistralai/mistral-5-nano`; `none` for `tencent/hy4.1-flash` and `deepseek/deepseek-v4.1-flash-1214`) with `temperature: 0.2` and `max_tokens: 24000`. Every buggy `C0` passed `100%` of 1-way unit sequences (`22/22` across the 9 buggy tasks) while failing 2-way+ collision sequences (`52.1%–97.9%` baseline collision pass rates).

### Paired repair, witness recall & Popperian counterexample precision

A **trigger** sends a failing probe to the repair call. **Confirmed recall** counts buggy builds with at least one such probe that passes on the reference oracle. Freeform probes triggered on 36/36 buggy builds and confirmed 34/36. Pairwise probes triggered on 35/36 and confirmed 33/36. In each witness arm, two buggy builds went to repair solely on false alarms. Probe counts below include both buggy builds and valid controls.

| Model (pinned provider) | Arm | Full tasks (`P/12`) | Buggy repaired (`9`) | Valid kept (`3`) | Confirmed recall | Valid false trigger | True counterexamples | False-alarm probes | API calls | Cost (USD) | Verdict |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | :---: |
| `meta/muse-ember-1.1` (`meta`) | `static-self-repair` | **12/12** | 9/9 | 3/3 | — | — | — | — | 12 | $0.006275 | — |
| `meta/muse-ember-1.1` (`meta`) | `freeform-executable-witness` | **12/12** | 9/9 | 3/3 | 9/9 | 2/3 | **25** | **3** | 23 | $0.015042 | — |
| `meta/muse-ember-1.1` (`meta`) | `pairwise-collision-witness` | 11/12 | 8/9 | 3/3 | 8/9 | **1/3** | 23 | 4 | 21 | $0.013320 | **retire** |
| `tencent/hy4.1-flash` (`tencent/fp8`) | `static-self-repair` | **11/12** | 8/9 | 3/3 | — | — | — | — | 12 | $0.002611 | — |
| `tencent/hy4.1-flash` (`tencent/fp8`) | `freeform-executable-witness` | **11/12** | 8/9 | 3/3 | 7/9 | 1/3 | 15 | 11 | 22 | $0.006092 | — |
| `tencent/hy4.1-flash` (`tencent/fp8`) | `pairwise-collision-witness` | **11/12** | 8/9 | 3/3 | 8/9 | 1/3 | **17** | **5** | 22 | $0.006435 | **hold** |
| `deepseek/deepseek-v4.1-flash-1214` (`pareto-inference/fp8`) | `static-self-repair` | **12/12** | 9/9 | 3/3 | — | — | — | — | 12 | $0.003215 | — |
| `deepseek/deepseek-v4.1-flash-1214` (`pareto-inference/fp8`) | `freeform-executable-witness` | **12/12** | 9/9 | 3/3 | 9/9 | 1/3 | 18 | **1** | 22 | $0.008402 | — |
| `deepseek/deepseek-v4.1-flash-1214` (`pareto-inference/fp8`) | `pairwise-collision-witness` | 11/12 | 8/9 | 3/3 | 9/9 | 1/3 | **20** | 3 | 22 | $0.009081 | **retire** |
| `mistralai/mistral-5-nano` (`mistral/contributor`) | `static-self-repair` | **12/12** | 9/9 | 3/3 | — | — | — | — | 12 | $0.003793 | — |
| `mistralai/mistral-5-nano` (`mistral/contributor`) | `freeform-executable-witness` | **12/12** | 9/9 | 3/3 | 9/9 | 2/3 | **24** | **4** | 23 | $0.012828 | — |
| `mistralai/mistral-5-nano` (`mistral/contributor`) | `pairwise-collision-witness` | **12/12** | 9/9 | 3/3 | 8/9 | **1/3** | 21 | 8 | 22 | $0.015572 | **hold** |

### Key findings

1. **Asymmetry of `C0`-only sandbox filtering (execution hallucinations vs. oracle hallucinations):** Executing witness probes against `C0` in `node:vm` deterministically filters out *execution hallucinations* (probes that pass on `C0`), but **cannot** filter out *specification-oracle hallucinations* (false-alarm probes whose expected assertion violates the true specification and therefore throws on both `C0` and the reference oracle). On `deepseek/deepseek-v4.1-flash-1214` (`kafka-consumer-rebalance`), forcing 3 distinct $t=2$ collision probes raised true counterexamples (`18` $\rightarrow$ `20`) but produced a false-alarm boundary probe (`JOIN` static replacement $\times$ post-`graceUntil` purge) that threw on `C0`, survived the VM filter, and seduced Call 2 into breaking 1 of 140 collision sequences (`12/12` $\rightarrow$ `11/12`).
2. **Model-dependent precision shift & valid-control safety:** On `tencent/hy4.1-flash`, `pairwise-collision-witness` cut false-alarm probes more than in half (`11` $\rightarrow$ `5`) and raised true counterexamples (`15` $\rightarrow$ `17`, lifting probe precision from `57.7%` to `77.3%`) while tying `11/12` task passes. Across the 4-model panel, valid-control false triggers dropped from `6/12 (50.0%)` in `freeform-executable-witness` to `4/12 (33.3%)` in `pairwise-collision-witness`, and **zero** valid `C0` controls regressed after Call 2 non-coercive verification (`36/36 = 100%` preserved across all arms). On `meta/muse-ember-1.1`, asking for Markdown collision bullets before the fenced JS probe block caused 1 formatting collision where bullets were emitted inside ```` ```js ```` (`kafka-consumer-rebalance`), dropping 3 otherwise-accurate counterexamples.
3. **Synthesis vs. post-code verification gap on single modules:** While the same 4 endpoints averaged only `37.5% (18/48)` in single-pass happy-path-first synthesis (`dominator-guard-hoisting`), 1-call `static-self-repair` comparing `(Spec, C0)` side-by-side solved **`47/48 (97.9%)`** at **`$0.015893`** (`37.5%` of `freeform-executable-witness`'s `$0.042364` 2-call spend). On single-function modules that fit beside their specification in one prompt, left-to-right commitment during initial generation—not inability to audit 2-way clause interactions post-hoc—is the primary bottleneck.

### Limitations & offline verification

- Single-module candidate builds (`repeats = 1`, `temperature = 0.2`) using same-model witness and repair; because single-file `(Spec, C0)` review reached `97.9%` in both `static-self-repair` and `freeform-executable-witness`, multi-file repository diffs are needed to test witness targeting below ceiling.
- Reproduce deterministic task, `C0` 1-way-green / 2-way-failing invariant, VM probe filter, attribution, and scorecard checks offline:
  ```sh
  node research/interventions/collision-pair-witness/check.mjs
  node research/interventions/collision-pair-witness/analyze.mjs
  node research/trials/registry.mjs
  ```
