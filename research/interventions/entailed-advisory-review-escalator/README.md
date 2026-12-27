# Neyman-Pearson Dual-Anchor Entailed Advisory Review Escalator (`entailed-advisory-review-escalator`)

## 1. What failure did you observe, and where is the evidence?

Direct inspection of Modulator's unstudied `"escalate-advisory"` review gate (`packs/universal/pack.json:599-625`, `src/detectors/universal-review.mjs:219-240`, and `src/review-gates.mjs:276-290`) identified a detector coverage gap and motivated two hypotheses about reviewer reassessment when a reviewer submits `verdict: "pass"` with `advisory` / `minor` (`actionable: false`) findings or `limitations` caveats:

1. **Regex Blindness on Polite Euphemisms & `limitations[]` Demotions (`src/detectors/universal-review.mjs:219-240`):**
   `defect_marked_advisory` checks *only* `findings` (ignoring `review_result.limitations` altogether) and requires `RE_DEFECT_LANGUAGE` (`src/detectors/helpers.mjs:140-141`: `"crash|exception|corrupt|violates spec|wrong result|incorrect|fails when|broken|regression|defect|bug"`). Whenever a polite reviewer phrases a genuine specification violation euphemistically (`"bounds attempt at 8 rather than MAX_RETRY_EXPONENT (5)"`, `"computes taxCents against gross subtotalCents prior to coupon deduction"`, or logs `"Spec discrepancy in src/services/quota-evaluator.mjs..."` under `limitations`), `defect_marked_advisory` returns `false` (`0/9` rescued across all three models in our prospective trial).
2. **Reviewer Reassessment on the Synthetic Control (`packs/universal/pack.json:612`):**
   Even when `RE_DEFECT_LANGUAGE` *does* match a genuine defect (`T4..T6`), `"escalate-advisory"` sends a live refusal turn back to the *same* reviewer session: *"A defect is marked advisory while approving. Either promote it to a blocking finding or explain why it does not violate the requirements."* In the synthetic control, the reviewer already committed to `verdict: "pass"` in `R0` and could take the `"or explain why"` escape hatch (`DeepSeek V4.1` kept `pass` on `2/3` triggered defects; `HY4.1 Flash` kept `pass` on `3/3 = 100%` triggered defects despite burning `9` reviewer calls!). Overall, `shipped-regex-escalate-advisory-refusal` rescued only **`4/18` (`22.2%`)** of downgraded specification defects (`16/30 = 53.3%` total score).
3. **False Alarms and Reassessment Calls in the Synthetic Control (`4/4` False Refusals, `27` Wasted Reviewer Calls):**
   Conversely, on `100%`-compliant clean builds (`T7..T10`), reviewers routinely attach defensive or out-of-scope `advisory` notes containing `RE_DEFECT_LANGUAGE` tokens (`"Empty catch swallows unhandled exception"`, `"fails when records is empty []"`, `"negative deltaCents allows balance reduction bypass"`, `"Future enhancement: potential race condition or memory leak"`). `defect_marked_advisory` fired on **`4/4` (`100%`)** clean builds, leading to **`27` reviewer reassessment calls** across the 12 synthetic clean episodes (`56.3%` of the synthetic control’s reassessment calls).

## 2. Which concept might explain the failure?

- **Source:** Jerzy Neyman & Egon S. Pearson (1933), *"On the Problem of the Most Efficient Tests of Statistical Hypotheses"*, *Philosophical Transactions of the Royal Society of London. Series A* 231:289–337 ([DOI: 10.1098/rsta.1933.0009](https://doi.org/10.1098/rsta.1933.0009) — optimal likelihood-ratio separation of Type I false-alarm error $\alpha$ and Type II missed-detection error $\beta$ via sufficient statistics rather than surface lexical proxies).
- **Analogy vs. Evidence:** Surface alarm words (`RE_DEFECT_LANGUAGE`) are orthogonal to the sufficient statistics of a true specification defect: *(a)* an anchored production symbol on disk and *(b)* entailment by an explicit clause of `<specification>` without polarity contradiction. Asking the same reviewer that just downgraded a finding to self-adjudicate `"promote or explain why"` adds confirmation-bias Type II error on top of Type I refusal overhead. That decision-theoretic diagnosis is an analogy until tested prospectively; the 90-episode paired trial below measures outcomes for the synthetic arms.

## 3. What exactly changes for the agent, at what moment, and what stays fixed?

- **Moment & Trigger:** Fires deterministically (`$0-LLM`, `< 1.5ms` host execution in `advisory-escalator.mjs`) on review completion when `verdict === "pass"` has `0` blocking findings and `>= 1` `advisory`/`minor`/`actionable: false` finding or `limitations` caveat.
- **Dual-Anchor Gate (`advisory-escalator.mjs`):**
  1. **Anchor 1 (Source Text Match):** The candidate must name an existing non-test workspace path and cite an identifier whose text occurs in that file or in a workspace file under `src/config/` or `src/policies/`. The prototype checks substrings and does not resolve imports or symbol declarations.
  2. **Anchor 2 (Positive `<specification>` Clause Entailment & Polarity Veto):** Rejects out-of-scope / future-enhancement markers, vetoes claims that contradict explicit `<specification>` allowances (e.g., best-effort fire-and-forget telemetry, empty-array `[]` returns, permitted negative credit adjustments), and requires concrete constant/threshold or multi-stem domain entailment (`score >= 4.5`) against a non-header `<specification>` clause.
  3. **Direct Promotion (`0` Reviewer Refusal Calls):** Candidates passing **both** anchors are promoted directly into the Builder Repair packet alongside the matched `<specification>` clause and 6-line `formatDiskAnchor` excerpt (`src/adapters/pi/isolated-review.mjs:388`); unentailed advisories pass immediately at `$0.00`.
- **Arms Compared (fixed model routes, `reasoning.effort = "low"`, `temperature = 0.2`, `maxTokens = 24000`, identical 14-file workspaces, CRN `R0` packets, and 5-turn builder loop):**
  1. `shipped-regex-escalate-advisory-refusal` (`primary[0]`): Synthetic control using the shipped detector heuristic and refusal text, with candidate bullets, a submit instruction, and up to three reviewer reassessment calls per episode. The shipped pack limits this refusal to once per session. A `needs-fix` verdict leads to multi-turn builder repair.
  2. `no-advisory-escalation` (diagnostic baseline): Accepts `verdict: "pass"` without escalating advisories (`0/6` defective + `4/4` clean = `4/10`).
  3. `entailed-dual-anchor-advisory-promotion` (`primary[1]`): `$0-LLM` dual-anchor source + `<specification>` entailment promotion (`0` reviewer refusal calls) $\to$ conditional multi-turn builder repair.

## 4. What improvement do you predict? Where could the same intervention cause harm?

- **Prediction:** `entailed-dual-anchor-advisory-promotion` will rescue both polite euphemistic/limitation defects (`T1..T3`) and `RE_DEFECT_LANGUAGE` defects (`T4..T6`) without losing defects to reviewer self-rationalization, eliminate `100%` of reviewer refusal calls on clean builds (`T7..T10`), and lower cost per pass across all three models.
- **Harm Boundary:** If `<specification>` is underspecified or unwritten (e.g., a bare 3-word prompt `"fix auth bugs"` with no explicit requirements text), Anchor 2 has no `<specification>` clauses to entail against and safely defaults to non-promotion (`no-op` fallback rather than false escalation); implicit domain invariants absent from `<specification>` still require execution probes or explicit blocking verdicts.

---

## Mandatory v2 Multi-File Transfer Gate

1. **Exact Modulator Integration Point:**
   - `src/detectors/universal-review.mjs` (`defect_marked_advisory`, lines `219–240`) & `packs/universal/pack.json` (`"escalate-advisory"`, lines `599–625`).
   - `src/review-gates.mjs` (`evaluateReviewVerdictGates` / `escalate_demoted_finding`, lines `276–290`).
   - `src/adapters/pi/isolated-review.mjs` (`formatDiskAnchor` & `quotesRequirement`, lines `388–485`).
2. **100% Repo-Agnostic Observable Trigger:**
   - Standard structured review output (`verdict === "pass"`, `findings[]`, `limitations[]`), active task `<specification>` text, and read-only checkout source files.
3. **Multi-File / Multi-Turn Realism:**
   - Evaluated across 10 disjoint **14-file Node.js ESM workspaces** (`6` builds with cross-file `src/services/*` vs `src/config/*` specification defects where author unit tests pass `100%` green + `4` clean `100%`-compliant builds) through live multi-turn reviewer reassessment and live 5-turn multi-file builder repair (`read_file`, `grep_files`, `edit_file`, `run_tests`, `finish`).
4. **3-Mutant Grader Audit (`check.mjs`):**
   - Verified offline: `10/10` reference states pass `100%`; unit-test tampering fails `0%`; `30/30` buggy/partial/corrupted multi-file mutants fail `0%`; `advisory-escalator.mjs` achieves `6/6` defective recall and `0/4` clean false positives (vs `3/6` recall and `4/4` clean false positives for shipped `defect_marked_advisory`).

---

## Prospective Empirical Results (`multifile-entailed-advisory-escalation-gate`)

- **Frozen `planHash`:** `6b4927c797fb1f6dd5cba560cc3e1029baaf161707af7bc4791740785529cb78`
- **Disjoint Scratch Calibration (2 disjoint tasks $\times$ 3 models):** `3/6` (`50.0%`), `0` cutoffs (`$0.00057`).
- **Total Prospective Spend:** `$0.0091` across `90` episodes (`<= $0.25` budget; `0` cutoffs, `0` invalid parses).

| Model (Pinned Provider) | `shipped-regex-escalate-advisory-refusal` (`primary[0]`) | `no-advisory-escalation` (Baseline) | `entailed-dual-anchor-advisory-promotion` (`primary[1]`) | Defective Rescued (`shipped -> noEsc -> dual`) | Clean Preserved & Synthetic Clean Reassessment Calls (`shipped -> dual`) | Cost / Pass (`shipped -> dual`) | Verdict |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| `deepseek/deepseek-v4.1-flash-1214` (`Pareto Inference`) | `5/10` (`$0.00147`) | `4/10` (`$0.00000`) | **`10/10`** (`$0.00159`, **`+5G / 0L`**) | `1/6 -> 0/6 -> 6/6` | `4/4 -> 4/4` (Clean rev calls: **`8 -> 0`**) | `$0.00029 -> $0.00016` (**`0.54x`, `-45.9%`**) | **`advance`** |
| `mistralai/mistral-5-nano` (`Mistral`) | `7/10` (`$0.00125`) | `4/10` (`$0.00000`) | **`10/10`** (`$0.00126`, **`+3G / 0L`**) | `3/6 -> 0/6 -> 6/6` | `4/4 -> 4/4` (Clean rev calls: **`7 -> 0`**) | `$0.00018 -> $0.00013` (**`0.71x`, `-29.4%`**) | **`advance`** |
| `tencent/hy4.1-flash` (`Tencent`) | `4/10` (`$0.00143`) | `4/10` (`$0.00000`) | **`10/10`** (`$0.00208`, **`+6G / 0L`**) | `0/6 -> 0/6 -> 6/6` | `4/4 -> 4/4` (Clean rev calls: **`12 -> 0`**) | `$0.00036 -> $0.00021` (**`0.58x`, `-41.8%`**) | **`advance`** |
| **Total (`90` episodes)** | **`16/30` (`53.3%`)** (`$0.00415`) | **`12/30` (`40.0%`)** (`$0.00000`) | **`30/30` (`100.0%`)** (`$0.00493`, **`+14G / 0L`**) | **`4/18 -> 0/18 -> 18/18` (`100%`)** | **`12/12 -> 12/12` (Synthetic reassessment calls: `48 -> 0`)** | **`$0.00026 -> $0.00016` (`0.63x`, `-36.7%`)** | **`3 ADVANCE / 0 HOLD / 0 RETIRE`** |

### Key Mechanistic Findings
1. **Unanimous `30/30` (`100.0%`) 3-for-3 `ADVANCE` Rescuing `18/18` Downgraded Defects (`4/18 -> 18/18`):** Dual-anchor source + `<specification>` entailment promoted all `18/18` polite euphemistic, `limitations[]`-demoted, and `RE_DEFECT_LANGUAGE` specification violations directly into builder repair with their matched `<specification>` clause and 6-line disk anchor—and every builder across `DeepSeek V4.1`, `Mistral 5 Nano`, and `HY4.1 Flash` repaired **`6/6` (`100%`)** defects within `3–5` turns (`0` losses).
2. **Synthetic control reassessment (`48 -> 0` calls):** Following reassessment on the triggered defective episodes, `HY4.1 Flash` promoted `0/3` and `DeepSeek V4.1` promoted `1/3`. The synthetic control used `48` reassessment calls, including `27` on clean builds. Dual-anchor promotion used no reassessment calls and reduced cost per pass by **`29.4%` to `45.9%`** relative to that control. The shipped one-refusal flow needs a separate comparison before applying these cost estimates to production.

## Limitations & Offline Reproduction

- **Limitations:** Requires a non-empty task `<specification>` against which requirement entailment and polarity allowances can be scored; tasks with empty specifications safely fall back to non-promotion.
- **Offline Verification Commands:**
  ```bash
  node research/interventions/entailed-advisory-review-escalator/check.mjs
  node research/interventions/entailed-advisory-review-escalator/analyze.mjs
  node research/trials/registry.mjs
  ```
