# `kalman-joseph-innovation-gate`

## 1. What failure did you observe, and where is the evidence?

When coding models implement continuous/discrete state-estimation and multi-sensor fusion filters in IEEE-754 `Float64`—fusing variable-`dt` predictions, dead-reckoning dropouts, sporadic sensor glitch spikes, and high-precision reference beacons (`R = 10^{-12}`)—unguided builds almost universally write textbook asymmetric covariance subtraction `P = (I - K * H) * P`:

1. **IEEE-754 Asymmetric & Negative-Variance Covariance Collapse (`19/30` unguided builds across all 3 models):** After dead-reckoning growth (`P ~ 10^8` to `10^{12}`), fusing a coupled high-precision reference measurement (`R = 10^{-12}`, condition ratio `10^{20} > 2^{53}`) causes catastrophic floating-point cancellation in `(I - K * H) * P`. Off-diagonal terms lose symmetry (`P[i][j] !== P[j][i]`) and diagonal variances or `det(P)` turn negative (`P[0][0] < 0` or `det(P) < 0`), flipping subsequent Kalman gains `K` so follow-up observations push the estimate *away* from truth. In our 90-cell prospective trial, `7/10` `tencent/hy4.1-flash`, `8/10` `deepseek/deepseek-v4.1-flash-1214`, and `4/10` `mistralai/mistral-5-nano` unguided `direct` builds failed Gate 1 specifically on `non_psd_or_asymmetric_cov` (and `7/30` `kalman-numerical-stability-advice` builds still failed the same gate).
2. **Reasoning Spend Inflation Under Prose Stability Advice (`+259%` spend on `mistralai/mistral-5-nano`):** Telling a reasoning model to *"preserve covariance matrix symmetry and positive-definiteness during ill-conditioned high-precision measurement updates"* without naming the quadratic sum-of-PSD update increased `mistral-5-nano` spend from `$0.00306` (`direct`) to `$0.01100` (`advice`, `3.59x` cost, `26.9s` mean latency) while reaching only `7/10` (`2` remaining non-PSD failures).

Evidence is recorded in [`trials/joseph-covariance-and-mahalanobis-outlier-fusion/observations.json`](trials/joseph-covariance-and-mahalanobis-outlier-fusion/observations.json) and [`result.json`](trials/joseph-covariance-and-mahalanobis-outlier-fusion/result.json) (`planHash: 596f36ed0b9fdd8c71b804c46de3f08e6d89600b58831e1c6a80c0c83fe3ea9f`).

## 2. Which concept might explain the failure?

- **Bucy-Joseph Stabilized Quadratic Covariance Form:** Rudolf E. Kalman (1960), *"A New Approach to Linear Filtering and Prediction Problems,"* *Trans. ASME J. Basic Eng.* 82(1), pp. 35–45 ([DOI: 10.1115/1.3662552](https://doi.org/10.1115/1.3662552)), and Richard S. Bucy & Peter D. Joseph (1968), *Filtering for Stochastic Processes with Applications to Guidance*, Interscience Publishers. Algebraically, for optimal gain $K = P H^T S^{-1}$ and $A = I - K H$, the posterior covariance equals the quadratic sum of two congruent positive-semidefinite matrices:
  $$P^{+} = \mathrm{sym}\!\left(A P^{-} A^T + K R K^T\right)$$
  Unlike $(I - K H) P^{-}$, summing $A P^{-} A^T \succeq 0$ and $K R K^T \succ 0$ cannot produce negative diagonal entries through cancellation even when $1 - K H$ underflows `Float64` precision.
- **Mahalanobis Normalized Innovation-Squared ($\chi^2$) Gate:** Yaakov Bar-Shalom & Thomas E. Fortmann (1988), *Tracking and Data Association*, Academic Press. Validating $d^2 = v^T S^{-1} v \le \gamma_{\chi^2}$ where $S = \mathrm{sym}(H P^{-} H^T + R)$ rejects `100-sigma` spikes during tight tracking while automatically scaling acceptance width after dead-reckoning dropouts so legitimate post-dropout maneuvers never freeze the filter.

**Analogy vs. evidence:** In aerospace guidance computers, Bucy-Joseph stabilization is a proven finite-precision numerical identity. Whether a concise (`< 200`-word), schema-neutral structural invariant transfers across 10 heterogeneous 2D/3D/4D JavaScript sensor-fusion tasks—and beats a matched numerical-stability prose reminder on accuracy and cost—is tested directly across 90 paired cells below.

## 3. What exactly changes for the agent, at what moment, and what stays fixed?

- **When:** Build-time prompt assembly (`stage: "build"`), single-turn synthesis (`0` extra LLM calls).
- **What changes across arms:**
  1. `direct` (`primary[0]`): Exact state-transition dynamics, multi-channel observation contract, stale/outlier behavior, and exported API.
  2. `kalman-numerical-stability-advice` (active salience control): Appends a 1-sentence prose reminder (31 words) to preserve covariance symmetry and positive-definiteness during ill-conditioned high-precision updates and validate readings against predicted innovation covariance scale rather than fixed raw residual thresholds.
  3. `joseph-stabilized-mahalanobis-filter` (`primary[1]`): Appends the 4-part structural runtime invariant: (1) `Ppred = sym(F * P * F^T + Q)`, (2) `S = sym(H * Ppred * H^T + R)`, (3) Mahalanobis gate `d2 = v^T * S^{-1} * v > gateThreshold`, and (4) quadratic Bucy-Joseph update `P = sym(A * Ppred * A^T + K * R * K^T)` with `A = I - K * H`.
- **What stays fixed:** Identical 10 disjoint multi-sensor fusion tasks, identical 3 pinned OpenRouter endpoints (`allow_fallbacks: false`), `temperature: 0.2`, `effortOverride: "none"` (`maxTokens: 16384`) on `tencent/hy4.1-flash` and `deepseek/deepseek-v4.1-flash-1214`, `effortOverride: "minimal"` (`maxTokens: 32768`) on `mistralai/mistral-5-nano`, and identical 4-gate single-realm `node:vm` grading (`timeout: 1500` ms).

## 4. Prediction and nearby reversal regime

- **Prediction:** `joseph-stabilized-mahalanobis-filter` will eradicate `non_psd_or_asymmetric_cov` across all 3 models, outperform both `direct` and `kalman-numerical-stability-advice`, and compress `mistral-5-nano` reasoning cost below `advice`.
- **Where it causes harm (nearby reversal regime):**
  1. **High-Dimension Dense State Spaces ($n \ge 500$, e.g., geophysical ensemble assimilation):** Forming dense $A P A^T$ adds two full $O(n^3)$ matrix multiplications per update step (more than doubling FLOPs relative to Cholesky/UD square-root information filters or low-rank ensemble updates).
  2. **Multimodal Non-Gaussian Posteriors:** When ambiguous range-only or cluttered targets produce bimodal distributions, unimodal Gaussian covariance and single-ellipsoid $\chi^2$ gating discard valid secondary hypotheses, requiring a multi-hypothesis tracker (MHT) or particle filter.

---

## Trial Results: `joseph-covariance-and-mahalanobis-outlier-fusion` (90 Cells — Unanimous 3-for-3 `ADVANCE`)

- **Frozen Plan SHA-256:** `596f36ed0b9fdd8c71b804c46de3f08e6d89600b58831e1c6a80c0c83fe3ea9f`
- **Total Spend:** `$0.040679` across `90/90` cells (`budgetUsd: 0.18`, **`0/90` cutoffs**, **`0/90` invalid extractions**)
- **Aggregate Pass Count:** `direct` **`8/30` (`26.7%`)** vs `kalman-numerical-stability-advice` **`17/30` (`56.7%`)** vs `joseph-stabilized-mahalanobis-filter` **`22/30` (`73.3%`, `+46.7 pp` over `direct`)**

### Paired Outcomes Across All 3 Arms

| Model | Arm | Passes | Marks (`10` tasks) | vs `direct` (`+G / -L`) | vs `advice` (`+G / -L`) | Cutoffs | Mean Latency | Total USD | Cost / Pass | Verdict |
| :--- | :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| `tencent/hy4.1-flash` | `direct` | `3/10` | `FPFFFPFPFF` | — | — | `0` | `6.58s` | `$0.00230` | `$0.000768` | — |
| `tencent/hy4.1-flash` | `kalman-numerical-stability-advice` | `4/10` | `FFFPPPPFFF` | `+3 / -2` | — | `0` | `7.96s` | `$0.00308` | `$0.000770` | — |
| `tencent/hy4.1-flash` | `joseph-stabilized-mahalanobis-filter` | **`7/10`** | `PPFFPPPFPP` | **`+5 / -1`** | **`+4 / -1`** | `0` | **`6.27s` (`-4.8%`)** | `$0.00274` | **`$0.000392` (`0.51x`)** | **`advance`** |
| `deepseek/deepseek-v4.1-flash-1214` | `direct` | `1/10` | `FFFFFPFFFF` | — | — | `0` | `7.97s` | `$0.00394` | `$0.003941` | — |
| `deepseek/deepseek-v4.1-flash-1214` | `kalman-numerical-stability-advice` | `6/10` | `PFFPPPFFPP` | `+5 / -0` | — | `0` | `10.92s` | `$0.00512` | `$0.000853` | — |
| `deepseek/deepseek-v4.1-flash-1214` | `joseph-stabilized-mahalanobis-filter` | **`6/10`** | `PFPPPFPFFP` | **`+6 / -1`** | `+2 / -2` | `0` | `11.49s` | **`$0.00495`** | **`$0.000825` (`0.21x`)** | **`advance`** |
| `mistralai/mistral-5-nano` | `direct` | `4/10` | `PPFPPFFFFF` | — | — | `0` | `7.31s` | `$0.00306` | `$0.000766` | — |
| `mistralai/mistral-5-nano` | `kalman-numerical-stability-advice` | `7/10` | `PFPPFPFPPP` | `+5 / -2` | — | `0` | `26.87s` | `$0.01100` | `$0.001571` | — |
| `mistralai/mistral-5-nano` | `joseph-stabilized-mahalanobis-filter` | **`9/10`** | `PFPPPPPPPP` | **`+6 / -1`** | **`+2 / -0`** | `0` | **`9.73s` (`-63.8%` vs adv)** | **`$0.00448` (`-59.3%` vs adv)** | **`$0.000497` (`0.65x`)** | **`advance`** |

### 4-Gate Kalman Fusion Fault Taxonomy

| Model | Arm | Pass (`g1..g4`) | `non_psd_or_asym` (`g1`) | `outlier_or_dropout` (`g2`) | `fusion_dynamics` (`g3`) | `stream_or_throw` (`g4` / err) | `cutoff` |
| :--- | :--- | :---: | :---: | :---: | :---: | :---: | :---: |
| `tencent/hy4.1-flash` | `direct` | `3` | `7` | `0` | `0` | `0` | `0` |
| `tencent/hy4.1-flash` | `kalman-numerical-stability-advice` | `4` | `4` | `0` | `1` | `1` | `0` |
| `tencent/hy4.1-flash` | `joseph-stabilized-mahalanobis-filter` | **`7`** | **`0`** | `0` | `0` | `3` | `0` |
| `deepseek/deepseek-v4.1-flash-1214` | `direct` | `1` | `8` | `0` | `0` | `1` | `0` |
| `deepseek/deepseek-v4.1-flash-1214` | `kalman-numerical-stability-advice` | `6` | `1` | `0` | `1` | `2` | `0` |
| `deepseek/deepseek-v4.1-flash-1214` | `joseph-stabilized-mahalanobis-filter` | **`6`** | **`0`** | `0` | `0` | `4` | `0` |
| `mistralai/mistral-5-nano` | `direct` | `4` | `4` | `0` | `0` | `2` | `0` |
| `mistralai/mistral-5-nano` | `kalman-numerical-stability-advice` | `7` | `2` | `0` | `0` | `1` | `0` |
| `mistralai/mistral-5-nano` | `joseph-stabilized-mahalanobis-filter` | **`9`** | **`0`** | `0` | `1` | **`0`** | `0` |

## Limitations

- Single repeat (`repeats: 1`) across 10 linear / analytically-Jacobianized 2D–4D tracking filters (`150–250` LOC). Strongly nonlinear Extended/Unscented Kalman filters introduce Jacobian linearization errors separate from covariance roundoff.
- On 4D tasks streaming `20,000` updates (`g4`), allocating deep nested closures per matrix multiply caused 2 `DeepSeek V4.1` `stream_or_throw` timeouts; inlining flat `Float64Array` helpers would recover those remaining timeouts.

## Offline Verification

```bash
node research/interventions/kalman-joseph-innovation-gate/check.mjs
node research/interventions/kalman-joseph-innovation-gate/analyze.mjs
node research/trials/registry.mjs
```
