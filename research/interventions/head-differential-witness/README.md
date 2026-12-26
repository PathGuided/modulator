# Git-`HEAD` Scope-Partitioned Differential Regression Witness (`head-differential-witness`)

## 1. What failure did you observe, and where is the evidence?

Most production coding-agent tasks modify an existing file where the pre-edit baseline **`v1_HEAD` (`git show HEAD:path`) already exists on disk for free**. When adding a cross-cutting `v2` feature that requires refactoring `v1_HEAD`'s core parsing, routing, pricing, or state-machine loop, two failure modes compete at the post-build finish gate:

1. **Change-Blindness Legacy Regressions:** Focusing on the new `v2` ticket causes agents and their self-written unit gates (`v2-unit-gate`) to silently drop subtle `v1_HEAD` conventions (`roundHalfEven`, `0123` leading-zero string preservation, `@`-tag case preservation, `...` YAML end-markers, `giftCard` shipping/tax exclusions, `cost: 0` quota probes).
2. **Incorrect expectations and verifier cutoffs:** A static regression gate asks the model to compute legacy outputs by hand. On HY4.1 Flash, three passing drafts failed after repair in this arm. On DeepSeek V4.1, four static verifiers reached the token limit. The receipts record outcomes and token counts, so the precise reasons for these errors remain uncertain.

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
| `static-diff-preservation-gate` (`primary[0]`) | `26/30` | `19/30` | **`4`** (all on HY4.1) | `11` -> **`3` spoiled** | `6` (**`5` Call-2**) | `$0.1161` |
| `chianti-head-differential-gate` (`primary[1]`) | `22/30` | **`21/30`** | **`0`** | `8` -> **`0` spoiled** | `7` (**`3` Call-2**) | **`$0.1120`** |

### How verifier cutoffs affect the comparison

On HY4.1 Flash, the static gate spoiled three passing drafts. Four modules ended with legacy regressions, including `csv-schema-coercer`, which already failed feature checks before repair. The differential gate spoiled no passing drafts and had no legacy failures among its nine non-cutoff submissions. It improved on the static gate from 5/10 to 7/10 at 0.84 times the cost per pass. The unit gate scored 8/10 but left a legacy regression in `config-env-interpolator`.

On DeepSeek V4.1, the unit, static and differential gates had six, four and one verifier cutoffs respectively. The two losses against the static gate came at different stages. The CSV build hit the limit in Call 1. The semver verifier hit it in Call 2 after a passing draft.

The registered rule scores every length cutoff as `C`. The following hypothetical scores accept the original draft only when Call 2 hits the limit. They use the recorded draft grades and leave all other outcomes unchanged.

| Differential gate | Recorded passes | Draft at verifier cutoff | Passes with fallback |
| --- | ---: | --- | ---: |
| HY4.1 Flash | 7/10 | Semver passed | 8/10 |
| DeepSeek V4.1 | 6/10 | Semver passed | 7/10 |
| Mistral 5 Nano | 8/10 | Frontmatter failed 54 legacy and 40 feature checks | 8/10 |

Across all arms, 24 of 25 completed DeepSeek drafts and 27 of 28 completed Mistral drafts passed. Both exceptions involved `markdown-frontmatter-extractor` followed by a verifier cutoff, in the DeepSeek unit arm and the Mistral differential arm. These drafts explain why counting stored legacy failures on cutoff rows would overstate regressions among completed submissions. An unconditional fallback would accept broken code. A future trial could require independent validation before accepting a draft after a cutoff.

### Limitations & Offline Verification

- **Scope limits:** Evaluates 10 self-contained pure-function JavaScript modules (`repeats: 1`) where full `v1_HEAD` (~85–120 lines) is also visible in Call 1; side-effectful DB/network code and intentionally breaking API migrations require adapter stubs or scope exclusions.
- **Offline reproduction (makes zero network requests):**
  ```bash
  node research/interventions/head-differential-witness/check.mjs
  node research/interventions/head-differential-witness/analyze.mjs
  node research/trials/registry.mjs
  ```
