# Amdahl Serial-Lookup Frontier Batcher (Unread 1-Hop ESM Graph-Frontier Prefetch at `minStreak = 2`)

## 1. What failure did you observe, and where is the evidence?

Across multi-file repair studies (including `async-infection-caller-guard` and `env-config-referential-guard` in PR #550), non-batching or partially-batching affordable endpoints frequently burn 5–7 consecutive turns issuing **one single-file lookup (`find_files`, `grep_files`, `read_file`) per turn**, walking the ESM import graph one hop at a time until turn budget expires before all coupled modules are edited.

Inspecting [`src/habit-guards.mjs`](../../../src/habit-guards.mjs) (`formatSerialLookupInventoryStop` at `lines 559–571`, `nextSerialStreak` at `lines 584–594`, and `checkSerialLookup` at `lines 662–669`) alongside [`src/detectors/universal-build.mjs`](../../../src/detectors/universal-build.mjs) (`single_lookup_streak` at `lines 317–342`) reveals two potential limitations in the shipped serial-lookup guard:
1. **Delayed `minStreak = 3` Trigger:** `checkSerialLookup` waits until 3 consecutive single-call lookup turns have already been spent (`serialStreak >= 3`) before intervening.
2. **Zero Graph Locality in `checkoutFiles.slice(0, 40)`:** `formatSerialLookupInventoryStop` dumps the first 40 repository paths in alphabetical order (`src/admin/*`, `src/analytics/*`, `src/audit/*`, `src/auth/*`, `src/billing/*`...) with `Target files: (none declared)`, providing no signal about which unread modules actually sit on the 1-hop import/caller frontier of the file(s) just inspected.

In our disjoint 2-task scratch calibration (`cal-bn2-fx-settlement-chain` & `cal-bn2-quota-rollover-chain`) across 15-file ESM workspaces under `<= 7` turns, `stock-streak3-alphabetical-stop` scored `2/6` (`33.3%`, `0` cutoffs): `mistralai/mistral-5-nano` passed `2/2` via native batching while `deepseek/deepseek-v4.1-flash-1214` (`0/2`) and `tencent/hy4.1-flash` (`0/2`) failed to repair all 3 coupled chain modules within 7 turns. We pre-registered a 90-episode trial (`trials/multifile-amdahl-unread-import-frontier-prefetch/`) to isolate `minStreak = 2` timing (`early-streak2-batching-prose`) from 1-hop unread ESM frontier code-preview prefetching (`amdahl-unread-frontier-prefetch-slice`).

## 2. Which concept might explain the failure?

- **Gene M. Amdahl (1967), *Validity of the Single Processor Approach to Achieving Large Scale Computing Capabilities* (*AFIPS Spring Joint Computer Conference*, Vol. 30, pp. 483–485):** Total episode turn latency is lower-bounded by the sequential dependency chain of dependent lookups. Walking a 3-hop causal chain (`Hop 1 -> Hop 2 -> Hop 3`) via serial single-file reads consumes 3+ round-trips before the first edit; exposing the 1-hop/2-hop unread static import & importer frontier after the 2nd serial lookup attempts to collapse sequential pointer-chasing into a single parallel batched turn.

*Distinguishing analogy from evidence:* Amdahl's serial-fraction bottleneck motivates testing whether prefetching unread ESM import/caller frontier previews at `minStreak = 2` accelerates 3-hop multi-file repairs; whether inlining frontier previews helps or harms relative to `stock-streak3-alphabetical-stop` and bare `early-streak2-batching-prose` is decided solely by the paired 90-episode trial below (which uncovers a sharp **negative / design-boundary result**: `1 hold, 2 retire`).

## 3. What exactly changes for the agent, at what moment, and what stays fixed?

### Mandatory v2 Multi-File Transfer Gate

1. **Exact Modulator Integration Point Evaluated:**
   - [`src/habit-guards.mjs`](../../../src/habit-guards.mjs): `formatSerialLookupInventoryStop` (`lines 559–571`), `nextSerialStreak` (`lines 584–594`), and `checkSerialLookup` (`lines 662–669`).
   - [`src/detectors/universal-build.mjs`](../../../src/detectors/universal-build.mjs): `single_lookup_streak` (`lines 317–342`) paired with `batched_turn` (`lines 344–377`).
2. **100% Repo-Agnostic Observable Trigger (`$0-LLM`, `< 3ms`):**
   - Tracks `serialStreak` identically to `nextSerialStreak`: increments on turns issuing `1` lookup call (`find_files`, `grep_files`, `read_file`) and resets to `0` on any batched (`>= 2` calls), edit, test, or finish turn (firing at most once per streak recovery).
   - At `serialStreak >= 2`, `amdahl-unread-frontier-prefetch-slice` parses relative ESM `import` / `export ... from` edges across `.mjs` files (`< 2ms`), computes the unread frontier (`unreadImports ∪ unreadImporters ∪ unreadTests \ readFiles`) around files read or matched by `grep_files` in Turns 1–2, and appends `<= 18`-line numbered previews of the top `<= 3` unread frontier neighbors plus `[batching-stop]`.
   - Verified offline in [`check.mjs`](./check.mjs): across all 10 workspaces, seeding `Hop 1` discovers `Hop 2` and `Hop 3` in `previewTargets` while excluding all 8 alphabetically early decoy modules (`src/admin/*` .. `src/health/*`).
3. **Multi-File / Multi-Turn Realism:**
   - Evaluated in a multi-turn tool loop (`find_files`, `grep_files`, `read_file`, `edit_file`, `run_tests`, `finish`, `<= 7` turns, up to 4 batched actions/turn) across **10 synthetic 15-file JS ESM workspaces** ([`tasks-part1.mjs`](./tasks-part1.mjs), [`tasks-part2.mjs`](./tasks-part2.mjs)). Each workspace contains 8 alphabetically early unrelated decoy modules and a 3-module domain causal chain (`Hop 1 -> Hop 2 -> Hop 3`) where **all 3 modules contain interacting defects** and prompts contain zero file-path spoilers.
4. **3-Mutant Grader Audit (`check.mjs`):**
   - Verified offline in [`check.mjs`](./check.mjs): `10/10` 3-module reference patches pass `100%`; `10/10` protected unit-test tampering patches fail `0%`; and `30/30` partial multi-file mutants (leaving `Hop 3`, `Hop 2`, or `Hop 1` unrepaired in turn across all 10 tasks) fail `0%`.

### Arms Evaluated

- **`stock-streak3-alphabetical-stop` (`primary[0]`):** Exact shipped `checkSerialLookup` (`minStreak = 3`, once per streak recovery) + `formatSerialLookupInventoryStop` (`checkoutFiles.slice(0, 40)` alphabetical list + `[batching-stop]`).
- **`early-streak2-batching-prose` (`$0-LLM` matched-trigger active control):** Exact same `formatSerialLookupInventoryStop` alphabetical list + `[batching-stop]`, triggered earlier at `minStreak = 2` (isolating early streak interruption without frontier previews).
- **`amdahl-unread-frontier-prefetch-slice` (`primary[1]`, `$0-LLM`, `< 3ms`):** Triggered at `minStreak = 2` with the Unread 1-Hop/2-Hop ESM Import/Importer Frontier list + `<= 18`-line numbered previews of up to 3 unread frontier modules + `[batching-stop]`.

What stays fixed across all three arms: identical 15-file workspaces, zero-path-spoiler bug tickets, tool schemas, turn cap (`7`), `temperature: 0.2`, `effort: "low"`, and pinned OpenRouter provider routing (`allow_fallbacks: false`).

## 4. What improvement do you predict? Where could the same intervention cause harm?

- **Initial prediction:** Prefetching unread 1-hop/2-hop ESM neighbors at `minStreak = 2` would eliminate 2 serial discovery turns and lift 3-module repair completion on serial-lookup-prone models.
- **Predicted & observed harm mechanism (The Inline-Prefetch Batching Moral Hazard & Partial-Read Trap):**
  1. **Rewarding Single-Call Lookups Suppresses Tool Batching:** Handing a non-batching model (`tencent/hy4.1-flash`) 54 lines of unsolicited multi-file code previews inside a single-call lookup `tool_result` removes the urgency to adopt multi-call batching (`batchedTurns` dropped from `6` [`stock`] and `7` [`early-streak2-batching-prose`] down to **`0/70` turns**!).
  2. **18-Line Excerpts Still Require Full Reads Before Exact-Substring `edit_file`:** Because safe `edit_file` calls require exact surrounding lines, `HY4.1 Flash` still issued serial single-file `read_file` calls (`56/70` turns) after reading the previews, inflating input context tokens by **`+38.1%`** (`80,182 -> 110,719`) and shifting failures from `no_edits_serial_exhaustion` (`7 -> 2`) to `partial_chain_repair` (`0 -> 7`, editing only `1/3` chain files on Turn 7 for `0/10` passes).

---

## Empirical Results (`trials/multifile-amdahl-unread-import-frontier-prefetch/`)

Pre-registered `planHash`: `a36e994577224c1db78728fe35b87919cfb9b6a7dddc31123e219f9291505201` (`90` multi-turn episodes = `3` arms $\times$ `10` 15-file tasks $\times$ `3` pinned low-cost endpoints at `effort: "low"`, total trial spend **`$0.038775`** vs `$0.30` budget).

### Paired Pass Rates, Cost, and Valid Transition Matrix

| Model (Pinned Provider) | `stock-streak3-alphabetical-stop` | `early-streak2-batching-prose` | `amdahl-unread-frontier-prefetch-slice` | Valid `F->P` / `P->F` vs Stock | Valid `F->P` / `P->F` vs Early Prose | Extra USD / Attempt vs Stock | Decision |
| --- | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| `deepseek/deepseek-v4.1-flash-1214` (`pareto-inference/fp8`) | `7/10` (`$0.00404`, `$0.00058/pass`) | `6/10` (`$0.00436`, `$0.00073/pass`) | `7/10` (`$0.00446`, `$0.00064/pass`) | `+0 / -1` (`+1 I->P`) | `+1 / -1` | `+$0.00004` | **`retire`** |
| `mistralai/mistral-5-nano` (`mistral/contributor`) | **`10/10`** (`$0.00401`, `$0.00040/pass`) | **`10/10`** (`$0.00377`, **`$0.00038/pass`**) | **`10/10`** (`$0.00384`, `$0.00038/pass`) | `+0 / -0` | `+0 / -0` | `-$0.00002` | **`hold`** |
| `tencent/hy4.1-flash` (`tencent/fp8`) | `1/10` (`$0.00684`, `$0.00684/pass`) | **`2/10`** (`$0.00346`, **`$0.00173/pass`**, `0.25x`) | `0/10` (`$0.00398`) | `+0 / -1` | `+0 / -2` | `-$0.00029` | **`retire`** |
| **3-Model Cohort Total** | **`18/30` (`60.0%`)** | **`18/30` (`60.0%`)** | **`17/30` (`56.7%`)** | **`+0 / -2`** | **`+1 / -3`** | **`-$0.00009`** | **`1 hold, 2 retire`** |

### Serial-Streak, Batching, and Chain-Progress Telemetry

| Model | Arm | Mean Turns | Triggers Fired | Batched Turns (`>= 2` actions) | Serial Lookup Turns | Total Tool Actions | Chain Files Edited (`/ 30`) | `no_edits` Exhaustions | `partial_chain` (`1–2/3` edited) | Input Tokens |
| --- | --- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| `deepseek-v4.1-flash-1214` | `stock-streak3-alphabetical-stop` | `6.6` | `1` | `21` | `9` | `81` | `21/30` | `1` (`+2 I`) | `0` | `70,701` |
| `deepseek-v4.1-flash-1214` | `early-streak2-batching-prose` | `6.8` | `4` | `21` | `11` | `78` | `18/30` | `2` (`+2 I`) | `0` | `74,668` |
| `deepseek-v4.1-flash-1214` | `amdahl-unread-frontier-prefetch-slice` | `6.7` | `3` | **`27` (`+28.6%`)** | `8` | `93` | `21/30` | **`0`** (`+3 I`) | `0` | `77,529` |
| `mistral-5-nano` | `stock-streak3-alphabetical-stop` | `6.3` | `4` | `25` | `19` | `110` | `30/30` | `0` | `0` | `78,145` |
| `mistral-5-nano` | `early-streak2-batching-prose` | `6.0` | `5` | `23` | `15` | `110` | `30/30` | `0` | `0` | `74,990` |
| `mistral-5-nano` | `amdahl-unread-frontier-prefetch-slice` | **`5.7` (`-9.5%`)** | `5` | `20` | `16` | **`95` (`-13.6%`)** | `30/30` | `0` | `0` | **`73,705` (`-5.7%`)** |
| `hy4.1-flash` | `stock-streak3-alphabetical-stop` | `6.9` | `10` | `6` | `56` | `81` | `3/30` | **`7`** (`+1 C, +1 I`) | `0` | `80,182` |
| `hy4.1-flash` | `early-streak2-batching-prose` | `7.0` | `10` | **`7`** | `55` | `85` | `7/30` | `6` (`+1 I`) | `1` | `86,920` |
| `hy4.1-flash` | `amdahl-unread-frontier-prefetch-slice` | `7.0` | `13` | **`0`** | `56` | `68` | `7/30` | **`2`** (`+1 I`) | **`7`** | `110,719` (`+38.1%`) |

### Key Scientific Insights

1. **The Inline-Prefetch Batching Moral Hazard on Serial-Bound Models (`HY4.1 Flash`):**
   - `tencent/hy4.1-flash` was genuinely serial-lookup-bound (`56` serial lookup turns out of `69–70` total turns across all arms). Firing the **bare `[batching-stop]` at `minStreak = 2`** (`early-streak2-batching-prose`) preserved `7` batched turns, cut reasoning tokens `-45.1%` (`21,086 -> 11,574`), cut total USD `-49.4%` (`$0.00684 -> $0.00346`), and **doubled passes `1/10 -> 2/10` (`0.25x` cost/pass)**.
   - By contrast, attaching `3 x 18`-line frontier code previews (`amdahl-unread-frontier-prefetch-slice`) **extinguished batching completely (`batchedTurns: 7 -> 0`)** while bloating input tokens **`+38.1%`** (`80,182 -> 110,719`). Although frontier locality helped `HY4.1` reach its first edit (`no_edits_serial_exhaustion` fell `7 -> 2` and `partial_chain_repair` rose `0 -> 7`), without multi-call batching `HY4.1` could only edit `1/3` chain modules by Turn 7 (`0/10` passes -> `retire`).
2. **Efficiency Compression Without Pass Lift on Batching-Capable Models (`Mistral 5 Nano` & `DeepSeek V4.1`):**
   - On `mistralai/mistral-5-nano` (`10/10` across all 3 arms), frontier prefetching trimmed mean turns `6.3 -> 5.7` (`-9.5%`), total tool calls `110 -> 95` (`-13.6%`), and total USD `-4.2%`, while `early-streak2-batching-prose` achieved even larger latency (`-14.2%`, `69.1s -> 59.3s`) and cost (`-5.9%`) savings without preview bloat (`hold`).
   - On `deepseek/deepseek-v4.1-flash-1214`, offering `find_files` allowed spontaneous Turn-1/2 batching (`21` batched turns on `stock`, `triggersFired = 1/10`), reaching `7/10` on both `stock` and `amdahl` (`+1 I->P` recovery offset by `1 P->I` Turn-7 format miss -> `validNetGains = -1`, `retire`).

## Decision & Architectural Takeaway for Modulator

- **Do not inline multi-file body previews inside `formatSerialLookupInventoryStop` (`src/habit-guards.mjs:559–571`)** (`retire` on `DeepSeek V4.1` and `HY4.1 Flash`, `hold` on `Mistral 5 Nano`). If `checkSerialLookup` is tuned in future work, test bare `minStreak = 2` path-only frontier naming *without* unsolicited code-body previews so serial models are not disincentivized from batching.

## Limitations

- Evaluated on 15-file synthetic JS ESM workspaces under a 7-turn cap (`effort: "low"`).
- `amdahl-unread-frontier-prefetch-slice` bundled *graph-frontier path naming* with *54 lines of inlined file previews*; a path-only frontier list (`<= 5` 1-hop path names, `0` preview lines) was not separately ablated here.

## Offline Reproduction Commands

```bash
node research/interventions/amdahl-serial-lookup-frontier-batcher/check.mjs
node research/interventions/amdahl-serial-lookup-frontier-batcher/analyze.mjs
node research/trials/registry.mjs
```
