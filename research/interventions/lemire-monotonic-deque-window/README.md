# Does a cursor-indexed Lemire monotonic deque specification outperform a concise amortized-$O(1)$ complexity reminder on high-volume sliding-window tasks?

**The efficiency reminder passed 28 of 30 builds, compared with 24 for the explicit deque recipe and 14 for the direct prompt.** All three routes met the primary criteria against `direct` but fell short of the reminder, so all three decisions were `hold`. The 90 builds cost $0.016634 in total and had no cutoffs.

## Four design questions

- **What failure did you observe, and where is the evidence?** The direct arm timed out on 13 of 30 builds. Two possible causes are rescanning the entire window and repeatedly shifting the first element of a long array. Both can make processing slow when the window is large. Disjoint 2-task calibration (`cal-lemire-wind-gust-turbulence-v3` and `cal-lemire-coldstorage-thermal-drift-v3`) scored `1/6` (`16.7%`, `33.3%` on v2) on `direct` with `0` cutoffs across the three lower-cost [pinned OpenRouter routes](../../../docs/current-pinned-providers.md).
- **Which concept might explain the failure?** [Daniel Lemire (*Pattern Recognition* 2006)](https://doi.org/10.1016/j.patcog.2006.04.001) showed that streaming sliding-window maxima and minima require at most three comparisons per element by maintaining a monotonic dominance frontier of `(coordinate, value)` pairs: expired coordinates drop from the front, newly arrived values pop dominated older values from the back, and the front always holds the current extremum in $O(1)$ time whenever both window endpoints $[L(t), R(t)]$ advance monotonically. Implementing the frontier in JavaScript with an append-only array and integer head pointer `qHead` avoids V8 `Array.prototype.shift()` memmove degradation.
- **What exactly changes for the agent, at what moment, and what stays fixed?** Each cell executes one independent single-turn synthesis call (`temperature: 0.2`, `max_tokens: 32000`, `reasoning.effort = "none"` on HY4.1 Flash and DeepSeek V4.1 Flash, `"minimal"` on Mistral 5 Nano) over identical task specifications. Only the grader specifies the scale workloads.
  - `direct` (`primary[0]`): module specification and exported JavaScript API only.
  - `sliding-window-efficiency-advice` appends one sentence. “Maintain amortized O(1) per-element updates without O(N*W) rescanning so continuous streams and grids run in milliseconds, and handle duplicate extrema and exact window boundary expiration carefully.”
  - `lemire-cursor-monotonic-deque` (`primary[1]`): prescribes the explicit Lemire cursor-indexed `{ coord, val }` entry-deque architecture (`q = []`, `qHead = 0`, `qHead = qHead + 1` without `q.shift()`, and `>=`/`<=` dominance pruning so newer ties supersede older ties).
- **What improvement do you predict? Where could the same intervention cause harm?** Under registered `criteria` (`minNetGains: 2`, `minImprovedTasks: 2`, `maxLosses: 1`, `maxExtraUsdPerAttempt: 0.002`, `maxExtraMeanMs: 25000`) gated on non-inferiority against `sliding-window-efficiency-advice`, we predicted cursor-deque guidance would eliminate quadratic timeouts. Two regimes bound its scope: (1) **sliding order statistics and arbitrary quantiles (`p50` median, `p95`, `trimmedMean`)**, where intermediate values popped by a dominance deque can become the future median once larger elements expire, requiring dual heaps with lazy tombstones or an order-statistic tree instead; and (2) **prefix-sum index tasks**, where forcing `{ coord, val }` object wrappers over integer prefix indices can add minor translation friction compared to flat index deques `q[head]` referencing `prefix[q[head]]`.

## Prospective results (`amortized-sliding-window-extrema`)

[Trial plan](trials/amortized-sliding-window-extrema/plan.json) (`planHash: 0064e4f6b8ec460935e4078fc67ba2fb9aa833de3c502eecfcbf3d0465a5b93e`) evaluated 10 disjoint streaming window, prefix-sum, 2D separable filter, and bounded-hop DP tasks (`hft-rolling-drawdown-spread-monitor`, `cloud-autoscaler-envelope-filter`, `ecg-morphological-tophat-filter`, `sla-worst-latency-breach-tracker`, `shortest-subarray-sum-at-least-target`, `bounded-hop-dp-min-cost-path`, `equity-prior-window-breakout-engine`, `product-budget-longest-calm-subarray`, `circular-ring-bounded-subarray-sum`, and `matrix-2d-sliding-range-scanner`; `repeats: 1`, 90 calls, total spend `$0.016634` against a `$0.14` ceiling). The grader uses a 350 ms `node:vm` timeout. The offline checks exercise ten reference implementations and ten slow alternatives. See [anonymized observations](trials/amortized-sliding-window-extrema/observations.json) and [scored results](trials/amortized-sliding-window-extrema/result.json).

| Model (pinned provider) | `direct` (`primary[0]`) | `sliding-window-efficiency-advice` | `lemire-cursor-monotonic-deque` (`primary[1]`) | Timeouts (`dir / adv / lem`) | Paired $\Delta$ vs `direct` (vs `advice`) | Cost / pass (`direct / advice / lemire`) | Decision |
| --- | ---: | ---: | ---: | :---: | :---: | --- | :---: |
| `tencent/hy4.1-flash` (`tencent/fp8`) | 5/10 | **8/10** | 7/10 | `3 / 0 / 1` | `+3 / -1` (`+2 / -3`) | $0.000171 / **$0.000140** / $0.000174 (`1.02x` vs `dir`) | `hold` |
| `deepseek/deepseek-v4.1-flash-1214` (`pareto-inference/fp8`) | 4/10 | **10/10** | 9/10 | `5 / 0 / 0` | **`+5 / -0`** (`+0 / -1`) | $0.000352 / **$0.000207** / $0.000223 (**`0.63x`** vs `dir`) | `hold` |
| `mistralai/mistral-5-nano` (`mistral/contributor`) | 5/10 | **10/10** | 8/10 | `5 / 0 / 0` | **`+3 / -0`** (`+0 / -2`) | $0.000475 / **$0.000291** / $0.000333 (**`0.70x`** vs `dir`) | `hold` |
| **Pooled (30 builds / arm)** | **14/30 (`46.7%`)** | **28/30 (`93.3%`)** | **24/30 (`80.0%`)** | **`13 / 0 / 1`** | **`+11 / -1`** (`+2 / -6`) | **$0.000331 / $0.000218 / $0.000246 (`0.74x` vs `dir`)** | **3 `hold`** |

### Comparing the reminder and the deque recipe

The direct arm recorded 13 timeouts among 16 failures. The efficiency reminder had no timeouts and cost $0.000218 per pass. The detailed recipe had one timeout and cost $0.000246 per pass. The reminder asked for amortized constant-time updates without prescribing a data structure. These results support testing the reminder first on similar workloads.

The recipe lost cases on prefix sums and circular windows. DeepSeek failed `shortest-subarray-sum-at-least-target` on a boundary check and Mistral recorded a runtime or API error on `circular-ring-bounded-subarray-sum`. The observations retain failure categories only. They cannot establish which queue implementation each submission used or why the recipe underperformed.

## Scope and limitations

The original wrapper allowed a top-level return to bypass verification. The current grader parses the submission separately and requires explicit success. The original submissions are unavailable for rescoring, so the table reports historical marks. Use external isolation for untrusted code because `node:vm` shares the host process.

All 10 benchmarks were single-file JavaScript streaming and dynamic-programming modules (`repeats: 1`). The verifier uses 45,000-element streams or a 360×360 matrix. Timing depends on hardware and load. A timeout alone does not identify the algorithm or establish its complexity. One transient 0-USD upstream stream-error response from OpenRouter (`finishReason: "error"`, empty text) on Mistral 5 Nano (`circular-ring-bounded-subarray-sum`, `lemire-cursor-monotonic-deque`) was retried once from checkpoint before scoring. Monotonic dominance deques apply strictly when both window boundaries advance monotonically and only extrema (not medians or quantiles) are queried.

## Offline verification

Run these commands from the repository root without API access:

```bash
node research/interventions/lemire-monotonic-deque-window/check.mjs
node research/interventions/lemire-monotonic-deque-window/analyze.mjs
```
