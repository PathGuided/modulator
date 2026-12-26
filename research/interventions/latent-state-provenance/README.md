# Does compact Proxy write provenance localize delayed-observability bugs when helper contracts are undocumented?

**`tencent/hy4.1-flash` advanced (`3/10 -> 6/10` passes, `0.52x` cost per pass, `0` losses); `meta/muse-ember-1.1` (`9/10 -> 10/10` at `0.89x` cost per pass, recovering a `step-tstar-residual` dip to `8/10`) and `deepseek/deepseek-v4.1-flash-1214` (`10/10` across all arms) held; `mistralai/mistral-5-nano` retired (`10/10 -> 8/10`, `1.48x` cost per pass).** Across 120 paired requests ($0.110568 total, `0` cutoffs), the same zero-LLM ES6 `Proxy` provenance block (318–330 extra input tokens per call on average by route) doubled verified repairs on HY4.1 Flash and recovered two Ember 1.1 failures relative to the step-only control. Mistral 5 Nano had two failures labeled `step_tstar_bandaid` under provenance.

## Four design questions

- **What failure did you observe, and where is the evidence?** In our [earlier causal-write observer screen](../causal-write-observers/README.md), explicit per-method operational bullets in the prompt allowed models to find latent omissions statically (`10/10`), whereas removing per-method specs in disjoint calibration dropped baseline repair accuracy to 25%–50%. On the study’s ~200-line legacy modules with 7–9 undocumented internal `_helper` functions and observability delay $\nu = t^* - t_{\text{fault}} \ge 10$, a fault at step $t_{\text{fault}} \in [4, 5]$ corrupts a latent slice or cursor while keeping every public `snapshot()` invariant at `0` residual until step $t^* \in [15, 16]$. Disjoint 2-task calibration (`cal-lsp-airline-v2` and `cal-lsp-pharma-v2`) confirmed a `4/8` (`50.0%`) baseline pass rate across the four [pinned routes](../../../docs/current-pinned-providers.md) with `0` cutoffs (`reasoning.effort = "none"` on HY4.1 Flash).
- **Which concept might explain the failure?** Under delayed observability ($\nu > 1$), the earliest non-zero public output residual at step $t^*$ marks where an unobservable state error leaves $\ker(dh)$, not where the transition fault entered ([Kalman 1960](https://doi.org/10.1115/1.3662552); [Luenberger 1964](https://doi.org/10.1109/MIL.1964.1043731)). Dynamic backward data-dependence slicing ([Korel & Laski, *IPL* 1988](https://doi.org/10.1016/0020-0190(88)90054-3)) traces backward from the record properties read before mutation at step $t^*$ to their upstream writers $t_j < t^*$. The tracker selects recent writes to highly ranked records, so the slice may include unrelated changes.
- **What exactly changes for the agent, at what moment, and what stays fixed?** `provenance-tracker.mjs` wraps `Map`, `Set`, and cross-realm `node:vm` records in a zero-LLM ES6 `Proxy` tracker with zero oracle peeking, ranking entities accessed at step $t^*$ by distinct read-before-write properties so sink counters do not crowd out the corrupted record. Each prompt supplies only a 2-sentence domain overview, top-level `INV-1`/`INV-2` invariants (zero per-method bullets), passing smoke tests, and the ~200-line legacy module; only the 26-step failure diagnostic changes across:
  - `terminal-error` (primary baseline): step-26 final `snapshot()` mismatch only.
  - `step-tstar-residual` (public observer control): terminal mismatch plus the earliest public invariant breach and `stepDelta` at step $t^*$.
  - `compact-causal-provenance` (primary treatment): step-$t^*$ residual plus up to six lines of prior writes for the primary record read at step $t^*$.
- **What improvement do you predict? Where could the same intervention cause harm?** Under registered `criteria` (`minNetGains: 2`, `minImprovedTasks: 2`, `maxLosses: 1`, `maxCostPerPassRatio: 1.25`), we predicted `compact-causal-provenance` would lift verified repairs over `terminal-error` and match or beat `step-tstar-residual`. Conversely, highlighting step $t^*$ in the failure header can anchor a model onto patching the step-$t^*$ trigger method with a local clamp (`step_tstar_bandaid`) instead of auditing all internal helpers globally.

## Prospective results (`provenance-slice`)

[Trial plan](trials/provenance-slice/plan.json) (`planHash: 8befdf0514b0899f6c999d03896af2c2b507db5fb1c1290bb05050c0bc9977ac`) evaluated 10 undocumented-helper legacy modules (185–232 lines, 7–9 internal `_helpers`, $t_{\text{fault}} \in [4, 5]$, $t^* \in [15, 16]$, $\nu \in [10, 12]$) across `spectrum-auction-escrow`, `carbon-offset-vintage-registry`, `maritime-bunker-charter`, `gpu-enclave-attestation-lease`, `syndicated-tranche-waterfall`, `reinsurance-cat-treaty`, `fab-wafer-mask-reticle`, `grid-ancillary-reserve-bid`, `nvme-zns-zone-compactor`, and `prime-fx-swap-margin` (`repeats: 1`, 120 calls, `0` cutoffs, total spend `$0.110568` against a `$0.35` ceiling). See [anonymized observations](trials/provenance-slice/observations.json) and [scored results](trials/provenance-slice/result.json).

| Model (pinned provider) | `terminal-error` | `step-tstar-residual` | `compact-causal-provenance` | `step-t*` band-aids (`term / t* / prov`) | Reasoning tokens (`term -> t* -> prov`) | Cost / pass (`term -> prov`, ratio) | Decision |
| --- | ---: | ---: | ---: | :---: | :---: | --- | :---: |
| `meta/muse-ember-1.1` (`meta`) | 9/10 | 8/10 | 10/10 | 0 / 1 / 0 | 5,565 -> 7,610 -> 4,483 | $0.001164 -> $0.001039 (`0.89x`) | `hold` |
| `tencent/hy4.1-flash` (`tencent/fp8`) | 3/10 | 5/10 | **6/10** | 2 / 2 / 1 | 0 -> 0 -> 0 (`none`) | $0.001283 -> $0.000665 (**`0.52x`**) | **`advance`** |
| `deepseek/deepseek-v4.1-flash-1214` (`pareto-inference/fp8`) | 10/10 | 10/10 | 10/10 | 0 / 0 / 0 | 31,495 -> 35,732 -> 33,017 | $0.001289 -> $0.001349 (`1.05x`) | `hold` |
| `mistralai/mistral-5-nano` (`mistral/contributor`) | 10/10 | 8/10 | 8/10 | 0 / 1 / 2 | 38,789 -> 42,986 -> 49,548 | $0.000809 -> $0.001198 (`1.48x`) | `retire` |

### Diagnostic size and interpretation

The plan estimated about 180 tokens for the write history. Subtracting the step-only control’s recorded input tokens from the provenance arm’s total and dividing by ten calls gives 318.1 additional tokens per call for Ember, 324.7 for HY4.1 Flash, 329.9 for DeepSeek and 321.9 for Mistral. The histories contain three to six writes.

The grader labels a failure `step_tstar_bandaid` when a repair delays the first violation, avoids it while returning the wrong final state, or passes the integration workload but fails a hidden scenario. The label describes the observed behavior. It cannot establish how the model reasoned.

### Route-specific dynamics

1. **`tencent/hy4.1-flash` (`advance`):** With `reasoning.effort = "none"` eliminating all 24k cutoffs, HY4.1 Flash scored `3/10` on `terminal-error`, rose to `5/10` on `step-tstar-residual`, and reached `6/10` on `compact-causal-provenance` (`+3` valid `F -> P` gains on `gpu-enclave-attestation-lease`, `reinsurance-cat-treaty`, and `grid-ancillary-reserve-bid`, `0` losses against either control), cutting cost per pass by 48.2% (`0.52x`).
2. **`meta/muse-ember-1.1` (`hold`, both step-only failures recovered):** Exposing `step-tstar-residual` alone regressed Ember 1.1 from `9/10` to `8/10`, inducing a `step_tstar_bandaid` patch and inflating reasoning tokens by 36.7% (`5,565 -> 7,610`). Appending the Proxy prior-write history recovered both failures to `10/10` (`+2` gains / `0` losses over `step-tstar-residual`; `+1` gain / `0` losses over `terminal-error`) while cutting reasoning tokens to `4,483` (`-19.4%` vs `terminal-error`) and lowering cost per pass by 10.7% (`0.89x`). Because `terminal-error` already scored `9/10`, `+1` net gain vs primary baseline stayed below `minNetGains: 2` (`hold`).
3. **`mistralai/mistral-5-nano` (`retire`, opposite-sign route interaction):** On `terminal-error`, Mistral 5 Nano used about 3,880 reasoning tokens per task and solved `10/10`. The step-only control produced one `step_tstar_bandaid` failure. With provenance the grader recorded two, on `syndicated-tranche-waterfall` and `reinsurance-cat-treaty` (`8/10`, `1.48x` cost/pass). Runtime diagnostic framing must therefore be gated per model route rather than enabled globally.

## Scope and limitations

All 10 modules were single-file (~185–232 line) in-memory JavaScript closures (`repeats: 1`), where DeepSeek V4.1 Flash (`10/10`) and Ember 1.1 (`9/10`) still achieved high baseline solve rates by reading the entire file in one context window. Multi-file repositories where upstream writers and downstream readers live in separate modules are needed to test whether Ember 1.1 and DeepSeek V4.1 Flash gain accuracy from Proxy provenance, and an independent disjoint holdout is required before promoting any profile change for HY4.1 Flash.

The original grader also accepted bare JavaScript functions. The current grader requires a fenced block as specified in the plan. The anonymized observations omit replies, so the reported grades are preserved and the original formatting cannot be checked offline.

## Offline verification

Run these commands from the repository root without API access:

```bash
node research/interventions/latent-state-provenance/check.mjs
node research/interventions/latent-state-provenance/analyze.mjs
```
