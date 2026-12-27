# Compiler Error-Cascade Dominator Collapse (`compiler-error-dominator-collapse`)

## Mandatory Transfer Gate Alignment

1. **Exact Modulator Integration Point:** `src/transforms/compact-output.mjs` (`compactOutput` / `COMPACT_OUTPUT_TRANSFORM`), invoked on shell/compiler `tool_result` payloads (`isCompilerCommand` in `src/detectors/helpers.mjs` and `src/detectors/stack-typescript.mjs`).
2. **100% Repo-Agnostic Observable Trigger:** Activates strictly when `payload.text` exceeds `max_lines` and contains `>= 4` standard structured compiler diagnostic lines (`file:line:col - error CODE: message` or `file(line,col): error CODE: message`, emitted identically by `tsc`, `eslint`, `pyright`, `rustc`, and ES-module contract checkers)—using `$0` LLM tokens, `0` filesystem reads, and `0` directory-name heuristics.
3. **Multi-File / Multi-Turn Realism:** Evaluated inside an autonomous multi-turn tool-calling loop (`read_file`, `grep_files`, `edit_file`, `run_checks`, `finish`, up to `5` turns with multi-action batching) over **11-file, 3-tier JavaScript ESM repository workspaces** (`110` files across `10` workspaces, `90` multi-turn episodes).
4. **3-Mutant Grader Audit (`check.mjs`):** Every workspace's multi-file behavioral grader is verified offline to pass `100%` on a clean multi-file upstream patch and fail (`0%`) on **3 distinct realistic buggy/partial multi-file mutant patches** (`30/30` mutants caught: Tier-2 symptom-bypass band-aid, partial 1-of-2 upstream root fix, and subtle boundary-invariant regression).

---

## 1. Observed Failure & Evidence

In Modulator's shipped `src/transforms/compact-output.mjs` (lines 106–109), diagnostic lines exceeding `max_lines` are retained by alternating inward from the outer ends of `diagnostics` (`lo = 0, hi = diagnostics.length - 1; lo <= hi; lo++, hi--`). Because `tsc` and project-wide static/module checkers emit diagnostics **alphabetically by file path**, an upstream contract/definition defect in middle-alphabet modules (`src/m-*`, `src/n-*`) imported through a service tier (`src/k-*`) by `8` downstream consumer modules (`src/a-*..src/d-*` and `src/u-*..src/z-*`) generates `60+` secondary downstream errors at the alphabetical head and tail. `compactOutput` preserves `11` alphabetical head diagnostics (`src/a-*..src/c-*`) and `11` alphabetical tail diagnostics (`src/x-*..src/z-*`), **completely excising the middle upstream root diagnostics**.

- **Disjoint Multi-Turn Calibration Evidence:** Across 2 disjoint 11-file 3-tier repositories (`cal-ay1-billing-3tier-cascade`, `cal-ay1-auth-3tier-cascade`), `raw-middle-cut-output` passed only `2/6 (33.3%)` (`0` cutoffs), as models spent `3–4` turns walking `src/a-* -> src/k-* -> src/m-*` before running out of turn budget.
- **Prospective Trial Evidence ([`trials/multifile-cascade-root-ranking-transform/`](trials/multifile-cascade-root-ranking-transform/)):** Across `30` paired 11-file repository episodes per arm (`67` diagnostics across `11` files per broken workspace), shipped `raw-middle-cut-output` passed **`13/30 (43.3%)`** (`13` unlocated-root timeouts where models never reached both upstream root files within `5` turns), and `first-k-head-truncation` passed **`11/30 (36.7%)`** (`14` unlocated-root timeouts).

## 2. Explaining Concept & Source

- **Source:** Thomas Lengauer & Robert Endre Tarjan (1979), *"A fast algorithm for finding dominators in a flowgraph"*, *ACM Transactions on Programming Languages and Systems (TOPLAS)*, 1(1), 121–141, combined with compiler error-cascade suppression.
- **Analogy vs. Evidence:** Lengauer-Tarjan is a control-flow graph theory for computing immediate dominators; compiler diagnostic stream compaction is a runtime context-engineering problem, so empirical multi-turn evaluation is required. Mechanistically, whenever diagnostic line $d$ in file $v$ cites an unresolved export/type/contract from module specifier $u$, fault propagation flows along directed dependency edge $u \to v$. Ranking undominated upstream root diagnostics (`inDegree === 0` in the diagnostic fault graph, non-cascade definition/syntax error codes first, ordered by transitive downstream reach) ahead of dominated consumer files—and collapsing `>= 3`-file secondary `(errorCode, symbol)` cascades into `1` representative diagnostic + `1` summary line (`[+16 downstream errors for 'calcBillableWeightKg' (E_MISSING_EXPORT) across 8 importer files collapsed; fix upstream root first]`)—surfaces every upstream root error at Line 1 within the exact same `24`-line budget.

## 3. Exact Intervention & Fixed Controls

All three arms run in the identical multi-turn tool loop (`<= 5` turns, up to `4` batched tool actions per turn) and change **only** the `$0-LLM` deterministic host transform applied to `run_checks` stdout (`max_lines: 24`):

1. **`raw-middle-cut-output` (`primary[0]`):** Shipped `compactOutput(payload, { max_lines: 24 })` imported directly from `src/transforms/compact-output.mjs`.
2. **`first-k-head-truncation` (active control):** Retains the first `23` diagnostic lines plus an omitted-count footer (`24` lines).
3. **`dominator-cascade-collapse` (`primary[1]`):** Runs `$0-LLM` `dominatorCascadeCollapse(payload, { max_lines: 24 })` ([`dominator-transform.mjs`](dominator-transform.mjs)): parses `file:line:col` diagnostic headers and cited relative module specifiers, ranks diagnostics by `(inDegree ASC, isCascadeImportError ASC, transitiveDownstreamReach DESC)`, and collapses `>= 3`-file `(errorCode, symbol)` secondary cascades.

**Fixed Controls:** Identical `10` 11-file 3-tier ESM workspaces ([`tasks-part1.mjs`](tasks-part1.mjs), [`tasks-part2.mjs`](tasks-part2.mjs)), identical `3` pinned OpenRouter endpoints (`deepseek/deepseek-v4.1-flash-1214`, `mistralai/mistral-5-nano`, `tencent/hy4.1-flash`, all at `effort: low`, `temperature: 0.2`, `max_tokens: 16384`, `allow_fallbacks: false`), pre-registered `planHash = 2e47773d260aea7d447f7572ab8afa4f3fcc0ab886d6363db291f96990394b95`, and blind multi-file `node:vm` behavioral verification (`0` static errors + `6` cross-tier behavioral assertions per workspace, `1,500ms` timeout).

## 4. Predictions & Nearby Reversal Regime

- **Prediction (Confirmed):** `dominator-cascade-collapse` sharply lifts multi-file repair pass rates (`13/30 -> 28/30`, `0` losses) while lowering total prompt context tokens (`-40.6%`) and total USD spend (`-13.4%`) by eliminating `3`-hop downstream consumer file reads.
- **Nearby Reversal / Harm Regime:** **Independent multi-leaf test-runner assertion failures** where `>= 3` unrelated leaf unit-test files fail with the same generic assertion code (`ERR_ASSERTION`) and a shared generic matcher token (`expect` / `assertEqual`) with **no shared upstream import fault edge**. Collapsing solely by `(errorCode, symbol)` on non-compiler test outputs could hide distinct leaf test failures unless collapsing is gated on compiler diagnostic streams or shared upstream module citations (as implemented in `dominator-transform.mjs`).

---

## Trial Results (`trials/multifile-cascade-root-ranking-transform/`)

- **Pre-registered `planHash`:** `2e47773d260aea7d447f7572ab8afa4f3fcc0ab886d6363db291f96990394b95`
- **Total Trial Spend:** **`$0.030780`** across `90` multi-turn episodes (`443` pinned API calls, budget `$0.300000`, `0` length cutoffs)

### Paired Per-Model Pass Rates, Turns, Context Tokens & Costs

| Model (Pinned Route, `effort: low`) | `raw-middle-cut-output` (`primary[0]`) | `first-k-head-truncation` (Active Control) | `dominator-cascade-collapse` (`primary[1]`) | Paired Gains / Losses vs `primary[0]` (vs Head) | Cost / Pass Ratio vs `primary[0]` | Input Tokens (`primary[0]` $\to$ `primary[1]`) | Verdict |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| `deepseek/deepseek-v4.1-flash-1214` (`pareto-inference/fp8`) | `2/10` (`$0.00285`, `5.00` turns) | `2/10` (`$0.00290`, `5.00` turns) | **`9/10`** (`$0.00341`, `5.00` turns) | **`+7 / -0`** (`+7 / -0`) | **`0.27x`** (`-73.4%`) | `98,300` $\to$ **`65,621`** (`-33.2%`) | **`ADVANCE`** |
| `mistralai/mistral-5-nano` (`mistral/contributor`) | `8/10` (`$0.00510`, `5.00` turns) | `8/10` (`$0.00455`, `5.00` turns) | **`9/10`** (`$0.00289`, **`4.40`** turns) | **`+1 / -0`** (`+1 / -0`) | **`0.50x`** (`-49.7%`) | `110,592` $\to$ **`53,625`** (`-51.5%`) | **`HOLD`** |
| `tencent/hy4.1-flash` (`tencent/fp8`) | `3/10` (`$0.00324`, `5.00` turns) | `1/10` (`$0.00245`, `5.00` turns) | **`10/10`** (`$0.00339`, `4.90` turns) | **`+7 / -0`** (`+6` `F->P`, `+9 / -0` vs Head) | **`0.31x`** (`-68.5%`) | `134,176` $\to$ **`84,600`** (`-36.9%`) | **`ADVANCE`** |
| **Cohort Total (`30` paired episodes/arm)** | **`13/30` (`43.3%`, `$0.01118`)** | **`11/30` (`36.7%`, `$0.00991`)** | **`28/30` (`93.3%`, `$0.00969`)** | **`+15 / -0` (`0` losses)** | **`-13.4%` lower total spend** | `343,068` $\to$ **`203,846`** (`-40.6%`) | **`2 ADVANCE, 1 HOLD`** |

### Mechanistic Failure Decomposition (`30` Episodes per Arm)

| Outcome / Failure Mechanism | `raw-middle-cut-output` (`compact-output.mjs`) | `first-k-head-truncation` | `dominator-cascade-collapse` |
| :--- | :---: | :---: | :---: |
| **Full 11-File Clean Behavioral Pass (`P`)** | `13/30` (`43.3%`) | `11/30` (`36.7%`) | **`28/30` (`93.3%`)** |
| **Unlocated Upstream Root Timeout (`<= 5` turns exhausted chasing downstream hops)** | `13` (`7` DeepSeek, `6` HY4.1) | `14` (`7` DeepSeek, `7` HY4.1) | **`1`** (`1` DeepSeek, `0` HY4.1, `0` Mistral) |
| **Partial Upstream Fix (`1` of `2` root modules repaired)** | `1` | `1` | **`0`** |
| **Runtime Behavioral Invariant Failure** | `2` | `2` | **`1`** |
| **Invalid Tool Protocol (`I`) / Length Cutoff (`C`)** | `1` / `0` | `2` / `0` | **`0` / `0`** |

- **Why `Mistral 5 Nano` (`HOLD`, `8/10 -> 9/10`) Still Cuts Total USD Spend by `-43.4%`:** Under `raw-middle-cut-output`, `Mistral 5 Nano` aggressively batches 3–4 `read_file` hops across `src/a-* -> src/k-* -> src/m-*`, reaching `8/10` passes on Turn 5 at the cost of `110,592` cumulative input tokens (`$0.00510`). Surfacing the undominated upstream root diagnostics on Turn 1 eliminates those exploratory hops, reducing mean turns from `5.00 -> 4.40` (`50 -> 44` API calls), slashing cumulative input tokens by **`-51.5%`** (`110,592 -> 53,625`), and cutting total USD spend by **`-43.4%`** (`$0.00510 -> $0.00289`), though `+1` net gain falls below `minNetGains = 2` on a high `8/10` baseline.

### Limitations

1. **Synthetic 11-File ESM Fixture Depth:** Workspaces model 3-tier `8-consumer -> 1-service -> 2-contract` dependency fans (`67` diagnostics). Real TypeScript monorepos can exhibit transitive type-inference cascades where `tsc` reports structural assignability mismatches at call sites without explicitly quoting the upstream `.ts` specifier on the same line; in `src/transforms/compact-output.mjs`, the fault-graph parser should combine message-cited paths with lightweight workspace `import ... from` edges when available.
2. **Turn Cap (`<= 5` turns):** Given `10+` turns, sequential hop-walking models would eventually locate middle-alphabet root modules on more tasks, converting `raw-middle-cut-output`'s pass deficit into pure token/latency bloat (just as observed on `Mistral 5 Nano`'s `2.06x` input-token inflation).

### Offline Reproduction

```bash
node research/interventions/compiler-error-dominator-collapse/check.mjs
node research/interventions/compiler-error-dominator-collapse/analyze.mjs
node research/trials/registry.mjs
```
