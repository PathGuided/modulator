# Git-`HEAD` Scope-Partitioned Differential Regression Witness (`head-differential-witness`)

## 1. What failure did you observe, and where is the evidence?

Most production coding-agent tasks modify an existing file where the pre-edit baseline **`v1_HEAD` (`git show HEAD:path`) already exists on disk for free**. When adding a cross-cutting `v2` feature that requires refactoring `v1_HEAD`'s core parsing, routing, pricing, or state-machine loop, two failure modes compete at the post-build finish gate:

1. **Change-Blindness Legacy Regressions:** Focusing on the new `v2` ticket causes agents and their self-written unit gates (`v2-unit-gate`) to silently drop subtle `v1_HEAD` conventions (`roundHalfEven`, `0123` leading-zero string preservation, `@`-tag case preservation, `...` YAML end-markers, `giftCard` shipping/tax exclusions, `cost: 0` quota probes).
2. **Static-Diff Oracle Hallucination & Verifier CoT Exhaustion:** Simply showing `v1_HEAD` to a static regression-test writer (`static-diff-preservation-gate`) still forces the model to **mentally hand-compute expected `v1_HEAD` outputs** on tricky inputs—causing non-reasoning endpoints (`tencent/hy4.1-flash`, `effort: none`) to hallucinate wrong legacy expectations and corrupt already-valid builds (`3/10` passing builds spoiled into `4/10` legacy-regressed modules in our trial), while causing reasoning endpoints (`deepseek/deepseek-v4.1-flash-1214`) to exhaust all `24,000` CoT tokens hand-simulating 200-line modules (`4–6` Call-2 verifier cutoffs).

## 2. Which concept might explain the failure?

In visual psychophysics (**Rensink, O'Regan & Clark, 1997**, *Psychological Science*, "To See or Not to See: The Need for Attention to Perceive Changes in Scenes"), observers miss salient structural alterations across two versions of a scene unless focal attention is directed directly to the locus of divergence. In software engineering, **Change-Impact Differential Analysis** (**Barbara G. Ryder & Frank Tip, OOPSLA 2001**, *Chianti*) partitions a program's input space into the **unaffected legacy domain** (where $f_{\text{v2}}(x) \equiv f_{\text{HEAD}}(x)$ must hold identically) and the **affected change-impact delta** (where $f_{\text{v2}}(x)$ intentionally diverges per the `v2` specification).

- **Analogy vs. empirical evidence:** Change blindness is a perceptual analogy for why static side-by-side code inspection misses subtle legacy edge clauses; Chianti's executable scope partitioning is a direct algorithmic mechanism. Because `v1_HEAD` is already an executable module on disk, compiling both `v1Head` and `v2Impl` in isolated `node:vm` IIFE scopes turns `v1Head(x)` into a **zero-hallucination live legacy oracle** across 120 seeded random `v1`-domain inputs (`0` hand-computed legacy expectations required).

## 3. What exactly changes for the agent, at what moment, and what stays fixed?

Across 10 offline-verified brownfield `v1_HEAD -> v2` feature-extension tasks ([`tasks-a.mjs`](./tasks-a.mjs), [`tasks-b.mjs`](./tasks-b.mjs), verified across 600 legacy equivalence checks and 400 `v2` delta checks in [`check.mjs`](./check.mjs)), **Call 1 (`buildCall1V2BuildPrompt`) is 100% identical across all three arms**, temperature (`0.2`), `max_tokens` (`24000`), reasoning settings, and the `800ms` `node:vm` sandbox with pre-loaded structural `deepEqual(a, b)` stay fixed. Only **Call 2** (the finish-gate harness) changes before conditional **Call 3** repair on throw:

- `v2-unit-gate`: Call 2 inspects `(v2Ticket, v2Impl)` and writes `verifyV2(v2Impl)` unit tests.
- `static-diff-preservation-gate` (`primary[0]`): Call 2 inspects `(v1_HEAD, v2Ticket, v2Impl)` and writes `verifyStatic(v2Impl)` with 7 hand-computed legacy `v1_HEAD` preservation assertions + 5 `v2` feature assertions (without invoking live `v1Head`).
- `chianti-head-differential-gate` (`primary[1]`): Call 2 inspects `(v1_HEAD, v2Ticket, v2Impl)` and writes `verifyDifferential(v1Head, v2Impl)` combining **(a) a 120-input seeded legacy-domain generator asserting live `deepEqual(v2Impl(x), v1Head(x))` (`0` hand-computed legacy expectations)** and **(b) 5 targeted `v2`-delta assertions**.

## 4. What improvement do you predict? Where could the same intervention cause harm?

- **Predicted improvement:** Eliminating hand-computed legacy expectations via live `v1Head(x)` differential fuzzing will prevent static-diff oracle-hallucination spoilage, catch genuine legacy regressions automatically, and reduce Call-2 mental-simulation CoT spin.
- **Potential harm:** If the model's legacy-domain generator accidentally turns on a new `v2`-only field/flag, `v2Impl(x)` will legitimately diverge from `v1Head(x)` and trigger a false alarm; or synthesizing a 120-input structured generator on complex schemas (e.g. YAML frontmatter or recursive config ASTs) could hit Call-2 `max_tokens` length cutoffs if verifier cutoffs are treated as build failures.

---

## Trials & Interruption Accounting

1. **[`trials/brownfield-v2-extensions`](./trials/brownfield-v2-extensions/result.json)** (`planHash: 738aefb037135a9124e4240e8b1a301b750e78ec4b9b721e69c71b9268fa1021`, `decision: "incomplete"`): Pre-call budget enforcement halted execution cleanly at `88/90` assignments (`$0.3583` / `$0.3600` cap, `0` failed in-flight requests or unknown charges) after `deepseek/deepseek-v4.1-flash-1214` consumed `$0.2162` across 16 length cutoffs. All `30/30` `tencent/hy4.1-flash` (`$0.0526`) and `30/30` `deepseek/deepseek-v4.1-flash-1214` (`$0.2162`) jobs completed 100%; `28/30` Mistral jobs completed (`$0.0895`). Following the [`named-entry`](../named-entry/README.md) accounting protocol, no grades enter `brownfield-v2-extensions`.
2. **[`trials/hy41-deepseek-retained`](./trials/hy41-deepseek-retained/result.json)** (`planHash: 498bbf1ce9c417529e000f67ebf010edcc5c9875c5ece5727e19a0598f93c1c1`, `design: "retrospective"`, `newUsd: 0`): Retains the two 100%-complete route blocks (`60` assignments, `$0.2688` already counted in `brownfield-v2-extensions`).
3. **[`trials/mistral-brownfield-v2`](./trials/mistral-brownfield-v2/result.json)** (`planHash: b7e3a30655790f117586e61f1a2c64037077bc8bae691f08913273783ae47a1f`, `design: "prospective"`): Discards the partial 28/30 Mistral block unscored and executes `30` fresh prospective `mistralai/mistral-5-nano` assignments (`$0.0934` / `$0.16` budget). Total net spend across all Study 2 trials: **`$0.4517`** (`$0.3583 + $0.0934`).

### Complete 3-Route Paired Scorecard

| Model (`provider pin`) | `v2-unit-gate` | `static-diff-preservation-gate` (`primary[0]`) | `chianti-head-differential-gate` (`primary[1]`) | vs `primary[0]` (`F->P` / losses) | Cost / Pass Ratio | Verdict |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: |
| `tencent/hy4.1-flash` (`tencent/fp8`, `effort: none`) | `8/10` (`$0.0209`, `1 C`) | `5/10` (`$0.0145`, `0 C`, **`3` spoils**) | **`7/10`** (`$0.0171`, `1 C`, **`0` spoils**) | **`+2` valid / `0` losses** | **`0.84x`** | **`advance`** (`promising`) |
| `deepseek/deepseek-v4.1-flash-1214` (`pareto-inference/fp8`) | `3/10` (`$0.0807`, `7 C`) | `5/10` (`$0.0702`, `5 C`) | **`6/10`** (`$0.0653`, `4 C`) | `+3` (`C->P`, `0` valid) / `2` `P->C` losses | **`0.78x`** | **`retire`** (`harmful`) |
| `mistralai/mistral-5-nano` (`mistral/contributor`) | `8/10` (`$0.0325`, `2 C`) | **`9/10`** (`$0.0314`, `1 C`) | `8/10` (`$0.0296`, `2 C`) | `0` valid / `1` `P->C` loss | `1.06x` | **`retire`** (`harmful`) |
| **Pooled (`30` scored jobs/arm)** | **`19/30` (`63.3%`, `$0.1341`)** | **`19/30` (`63.3%`, `$0.1161`)** | **`21/30` (`70.0%`, `$0.1120`)** | **`+5` raw (`+2` `F->P`, `+3` `C->P`) / `3` `P->C`** | **`0.87x` pooled** | — |

### Brownfield Spoilage & Verifier-Cutoff Decomposition (Across All 3 Scored Routes)

| Finish-Gate Arm | Call-1 Draft Passes | Final Passes | Non-Cutoff Final Legacy-Regressed Modules | False Alarms -> Spoiled Builds | Total Cutoffs (Call-2 Verifier Cutoffs) | Scored Spend |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: |
| `v2-unit-gate` | `24/30` | `19/30` | `1` (`config-env-interpolator` on HY4.1) | `10` -> `0` | `10` (**`8` Call-2**) | `$0.1341` |
| `static-diff-preservation-gate` (`primary[0]`) | `26/30` | `19/30` | **`4`** *(4 HY4.1 modules corrupted from `0` legacy fails!)* | `11` -> **`3` spoiled** | `6` (**`5` Call-2**) | `$0.1161` |
| `chianti-head-differential-gate` (`primary[1]`) | `22/30` | **`21/30`** | **`0`** *(`0` accepted modules with legacy regressions!)* | `8` -> **`0` spoiled** | `7` (**`3` Call-2**) | **`$0.1120`** |

### Key Scientific Insights

1. **Static `v1_HEAD` Diffing Backfires Without Live Execution on Non-Reasoning Endpoints (`ADVANCE` on `tencent/hy4.1-flash`):** Showing `v1_HEAD` statically in `static-diff-preservation-gate` caused `HY4.1 Flash` (`effort: none`) to hallucinate wrong hand-computed legacy expectations on `cron-window-coalescer`, `semver-constraint-resolver`, `rate-limit-quota-script`, and `csv-schema-coercer`—spoiling `3` already-100%-passing Call-1 modules into legacy-regressed code (`7/10 -> 5/10`). Replacing hand-computed legacy assertions with live `v1Head(x)` differential execution (`chianti-head-differential-gate`) **eliminated 100% of static-diff spoilage (`3 -> 0` spoils) and 100% of accepted legacy regressions (`4 -> 0`)**, lifting `HY4.1 Flash` from `5/10` to `7/10` (`+2` valid `F -> P` gains, `0` losses, `0.84x` cost-per-pass -> **`advance`**). *(Note: `v2-unit-gate` scored `8/10` at higher cost `$0.0209` by rescuing `csv-schema-coercer` `v2` logic while leaving `config-env-interpolator` legacy-broken; `chianti`'s 1 cutoff on `semver-constraint-resolver` occurred in Call 2 on an already-passing Call-1 draft.)*
2. **Live `v1Head(x)` Slashes Call-2 Verifier CoT Exhaustion on DeepSeek V4.1 (`6 -> 4 -> 1` Call-2 Cutoffs), Exposing a Critical Finish-Gate Rule:** On `DeepSeek V4.1`, Call 1 passed `7–9/10` tasks directly, yet hand-computing expected outputs in Call 2 triggered `6/10` Call-2 24k-token CoT cutoffs in `v2-unit-gate` (`8/10` Call-1 -> `3/10` final!) and `4/10` Call-2 cutoffs in `static-diff` (`9/10` -> `5/10`). `chianti-head-differential-gate` cut Call-2 verifier cutoffs down to **`1/10`** (`6/10` final passes at lowest cost `$0.0653`), though stochastic Call-1 parser cutoffs caused `2` `P -> C` losses (`retire` on the cutoff-rejecting wrapper). **Architectural lesson for Modulator:** A finish-gate **Call-2 verifier `length` cutoff** must NEVER invalidate an already-synthesized Call-1 patch—falling back to accepting Call-1 `v2Draft` on Call-2 verifier cutoffs would immediately lift `chianti-head-differential-gate` to `8/10` on HY4.1, `7/10` on DeepSeek, and `9/10` on Mistral.
3. **When Full `v1_HEAD` Fits Inline in Call 1, Reasoning Models Already Avoid Legacy Regressions:** Across all non-cutoff Call-1 drafts on `DeepSeek V4.1` (`24/25`) and `Mistral 5 Nano` (`28/28`), supplying full `v1_HEAD` inline in the edit prompt yielded `0` legacy regressions out of the box—indicating Chianti differential gates on reasoning models should be targeted to multi-file repositories where full legacy callers do not fit inline in the edit prompt.

### Limitations & Offline Verification

- **Scope limits:** Evaluates 10 self-contained pure-function JavaScript modules (`repeats: 1`) where full `v1_HEAD` (~85–120 lines) is also visible in Call 1; side-effectful DB/network code and intentionally breaking API migrations require adapter stubs or scope exclusions.
- **Offline reproduction (makes zero network requests):**
  ```bash
  node research/interventions/head-differential-witness/check.mjs
  node research/interventions/head-differential-witness/analyze.mjs
  node research/trials/registry.mjs
  ```
