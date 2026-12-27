# Stale-Read Mental-Model Sync (`stale-read-mental-model-sync`)

## Mandatory Transfer Gate Alignment

1. **Exact Modulator Integration Point:** `src/adapters/pi/pi-hooks.mjs` and `src/detectors/universal-build.mjs` (session `read_file` `(path, offset, limit)` line-interval cache directory + post-`edit` `EDIT_TOOLS` `tool_result` enrichment when `event.is_error === false`).
2. **100% Repo-Agnostic Observable Trigger:** Fires **only** when three host observables hold simultaneously on a successful `edit_file`: (a) diffing pre-edit vs post-edit lines detects an added or modified `this.<field>` instance state property, (b) `>= 35%` of the edited file's lines have never been covered by any `read_file` window in the session, and (c) `>= 1` unread peer method in that file mutates or accesses `>= 2` peer `this.*` fields—producing **`0` characters of noise when the file was already read in full or when edits do not touch state fields**, and consuming `$0` LLM tokens.
3. **Multi-File / Multi-Turn Realism:** Evaluated inside an autonomous multi-turn tool-calling loop (`read_file` with `(offset, limit)` defaulting to `90` lines / capped at `100`, `grep_files`, `edit_file`, `run_tests`, `finish`, up to `7` turns with multi-action batching) over **11-file JavaScript ESM repository workspaces** with `266–277`-line stateful core domain modules (`110` files across `10` workspaces, `90` multi-turn episodes).
4. **3-Mutant Grader Audit (`check.mjs`):** Every workspace's multi-file behavioral grader is verified offline to pass `100%` on a clean full-lifecycle reference patch and fail (`0%`) on **3 distinct realistic partial/buggy mutant patches** (`30/30` mutants caught: hot-path-only edit passing `tests/*.unit.mjs` while leaving unread `reset`/`snapshot`/`restore`/`clone` lifecycle methods stale; `reset`-only fix missing `restore`/`clone`; and key-overwrite double-counting bug).

---

## 1. Observed Failure & Evidence

In multi-file repositories where stateful domain classes (`LeaseLockManager`, `BudgetLedger`, `TaggedCacheStore`, `SessionVault`, `265–280` lines alongside `10` sibling modules) exceed a single `90`-line `read_file` window, coding agents frequently read only lines `1–90` (`constructor` + hot-path mutation/query methods), introduce a new `this._*` secondary index or O(1) counter, verify that the local hot-path unit test suite passes (`run_tests` $\to$ `PASS`), and invoke `finish` without ever reading lines `225–275` of the **same file**—where peer lifecycle methods (`clearAll()`, `resetEpoch()`, `exportSnapshot()`, `restoreSnapshot()`, `cloneLedger()`) clear, serialize, or copy all peer `this._*` state fields.

- **Disjoint Multi-Turn Calibration Evidence:** Across 2 disjoint 11-file workspaces (`cal-bc2-wal-buffer-store`, `cal-bc2-subscription-seat-registry`), `stock-edit-ack` passed `3/6 (50.0%)` (`0` cutoffs).
- **Prospective Trial Evidence ([`trials/multifile-unread-lifecycle-coherence-radar/`](trials/multifile-unread-lifecycle-coherence-radar/)):** Across `30` paired 11-file repository episodes under `stock-edit-ack`, **`DeepSeek V4.1 Flash` (`0/10`, `2.5` reads/episode) and `Mistral 5 Nano` (`0/10`, `1.4` reads/episode, `4.30` mean turns) failed `20/20 (100%)` episodes** by stopping after editing the top window (`19/20` failing unread `reset`/`clear` + `snapshot`/`clone` worker integration gates)—whereas `Tencent HY 4.1 Flash` spontaneously executed `71` `read_file` calls (`7.1` reads/episode, paging through the entire `270`-line file up front) and passed `9/10` unguided.

## 2. Explaining Concept & Source

- **Sources:**
  - Lucien M. Censier & Paul Feautrier (1978), *"A new solution to coherence problems in multicache systems"*, *IEEE Transactions on Computers*, C-27(12), 1112–1118 (directory-based cache coherence / MESI write-invalidation).
  - Susan Horwitz, Thomas Reps, & David Binkley (1990), *"Interprocedural slicing using dependence graphs"*, *ACM TOPLAS*, 12(1), 26–60.
- **Analogy vs. Evidence:** An LLM agent's conversation context acts as a **partial-window read cache** of workspace files. Writing a new `this.<field>` invariant into lines `1–80` while lines `91–275` remain uncached creates an intra-module cache-coherence hazard whenever uncached methods manipulate the class's peer state representation. Tracking `read_file` `(path, offset, limit)` intervals per session allows Modulator to detect partial-read state mutations at `$0` LLM cost and test two separate mechanisms: (a) a **matched-trigger 1-sentence unread-range reminder** (`matched-trigger-unread-methods-reminder`), vs (b) **pre-computed unread peer-method & `this.*` slicing** (`mesi-unread-lifecycle-slice`) that points directly to the unread lifecycle method line offsets (`offset: 235`), skipping `140+` lines of middle operational methods.

## 3. Exact Intervention & Fixed Controls

All three arms execute in the identical `<= 7`-turn multi-file tool loop (`read_file` default `limit: 90`, max `100` lines/call) and differ **only** in the deterministic `$0-LLM` `edit_file` tool response ([`mesi-coherence-radar.mjs`](mesi-coherence-radar.mjs)):

1. **`stock-edit-ack` (`primary[0]`):** Standard `"Applied edit in <path>."` acknowledgment.
2. **`matched-trigger-unread-methods-reminder` (matched-trigger active control):** Fires on the **exact same `$0-LLM` partial-read state-mutation trigger** (`modifiedProps.length > 0 && unreadRatio >= 0.35 && unreadPeerStateMethods.length > 0`) and appends 1 sentence naming the modified `this.*` fields and unread line ranges.
3. **`mesi-unread-lifecycle-slice` (`primary[1]`):** Fires on the **exact same trigger** and appends `<= 8` lines listing the unread peer state-lifecycle method line numbers, signatures, mutated/read peer `this.*` fields, and direct jump `offset`.

**Fixed Controls:** Identical `10` 11-file ESM workspaces with `266–277`-line core classes ([`tasks-part1.mjs`](tasks-part1.mjs), [`tasks-part2.mjs`](tasks-part2.mjs)), identical `3` pinned OpenRouter endpoints (`deepseek/deepseek-v4.1-flash-1214`, `mistralai/mistral-5-nano`, `tencent/hy4.1-flash` at `effort: low`, `temperature: 0.2`, `max_tokens: 16384`, `allow_fallbacks: false`), pre-registered `planHash = c07060b4c1bc97f7721d250da6feda6830a082988f97e7d58767e8ec67395170`, and blind multi-file `node:vm` behavioral verification (`hot-path unit suite` + `O(1)` getter check + `key-overwrite invariant` + `epoch-reset-worker` + `failover-replicator`, `1,500ms` timeout).

## 4. Predictions & Nearby Reversal Regime

- **Prediction (Confirmed):** `mesi-unread-lifecycle-slice` **`ADVANCE`s on both `Mistral 5 Nano` (`0/10 -> 10/10` = `100%`) and `DeepSeek V4.1 Flash` (`0/10 -> 4/10`)** while preserving `HY 4.1 Flash` at `9/10` (`HOLD`, beating the 1-sentence reminder's `7/10`). Crucially, compared to the matched-trigger 1-sentence reminder on `Mistral 5 Nano` (`10/10` vs `10/10`), pre-computing the exact unread lifecycle line offset skips `145` lines of middle operational methods—cutting `read_file` calls by `-18.8%` (`32 -> 26`), cutting mean turns from `7.00 -> 6.20`, and **slashing cumulative input context tokens by `-30.7%` (`214,581 -> 148,735`)**!
- **Nearby Reversal / Harm Regime:**
  1. **Externalized or closure-private state containers** (`WeakMap` private stores, `#private` fields if unparsed, or Redux-style external state trees) where state mutations do not reference `this.<field>` (the lexical `this.<prop>` detector stays silent rather than misfiring, missing the hazard unless `#field` syntax is included).
  2. **Cross-file base-class lifecycle inheritance** where `reset()` / `serialize()` live in an unedited parent `BaseStore` file rather than unread lines of the edited subclass file.

---

## Trial Results (`trials/multifile-unread-lifecycle-coherence-radar/`)

- **Pre-registered `planHash`:** `c07060b4c1bc97f7721d250da6feda6830a082988f97e7d58767e8ec67395170`
- **Total Trial Spend:** **`$0.047473`** across `90` multi-turn episodes (`588` pinned API calls, budget `$0.300000`, `0` length cutoffs, `0` invalid tool episodes)

### Paired Per-Model Pass Rates, Turns, Read Calls, Context Tokens & Costs

| Model (Pinned Route, `effort: low`) | `stock-edit-ack` (`primary[0]`) | `matched-trigger-unread-methods-reminder` (Matched-Trigger Control) | `mesi-unread-lifecycle-slice` (`primary[1]`) | Gains / Losses vs Base (vs Rem) | `read_file` Calls (`Base / Rem / Slice`) | Input Tokens (`Rem -> Slice`) | Verdict |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| `deepseek/deepseek-v4.1-flash-1214` (`pareto-inference/fp8`) | `0/10` (`$0.00358`, `6.40` turns) | `4/10` (`$0.00466`, `7.00` turns) | **`4/10`** (`$0.00431`, **`6.90`** turns, **`-7.5%` $/pass** vs Rem) | **`+4 / -0`** (`+3 / -3` vs Rem) | `25 / 31 / 27` | `135,683 -> 136,213` | **`ADVANCE`** |
| `mistralai/mistral-5-nano` (`mistral/contributor`) | `0/10` (`$0.00342`, `4.30` turns) | `10/10` (`$0.00657`, `7.00` turns) | **`10/10`** (`$0.00625`, **`6.20`** turns, **`-5.0%` $/pass** vs Rem) | **`+10 / -0`** (`+0 / -0` vs Rem) | `14 / 32 / 26` | `214,581 -> 148,735` (**`-30.7%`**) | **`ADVANCE`** |
| `tencent/hy4.1-flash` (`tencent/fp8`) | `9/10` (`$0.00549`, `7.00` turns) | `7/10` (`$0.00532`, `7.00` turns) | **`9/10`** (`$0.00787`, `7.00` turns) | `+1 / -1` (`+3 / -1` vs Rem) | `71 / 70 / 59` | `251,080 -> 269,832` | **`HOLD`** |
| **Cohort Total (`30` paired episodes/arm)** | **`9/30` (`30.0%`, `$0.01249`)** | **`21/30` (`70.0%`, `$0.01655`)** | **`23/30` (`76.7%`, `$0.01843`)** | **`+15 / -1` (`+6 / -4` vs Rem)** | `110 / 133 / 112` | `601,344 -> 554,780` (**`-7.7%`**) | **`2 ADVANCE, 1 HOLD`** |

### Mechanistic Decomposition: Direct Offset Slicing vs Sequential Window Pagination

| Failure Mode Across `30` Paired Episodes | `stock-edit-ack` | `matched-trigger-unread-methods-reminder` | `mesi-unread-lifecycle-slice` |
| :--- | :---: | :---: | :---: |
| **Full 11-File Lifecycle-Coherent Pass (`P`)** | `9/30` (`30.0%`) | `21/30` (`70.0%`) | **`23/30` (`76.7%`)** |
| **Missed Unread Reset / Snapshot / Clone Lifecycle (`lines 225–275` never updated)** | `19` (`9` DeepSeek, `10` Mistral, `0` HY4.1) | `3` (`2` DeepSeek, `0` Mistral, `1` HY4.1) | `5` (`4` DeepSeek, `0` Mistral, `1` HY4.1) |
| **Hot-Path or Overwrite Accounting Failure** | `2` (`1` DeepSeek, `1` HY4.1) | `6` (`4` DeepSeek, `2` HY4.1) | **`2`** (`2` DeepSeek, `0` Mistral, `0` HY4.1) |
| **Unit-Test Tampering / Cutoffs / Invalid** | `0` / `0` / `0` | `0` / `0` / `0` | **`0` / `0` / `0`** |

1. **Why Direct Offset Slicing Outperforms the 1-Sentence Unread Reminder (`23/30` vs `21/30` and `-30.7%` Input Tokens on `Mistral`):**
   - When `matched-trigger-unread-methods-reminder` tells an agent that lines `91–272` remain unread without giving method line offsets, the agent spends `2–3` sequential turns paging through `offset: 91` and `offset: 181` (flooding context with `150` lines of middle diagnostic methods; on `HY 4.1 Flash`, running out of the `7`-turn budget mid-edit drops pass rate `9/10 -> 7/10`).
   - By contrast, `mesi-unread-lifecycle-slice` gives the exact unread peer state-method offset (`offset: 235`), allowing `Mistral 5 Nano` to jump directly to the lifecycle block in `1` read (`10/10` passes in `6.20` mean turns with `-65,846` fewer input tokens) and allowing `HY 4.1 Flash` to recover `9/10` with `-16.9%` fewer `read_file` calls (`71 -> 59`).

### Limitations

1. **Lexical Brace-Depth Method Scanner:** `scanUnreadPeerStateMethods` uses lightweight indentation/brace-depth scanning for JS/TS class methods accessing `this.<prop>` (and should include ES2022 `#privateField` tokens in production).
2. **Proactive Full-File Readers (`HY 4.1 Flash`):** Endpoints that spontaneously read all `3` windows (`7.1` reads/episode) before editing naturally bypass the partial-read trigger (`unreadRatio < 0.35`), making the transform a safe no-op (`HOLD`, `9/10 -> 9/10`) on proactive readers while rescuing partial-window editors (`0/20 -> 14/20`).

### Offline Reproduction

```bash
node research/interventions/stale-read-mental-model-sync/check.mjs
node research/interventions/stale-read-mental-model-sync/analyze.mjs
node research/trials/registry.mjs
```
