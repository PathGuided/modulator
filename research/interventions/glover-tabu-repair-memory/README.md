# Glover Tabu Repair Memory & Syndrome Anti-Oscillation (`glover-tabu-repair-memory`)

## 1. What failure did you observe, and where is the evidence?

In [`charnov-context-reset`](../charnov-context-reset/README.md) (PR #420), wiping failed assistant rationales and restarting from a clean fact table lifted Turn-3 bug repair to `39/40` (`7/10 -> 10/10` on `tencent/hy4.1-flash`). However, standard test runners (`pytest -x`, `vitest --bail=1`, `cargo test -- --fail-fast`) stop at the **first** failing test without printing passing test bodies. When two coupled requirements `Probe_A` and `Probe_B1` share an underlying state variable or guard:
1. `Attempt 0` (`C0`) fails `Probe_A` (while passing `Probe_B1`).
2. `Attempt 1` (`Patch_1`) edits the shared guard to pass `Probe_A`, inadvertently breaking `Probe_B1`.
3. A memoryless reset shows only the current patch and the new failure. In the controlled Turn 2 trial, HY4.1 Flash passed 5/10 tasks with this reset and 9/10 with full history. The memoryless arm recorded no pure reversals in this trial.

## 2. Which concept might explain the failure?

In combinatorial metaheuristics (**Fred Glover, 1986**, *Computers & Operations Research* 13(5):533–549, *Future Paths for Integer Programming and Links to Artificial Intelligence*; **Fred Glover, 1989**, *ORSA Journal on Computing* 1(3):190–206, *Tabu Search — Part I*), memoryless local search becomes trapped in **2-cycles** ($s_0 \to s_1 \to s_0$) whenever escaping one constraint violation moves into a neighbor whose steepest local repair points directly back to $s_0$. Tabu Search breaks cycling via two coupled rules:
1. **Short-Term Tabu Move Attribute Memory:** Record compact attributes of recently visited states and forbid moves that re-introduce a previously repaired constraint violation (`Probe_A: PASS -> FAIL` is *Tabu*).
2. **Pareto Aspiration Criterion:** Require the next move to strictly dominate prior visited syndrome vectors by satisfying all previously triggered probes simultaneously.

- **Analogy vs. empirical evidence:** Tabu Search is an optimization metaheuristic rather than a model of transformer weights. The concrete runtime hypothesis is that a **$0-LLM deterministic host syndrome ledger**—re-evaluating every previously failed probe alongside the new fail-fast probe (`Attempt 0: [Probe_A: FAIL | Probe_B1: PASS]` -> `Attempt 1: [Probe_A: PASS | Probe_B1: FAIL]`) plus a compact line-diff fingerprint—captures the anti-oscillation benefit of full history while keeping Charnov's zero-assistant-prose efficiency.

## 3. What exactly changes for the agent, at what moment, and what stays fixed?

Across **10 disjoint coupled-constraint systems modules** ([`tasks-a.mjs`](./tasks-a.mjs), [`tasks-b.mjs`](./tasks-b.mjs), verified across `1,060` oracle proofs and `10` verified `Probe_A <-> Probe_B1` coupling decoys in [`check.mjs`](./check.mjs)), model routes (`tencent/fp8`, `pareto-inference/fp8`, `mistral/contributor`), sampling (`temperature: 0.2`, `max_tokens: 24000`), reasoning settings (`none` on HY4.1 Flash, `low` on DeepSeek V4.1, `minimal` on Mistral 5 Nano), and single-realm IIFE-isolated `node:vm` 106-vector grading (`400ms` timeout) stay fixed across three arms:
- `full-history-failfast`: Multi-turn conversation retaining Turn 1's user prompt, full Turn-1 assistant rationale + `Patch_1`, and Turn 2's fail-fast `Probe_B1` failure.
- `memoryless-charnov-failfast` (`primary[0]`): Fresh single-turn Turn-2 prompt containing only the module overview, `Current Module = Patch_1`, and the latest fail-fast failure (`0` prior assistant prose, `0` memory of `Probe_A`).
- `glover-tabu-syndrome-reset` (`primary[1]`): Fresh single-turn Turn-2 prompt (`0` prior assistant prose) augmented with the `$0-LLM` host **Glover Tabu Syndrome Ledger** (watched probe inputs, `Attempt 0 -> Attempt 1` pass/fail syndrome matrix, compact diff after trimming common prefix and suffix lines, and Tabu anti-oscillation rule).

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
- **Finding.** With inline specifications, 84/90 jobs passed all 106 vectors on Turn 1. Four hit the Turn 1 length limit. Only two reached Turn 2, both on Mistral 5 Nano after failing the wash-sale task’s `Probe_B2`. The memoryless repair passed and the ledger repair hit the length limit. This leaves little evidence for comparing the reset strategies.
- **Task limitation.** In [tasks-b.mjs](./tasks-b.mjs), the replacement in `T7_SPEC_CLEAN` misses the bold markup in `T7_SPEC`. The prompt excludes the shares sold. The oracle skips the whole source segment. On `Probe_B2`, selling six of ten shares leaves four available under the prompt, worth 2,400 cents of disallowed loss, while the oracle returns zero. The archived prompt and grader are preserved to reproduce the original scoring.

### Trial 2: `trials/code-only-turn2-oscillation` (Controlled Post-Trap Turn-2 Repair in Code + Fail-Fast Tests)

- **Pre-registered `planHash`:** `9051df5b8c0f4674b7681c838602f3f00cf6ba468c1265e6be9621d976deb657` (`$0.0599` spend across `90` Turn-2 jobs; `follows: coupled-constraint-anti-oscillation`).
- Evaluates Turn 2 directly across all `90` cells from the verified coupled-trap entry state (`Attempt 0 = C0 [FAIL Probe_A]` -> `Attempt 1 = oscillatingPatch1 [PASS Probe_A, FAIL Probe_B1]`) when debugging from a 1-sentence API signature header + 2 smoke examples (`Smoke_1`, `Smoke_2`) without an inline specification cheat-sheet.

| Model (`provider pin`) | `full-history-failfast` | `memoryless-charnov-failfast` (`primary[0]`) | `glover-tabu-syndrome-reset` (`primary[1]`) | vs `primary[0]` (`F->P` / losses) | Cost / Pass vs `primary[0]` (vs `full-history`) | Verdict |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: |
| `tencent/hy4.1-flash` (`tencent/fp8`, `effort: none`) | **`9/10`** (`$0.0022`, `1` 2-cycle) | `5/10` (`$0.0018`) | **`7/10`** (`$0.0021`, `1` 2-cycle) | **`+3` valid / `1` loss (`+2` net)** | **`0.83x`** (`1.19x`) | **`advance`** (`promising`) |
| `deepseek/deepseek-v4.1-flash-1214` (`pareto-inference/fp8`) | `8/10` (`$0.0147`, `1 C`) | `8/10` (`$0.0102`, `0 C`) | **`8/10`** (`$0.0087`, `0 C`) | `0` / `0` | **`0.86x` (`-14.3%`)** (**`0.60x` / `-40.4%`**) | **`hold`** (`inconclusive`) |
| `mistralai/mistral-5-nano` (`mistral/contributor`) | `8/10` (`$0.0066`, `1 C`) | `8/10` (`$0.0074`, `0 C`) | **`8/10`** (`$0.0061`, `0 C`) | `0` / `0` | **`0.82x` (`-17.8%`)** (**`0.92x` / `-7.6%`**) | **`hold`** (`inconclusive`) |
| **Pooled (`30` Turn-2 jobs/arm)** | **`25/30` (`83.3%`, `$0.0235`, `2 C`)** | **`21/30` (`70.0%`, `$0.0194`, `0 C`)** | **`23/30` (`76.7%`, `$0.0169`, `0 C`)** | **`+3` valid / `1` loss** | **`0.80x` (`0.78x` vs `full`)** | — |

### Trial 2 Token, Cutoff & Anti-Oscillation Decomposition (Pooled, `30` Turn-2 Jobs / Arm)

| Turn-2 Arm | 106-Vector Passes | Passed Both `[Probe_A, Probe_B1]` | Mean Turn-2 Input Tokens | Turn-2 `24k` Cutoffs | Total Spend (Mean Latency / Model Block) |
| :--- | :---: | :---: | :---: | :---: | :---: |
| `full-history-failfast` | 25/30 | 27/28 completed | 2,904 | 2 | $0.0235 (193.9 s) |
| `memoryless-charnov-failfast` | 21/30 | 26/30 | 1,643 (−43.4%) | 0 | $0.0194 (197.0 s) |
| `glover-tabu-syndrome-reset` | 23/30 | 27/30 | 2,225 (−23.4%) | 0 | $0.0169 (155.8 s) |

### Interpretation

HY4.1 Flash gained three passes over the memoryless arm on Git ignore rules, weighted fair queuing and wash sales, and lost one on the circuit breaker. The registered ten-task result meets the `advance` rule. Trial 2 omitted the inline specification but shared the wash-sale oracle. Excluding that task as a sensitivity check gives 6/9 with the ledger and 5/9 without it. Two gains and one loss fall short of the required net gain of two. Replicate with an aligned task and oracle before adopting the reset.

A pure reversal means fixing `Probe_B1` while breaking `Probe_A` again. Full history had one in 28 completed repairs (`hierarchical-quota-transfer`), memoryless had none in 30, and the ledger had one in 30 (`dag-hammock-critical-slack`). Both reversals were on HY4.1 Flash. Each arm broke `Probe_A` once, including one memoryless repair that also failed `Probe_B1`. These results do not establish that the ledger prevents cycling or when to reset a longer conversation.

The ledger added 582 input tokens on average over the memoryless reset. DeepSeek and Mistral each passed 8/10 in every arm. Both used fewer reasoning tokens, cost less and finished sooner in aggregate with the ledger. Only full history hit the length limit, once per reasoning model on the wash-sale task. The observations do not identify why token use changed.

### Limitations & Offline Verification

- **Scope limits:** Single-file JavaScript systems modules (`10` tasks, `106` behavioral vectors per task, `repeats: 1`); Trial 2 uses a controlled Turn-2 post-trap entry state matching PR #420.
- **Offline reproduction (makes zero network requests):**
  ```bash
  node research/interventions/glover-tabu-repair-memory/check.mjs
  node research/interventions/glover-tabu-repair-memory/analyze.mjs
  node research/trials/registry.mjs
  ```
