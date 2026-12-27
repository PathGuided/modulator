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
   - Evaluated across `90` multi-turn JSON tool-calling continuation episodes (`read_file`, `grep_files`, `write_file`, `edit_file`, `run_tests`, `finish`; up to `4` continuation turns/episode under `turnMaxTokens = 800` and `MAX_CUT_OFF_CONTINUATIONS = 2`) over **`10` disjoint `12`-file JavaScript ESM repositories (`120` source files total)**: `5` Mode-B `write_file` cutoffs in modules of over 200 lines + `5` Mode-A multi-file false-hypothesis deliberation-spin cutoffs.
4. **3-Mutant Grader Audit (`check.mjs`):**
   - Verified offline before freezing `planHash = f74f19eef9970dcd8ee7cc6a7fb14d422595ca9ba07d96e7b6d7b1c6dfb1eb21`: all `10/10` multi-file reference patches pass (`100%`), test-suite tampering fails (`0%`), all `30/30` realistic buggy multi-file mutants fail (`0%`), and `classifyCutoffCause` classifies `5/5` Mode-B and `5/5` Mode-A checkpoints accurately.

---

## 1. What Hypothesis Did We Test About `continueCutOffReply`?

In `src/adapters/pi/pi-hooks.mjs` (lines `2117–2125`), `continueCutOffReply` is strictly append-only: it leaves the entire truncated `stopReason === 'length'` assistant reply in conversation history and appends a 33-word prompt (`"Your last reply reached the output limit before it called a tool or finished. Keep your reasoning short. Make the next tool call now, or give your final answer if the work is done."`).

We hypothesized that leaving a truncated `write_file` payload (Mode B) or a repetitive monologue about a false hypothesis (Mode A) in history would re-trigger monolithic `write_file` cutoffs, anchor false patches, and inflate cumulative input tokens—and that evicting the aborted turn into a compact factual tomb-marker while bifurcating between an MTU `edit_file` hunk directive (Mode B) and a 1-gear immediate `effort` step-down (`low -> minimal/none`, Mode A) would lift recovery pass rates.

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

### What the continuation results show

The stock prompt recovered 26 of 30 builds. Both alternatives recovered 25. No model met the threshold for advancing eviction.

- **Cost and input tokens.** Eviction reduced total continuation input by 58.1% (403,126 to 168,807 tokens). On DeepSeek, input fell from 131,484 to 53,274 tokens while total charges rose 14.3% ($0.00192 to $0.00219). The logs contain total charges and token counts. They cannot tell us whether a change in prefix caching caused the increase.
- **Repeat writes.** Across all 90 episodes the logs record zero `write_file` attempts during continuation. Of the 30 stock episodes, 15 began with a truncated write. DeepSeek and Mistral each passed all five of those cases under stock. Mistral passed four with eviction. The logs cannot show whether the models reused patch text or why the fifth case failed.
- **Trial spend.** The 317 recorded calls cost $0.022319 in total, rounded to six decimal places.

## 4. Decision and limitations

Keep the append-only `continueCutOffReply` behavior. Hold eviction for DeepSeek and retire it for Mistral and HY4.1 Flash.

The checkpoints were synthetic. `tasks-part1.mjs` inserts the first 3,150 characters of a JSON-encoded reference solution into each interrupted write. `tasks-part2.mjs` repeats a misleading thought 22 times. The 800-token limit applies to continuation turns. The trial varied the prompt and, for reasoning cutoffs, the effort level alongside eviction. Testing cache effects or reuse of partial edits would require separate controls and additional telemetry. Sessions with no output at the context limit fall outside this trial.

## Offline Verification & Reproduction

```bash
node research/interventions/cutoff-continuation-surgery/check.mjs
node research/interventions/cutoff-continuation-surgery/analyze.mjs
node research/trials/registry.mjs
```
