# Stale-Read Mental-Model Sync (`stale-read-mental-model-sync`)

## Mandatory Transfer Gate Alignment

1. **Exact Modulator Integration Point:** `src/adapters/pi/pi-hooks.mjs` and `src/detectors/universal-build.mjs` (session `read_file` `(path, offset, limit)` line-interval cache directory + post-`edit` `EDIT_TOOLS` `tool_result` enrichment when `event.is_error === false`).
2. **Planned and implemented triggers.** The plan requires a successful state edit, at least 35% unread lines and an unread method accessing at least two peer fields. The prototype detects `this.<field>` references on changed lines and scans methods with unread headers. Both reminder arms also accept a method that mutates just one field. The trial cannot isolate the stricter two-field rule.
3. **Multi-File / Multi-Turn Realism:** Evaluated inside an autonomous multi-turn tool-calling loop (`read_file` with `(offset, limit)` defaulting to `90` lines / capped at `100`, `grep_files`, `edit_file`, `run_tests`, `finish`, up to `7` turns with multi-action batching) over **11-file JavaScript ESM repository workspaces** with `266–277`-line stateful core domain modules (`110` files across `10` workspaces, `90` multi-turn episodes).
4. **3-Mutant Grader Audit (`check.mjs`):** Every workspace's multi-file behavioral grader is verified offline to pass `100%` on a clean full-lifecycle reference patch and fail (`0%`) on **3 distinct realistic partial/buggy mutant patches** (`30/30` mutants caught: hot-path-only edit passing `tests/*.unit.mjs` while leaving unread `reset`/`snapshot`/`restore`/`clone` lifecycle methods stale; `reset`-only fix missing `restore`/`clone`; and key-overwrite double-counting bug).

---

## 1. Observed Failure & Evidence

Each core class spans 266–277 lines. The first 90-line window includes the constructor and common operations. A patch confined to these methods can pass the local unit tests while leaving reset or snapshot behavior inconsistent. The hot-path-only mutant in each fixture demonstrates this failure mode.

- **Disjoint Multi-Turn Calibration Evidence:** Across 2 disjoint 11-file workspaces (`cal-bc2-wal-buffer-store`, `cal-bc2-subscription-seat-registry`), `stock-edit-ack` passed `3/6 (50.0%)` (`0` cutoffs).
- **[Prospective trial](trials/multifile-unread-lifecycle-coherence-radar/).** With stock acknowledgments, DeepSeek and Mistral each passed 0/10 tasks. One DeepSeek episode applied no edit. The other 19 episodes failed the reset check, where grading stops before testing snapshot behavior. Tencent passed 9/10 with 71 reads.

## 2. Explaining Concept & Source

- **Sources:**
  - Lucien M. Censier & Paul Feautrier (1978), *"A new solution to coherence problems in multicache systems"*, *IEEE Transactions on Computers*, C-27(12), 1112–1118 (directory-based cache coherence / MESI write-invalidation).
  - Susan Horwitz, Thomas Reps, & David Binkley (1990), *"Interprocedural slicing using dependence graphs"*, *ACM TOPLAS*, 12(1), 26–60.
- **Mechanism.** The prototype tracks which lines a session has read. After a qualifying edit, the reminder names unread ranges. The slice lists up to five candidate methods, their field references, and a suggested read offset three lines before the first method. This could help a model reach the lifecycle methods with fewer reads.

## 3. Exact Intervention & Fixed Controls

All three arms execute in the identical `<= 7`-turn multi-file tool loop (`read_file` default `limit: 90`, max `100` lines/call) and differ **only** in the deterministic `$0-LLM` `edit_file` tool response ([`mesi-coherence-radar.mjs`](mesi-coherence-radar.mjs)):

1. **`stock-edit-ack` (`primary[0]`):** Standard `"Applied edit in <path>."` acknowledgment.
2. **`matched-trigger-unread-methods-reminder` (matched-trigger active control):** Fires on the **exact same `$0-LLM` partial-read state-mutation trigger** (`modifiedProps.length > 0 && unreadRatio >= 0.35 && unreadPeerStateMethods.length > 0`) and appends 1 sentence naming the modified `this.*` fields and unread line ranges.
3. **`mesi-unread-lifecycle-slice` (`primary[1]`):** Fires on the **exact same trigger** and appends `<= 8` lines listing the unread peer state-lifecycle method line numbers, signatures, mutated/read peer `this.*` fields, and direct jump `offset`.

**Fixed Controls:** Identical `10` 11-file ESM workspaces with `266–277`-line core classes ([`tasks-part1.mjs`](tasks-part1.mjs), [`tasks-part2.mjs`](tasks-part2.mjs)), identical `3` pinned OpenRouter endpoints (`deepseek/deepseek-v4.1-flash-1214`, `mistralai/mistral-5-nano`, `tencent/hy4.1-flash` at `effort: low`, `temperature: 0.2`, `max_tokens: 16384`, `allow_fallbacks: false`), pre-registered `planHash = c07060b4c1bc97f7721d250da6feda6830a082988f97e7d58767e8ec67395170`, and blind multi-file `node:vm` behavioral verification (`hot-path unit suite` + `O(1)` getter check + `key-overwrite invariant` + `epoch-reset-worker` + `failover-replicator`, `1,500ms` timeout).

## 4. Predictions & Nearby Reversal Regime

- **Observed results.** Against stock acknowledgments, the slice advanced on Mistral (0/10 to 10/10) and DeepSeek (0/10 to 4/10). Both matched the reminder’s pass count. Tencent held at 9/10 against stock, with one paired gain and one loss.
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

### Outcomes by first failed check

| Failure Mode Across `30` Paired Episodes | `stock-edit-ack` | `matched-trigger-unread-methods-reminder` | `mesi-unread-lifecycle-slice` |
| :--- | :---: | :---: | :---: |
| **Full 11-File Lifecycle-Coherent Pass (`P`)** | `9/30` (`30.0%`) | `21/30` (`70.0%`) | **`23/30` (`76.7%`)** |
| **Reset check failed** | `19` (`9` DeepSeek, `10` Mistral, `0` HY4.1) | `3` (`2` DeepSeek, `0` Mistral, `1` HY4.1) | `5` (`4` DeepSeek, `0` Mistral, `1` HY4.1) |
| **Hot-path or overwrite check failed with no edit applied** | `2` (`1` DeepSeek, `1` HY4.1) | `6` (`4` DeepSeek, `2` HY4.1) | **`2`** (`2` DeepSeek, `0` Mistral, `0` HY4.1) |
| **Unit-Test Tampering / Cutoffs / Invalid** | `0` / `0` / `0` | `0` / `0` / `0` | **`0` / `0` / `0`** |

Mistral passed all ten tasks with either reminder. With the slice it used 26 reads instead of 32, averaged 6.2 turns instead of 7, and used 30.7% fewer input tokens (148,735 versus 214,581). The observations record read counts but omit offsets, timing and trigger events. They cannot establish whether a model followed the suggested jump.

Tencent passed seven tasks with the range reminder. Two of its three failures had zero applied edits, so those episodes could never have received the post-edit reminder. The third failed the reset check. The evidence does not support attributing the drop to time spent paging through the file.

### Limitations

1. **Lexical Brace-Depth Method Scanner:** `scanUnreadPeerStateMethods` uses lightweight indentation/brace-depth scanning for JS/TS class methods accessing `this.<prop>` (and should include ES2022 `#privateField` tokens in production).
2. **Full-file coverage.** The offline checks verify that the prototype stays silent after a full read. Tencent’s read count alone cannot establish coverage before editing or whether the trigger stayed silent.

### Offline Reproduction

Use only trusted fixtures here. The VM timeout limits execution time. Run untrusted submissions in an externally isolated environment with no credentials.

```bash
node research/interventions/stale-read-mental-model-sync/check.mjs
node research/interventions/stale-read-mental-model-sync/analyze.mjs
node research/trials/registry.mjs
```
