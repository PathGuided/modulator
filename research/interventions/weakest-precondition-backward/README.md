# Dijkstra weakest-precondition backward invariant tracing

Can inverting static code review from **forward entry-to-exit symbolic execution** to **backward exit-to-entry weakest-precondition chaining** (`wp(S, ¬Ik)`) catch narrow invariant bugs hidden behind branching control flow without inflating false alarms on safe twins?

## Four catalog questions

1. **What failure did we observe, and where is the evidence?**
   When reviewing 120–140 line stateful control-flow modules with helper calls, multi-stage `Math.min`/`Math.max` clamps, partial-rollback paths, and 6 formal postcondition invariants (`I1`..`I6`), non-thinking static review (`direct` on `tencent/hy4.1-flash` with `reasoning.effort = "none"`) scored **4/12** (`0/6` on safe `-ok` twins due to 100% false-alarm rejections on un-clamped sink lines whose safety depended on upstream coupled guards, plus 2 wrong-invariant attributions on `-bug` twins). Prompting the reviewer to trace execution **forward from function entry** (`forward-branch-trace`) eliminated false rejections on completed replies (`0` false rejects) but suffered **exponential forward path fan-out**: output expanded 33x (`159` → `5,328` mean tokens), hitting two `24,000`-token length cutoffs and still missing 2 subtle `-bug` violations (`quorum-lease-bug` and `escrow-waterfall-bug`, **8/12** passes). Even on thinking-enabled `deepseek/deepseek-v4.1-flash-1214` and `mistralai/mistral-5-nano`, explicit `forward-branch-trace` degraded `12/12` `direct` performance down to `11/12` by overlooking a silent `Math.min(maxHoldback, holdback + cut)` conservation leak in [`escrow-waterfall-bug`](tasks.mjs).

2. **Which concept might explain the failure? (Source vs. analogy)**
   - **Formal source:** Edsger W. Dijkstra (1975), *"Guarded Commands, Nondeterminacy and Formal Derivation of Programs"* (*CACM* 18(8), 453–457), defining the weakest-precondition predicate transformer `wp(S, R)`, combined with Allen Newell & Herbert A. Simon (1972), *Human Problem Solving*, on **backward goal chaining** when forward branching factor exceeds goal sink count.
   - **Distinguishing evidence from analogy:** An LLM does not execute a sound SMT decision procedure; instructing it to write `wp(S, ¬Ik)` is a search-order heuristic over natural-language algebra, not formal verification. The empirical test is whether anchoring attention at the small set of exit sinks (`return` / commit statements), formulating `¬Ik` locally (e.g., `Δescrow + Δholdback + Δtreasury + ΔbuyerRefund + payout !== topUp`), pulling assignments backward (`wp(x := E, Q) = Q[x/E]`), and demanding a concrete legal entry witness reduces both missed corner bugs (`false_accept`) and forward-fan-out token blowup relative to a length-matched `forward-branch-trace` active control.

3. **What exactly changes for the agent, at what moment, and what stays fixed?**
   - **Trigger moment:** Single-turn static invariant review of a candidate module against explicit input preconditions and numbered postcondition invariants (`I1`..`I6`).
   - **What changes ([`prompts.mjs`](prompts.mjs)):** `direct` asks for a concise review ending in `{"verdict","invariant"}`. `forward-branch-trace` (active CoT control, `plan.primary[0]`) instructs a 4-step entry-to-exit symbolic trace (~800-word cap). `backward-wp-trace` (`plan.primary[1]`) instructs a 4-step exit-to-entry backward `wp(Module, ¬Ik)` derivation (~800-word cap) requiring a concrete legal entry input witness before rejecting.
   - **What stays fixed:** Identical module source, identical `I1`..`I6` specifications, identical pinned OpenRouter providers (`allow_fallbacks: false`), temperature `0.2`, `max_tokens: 24000`, and arm-blind exact grading (`verdict` + exact `I1`..`I6` match on `-bug`).

4. **What improvement did we predict, and where can the intervention cause harm?**
   - **Predicted gain:** Higher exact invariant accuracy and lower output token usage than `forward-branch-trace` when forward branching fan-out exceeds backward sink depth.
   - **Predicted & observed harm:** On models that *already* run mandatory or default internal hidden reasoning (`meta/muse-ember-1.1`, `mistralai/mistral-5-nano`, `deepseek/deepseek-v4.1-flash-1214`) on 130-line single-file modules where `direct` already reaches ceiling (`12/12`), imposing outer step-by-step trace scaffolding (either forward or backward) doubles token cost and can induce occasional over-simplification false accepts (`11/12` on Ember and Mistral).

## Workload and verification scope

[`tasks.mjs`](tasks.mjs) defines 6 paired `(-bug, -ok)` stateful modules (**12 tasks**, 122–140 lines each) across consensus lease fencing, milestone escrow waterfalls, DAG artifact-cache retries, hierarchical rate-token brokers, MVCC WAL compaction, and circuit-breaker canary routers. [`check.mjs`](check.mjs) runs **28,416 executions** across fixed grids of legal inputs. The grids sample the input domain. For example, the snapshot grid fixes flush and pin-release inputs at zero. The original verifier omitted those required fields. Explicit zeros take the same branches and reproduce all 12 snapshot I2 violations. The frozen plan’s “exhaustive” description applies only to the selected grids.

On these grids the checks establish the following results.
- Every `*-ok` twin exhibits **0 violations** across all 6 invariants `I1`..`I6`.
- Every `*-bug` twin violates **uniquely** its assigned target invariant (`I1` through `I6` covered in exact 1-to-1 bijection across the 6 families, with 0 violations on the remaining 5 invariants).

## Prospective paired results (`trials/paired-invariants`)

Plan [`plan.json`](trials/paired-invariants/plan.json) (`planHash: 5680bae31e910bee2d8a5ad4fdae0e0774ffe0d285374bb41d4a5cc23110586e`) scheduled **144 calls** across all 4 pinned endpoints (**$0.068882 USD** total spend vs. `$0.35` budget). Primary comparison: `backward-wp-trace` vs. `forward-branch-trace`.

| Model (Pinned Route) | Arm | Passes / 12 | `-bug` Exact / 6 | `-ok` Safe / 6 | Twin Pairs / 6 | False Acc / Wrong Inv / False Rej | Cutoffs / Invalid | Mean Out Tokens | Gain / Loss vs `forward` | Total USD | Cost / Pass | Decision |
| --- | --- | :---: | :---: | :---: | :---: | :---: | :---: | ---: | :---: | ---: | ---: | :---: |
| **Meta Muse Ember 1.1** (`meta`) | `direct` | 12 | 6 | 6 | 6 | 0 / 0 / 0 | 0 / 0 | 736 | 0 / 0 | $0.004037 | $0.000336 | — |
| | `forward-branch-trace` | 12 | 6 | 6 | 6 | 0 / 0 / 0 | 0 / 0 | 1,396 | — | $0.006754 | $0.000563 | — |
| | `backward-wp-trace` | 11 | 5 | 6 | 5 | 1 / 0 / 0 | 0 / 0 | 1,486 | 0 / 1 | $0.006673 | $0.000607 | **retire** |
| **Tencent HY4.1 Flash** (`tencent/fp8`, `none`) | `direct` | 4 | 4 | 0 | 0 | 0 / 2 / 6 | 0 / 0 | 159 | 2 / 6 | $0.001246 | $0.000311 | — |
| | `forward-branch-trace` | 8 | 4 | 4 | 2 | 2 / 0 / 0 | 2 / 0 | 5,328 | — | $0.009975 | $0.001247 | — |
| | `backward-wp-trace` | **11** | **5** | **6** | **5** | **1 / 0 / 0** | **0 / 0** | **2,076** | **+4 / 1** | **$0.004550** | **$0.000414** | **hold** |
| **DeepSeek V4.1 Flash** (`pareto-inference/fp8`) | `direct` | 12 | 6 | 6 | 6 | 0 / 0 / 0 | 0 / 0 | 1,665 | +1 / 0 | $0.004965 | $0.000414 | — |
| | `forward-branch-trace` | 11 | 5 | 6 | 5 | 1 / 0 / 0 | 0 / 0 | 4,186 | — | $0.011426 | $0.001039 | — |
| | `backward-wp-trace` | **12** | **6** | **6** | **6** | **0 / 0 / 0** | **0 / 0** | **3,001** | **+1 / 0** | **$0.008455** | **$0.000705** | **hold** |
| **Mistral 5 Nano** (`mistral/contributor`) | `direct` | 12 | 6 | 6 | 6 | 0 / 0 / 0 | 0 / 0 | 1,020 | +1 / 0 | $0.002499 | $0.000208 | — |
| | `forward-branch-trace` | 11 | 5 | 6 | 5 | 1 / 0 / 0 | 0 / 0 | 2,109 | — | $0.003982 | $0.000362 | — |
| | `backward-wp-trace` | 11 | 5 | 6 | 5 | 1 / 0 / 0 | 0 / 0 | 2,259 | 0 / 0 | $0.004320 | $0.000393 | **retire** |

### Mechanistic takeaways

- **Dramatic gain & token compression when internal thinking is absent (`tencent/hy4.1-flash`):** Without internal `<think>` tokens, `direct` review failed every safe twin (`0/6` on `-ok`, `4/12` overall). `forward-branch-trace` fixed false rejections on completed traces (`4/6` on `-ok`) but consumed `5,328` mean output tokens, suffered **2 length cutoffs** (`24,000` tokens) trying to enumerate forward branch combinations, and missed 2 bugs (`8/12`). `backward-wp-trace` jumped to **11/12** (`5/6` twin pairs solved vs. `2/6` forward and `0/6` direct), cut output tokens by **61.0%** (`2,076` vs. `5,328`), eliminated all cutoffs (`0`), and reduced cost per pass by **66.8%** (`$0.000414` vs. `$0.001247`). Under strict registry scoring ([`decisions.mjs`](../../trials/decisions.mjs)), 2 of its 4 paired gains over `forward-branch-trace` recovered forward-fan-out cutoffs (`C → P`), leaving `2` `F → P` valid gains minus `1` `P → F` loss (`+1` net valid gain vs. `minNetGains: 2`), so HY4.1 Flash is recorded as **`hold`** pending a larger cutoff-free replication.
- **Backward WP beats forward CoT on DeepSeek V4.1 (`12/12` vs `11/12`, `-32.1%` cost/pass), but native internal reasoning (`direct`) is cheaper still on 130-line single files:** Both DeepSeek (`4,186` → `3,001` tokens) and HY4.1 Flash (`5,328` → `2,076` tokens) confirmed Newell & Simon's branching asymmetry—backward sink chaining uses substantially fewer tokens than forward branch enumeration while catching `escrow-waterfall-bug`'s silent `Math.min` conservation leak that `forward-branch-trace` missed on 3 of 4 models. However, when a model already performs internal reasoning (`Ember 1.1`, `DeepSeek V4.1`, `Mistral 5 Nano`), `direct` already reaches `12/12` on single-file 130-line modules without extra outer prompt scaffolding.

## Limitations

- Single-file synchronous JavaScript modules (122–140 lines) with explicit input preconditions and 6 stated invariants; real-world reviews often span multiple files with implicit cross-module invariants where native `direct` review no longer saturates at `12/12`.
- Single repeat (`repeats: 1`) across 12 tasks (`6` twin families) per model and arm.

## Offline reproduction

Run from the repository root (or from this directory) with zero network access:

```sh
node research/interventions/weakest-precondition-backward/check.mjs
node research/interventions/weakest-precondition-backward/analyze.mjs
node research/trials/registry.mjs
```
