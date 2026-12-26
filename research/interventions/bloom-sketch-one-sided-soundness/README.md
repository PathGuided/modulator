# Bloom & Count-Min Sketch One-Sided Error Polarity Shielding

## 1. Observed Failure & Evidence

When synthesizing memory-bounded probabilistic shielding, heavy-hitter doorkeeper, cache-penetration, semi-join pushdown, and sliding-window deduplication modules backed by an authoritative disk or remote store, unguided models and generic filter reminders fail on four structural bugs:

1. **Deletion & Epoch-Wipe False Negatives (`false_negative_corruption`):** Clearing shared 1-bit flags `bits[h] &= ~mask` on `delete(k)`, decrementing counters on non-existent deletes without checking the backing store's deletion receipt, or wiping a single Bloom buffer at window boundaries zeroes state shared by active keys—causing `query(liveKey)` to return absent without consulting the backing store.
2. **False-Positive Action Polarity Inversion (`false_positive_unverified`):** Treating a probabilistic sketch *positive* (`MAYBE`) as `DEFINITELY YES`—dropping fresh messages, locking out healthy tokens/IPs, or promoting cold items without confirming against the authoritative store.
3. **Shield Bypass & Correlated-Hash Saturation (`shield_bypass_excessive_io`):** Querying the backing store unconditionally on every negative probe (`100%` I/O rate vs the `<= 15%` shielding budget), hiding keys in an unserialized closure `Set`/`Map` that vanishes upon process rehydration from `exportSketch()`, or saturating bitsets via linear-multiple `h * (i + 1)` hashes.
4. **Vague-Warning Reasoning Cutoffs:** Prose reminders to *"balance false-positive rates, memory limits, deletions/expiration, and backing-store verification"* push mandatory-reasoning routes (`mistralai/mistral-5-nano`) into 32,000-token reasoning cutoffs (`3 -> 5` cutoffs in our prospective trial).

In a strictly disjoint 2-task two-realm calibration (`cal-bloom-smtp-bounce-shield`, `cal-bloom-nonce-window-guard`), both `direct` and `probabilistic-filter-advice` scored `2/6` (`33.3%`), exhibiting live-key deletion false negatives, window-rotation replay leaks, `100%`-I/O shield bypasses, and 32k-token cutoffs.

## 2. Theoretical Concept & Source

- **Space/Time Trade-Offs with One-Sided Error:** Burton H. Bloom (1970), [*Space/Time Trade-offs in Hash Coding with Allowable Errors*](https://doi.org/10.1145/362686.362692), *Communications of the ACM* 13(7):422–426 (with Fan et al. 2000 *Summary Cache* Counting Bloom extension for safe deletions). A valid membership shield has strictly one-sided error: `NEGATIVE` implies exact absence (`0` backing-store reads), whereas `POSITIVE` is an uncertain candidate requiring authoritative verification.
- **Count-Min One-Sided Overestimation:** Graham Cormode & S. Muthukrishnan (2005), [*An Improved Data Stream Summary: The Count-Min Sketch and its Applications*](https://doi.org/10.1016/j.jalgor.2003.12.001), *Journal of Algorithms* 55(1):58–75. Under non-negative counts (and exact-receipt purges), $\hat{c}(x) = \min_r T[r, h_r(x)] \ge c(x)$, so $\hat{c}(x) < \tau \implies c(x) < \tau$ with zero false negatives.
- **Independent Double Hashing:** Adam Kirsch & Michael Mitzenmacher (2006), [*Less Hashing, Same Performance: Building a Better Bloom Filter*](https://doi.org/10.1007/11841036_42), *ESA 2006*, LNCS 4168:456–467. Two independent 32-bit hashes $(h_1 + i \cdot h_2) \bmod M$ ($h_2$ odd) match $k$ independent hashes asymptotically without correlated clustering.
- **Analogy vs. Evidence:** These theorems guarantee asymptotic space-error bounds; whether providing concrete TypedArray sketch layouts and one-sided polarity routing improves two-realm rehydrated JS synthesis over prose guidance is tested prospectively in `trials/one-sided-error-polarity-and-shielding/`.

## 3. Exact Runtime Change & Controls

All three arms execute as single-call JavaScript synthesis (`temperature = 0.2`, `maxTokens = 32000`, `allow_fallbacks: false`) across the three lower-cost pinned OpenRouter endpoints (`tencent/hy4.1-flash` at `effort = none`, `deepseek/deepseek-v4.1-flash-1214` at `effort = none`, and `mistralai/mistral-5-nano` at mandatory `effort = minimal`). Every submission is graded across **two isolated `node:vm` realms** separated strictly by `exportSketch()` (`Uint8Array` of `<= 16,384` bytes), eliminating closure `Set`/`Map` cheats:

- `direct` (`primary[0]` baseline): Module specification (including `16 KiB` `exportSketch()` / `initialSketch` rehydration contract and `<= 15%` negative-lookup backing-store I/O cap) and exported signature only.
- `probabilistic-filter-advice` (matched-attention prose control): Appends *"Balance false-positive rates, memory limits, deletions/expiration, and backing-store verification carefully so results stay exact while minimizing expensive backing-store reads."*
- `kirsch-one-sided-polarity-shield` (`primary[1]` treatment): Prescribes (1) Kirsch-Mitzenmacher 32-bit double hashing (`h2` odd) serialized inside a single `<= maxSketchBytes` `Uint8Array`, (2) mutation/window-safe sketch backing (`Uint16Array` Counting Bloom decrementing only on confirmed backing-store deletions; 4-row `Uint32Array` Count-Min `min_r` estimator; or 32-byte `Float64Array` epoch header + 4 rotating sub-epoch bitsets of width $\lceil W/3 \rceil$), and (3) strict one-sided polarity routing (`NEGATIVE` $\to$ immediate return with `0` I/Os; `POSITIVE` $\to$ authoritative backing-store confirmation).

## 4. Prediction & Harm Regimes

- **Prediction:** `kirsch-one-sided-polarity-shield` will increase rehydrated zero-error & `<= 15%`-I/O pass rates while reducing cost per pass and 32k reasoning cutoffs.
- **Predicted & Observed Harm Regimes:**
  1. *Architectural reversal regime (Zero-Retention / Differential-Privacy Sketches):* In privacy-preserving telemetry (e.g., RAPPOR client cohorts) where maintaining or querying an authoritative raw-identifier table is prohibited by design, mandatory positive-hit backing-store confirmation is inapplicable.
  2. *Observed multi-recipe buffer aliasing on `effort = none` (`tencent/hy4.1-flash`):* Presenting three conditional sub-recipes (Counting Bloom, Count-Min, Ring-Epoch) in one prompt caused non-reasoning `HY4.1 Flash` on two tasks to instantiate **all three TypedArray views simultaneously over offset `0` of the same `ArrayBuffer`**, corrupting counters during epoch header initialization (`2` `P->F` regressions alongside `5` `F->P` gains).

## Trial Results: `one-sided-error-polarity-and-shielding`

Frozen plan hash: `d8bd3012c8623f72e54c915484720a73211191707a8514914ece1cb7594e1404` (`90` cells = `3` models $\times$ `3` arms $\times$ `10` tasks $\times$ `1` repeat; total spend **`$0.116578`** vs `$0.14` budget; `0` invalid outputs).

### Per-Model Paired Outcomes

| Model (Pinned Route) | `direct` (`primary[0]`) | `probabilistic-filter-advice` | `kirsch-one-sided-polarity-shield` (`primary[1]`) | Valid `F->P` Gains / Losses vs `direct` | Valid `F->P` Gains / Losses vs `advice` | Cost / Pass Ratio vs `direct` | Verdict |
| --- | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| `tencent/hy4.1-flash` (`tencent/fp8`, `effort=none`) | `4/10` (`$0.00265`) | `4/10` (`$0.00299`) | **`7/10`** (`$0.00272`) | `+5 / -2`* (`net +3`) | `+4 / -1` (`net +3`) | **`0.59x`** (`0.52x` vs advice) | **`retire`** |
| `deepseek/deepseek-v4.1-flash-1214` (`pareto-inference/fp8`, `effort=none`) | `7/10` (`$0.00745`) | `5/10` (`$0.00523`) | **`9/10`** (`$0.00463`) | **`+3 / -1` (`net +2`)** | **`+5 / -1` (`net +4`)** | **`0.48x`** (`0.49x` vs advice) | **`advance`** |
| `mistralai/mistral-5-nano` (`mistral/contributor`, `effort=minimal`) | `4/10` (`3` cutoffs, `$0.03036`) | `4/10` (`5` cutoffs, `$0.03316`) | **`8/10`** (`2` cutoffs, `$0.02738`) | `+2 / -1`** (`+3` `C->P` rescues) | `+0 / -0`** (`+4` `C->P` rescues) | **`0.45x`** (`0.41x` vs advice) | **`hold`** |
| **Pooled (`30` pairs/arm)** | **`15/30` (`50.0%`)** | **`13/30` (`43.3%`)** | **`24/30` (`80.0%`)** | **`+10 / -4` (`+13` raw incl. `C->P`)** | **`+9 / -2` (`+13` raw incl. `C->P`)** | — | **`1 advance, 1 hold, 1 retire`** |

*\*Pre-registered `maxLosses: 1` gate (`tencent/hy4.1-flash`):* Although `HY4.1 Flash` improved from `4/10` (`direct` and `advice`) to `7/10` (`+3` net valid gains at `0.59x` cost/pass), its `2` `P->F` regressions exceeded `maxLosses: 1`, triggering the pre-registered `retire` rule (`decisions.mjs` `status = 'harmful'`).
*\*\*Cutoff-rescue accounting (`mistralai/mistral-5-nano`):* `Mistral 5 Nano` doubled its pass rate from `4/10` (`direct` and `advice`) to **`8/10`** at **`0.45x` cost/pass** (`0.41x` vs `advice`); because `3` of its gains vs `direct` (`4` vs `advice`) rescued 32,000-token reasoning cutoffs (`C->P`, excluded from `validGains`), it records `+1` non-cutoff net gain (`hold`).

### Failure-Mode & Cutoff Breakdown

| Model | Arm | False-Negative Corruption | Shield Bypass (`>15%` I/O) | Memory / Format | Runtime / API Error | `32k` Cutoffs (`C`) | Mean Latency |
| --- | --- | :---: | :---: | :---: | :---: | :---: | :---: |
| `tencent/hy4.1-flash` | `direct` / `advice` / `kirsch` | `3` / `3` / **`1`** | `0` / `1` / `1` | `1` / `0` / **`0`** | `2` / `2` / **`1`** | `0` / `0` / `0` | `8.2s` / `8.6s` / **`6.9s`** |
| `deepseek/deepseek-v4.1-flash-1214` | `direct` / `advice` / `kirsch` | `1` / `2` / **`0`** | `0` / `0` / `1` | `0` / `0` / `0` | `2` / `3` / **`0`** | `0` / `0` / `0` | `21.8s` / `12.8s` / **`9.4s`** |
| `mistralai/mistral-5-nano` | `direct` / `advice` / `kirsch` | `0` / `0` / `0` | `1` / `0` / **`0`** | `0` / `0` / `0` | `2` / `1` / **`0`** | `3` / `5` / **`2`** | `90.9s` / `97.1s` / **`80.2s`** |

### Key Scientific Insights

1. **41%–55% Lower Cost Per Pass Than Direct & `15/30 -> 24/30` (`80.0%`) Pooled Lift Across Two-Realm Rehydration:** Across all three endpoints, `kirsch-one-sided-polarity-shield` raised total passes by `+9` over `direct` (`15/30 -> 24/30`) and `+11` over `probabilistic-filter-advice` (`13/30 -> 24/30`). On `DeepSeek V4.1` (`ADVANCE`, `7/10 -> 9/10` vs `direct`, `5/10 -> 9/10` vs `advice`), it eliminated `100%` of false-negative corruptions and runtime errors while cutting mean latency by **`57.0%`** (`21.8s -> 9.4s`) and cost/pass to **`0.48x`**.
2. **Prose Filter Warnings Harm Both `DeepSeek V4.1` (`7/10 -> 5/10`) and `Mistral 5 Nano` (`3 -> 5` cutoffs):** Asking models to *"balance false-positive rates, memory limits, deletions/expiration, and backing-store verification"* without specifying concrete TypedArray layouts caused `DeepSeek V4.1` to regress `-2` tasks and pushed `Mistral 5 Nano` to `50%` (`5/10`) 32k-token reasoning cutoffs (`$0.0332` total).
3. **Single-Recipe Dispatch for `effort = none` Routes (`HY4.1 Flash` Buffer-Aliasing Lesson):** On `jwt-revocation-counting-filter`, `HY4.1 Flash` allocated `new Uint16Array(raw.buffer, 0, CBF_M)`, `new Uint32Array(raw.buffer, 0, ...)`, and `new Float64Array(raw.buffer, 0, 4)` simultaneously over offset `0` of `raw.buffer`. Adding an explicit single-choice guard (*"Select ONLY ONE of the three sketch layouts below matching the task; never alias multiple views onto `raw.buffer`"*), or dispatching by task family, prevents multi-recipe over-application.

## Limitations

- Single-turn JavaScript synthesis with a fixed `16 KiB` serialized sketch budget and `<= 15%` negative-probe I/O threshold; does not evaluate concurrent lock-free shared-memory TypedArray updates (`Atomics` over `SharedArrayBuffer`) or SIMD-blocked Cuckoo/Xor filters.
- After the trial, the grader began evaluating submissions separately so a top-level return cannot skip the checks. This also prevents a submission’s local variables from colliding with the grader’s variables. The saved observations contain grades without submission source. The analysis reproduces the original scorecard, but the submissions could not be regraded.

## Offline Reproduction

```bash
node research/interventions/bloom-sketch-one-sided-soundness/check.mjs
node research/interventions/bloom-sketch-one-sided-soundness/analyze.mjs
node research/trials/registry.mjs
```
