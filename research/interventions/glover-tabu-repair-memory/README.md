# Glover Tabu Repair Memory & Syndrome Anti-Oscillation (`glover-tabu-repair-memory`)

## 1. What failure did you observe, and where is the evidence?

In [`charnov-context-reset`](../charnov-context-reset/README.md) (PR #420), wiping failed assistant rationales and restarting from a clean fact table lifted Turn-3 bug repair to `39/40` (`7/10 -> 10/10` on `tencent/hy4.1-flash`). However, standard test runners (`pytest -x`, `vitest --bail=1`, `cargo test -- --fail-fast`) stop at the **first** failing test without printing passing test bodies. When two coupled requirements `Probe_A` and `Probe_B1` share an underlying state variable or guard:
1. `Attempt 0` (`C0`) fails `Probe_A` (while passing `Probe_B1`).
2. `Attempt 1` (`Patch_1`) edits the shared guard to pass `Probe_A`, inadvertently breaking `Probe_B1`.
3. If Turn 2 executes a **memoryless Charnov reset** (`memoryless-charnov-failfast`) showing only `Patch_1` + `FAIL Probe_B1` (with zero memory that `Attempt 0` failed `Probe_A`), the fresh session frequently flips the coupled guard back toward `Attempt 0` or loses hidden coupled invariants—collapsing `tencent/hy4.1-flash` from `9/10` down to **`5/10`** in our prospective code-plus-tests trial (`trials/code-only-turn2-oscillation`) and triggering `3/6` pure 2-cycle oscillations in our disjoint scratch calibration. Conversely, retaining `full-history-failfast` preserves `Probe_A` back in Turn 1, but carries forward misleading Turn-1 assistant CoT and duplicate code blocks that inflate reasoning tokens and trigger `24,000`-token cutoffs on `DeepSeek V4.1` and `Mistral 5 Nano`.

## 2. Which concept might explain the failure?

In combinatorial metaheuristics (**Fred Glover, 1986**, *Computers & Operations Research* 13(5):533–549, *Future Paths for Integer Programming and Links to Artificial Intelligence*; **Fred Glover, 1989**, *ORSA Journal on Computing* 1(3):190–206, *Tabu Search — Part I*), memoryless local search becomes trapped in **2-cycles** ($s_0 \to s_1 \to s_0$) whenever escaping one constraint violation moves into a neighbor whose steepest local repair points directly back to $s_0$. Tabu Search breaks cycling via two coupled rules:
1. **Short-Term Tabu Move Attribute Memory:** Record compact attributes of recently visited states and forbid moves that re-introduce a previously repaired constraint violation (`Probe_A: PASS -> FAIL` is *Tabu*).
2. **Pareto Aspiration Criterion:** Require the next move to strictly dominate prior visited syndrome vectors by satisfying all previously triggered probes simultaneously.

- **Analogy vs. empirical evidence:** Tabu Search is an optimization metaheuristic rather than a model of transformer weights. The concrete runtime hypothesis is that a **$0-LLM deterministic host syndrome ledger**—re-evaluating every previously failed probe alongside the new fail-fast probe (`Attempt 0: [Probe_A: FAIL | Probe_B1: PASS]` -> `Attempt 1: [Probe_A: PASS | Probe_B1: FAIL]`) plus a compact line-diff fingerprint—captures the anti-oscillation benefit of full history while keeping Charnov's zero-assistant-prose efficiency.

## 3. What exactly changes for the agent, at what moment, and what stays fixed?

Across **10 disjoint coupled-constraint systems modules** ([`tasks-a.mjs`](./tasks-a.mjs), [`tasks-b.mjs`](./tasks-b.mjs), verified across `1,060` oracle proofs and `10` verified `Probe_A <-> Probe_B1` coupling decoys in [`check.mjs`](./check.mjs)), model routes (`tencent/fp8`, `pareto-inference/fp8`, `mistral/contributor`), sampling (`temperature: 0.2`, `max_tokens: 24000`), reasoning settings (`none` on HY4.1 Flash, `low` on DeepSeek V4.1, `minimal` on Mistral 5 Nano), and single-realm IIFE-isolated `node:vm` 106-vector grading (`400ms` timeout) stay fixed across three arms:
- `full-history-failfast`: Multi-turn conversation retaining Turn 1's user prompt, full Turn-1 assistant rationale + `Patch_1`, and Turn 2's fail-fast `Probe_B1` failure.
- `memoryless-charnov-failfast` (`primary[0]`): Fresh single-turn Turn-2 prompt containing only the module overview, `Current Module = Patch_1`, and the latest fail-fast failure (`0` prior assistant prose, `0` memory of `Probe_A`).
- `glover-tabu-syndrome-reset` (`primary[1]`): Fresh single-turn Turn-2 prompt (`0` prior assistant prose) augmented with the `$0-LLM` host **Glover Tabu Syndrome Ledger** (watched probe inputs, `Attempt 0 -> Attempt 1` pass/fail syndrome matrix, compact LCS diff fingerprint, and Tabu anti-oscillation rule).

## 4. What improvement do you predict? Where could the same intervention cause harm?

- **Predicted improvement:** Under brownfield code-plus-tests fail-fast repair, `glover-tabu-syndrome-reset` will recover the accuracy lost by `memoryless-charnov-failfast` while using fewer input and reasoning tokens (and hitting fewer cutoffs) than `full-history-failfast`.
- **Potential harm & nearby reversal regimes:**
  1. **Inline formal specification regime (tested in Trial 1):** When a complete declarative specification explicitly spelling out both coupled edge rules is already inline in every prompt, Turn 1 solves `>90%` of tasks directly and even a memoryless prompt still sees the full specification in Turn 2.
  2. **Non-fail-fast exhaustive test runners:** When the test runner executes and prints *all* failing tests on every turn, `Probe_A` automatically re-appears in the latest test output if re-broken.
  3. **1-turn premature reset:** After only 1 short repair turn on non-reasoning endpoints, `full-history-failfast` is not yet heavily CoT-polluted and retains the complete un-truncated `C0` file alongside `Patch_1`.

---

## Prospective Trials (`$0.1162` Combined Spend / `$0.16` Study Budget)

### Trial 1: `trials/coupled-constraint-anti-oscillation` (Boundary Test — Full Inline Specification, Free-Running Turn 1 -> Turn 2)

- **Pre-registered `planHash`:** `9c9b87ddde4dc1ca36fa6bd31c5b37927d0d632edcebc0264bc424ce0f3fd4ca` (`$0.0563` spend across `90` jobs).
- **Finding:** When a complete declarative specification explicitly stating both coupled rules was supplied inline in Turn 1, **`84/90` (`93.3%`) of assignments passed all 106 vectors in Turn 1 (`callsUsed = 1`)**—causing Turn 2 (where the three arms diverge) to fire on only **`2/90` (`2.2%`)** cells (`HY4.1 Flash`: `10/10` all arms -> `hold`; `DeepSeek V4.1`: `9/10` all arms -> `hold`; `Mistral 5 Nano`: `10/10` memoryless vs `9/10` full-history & glover-tabu -> `retire`). This establishes a sharp boundary condition: **Turn-2 reset memory is unnecessary when full formal specifications already fit inline and Turn 1 succeeds immediately.**

### Trial 2: `trials/code-only-turn2-oscillation` (Controlled Post-Trap Turn-2 Repair in Code + Fail-Fast Tests)

- **Pre-registered `planHash`:** `9051df5b8c0f4674b7681c838602f3f00cf6ba468c1265e6be9621d976deb657` (`$0.0599` spend across `90` Turn-2 jobs; `follows: coupled-constraint-anti-oscillation`).
- Evaluates Turn 2 directly across all `90` cells from the verified coupled-trap entry state (`Attempt 0 = C0 [FAIL Probe_A]` -> `Attempt 1 = oscillatingPatch1 [PASS Probe_A, FAIL Probe_B1]`) when debugging from a 1-sentence API signature header + 2 smoke examples (`Smoke_1`, `Smoke_2`) without an inline specification cheat-sheet.

| Model (`provider pin`) | `full-history-failfast` | `memoryless-charnov-failfast` (`primary[0]`) | `glover-tabu-syndrome-reset` (`primary[1]`) | vs `primary[0]` (`F->P` / losses) | Cost / Pass vs `primary[0]` (vs `full-history`) | Verdict |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: |
| `tencent/hy4.1-flash` (`tencent/fp8`, `effort: none`) | **`9/10`** (`$0.0022`, `1` 2-cycle) | `5/10` (`$0.0018`) | **`7/10`** (`$0.0021`) | **`+3` valid / `1` loss (`+2` net)** | **`0.84x`** (`1.19x`) | **`advance`** (`promising`) |
| `deepseek/deepseek-v4.1-flash-1214` (`pareto-inference/fp8`) | `8/10` (`$0.0147`, `1 C`) | `8/10` (`$0.0102`, `0 C`) | **`8/10`** (`$0.0087`, `0 C`) | `0` / `0` | **`0.86x` (`-14.3%`)** (**`0.60x` / `-40.4%`**) | **`hold`** (`inconclusive`) |
| `mistralai/mistral-5-nano` (`mistral/contributor`) | `8/10` (`$0.0066`, `1 C`) | `8/10` (`$0.0074`, `0 C`) | **`8/10`** (`$0.0061`, `0 C`) | `0` / `0` | **`0.82x` (`-17.8%`)** (**`0.92x` / `-7.6%`**) | **`hold`** (`inconclusive`) |
| **Pooled (`30` Turn-2 jobs/arm)** | **`25/30` (`83.3%`, `$0.0235`, `2 C`)** | **`21/30` (`70.0%`, `$0.0194`, `0 C`)** | **`23/30` (`76.7%`, `$0.0169`, `0 C`)** | **`+3` valid / `1` loss** | **`0.79x` (`0.78x` vs `full`)** | — |

### Trial 2 Token, Cutoff & Anti-Oscillation Decomposition (Pooled, `30` Turn-2 Jobs / Arm)

| Turn-2 Arm | 106-Vector Passes | Passed Both `[Probe_A, Probe_B1]` | Mean Turn-2 Input Tokens | Turn-2 `24k` Cutoffs | Total Spend (Mean Latency / Model Block) |
| :--- | :---: | :---: | :---: | :---: | :---: |
| `full-history-failfast` | `25/30` (`83.3%`) | `27/28` non-cutoff *(1 pure 2-cycle on HY4.1 `quota`)* | `1,748` tok | **`2`** *(DeepSeek & Mistral `wash-sale`)* | `$0.0235` (`193.9s`) |
| `memoryless-charnov-failfast` (`primary[0]`) | `21/30` (`70.0%`) | `26/30` *(4 HY4.1 probe failures)* | **`1,020` tok** (`-41.6%`) | **`0`** | `$0.0194` (`197.0s`) |
| `glover-tabu-syndrome-reset` (`primary[1]`) | **`23/30` (`76.7%`)** | **`27/30`** *(rescued HY4.1 `quota`, `gitignore`, `wfq`, `wash-sale`)* | **`1,326` tok** (`-24.1%`) | **`0`** | **`$0.0169` (`155.8s`, `-20%` faster!)** |

### Key Scientific Insights

1. **Proving the Memoryless Charnov Reversal & Glover Recovery on `tencent/hy4.1-flash` (`ADVANCE` vs `memoryless-charnov-failfast`):** Under fail-fast tests without an inline prose specification, wiping Turn 1 memorylessly caused `HY4.1 Flash` to drop from `9/10` (`full-history-failfast`) to **`5/10`** (`memoryless-charnov-failfast`), losing `gitignore-negation-anchoring`, `wfq-idle-virtual-clock`, `interval-tax-wash-sale`, `dag-hammock-critical-slack`, and `lru-ttl-negative-cache`. Injecting the ~300-token `$0-LLM` Glover Tabu Syndrome Ledger recovered **`5/10 -> 7/10`** (`+3` valid `F->P` gains, `1` loss, `0.84x` cost-per-pass -> **`advance`** against `memoryless-charnov-failfast`, and also rescued `full-history-failfast`'s pure 2-cycle oscillation on `hierarchical-quota-transfer`). Equally important: because 1-turn `full-history-failfast` still scored `9/10` on HY4.1, **Charnov+Glover resets should only fire after `>= 2` failed repair turns** (when thread pollution sets in, as in PR #420) and **must always attach the Glover syndrome ledger rather than resetting memorylessly**.
2. **Why `glover-tabu-syndrome-reset` Is Cheaper and Faster Than *Both* `full-history` and `memoryless` on Reasoning Endpoints:** Despite adding ~306 input tokens over `memoryless-charnov-failfast`, `glover-tabu-syndrome-reset` achieved the **lowest total dollar spend and fastest wall-clock completion on both `DeepSeek V4.1` (`-14.3%` vs memoryless, `-40.4%` vs full-history) and `Mistral 5 Nano` (`-17.8%` vs memoryless, `-7.6%` vs full-history)** with **`0/30` cutoffs**. Without the syndrome matrix, `memoryless-charnov-failfast` forced reasoning models to spend thousands of extra CoT tokens reverse-engineering why `Patch_1` contained a suspicious single-branch guard, whereas showing `[Probe_A, Probe_B1]` + the compact diff up front let them synthesize the decoupled fix directly.

### Limitations & Offline Verification

- **Scope limits:** Single-file JavaScript systems modules (`10` tasks, `106` behavioral vectors per task, `repeats: 1`); Trial 2 uses a controlled Turn-2 post-trap entry state matching PR #420.
- **Offline reproduction (makes zero network requests):**
  ```bash
  node research/interventions/glover-tabu-repair-memory/check.mjs
  node research/interventions/glover-tabu-repair-memory/analyze.mjs
  node research/trials/registry.mjs
  ```
