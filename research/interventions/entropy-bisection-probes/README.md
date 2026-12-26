# Can Shannon stage-boundary trisection probes isolate masked upstream pipeline faults?

**Hold trisection on Ember 1.1, HY4.1 Flash and Mistral 5 Nano. Retire the JSON-cloning version on DeepSeek V4.1.** Trisection passed 27/32 jobs, confirming probes 26/32 and immediate edits 23/32. All five trisection gains over immediate edits recovered length cutoffs. One passing edit became a cutoff. Of the 32 confirming probes, 21 called only the faulty stage and 18 of those completed successfully.

## Four catalog questions

1. **What failure did we observe, and where is the evidence?**
   When an end-to-end integration test fails on a chained pipeline while smoke tests pass, standard coding-agent loops (`immediate-edit-loop`) rewrite the full ~200-line module on Turn 1 and re-emit it again after Turn-1 test feedback. In [`observations.json`](trials/six-stage-pipelines/observations.json), re-emitting a 155–225 line 6-stage pipeline twice degraded Turn-1 counterfactual passes from **27/32 to 23/32** ($0.066687): `Mistral 5 Nano` hit 3 length cutoffs (`7/8` Turn 1 → `5/8` final), `DeepSeek V4.1` hit 2 Turn-2 length cutoffs (`7/8` → `6/8`), `Ember 1.1` spoiled a passing Turn-1 repair on `mvcc-snapshot-gc` into a public-passing decoy trap on Turn 2 (`8/8` → `7/8`), and `HY4.1 Flash` remained stuck at `5/8`. Prior studies also observed symptomatic downstream anchoring under partial observability ([`observer-residuals`](../observer-residuals/README.md), [`differential-rule-out`](../differential-rule-out/README.md)) and evaluated offline probe ordering without live patches ([`diagnostic-planning`](../diagnostic-planning/README.md)).

2. **Which concept might explain the failure? (Source vs. analogy)**
   - **Formal source:** Claude E. Shannon (1948), *"A Mathematical Theory of Communication"* ([*Bell System Technical Journal* 27(3), 379–423](https://doi.org/10.1002/j.1538-7305.1948.tb01338.x)) on maximum-entropy partitioning and information loss across composed channels, operationalized for debugging by Edward J. Gauss (1982), *"The 'Wolf Fence' Algorithm for Debugging"* ([*Communications of the ACM* 25(11), 780](https://doi.org/10.1145/358690.358695)) and John R. Platt (1964), *"Strong Inference"* ([*Science* 146(3642), 347–353](https://doi.org/10.1126/science.146.3642.347)).
   - **Distinguishing evidence from analogy:** Under a uniform prior over 6 stages, logging intermediate state after Stage 2 and Stage 4 partitions `[stage1..2] | [stage3..4] | [stage5..6]` into three equal buckets ($\log_2 3 \approx 1.585$ bits vs. $H(1/6) \approx 0.650$ bits for a 1-stage binary check). Information theory also predicts the exact boundary condition where trisection yields zero localization lift: if the prompt already exposes all 6 stages in ~200 lines so the agent's posterior stage entropy $H(\text{RootStage} \mid \text{Prompt}) \approx 0$, trisection cannot gain localization bits over a 1-stage probe and adds overhead unless cross-stage snapshots falsify a local band-aid.

3. **What exactly changes for the agent, at what moment, and what stays fixed?**
   - **Budget.** Each arm allowed two calls with one intermediate execution in `node:vm` (500 ms timeout). One immediate edit on Mistral reached the length limit on Turn 1, giving 191 calls across 96 jobs.
   - **What changes on Turn 1:**
     - `immediate-edit-loop`: emits a full repaired 6-stage pipeline on Turn 1; `node:vm` runs the 1 failing integration test + 3 passing smoke tests and returns pass/fail feedback to Turn 2.
     - `confirming-stage-probe`: forbidden from editing code on Turn 1; emits `function probe(pipeline)` inspecting its single most-likely suspect stage (`700`-char output cap) before repairing in Turn 2.
     - `shannon-bisection-probe`: forbidden from editing code on Turn 1; emits `function probe(pipeline)` stepping `failingInput` plus 1 minimal contrast through `stage1..stage6` and returning boundary checks after `stage2` and `stage4` (identical `700`-char output cap) before repairing in Turn 2.
   - **What stays fixed:** Identical 8 pipeline specifications, buggy 6-stage modules, public tests, pinned OpenRouter routes (`allow_fallbacks: false`), temperature `0.2`, `max_tokens: 24000`, `effort: "none"` on `tencent/hy4.1-flash`, fenced JS extraction, and hidden 40-case contract grading ([`tasks.mjs`](tasks.mjs)). Each task is verified offline in [`check.mjs`](check.mjs) to contain a concrete public-passing decoy (`bandAidDecoyCode`) that passes all 4 public tests and fails $\ge 20/40$ hidden cases.

4. **What improvement did we predict, and where can the intervention cause harm?**
   - **Predicted gain:** Fewer public-only decoy traps, lower output token volume and fewer Turn-2 length cutoffs (since Turn 1 emits a ~25-line probe rather than a 200-line module), and higher hidden-suite pass rates than both `immediate-edit-loop` and `confirming-stage-probe`.
   - **Observed limitation.** In [the probe wrapper](grader.mjs), JSON cloning turns the cache task’s `remoteCacheKeys` set into a plain object. All eight probes on this task failed. DeepSeek then hit a Turn-2 cutoff in both probe arms. The trial cannot isolate the effect of that error on the cutoff.

## Prospective paired results (`trials/six-stage-pipelines`)

Frozen plan [`plan.json`](trials/six-stage-pipelines/plan.json) (`planHash: 41beaf165a3c79b1a5fcbc6d5d83252201030b1eabfdfa20fc4d45b0c4fd6bb2`) registered `primary: ["immediate-edit-loop", "shannon-bisection-probe"]` with [`decisions.mjs`](../../trials/decisions.mjs) criteria (`minNetGains: 2`, `minImprovedTasks: 2`, `maxLosses: 1`, `maxCostPerPassRatio: 1.45`).

| Model (Pinned Route) | Arm | Turn-1 Passes | Final Passes / 8 | Public-Only Traps | Mean Stages Probed (Root Hit) | Cutoffs | Gain / Loss (`validGains`) vs `immediate` | Gain / Loss (`validGains`) vs `confirming` | Total USD | Cost / Pass (Ratio vs `immediate`) | Decision |
| --- | --- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | ---: | ---: | :---: |
| **Meta Muse Ember 1.1** (`meta`) | `immediate-edit-loop` | 8 | 7 | 1 | — | 0 | — | 0 / 1 (0) | $0.015321 | $0.002189 (1.00×) | — |
| | `confirming-stage-probe` | — | **8** | **0** | 1.38 (8/8) | 0 | +1 / 0 (+1) | — | **$0.008968** | **$0.001121** (0.51×) | — |
| | `shannon-bisection-probe` | — | 7 | 1 | 5.50 (8/8) | 0 | 0 / 0 (0) | 0 / 1 (0) | $0.010165 | $0.001452 (**0.66×**) | **hold** |
| **Tencent HY4.1 Flash** (`tencent/fp8`, `none`) | `immediate-edit-loop` | 5 | 5 | 1 | — | 0 | — | 0 / 0 (0) | $0.006031 | $0.001206 (1.00×) | — |
| | `confirming-stage-probe` | — | 5 | 1 | 4.13 (8/8) | 0 | 0 / 0 (0) | — | **$0.003610** | **$0.000722** (0.60×) | — |
| | `shannon-bisection-probe` | — | 5 | 1 | 5.50 (8/8) | 0 | 0 / 0 (0) | 0 / 0 (0) | $0.003842 | $0.000768 (**0.64×**) | **hold** |
| **DeepSeek V4.1 Flash** (`pareto-inference/fp8`) | `immediate-edit-loop` | 7 | 6 | 0 | — | 2 | — | +1 / 1 (0) | $0.028299 | $0.004716 (1.00×) | — |
| | `confirming-stage-probe` | — | 6 | 1 | 1.00 (8/8) | 1 | +1 / 1 (0) | — | **$0.015979** | **$0.002663** (0.56×) | — |
| | `shannon-bisection-probe` | — | **7** | **0** | 5.50 (8/8) | 1 | +2 / 1 (0) | **+1 / 0 (+1)** | $0.027165 | $0.003881 (**0.82×**) | **retire** |
| **Mistral 5 Nano** (`mistral/contributor`) | `immediate-edit-loop` | 7 | 5 | 0 | — | 3 | — | 0 / 2 (0) | $0.017036 | $0.003407 (1.00×) | — |
| | `confirming-stage-probe` | — | 7 | 0 | 1.00 (8/8) | 1 | +2 / 0 (0) | — | **$0.008658** | **$0.001237** (0.36×) | — |
| | `shannon-bisection-probe` | — | **8** | **0** | 5.50 (8/8) | **0** | **+3 / 0** (0) | +1 / 0 (0) | $0.011839 | $0.001480 (**0.43×**) | **hold** |
| **Pooled (All 4 Models)** | `immediate-edit-loop` | 27 / 32 | 23 / 32 (71.9%) | 2 | — | 5 | — | 1 / 4 (0) | $0.066687 | $0.002899 (1.00×) | — |
| | `confirming-stage-probe` | — | 26 / 32 (81.3%) | 2 | 1.88 (32/32) | 2 | +4 / 1 (+1) | — | **$0.037215** | **$0.001431** (0.49×) | — |
| | `shannon-bisection-probe` | — | **27 / 32 (84.4%)** | **2** | 5.50 (32/32) | **1** | **+5 / 1 (0)** | **+2 / 1 (+1)** | $0.053011 | $0.001963 (**0.68×**) | **3 hold, 1 retire** |

### Key diagnostic mechanisms

- **Probe-first vs. double full-file emission:** Replacing Turn-1 full-pipeline emission with an executable ~25-line diagnostic probe reduced pooled USD spend by **44.2%** (`confirming-stage-probe`) and **20.5%** (`shannon-bisection-probe`), cut pooled length cutoffs from **5 to 1**, and avoided Ember's Turn-2 self-audit spoilage on `mvcc-snapshot-gc` under `confirming-stage-probe` (`8/8`). Because [`decisions.mjs`](../../trials/decisions.mjs) excludes `C → P` cutoff recoveries from `validGains`, Mistral's `5/8 → 8/8` (`+3 / 0`, `0.43×` cost/pass) is classified `inconclusive` (`hold`).
- **Stage coverage.** A root hit in the table means the probe called the faulty stage, even if the call threw. All 32 confirming probes did so. DeepSeek and Mistral called just that stage in all 16 jobs between them, as did Ember in five. The other 11 probes called multiple stages, including three HY4.1 probes that called all six. The hit rate alone cannot tell us whether a model had already isolated the fault.
- **Trisection versus confirmation.** On DeepSeek, trisection passed `mvcc-snapshot-gc` where the confirming probe led to a public-only pass. That was the only failure-to-pass gain over confirmation. The other gain recovered a Mistral cutoff, and Ember lost a pass on the MVCC task.

## Limitations and offline reproduction

- **MVCC grading limitation.** In [the historical fixture](tasks-a.mjs), both the supplied pipeline and the reference compute `latestHeadSum` at the watermark plus one (timestamp 9) in all 40 hidden cases. The last commit is at 17. The first case therefore expects 160 even though the latest values sum to 760. A repair that also updates the head can fail this comparison. Correct the fixture before replication.
- Single-file synchronous JavaScript pipelines (eight tasks, one repeat) leave cross-file localization untested. A replication should preserve native sets across stage boundaries.
- Run offline verification from the repository root with zero network access:

```sh
node research/interventions/entropy-bisection-probes/check.mjs
node research/interventions/entropy-bisection-probes/analyze.mjs
node research/trials/registry.mjs
```
