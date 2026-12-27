# Cutoff Continuation Surgery (`cutoff-continuation-surgery`)

Prospective multi-turn, multi-file evaluation of `$0-LLM` (`< 1ms`) **Bifurcated Aborted-Turn Eviction & MTU/Effort-Stepdown Continuation Surgery** (Eric L. Charnov, *Theor. Popul. Biol.* 9(2):129–136, 1976; RFC 791 / Mogul & Deering RFC 1191 Path MTU Discovery) against Modulator's shipped `continueCutOffReply` hook (`src/adapters/pi/pi-hooks.mjs`, lines `76–78` & `2104–2126`).

---

## Mandatory v2 Multi-File Transfer Gate

1. **Exact Modulator Integration Point:**
   - `src/adapters/pi/pi-hooks.mjs` — `CUT_OFF_ENTRY = 'modulator-cut-off-reply'` & `MAX_CUT_OFF_CONTINUATIONS = 2` (lines `76–78`), `continueCutOffReply(event, ctx)` (lines `2104–2126`), and its caller inside `onAgentBeforeSettle` (`if (role !== 'chat' && finalMessage?.stopReason === 'length') return continueCutOffReply(event, ctx);`, line `2142`).
2. **100% Repo-Agnostic Observable Trigger:**
   - Fires deterministically whenever `onAgentBeforeSettle` observes `finalMessage.stopReason === 'length'` with `used < MAX_CUT_OFF_CONTINUATIONS` (`2`).
   - `classifyCutoffCause` (`cutoff-surgery.mjs`, `$0-LLM`, `< 1ms`) inspects only the truncated assistant text (`"tool": "write_file" | "edit_file"` + target `"path"` vs pure zero-tool deliberation prose) and working-tree modified file status.
3. **Multi-File / Multi-Turn Realism:**
   - Evaluated across `90` multi-turn JSON tool-calling continuation episodes (`read_file`, `grep_files`, `write_file`, `edit_file`, `run_tests`, `finish`; up to `4` continuation turns/episode under `turnMaxTokens = 800` and `MAX_CUT_OFF_CONTINUATIONS = 2`) over **`10` disjoint `12`-file JavaScript ESM repositories (`120` source files total)**: `5` Mode-B oversized `212`-line multi-export module `write_file` cutoffs + `5` Mode-A multi-file false-hypothesis deliberation-spin cutoffs.
4. **3-Mutant Grader Audit (`check.mjs`):**
   - Verified offline before freezing `planHash = f74f19eef9970dcd8ee7cc6a7fb14d422595ca9ba07d96e7b6d7b1c6dfb1eb21`: all `10/10` multi-file reference patches pass (`100%`), test-suite tampering fails (`0%`), all `30/30` realistic buggy multi-file mutants fail (`0%`), and `classifyCutoffCause` classifies `5/5` Mode-B and `5/5` Mode-A checkpoints accurately.

---

## 1. What Hypothesis Did We Test About `continueCutOffReply`?

In `src/adapters/pi/pi-hooks.mjs` (lines `2117–2125`), `continueCutOffReply` is strictly append-only: it leaves the entire truncated `stopReason === 'length'` assistant reply in conversation history and appends a 33-word prompt (`"Your last reply reached the output limit before it called a tool or finished. Keep your reasoning short. Make the next tool call now, or give your final answer if the work is done."`).

We hypothesized that leaving a half-emitted `212`-line `write_file` payload (Mode B) or an `800`-token false-hypothesis circular monologue (Mode A) in history would re-trigger monolithic `write_file` cutoffs, anchor false patches, and inflate cumulative input tokens—and that evicting the aborted turn into a compact factual tomb-marker while bifurcating between an MTU `edit_file` hunk directive (Mode B) and a 1-gear immediate `effort` step-down (`low -> minimal/none`, Mode A) would lift recovery pass rates.

## 2. What Domain Principle Did We Transfer?

From **Path MTU Discovery (RFC 791 / RFC 1191)** and **Optimal Foraging Patch Reset (Charnov 1976)**: when an unfragmented payload drops at a channel MTU ceiling or a search trajectory stalls in a depleted patch, dropping the oversized buffer and fragmenting into bounded hunks (`<= 25` lines) or resetting patch-deliberation state should prevent repeat collisions while cutting retransmission overhead.

## 3. How Did It Perform Against Shipped `continueCutOffReply` and a Prose-Only Active Control?

- **Pre-registered trial:** `trials/multifile-bifurcated-cutoff-monologue-eviction/plan.json` (`planHash = f74f19eef9970dcd8ee7cc6a7fb14d422595ca9ba07d96e7b6d7b1c6dfb1eb21`, `seed = 19760791`, `repeats = 1`, `90` paired continuation episodes across `3` pinned OpenRouter routes, `allow_fallbacks: false`).
- **Disjoint Scratch Calibration Gate:** Verified prior to freezing `plan.json` on `2` strictly disjoint 12-file cutoff checkpoints (`cal-bj1v2-modeB-210line-write-cutoff`, `cal-bj1v2-modeA-misleading-spin-cutoff`), where `stock-keep-cutoff-reply` scored `3/6` (`50.0%`).

### Paired Multi-File Continuation Results (`10` 12-File Workspaces × `3` Models = `90` Episodes)

| Model (`route`) | `stock-keep-cutoff-reply` (`ModeB / ModeA`) | `keep-cutoff-with-chunk-prose` (`ModeB / ModeA`) | `bifurcated-evict-and-mtu-surgery` (`ModeB / ModeA`) | Valid `F->P` / All Gains / Losses vs Stock | Extra Cutoffs (`Stock -> Prose -> Surgery`) | Continuation Input Tokens (`Stock -> Surgery`) | Arm USD (`Stock / Prose / Surgery`) | Decision |
| --- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| `deepseek/deepseek-v4.1-flash-1214` (`pareto-inference/fp8`) | **`10/10`** (`5/5`, `5/5`) | **`10/10`** (`5/5`, `5/5`) | **`10/10`** (`5/5`, `5/5`) | `0` / `0` / `0` | `0 -> 0 -> 0` | **`131,484 -> 53,274` (`-59.5%`)** | `$0.00192 / $0.00253 / $0.00219` (`+14.3%`!) | **`HOLD`** |
| `mistralai/mistral-5-nano` (`mistral/contributor`) | **`10/10`** (`5/5`, `5/5`) | **`10/10`** (`5/5`, `5/5`) | `9/10` (`4/5`, `5/5`) | `0` / `0` / `1` | `0 -> 0 -> 0` | **`128,710 -> 53,384` (`-58.5%`)** | `$0.00321 / $0.00296 / $0.00248` (`-22.8%`) | **`RETIRE`** |
| `tencent/hy4.1-flash` (`tencent/fp8`) | **`6/10`** (`3/5`, `3/5`) | `5/10` (`2/5`, `3/5`) | **`6/10`** (`3/5`, `3/5`) | `+1` (`+2` all) / `2` | `3 -> 5 -> 3` | **`142,932 -> 62,149` (`-56.5%`)** | `$0.00225 / $0.00259 / $0.00219` (`-2.8%`) | **`RETIRE`** |
| **Cohort Total (`30` paired builds/arm)** | **`26/30` (`86.7%`)** | **`25/30` (`83.3%`)** | **`25/30` (`83.3%`)** | **`+1` valid (`+2` all) / `3` losses** | **`3 -> 5 -> 3`** | **`403,126 -> 168,807` (`-58.1%`)** | **`$0.00738 / $0.00808 / $0.00686` (`-7.0%`)** | **`1 HOLD, 2 RETIRE`** |

### Why Shipped Append-Only `continueCutOffReply` Won: Two Production Architecture Laws

This trial falsified our hypothesis (`1 HOLD, 2 RETIRE`) and uncovered two critical production invariants explaining why `src/adapters/pi/pi-hooks.mjs:2117-2125` should remain **strictly append-only**:

1. **The KV-Cache Prefix Preservation Law (`-59.5%` Input Tokens Paid `+14.3%` More USD on `pareto-inference/fp8`):**
   Evicting the aborted assistant message slashed cumulative input tokens across all three models by **`-58.1%`** (`403,126 -> 168,807`). Yet on `deepseek-v4.1-flash-1214` (`pareto-inference/fp8`), `53,274` evicted input tokens cost **more** (`$0.00219`) than `131,484` append-only `stock` input tokens (`$0.00192`)! Mutating `messages[lastIdx]` in place invalidates the provider's KV prompt-cache prefix across subsequent turns, replacing discounted cached-prefix reads with full-rate prompt prefill.
2. **Partial-Buffer Derivation Reuse (`0/90` Repeat `write_file` Attempts Under Shipped `continueCutOffReply`):**
   Contrary to expectation, **zero** episodes across all three models (`totalWriteFileAttempts = 0`) re-attempted `write_file` after seeing the truncated `write_file` turn. Instead, under `stock-keep-cutoff-reply`, `DeepSeek` (`5/5`) and `Mistral` (`5/5`) **extracted their own already-derived function fixes out of the truncated `write_file` buffer** and emitted surgical `edit_file` hunks directly. Evicting that truncated buffer forced `Mistral` to re-derive all three scattered repairs from scratch, causing its sole regression (`modeBPasses: 5/5 -> 4/5`). Meanwhile, lengthening the continuation prompt without eviction (`keep-cutoff-with-chunk-prose`) increased extra cutoffs on `HY4.1 Flash` (`3 -> 5`, `6/10 -> 5/10`).
- **Total Trial Spend:** **`$0.022319`** across all `90` multi-turn episodes (`317` pinned API calls).

## 4. Decision, Limitations, and Reversal Regimes

- **Decision:** **`RETIRE` on `mistralai/mistral-5-nano` and `tencent/hy4.1-flash`; `HOLD` on `deepseek/deepseek-v4.1-flash-1214`**. Keep shipped append-only `continueCutOffReply` in `src/adapters/pi/pi-hooks.mjs` unchanged.
- **Boundary / Reversal Regime:** Aborted-turn eviction only saves net dollars on uncached endpoints (`mistral/contributor`, `-22.8%` USD) or when a session hits the hard context-window ceiling (`noOutput` guard at `src/adapters/pi/pi-hooks.mjs:2112`) where an append-only continuation cannot fit without evicting tail tokens.

## Offline Verification & Reproduction

```bash
node research/interventions/cutoff-continuation-surgery/check.mjs
node research/interventions/cutoff-continuation-surgery/analyze.mjs
node research/trials/registry.mjs
```
