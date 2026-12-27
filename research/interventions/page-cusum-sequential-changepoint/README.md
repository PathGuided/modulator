# Page Winsorized Sequential Changepoint CUSUM (`page-cusum-sequential-changepoint`)

## 1. Observed Failure & Evidence

When implementing streaming canary rollout sentinels, SLA regression monitors, memory-leak slope guards, SPC controllers, and sensor step-shift detectors required simultaneously to emit `0` false alarms over `10,000–20,000` stationary Gaussian samples, ignore isolated 1-to-2-tick `±14σ` outlier spikes, and detect subtle sustained `±1.15σ–1.35σ` step-shifts within `<= 32–35` ticks with accurate onset localization (`<= 12` ticks mean error), unguided coding models exhibit three coupled statistical failures (`2/6 = 33.3%` in disjoint scratch calibration; `7/30 = 23.3%` in the prospective `direct` arm):

1. **Siegmund `ARL_0` Threshold Under-Sizing (`10/30` `direct` builds fail Gate 1):** Models that implement CUSUM or short-window z-tests pick textbook quality-control thresholds (`h ~ 4–5` at `k = 0.5` or `|z| > 3.5`), which yield two-sided stationary `ARL_0 ~ 785` ticks (`~25` false alarms per `20,000` stationary samples). `DeepSeek V4.1 Flash` failed Gate 1 on `8/10` `direct` tasks and `6/10` `spike-resistant-drift-advice` tasks.
2. **Wide-Window Lag & Missed Subtle Shifts (`8/30` `direct` builds fail Gate 3):** To survive 2-tick `±14σ` spikes without false alarms, `Tencent HY4.1 Flash` widened moving-average/median confirmation windows or raised thresholds too high, missing `1.15σ` step-shifts on `7/10` `direct` tasks (`2/10` passes) and `4/10` `spike-resistant-drift-advice` tasks (`1/10` passes, plus `3/10` failing Gate 4 onset localization by reporting `alarmTick` instead of departure onset).
3. **First-Principles `ARL_0` Derivation Cutoff Spiral (`4/10` `direct` cutoffs on `Mistral 5 Nano`):** Under mandatory `minimal` reasoning, `Mistral 5 Nano` burned `160,210` thinking tokens across 10 `direct` tasks (`16,021` thinking tokens/task, hitting the `24,000`-token ceiling on `4/10` tasks) trying to derive Brownian-motion / Markov-chain `ARL_0` vs `ARL_1` operating curves from scratch.

## 2. Explaining Concept & Source

- **Sources:**
  - E. S. Page (1954), *"Continuous Inspection Schemes"*, *Biometrika*, 41(1/2), 100–115 (Cumulative Sum sequential log-likelihood ratio recursion & zero-departure maximum-likelihood onset estimator).
  - Peter J. Huber (1964), *"Robust Estimation of a Location Parameter"*, *Annals of Mathematical Statistics*, 35(1), 73–101 (bounded-influence Winsorized score clamping).
  - Gary Lorden (1971), *"Procedures for Reacting to a Change in Distribution"*, *Annals of Mathematical Statistics*, 42(6), 1897–1908 (asymptotic minimax optimality of Page's CUSUM).
  - David Siegmund (1985), *Sequential Analysis: Tests and Confidence Intervals*, Springer (`ARL_0 ~ exp(2 k (h + 1.166)) / (2 k^2)` threshold calibration).
- **Mechanism vs. Evidence:** Clamping standardized innovations via Huber Winsorization `z_c = clamp((x - mu0) / sigma, -2.5, +2.5)` bounds two consecutive `100σ` spikes to `2 * (2.5 - 0.55) = 3.90 << 11.0` (`0` transient spike false alarms), while Siegmund's calibration at `(k = 0.55, h = 11.0)` pushes two-sided Gaussian `ARL_0 > 400,000` ticks (`0` stationary false alarms over `20,000` ticks) while preserving `~18`-tick mean detection delay on `±1.15σ` shifts and `~1.8`-tick mean onset error via Page's last-zero-departure tracker. Tested prospectively across `90` paired cells (`3` models × `3` arms × `10` tasks) in [`trials/winsorized-cusum-spike-vs-shift-detection/`](trials/winsorized-cusum-spike-vs-shift-detection/).

## 3. Exact Intervention & Fixed Controls

- **What changes and when:** At single-turn implementation prompt assembly for sequential drift and canary changepoint monitors, `page-winsorized-cusum` appends the schema-neutral 2-stage Huber-Siegmund-Page architecture: (1) standardized innovation clamp `zClamped = Math.max(-2.5, Math.min(2.5, z))`, and (2) two-sided Page CUSUM `(k = 0.55, h = 11.0)` updating `onsetPos` / `onsetNeg` whenever `sPos` / `sNeg` rests at `0` and resetting accumulators on alarm.
- **Matched-attention active control (`spike-resistant-drift-advice`):** Appends a domain-specific statistical checklist reminding the model to calibrate `20,000`-tick stationary false-alarm immunity, bound 1-to-2-tick `±14σ` spikes, accumulate `1.15σ` sustained shifts within `< 32` ticks, track changepoint departure indices rather than alarm ticks, and reset cleanly after alarms.
- **What stays fixed:** Identical 10 task specifications (disjoint from scratch calibration tasks `TurbineBearingDriftMonitor` and `CtrRegimeShiftWatcher`), 3 lower-cost pinned OpenRouter endpoints (`tencent/fp8`, `pareto-inference/fp8`, `mistral/contributor` with `allow_fallbacks: false`), reasoning effort (`none` on HY4.1 Flash and DeepSeek V4.1 Flash; mandatory `minimal` on Mistral 5 Nano), `temperature: 0.2`, `max_tokens: 24000`, and a blind 4-gate `node:vm` verifier (`1,500ms` timeout/gate).

## 4. Predictions, Paired Trial Results & Nearby Reversal Regime

### Paired Scorecard (`trials/winsorized-cusum-spike-vs-shift-detection/`, `planHash = ff885cd0...cb6ac2d`)

`page-winsorized-cusum` achieved a **unanimous `30/30` (`100.0%`, `120/120` statistical gates passed, `0` losses, `0` cutoffs)** across all three endpoints vs `7/30 (23.3%)` on `direct` and `12/30 (40.0%)` on `spike-resistant-drift-advice`, while cutting total 3-model dollar spend by **`-80.2%`** vs `direct` (`$0.02513 -> $0.00497`) and **`-84.3%`** vs `spike-resistant-drift-advice` (`$0.03165 -> $0.00497`). Total 90-cell trial spend was **`$0.061743`** (`budgetUsd: 0.18`).

| Model (Pinned Route) | `direct` (`primary[0]`) | `spike-resistant-drift-advice` | `page-winsorized-cusum` (`primary[1]`) | Valid `F->P` / All Gains / Losses | Cost/Pass Ratio vs `direct` | Verdict |
| --- | --- | --- | --- | --- | --- | --- |
| `tencent/hy4.1-flash` (`tencent/fp8`, `none`) | `2/10` (`PFFFFFFFPF`, `$0.00198`, `$0.00099/pass`) | `1/10` (`FFFPFFFFFF`, `$0.00225`, `$0.00225/pass`) | **`10/10`** (`PPPPPPPPPP`, `$0.00122`, `$0.00012/pass`) | **`+8` / `+8` / `0`** (`+9 / 0` vs advice) | **`0.12x` (`-88%`)** | **`advance`** |
| `deepseek/deepseek-v4.1-flash-1214` (`pareto-inference/fp8`, `none`) | `0/10` (`FFFFFFFFFF`, `$0.00326`, `n/a`) | `2/10` (`FFPFFPFFFC`, `$0.00775`, `$0.00388/pass`) | **`10/10`** (`PPPPPPPPPP`, `$0.00196`, `$0.00020/pass`) | **`+10` / `+10` / `0`** (`+7 / 0` vs advice) | `0 -> 10` (`0.05x` vs advice) | **`hold`** *(1)* |
| `mistralai/mistral-5-nano` (`mistral/contributor`, `minimal`) | `5/10` (`PFPPCCCPCP`, `$0.01989`, `$0.00398/pass`) | `9/10` (`PPPPCPPPPP`, `$0.02165`, `$0.00241/pass`) | **`10/10`** (`PPPPPPPPPP`, `$0.00179`, `$0.00018/pass`) | `+1` / **`+5`** / **`0`** (`0` losses vs advice) | **`0.045x` (`-95.5%`)** | **`hold`** *(2)* |
| **3-Model Total** | **`7/30` (`23.3%`, `$0.02513`)** | **`12/30` (`40.0%`, `$0.03165`)** | **`30/30` (`100.0%`, `$0.00497`)** | **`+19` valid / `+23` all / `0` losses** | **`-80.2%` total spend** | **`1 advance, 2 hold`** |

*(1) `deepseek/deepseek-v4.1-flash-1214` jumped `0/10 -> 10/10` (`+10` valid `F -> P` rescues, `0` losses, `-40.0%` lower total spend than `direct` and `19.8x` lower cost/pass than `spike-resistant-drift-advice`), recorded strictly as `hold` under `decisions.mjs` because `0/10` on `direct` leaves control `costPerPass` undefined (`null`).*
*(2) `mistralai/mistral-5-nano` rose `5/10 -> 10/10` at **`0.045x` (`22.2x` cheaper!)** cost per pass while slashing reasoning tokens **`-96.5%` (`160,210 -> 5,621`)** and latency **`12.6x` (`541.0s -> 42.8s`)**, recorded strictly as `hold` under `decisions.mjs` because `4` of `direct`'s `5` failures were `24,000`-token thinking cutoffs (`C -> P`) and `1` was `F -> P` (`validGainsVsDirect = 1 < minImprovedTasks = 2`).*

### Mechanistic 4-Gate Hazard Breakdown (Failures out of 10 per Arm)

| Model / Arm | Gate 1 (`ARL_0` Stationary FA) | Gate 2 (`±14σ` Spike FA) | Gate 3 (`ARL_1` Shift Miss/Lag) | Gate 4 (Onset Error / Contract) | Cutoffs (`C`) | Mean Gates (`/4`) |
| --- | --- | --- | --- | --- | --- | --- |
| `HY4.1 Flash` — `direct` / `advice` / **`cusum`** | `1` / `2` / **`0`** | `0` / `0` / **`0`** | `7` / `4` / **`0`** | `0` / `3` / **`0`** | `0` / `0` / **`0`** | `2.20` / `2.10` / **`4.00`** |
| `DeepSeek V4.1` — `direct` / `advice` / **`cusum`** | `8` / `6` / **`0`** | `1` / `0` / **`0`** | `1` / `1` / **`0`** | `0` / `0` / **`0`** | `0` / `1` / **`0`** | `0.30` / `1.00` / **`4.00`** |
| `Mistral 5 Nano` — `direct` / `advice` / **`cusum`** | `1` / `0` / **`0`** | `0` / `0` / **`0`** | `0` / `0` / **`0`** | `0` / `0` / **`0`** | `4` / `1` / **`0`** | `2.00` / `3.60` / **`4.00`** |

### Limitations & Nearby Reversal Regime

- **Scope Limits:** Evaluated on 10 synchronous Gaussian-baseline sequential drift monitors (`repeats: 1`, `90` paired calls across 3 lower-cost pinned endpoints). Non-parametric or Seasonal/ARIMA non-stationary baselines require pre-whitening residuals `(x_t - xHat_t) / sigmaHat_t` before applying Winsorized CUSUM.
- **Nearby Reversal / Harm Regime:** **Single-tick point-anomaly / exploit detectors** (e.g., network Intrusion Detection Systems looking for a single malformed exploit packet or hardware over-current crowbar trips where an isolated 1-tick extreme spike IS the target event rather than nuisance noise), where Huber Winsorization intentionally suppresses single-tick spikes.

## Offline Verification

```bash
node research/interventions/page-cusum-sequential-changepoint/check.mjs
node research/interventions/page-cusum-sequential-changepoint/analyze.mjs
```
