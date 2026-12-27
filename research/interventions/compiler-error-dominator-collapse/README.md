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
- In the [prospective trial](trials/multifile-cascade-root-ranking-transform/), shipped compaction passed 13/30 and head truncation passed 11/30. In 13 and 14 failures respectively, the final contents of both upstream files matched their initial contents.

## 2. Explaining Concept & Source

- **Source:** Thomas Lengauer & Robert Endre Tarjan (1979), *"A fast algorithm for finding dominators in a flowgraph"*, *ACM Transactions on Programming Languages and Systems (TOPLAS)*, 1(1), 121–141, combined with compiler error-cascade suppression.
- The prototype uses a heuristic inspired by dominators. A relative module citation creates an edge from the cited file to the reporting file. The ranker measures shortest distance from files with no incoming edges and counts reachable downstream files. It does not compute immediate dominators.

## 3. Exact Intervention & Fixed Controls

All three arms run in the identical multi-turn tool loop (`<= 5` turns, up to `4` batched tool actions per turn) and change **only** the `$0-LLM` deterministic host transform applied to `run_checks` stdout (`max_lines: 24`):

1. **`raw-middle-cut-output` (`primary[0]`):** Shipped `compactOutput(payload, { max_lines: 24 })` imported directly from `src/transforms/compact-output.mjs`.
2. **`first-k-head-truncation` (active control):** Retains the first `23` diagnostic lines plus an omitted-count footer (`24` lines).
3. **`dominator-cascade-collapse` (`primary[1]`)** uses the [ranker](dominator-transform.mjs) to prioritize syntax errors, then diagnostics outside repeated groups, then shorter root distance, greater reach, fewer diagnostics per file and original order. A repeated group spans at least three files with the same error code and symbol. The transform keeps a representative and adds a summary when space permits.

**Fixed Controls:** Identical `10` 11-file 3-tier ESM workspaces ([`tasks-part1.mjs`](tasks-part1.mjs), [`tasks-part2.mjs`](tasks-part2.mjs)), identical `3` pinned OpenRouter endpoints (`deepseek/deepseek-v4.1-flash-1214`, `mistralai/mistral-5-nano`, `tencent/hy4.1-flash`, all at `effort: low`, `temperature: 0.2`, `max_tokens: 16384`, `allow_fallbacks: false`), pre-registered `planHash = 2e47773d260aea7d447f7572ab8afa4f3fcc0ab886d6363db291f96990394b95`, and blind multi-file `node:vm` behavioral verification (`0` static errors + `6` cross-tier behavioral assertions per workspace, `1,500ms` timeout).

## 4. Predictions & Nearby Reversal Regime

- Ranked output improved passes from 13/30 to 28/30 with zero paired losses, 40.6% fewer input tokens and 13.4% lower spend. The observations record calls and edits without a trace of which files were read.
- **Risk of hiding independent errors.** The ranker requires at least four structured diagnostics in an over-budget stream. Grouping uses code and symbol without requiring a common upstream citation. Independent failures with the same structured format and key can therefore collapse together.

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
| **Check failed with both upstream files unchanged** | 13 (7 DeepSeek, 6 HY) | 14 (7 DeepSeek, 7 HY) | 1 (DeepSeek) |
| **Check failed with only one upstream file changed** | 1 | 1 | 0 |
| **Remaining check or behavioral invariant failure** | 2 | 2 | 1 |
| **Invalid Tool Protocol (`I`) / Length Cutoff (`C`)** | `1` / `0` | `2` / `0` | **`0` / `0`** |

Mistral gained one pass (8/10 to 9/10), below the two required for advancement. Mean turns fell from 5.00 to 4.40, input tokens from 110,592 to 53,625 and spend from $0.00510 to $0.00289.

### Limitations

1. **Synthetic 11-File ESM Fixture Depth:** Workspaces model 3-tier `8-consumer -> 1-service -> 2-contract` dependency fans (`67` diagnostics). Real TypeScript monorepos can exhibit transitive type-inference cascades where `tsc` reports structural assignability mismatches at call sites without explicitly quoting the upstream `.ts` specifier on the same line; in `src/transforms/compact-output.mjs`, the fault-graph parser should combine message-cited paths with lightweight workspace `import ... from` edges when available.
2. **Diagnostic content and location changed together.** In the [shipping fixture](tasks-part1.mjs), only the ranked initial output showed the formula with `Math.ceil(actualKg)`. The source comment gives `max(actualKg, dimKg)`, while the hidden check expects 8 kg for a 7.2 kg parcel. All three models passed with ranked output and failed both controls on this task. The study cannot separate the benefit of seeing the rounding rule from that of finding the right file.
3. **Five-turn limit.** The results do not establish whether the pass gap would persist with a larger search budget.

### Offline Reproduction

```bash
node research/interventions/compiler-error-dominator-collapse/check.mjs
node research/interventions/compiler-error-dominator-collapse/analyze.mjs
node research/trials/registry.mjs
```
