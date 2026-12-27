# Zero-Hit Search IDF Sub-Token Symbol Fallback (`zero-hit-search-symbol-fallback`)

## Mandatory Transfer Gate Alignment

1. **Exact Modulator Integration Point:** `src/detectors/universal-build.mjs` (`LOOKUP_TOOLS` / `single_lookup_streak` / `path_not_found`, lines 149–168 & 314–340) and `src/transforms/` (`tool_result` enrichment on `0`-match `grep` / `rg` lookups).
2. **100% Repo-Agnostic Observable Trigger:** Activates **strictly** when a `grep` / `rg` / `grep_files` lookup command executes cleanly and returns `0` matching lines—incurring **`0` bytes and `0` ms overhead on every non-empty search**, using `$0` LLM tokens, and requiring `0` directory-name heuristics.
3. **Multi-File / Multi-Turn Realism:** Evaluated inside an autonomous multi-turn tool-calling loop (`grep_files`, `read_file`, `edit_file`, `run_tests`, `finish`, up to `5` turns with multi-action batching) over **15-file layered JavaScript ESM repository workspaces** (`150` files across `10` workspaces, `90` multi-turn episodes).
4. **3-Mutant Grader Audit (`check.mjs`):** Every workspace's multi-file behavioral grader is verified offline to pass `100%` on a clean 2-module repair patch and fail (`0%`) on **3 distinct realistic partial/boundary multi-file mutant patches** (`30/30` mutants caught: `src/services/*`-only partial fix, `src/domain/*`-only partial fix, and subtle boundary/sort invariant defect).

---

## 1. Observed Failure & Evidence

In `src/detectors/universal-build.mjs` (lines 149–168), Modulator intercepts `path_not_found` errors on `read_file` and supplies `nearby` directory entries, **but provides zero structural recovery when `grep` / `rg` returns `0` matches**. When a black-box customer or QA bug report uses `snake_case` slugs or domain inflections (`throttle_deficit_retry_after_header`, `perishable_lot_expiry_allocation`, `sla_paused_minutes_escalation_badge`) that differ morphologically or by case convention from internal `camelCase` identifiers (`computeThrottleRetrySeconds`, `allocatePerishableLots`, `computeNetSupportSlaMins`) inside generic architectural layer files (`src/services/alpha.mjs..epsilon.mjs`, `src/domain/zeta.mjs..iota.mjs`), Turn-1 `grep_files` returns `No matches found`. Agents then burn `2–4` turns guessing regex variations (`single_lookup_streak`), starving edit and verification turns.

- **Disjoint Multi-Turn Calibration Evidence:** Across 2 disjoint 15-file workspaces (`cal-be2-v2-seat-downgrade-carryover`, `cal-be2-v2-webhook-replay-window`), `bare-zero-hit-grep` passed `2/6 (33.3%)` (`0` cutoffs).
- **Prospective Trial Evidence ([`trials/multifile-idf-subtoken-zero-hit-grep-recovery/`](trials/multifile-idf-subtoken-zero-hit-grep-recovery/)):** Across `30` paired 15-file episodes per arm, `bare-zero-hit-grep` passed **`22/30 (73.3%)`** (`28` zero-hit grep calls, `8` episodes exhausting all `5` turns without locating the target modules), and dumping the `15` relative file paths on `0` hits (`zero-hit-file-tree-fallback`) actually **regressed slightly to `21/30 (70.0%)`** (`9` unlocated-target episodes) by tempting agents into blind distractor file reads (`+50%` `read_file` calls on `HY 4.1 Flash`).

## 2. Explaining Concept & Source

- **Source:** Karen Spärck Jones (1972), *"A statistical interpretation of term specificity and its application in retrieval"*, *Journal of Documentation*, 28(1), 11–21 (Inverse Document Frequency `IDF` specificity weighting), paired with identifier morphological decompounding (`camelCase`, `PascalCase`, `snake_case`, `kebab-case` $\to$ `>= 3`-char sub-tokens + `4`-char prefix stems).
- **Analogy vs. Evidence:** Full semantic embedding search requires external vector indices or model calls; pure `$0-LLM` lexical decompounding + Spärck-Jones $\text{IDF}(t) = \ln(1 + N / \text{df}(t))$ over workspace `export` declarations runs in `< 2ms` in-memory. Because architectural verbs (`compute`, `format`, `check`, `src`, `services`) have high document frequency (or stopword filtering) while domain stems (`thro`, `retr`, `peri`, `expi`, `iban`, `pkce`, `vouc`) have high IDF specificity, scoring exported signatures by IDF stem overlap surfaces **both** coupled `src/services/*.mjs` and `src/domain/*.mjs` targets inside the top `<= 8` lines immediately on the first `0`-hit grep.

## 3. Exact Intervention & Fixed Controls

All three arms execute in the identical `<= 5`-turn multi-file tool loop (`<= 4` batched actions/turn) and behave **100% identically whenever `grep_files` returns `>= 1` match**, differing **only** when `grep_files` returns `0` matches ([`idf-symbol-fallback.mjs`](idf-symbol-fallback.mjs)):

1. **`bare-zero-hit-grep` (`primary[0]`):** Standard `"No matches found for pattern '<query>'."`
2. **`zero-hit-file-tree-fallback` (active `$0-LLM` control):** Appends all `15` workspace relative file paths on `0` matches without IDF exported-symbol ranking.
3. **`idf-subtoken-symbol-fallback` (`primary[1]`):** Decompounds `<query>` into `>= 3`-char sub-tokens and `4`-char morphological stems, scores all workspace `export` declarations by Spärck-Jones IDF (`1.25x` exact-subtoken bonus), and appends the top `<= 8` `path:line: export ...` candidates.

**Fixed Controls:** Identical `10` 15-file layered ESM workspaces ([`tasks-part1.mjs`](tasks-part1.mjs), [`tasks-part2.mjs`](tasks-part2.mjs)), identical `3` pinned OpenRouter endpoints (`deepseek/deepseek-v4.1-flash-1214`, `mistralai/mistral-5-nano`, `tencent/hy4.1-flash` at `effort: low`, `temperature: 0.2`, `max_tokens: 16384`, `allow_fallbacks: false`), pre-registered `planHash = 56fccf09073d1bf6957b0c94441d11396f5de6a4d10d11cc1ab5f209d31da718`, and blind multi-file `node:vm` behavioral verification (`public integration scenarios` + `hidden boundary oracle`, `1,500ms` timeout).

## 4. Predictions & Nearby Reversal Regime

- **Prediction (Confirmed):** `idf-subtoken-symbol-fallback` raises 2-module black-box bugfix pass rates to **`28/30 (93.3%)` with `0` losses vs baseline** (`+6 / -0` vs `bare-zero-hit-grep`, `+8 / -1` vs `zero-hit-file-tree-fallback`), **`ADVANCE`ing on both `DeepSeek V4.1 Flash` (`7/10 -> 9/10`) and `Tencent HY 4.1 Flash` (`6/10 -> 9/10`)** and reaching `10/10` on `Mistral 5 Nano` (`HOLD`), while **reducing total USD spend (`-1.8%`), cutting total `grep_files` calls by `-33.0%` (`94 -> 63`), cutting zero-hit grep retries by `-53.6%` (`28 -> 13`), and reducing mean episode latency across all 3 models**.
- **Nearby Reversal / Harm Regime:** **Pure cross-root vocabulary synonymy sharing zero `4`-char morphological stems** (e.g., ticket searches `"ledger_chargeback"` when the codebase exclusively names symbols `processDisputeReversal`, sharing `0` 4-char prefixes), or **runtime metaprogrammed / dynamically registered handlers** (`app.on('event:' + kind, ...)`) that do not appear in static top-level `export` declarations.

---

## Trial Results (`trials/multifile-idf-subtoken-zero-hit-grep-recovery/`)

- **Pre-registered `planHash`:** `56fccf09073d1bf6957b0c94441d11396f5de6a4d10d11cc1ab5f209d31da718`
- **Total Trial Spend:** **`$0.018559`** across `90` multi-turn episodes (`448` pinned API calls, budget `$0.300000`, `0` length cutoffs, `0` invalid tool episodes)

### Paired Per-Model Pass Rates, Grep/Read Efficiency & Costs

| Model (Pinned Route, `effort: low`) | `bare-zero-hit-grep` (`primary[0]`) | `zero-hit-file-tree-fallback` (Active Control) | `idf-subtoken-symbol-fallback` (`primary[1]`) | Gains / Losses vs Base (vs Tree) | Cost / Pass Ratio vs Base | `grep_files` (`0`-Hit Greps): `Base -> Tree -> IDF` | Verdict |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| `deepseek/deepseek-v4.1-flash-1214` (`pareto-inference/fp8`) | `7/10` (`$0.00248`) | `6/10` (`$0.00247`) | **`9/10`** (`$0.00242`) | **`+2 / -0`** (`+3 / -0` vs Tree) | **`0.76x`** (`-24.2%`) | `32 (14)` $\to$ `32 (11)` $\to$ **`19 (5)`** | **`ADVANCE`** |
| `mistralai/mistral-5-nano` (`mistral/contributor`) | `9/10` (`$0.00213`) | `10/10` (`$0.00221`) | **`10/10`** (`$0.00219`) | **`+1 / -0`** (`+0 / -0` vs Tree) | **`0.93x`** (`-7.3%`) | `23 (6)` $\to$ `22 (5)` $\to$ **`13 (3)`** | **`HOLD`** |
| `tencent/hy4.1-flash` (`tencent/fp8`) | `6/10` (`$0.00167`) | `5/10` (`$0.00143`) | **`9/10`** (`$0.00156`) | **`+3 / -0`** (`+5 / -1` vs Tree) | **`0.62x`** (`-38.0%`) | `39 (8)` $\to$ `37 (5)` $\to$ **`31 (5)`** | **`ADVANCE`** |
| **Cohort Total (`30` paired episodes/arm)** | **`22/30` (`73.3%`, `$0.00628`)** | **`21/30` (`70.0%`, `$0.00611`)** | **`28/30` (`93.3%`, `$0.00617`)** | **`+6 / -0` (`+8 / -1` vs Tree)** | **`-1.8%` lower total USD vs Base** | `94 (28)` $\to$ `91 (21)` $\to$ **`63 (13)`** | **`2 ADVANCE, 1 HOLD`** |

### Mechanistic Decomposition: Why File-Tree Dumping (`21/30`) Distracts While IDF Symbol Ranking (`28/30`) Converges

| Metric / Failure Mode Across `30` Paired Episodes | `bare-zero-hit-grep` | `zero-hit-file-tree-fallback` | `idf-subtoken-symbol-fallback` |
| :--- | :---: | :---: | :---: |
| **Full 2-Module Behavioral Pass (`P`)** | `22/30` (`73.3%`) | `21/30` (`70.0%`) | **`28/30` (`93.3%`)** |
| **Unlocated Target Modules (`0` target edits within `5` turns)** | `8` (`3` DeepSeek, `1` Mistral, `4` HY4.1) | `9` (`4` DeepSeek, `0` Mistral, `5` HY4.1) | **`2`** (`1` DeepSeek, `0` Mistral, `1` HY4.1) |
| **Total `grep_files` Calls / Zero-Hit Grep Calls** | `94` / `28` | `91` / `21` | **`63` (`-33.0%`) / `13` (`-53.6%`)** |
| **Total `read_file` Calls (`HY 4.1 Flash` distractor reads)** | `80` (`32` HY4.1) | `110` (**`48` HY4.1 — `+50%` blind reads!**) | **`93` (`29` HY4.1 — `-39.6%` vs Tree)** |

- **The Layered-Filename Distractor Trap:** In repositories organized by architectural role (`src/services/alpha..epsilon.mjs`, `src/domain/zeta..iota.mjs` — analogous to real `services.ts`, `helpers.ts`, `handlers.ts`, `validators.ts`), showing raw file paths on a `0`-hit grep (`zero-hit-file-tree-fallback`) induces `HY 4.1 Flash` to open `48` files blindly (`+50%` over baseline), exhausting turns before editing (`6/10 -> 5/10`). Ranking exported declarations by Spärck-Jones IDF morphological stems (`idf-subtoken-symbol-fallback`) points straight to the exact `file:line: export ...` signatures, cutting `HY 4.1 Flash` reads from `48 -> 29` and jumping pass rate from `5/10 -> 9/10` (`0` losses vs baseline).

### Limitations

1. **In-Memory Workspace Index Scale:** Indexing `15` files (`~45` exports) takes `< 0.5ms`; on `5,000+`-file monorepos, Modulator's adapter should cache per-file exported symbol headers keyed by `mtime`/`git status` or query `git grep -n '^export '` (`< 25ms`).
2. **4-Char Prefix Stemmer:** English inflectional variants (`expiry`/`expiration` $\to$ `expi`, `throttling`/`throttle` $\to$ `thro`) align cleanly under 4-char prefix stems, whereas irregular stems or abbreviations (`tx` vs `transaction`, `fx` vs `exchange`) do not match without an abbreviation alias table.

### Offline Reproduction

```bash
node research/interventions/zero-hit-search-symbol-fallback/check.mjs
node research/interventions/zero-hit-search-symbol-fallback/analyze.mjs
node research/trials/registry.mjs
```
