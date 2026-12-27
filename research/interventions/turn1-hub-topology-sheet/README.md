# Turn-1 Hub Topology Sheet (`turn1-hub-topology-sheet`)

Prospective multi-turn, multi-file evaluation of a `$0-LLM` (`< 4ms`) **Lynch Wayfinding & Static In-Degree Hub Centrality Fact Sheet** (Kevin Lynch, *The Image of the City*, MIT Press, 1960; Linton C. Freeman, *Social Networks* 1(3):215–239, 1978) inside Modulator's Turn-1 environment fact-sheet builder (`src/env-fact-sheet.mjs`).

---

## Mandatory v2 Multi-File Transfer Gate

1. **Exact Modulator Integration Point:**
   - `src/env-fact-sheet.mjs` — `ENV_FACT_SHEET_MAX_CHARS = 480` (line `10`), `detectRepoMarkers` (lines `62–79`), `collectEnvFactSheet` (lines `93–121`), and `formatEnvFactSheet` / `buildEnvFactSheet` (lines `143–168`).
2. **100% Repo-Agnostic Observable Trigger:**
   - Fires once at session start (`Turn 1`) whenever `buildEnvFactSheet` runs on a workspace checkout containing `package.json` and source directories.
   - Zero LLM tokens, `< 4ms` deterministic static pass (`analyzeWorkspaceTopology` in `hub-topology-sheet.mjs`): reads `package.json` `scripts` keys, groups workspace paths into 2-level directory `districts` (`dir(count)`), and counts static relative ES-module `import`/`export ... from` edges to rank the Top-4 High-In-Degree Hub Modules (`path[in=N]{topExports}`), strictly within `<= 420` characters (inside shipped `ENV_FACT_SHEET_MAX_CHARS = 480` and strictly `<= char-matched-flat-filelist` character length on every workspace).
3. **Multi-File / Multi-Turn Realism:**
   - Evaluated across `90` multi-turn JSON tool-calling episodes (`list_dir`, `read_file`, `grep_files`, `edit_file`, `run_script`, `finish`; up to `4` batched actions/turn, `<= 5` turns/episode) over **`10` disjoint unfamiliar `16`-file multi-directory JavaScript ESM repositories (`160` files total)** where each product ticket couples a high-fan-in primary invariant/guard hub (`inDegree = 6`) in `runtime/`, `platform/`, `kernel/`, `foundation/`, or `packages/` with a secondary shared policy/codec hub (`inDegree = 4`) in `shared/` and a domain service (`inDegree = 2`) in `services/`.
4. **3-Mutant Grader Audit (`check.mjs`):**
   - Verified offline before freezing `planHash = b8427b931ba41356a7cc0e749357f75fc5b29aeefc8dcf56a7907cc04663b759`: all `10/10` multi-file reference patches pass (`100%`), verifier-script tampering fails (`0%`), all `30/30` realistic buggy multi-file mutants (missing primary `[in=6]` hub, missing secondary `[in=4]` hub, and collateral sibling-importer regressions) fail (`0%`), and all `30/30` rendered fact sheets satisfy `lynchSheet.length <= flatSheet.length <= 420`.

---

## 1. What Problem Did We Observe in Real Modulator Multi-File Runs?

In `src/env-fact-sheet.mjs` (lines `62–168`), `detectRepoMarkers` inspects `package.json` and emits only `repo: node`, using `~136` characters of its `480`-character `ENV_FACT_SHEET_MAX_CHARS` budget to print OS/arch/Node, `tmpdir`, and `git` HEAD while discarding:
1. Runnable verification script names in `package.json` (`verify:payouts`, `check:quotas`, `audit:leases`, etc.),
2. Unfamiliar 2-level directory districts (`foundation/`, `kernel/`, `packages/`, `platform/`, `runtime/`, `services/`, `shared/`, `verifiers/`), and
3. Shared contract/invariant hub modules (`inDegree = 6`) that silently clamp or reject values across `6` direct importers.

Under bounded turn budgets (`<= 5` turns), unguided agents spend Turns 1–2 on `list_dir(".")`, `read_file("package.json")`, and subfolder exploration, then patch only the local domain handler or run out of turns before updating the shared `[in=6]` contract hub. Meanwhile, dumping a flat alphabetical file list fills the character budget with early alphabetical leaf directories (`adapters/*`, `bridges/*`, `clients/*`) without distinguishing a `1`-importer adapter from a `6`-importer invariant hub.

## 2. What Domain Principle Did We Transfer, and Why Should It Help?

In urban cognitive mapping, **Kevin Lynch (1960, *The Image of the City*)** showed that rapid orientation in an unfamiliar environment depends not on an exhaustive street index, but on a compact legibility map of **districts** (coarse spatial regions) and **nodes/hubs** (high-traffic convergence junctions), formalized in directed graphs by **Freeman (1978) In-Degree Centrality**.

Listing scripts, directories and up to four hubs within 420 characters could help agents find shared contracts earlier. We measured discovery calls and first-turn hub reads to see whether that happened.

## 3. How Did We Test It Against Both Shipped Baseline and a Character-Matched Active Control?

- **Pre-registered trial:** `trials/multifile-lynch-hub-centrality-fact-sheet/plan.json` (`planHash = b8427b931ba41356a7cc0e749357f75fc5b29aeefc8dcf56a7907cc04663b759`, `seed = 19601978`, `repeats = 1`, `90` paired multi-turn episodes across `3` pinned OpenRouter routes at `effort: low`, `allow_fallbacks: false`).
- **Disjoint Scratch Calibration Gate:** Verified prior to freezing `plan.json` on `2` strictly disjoint 16-file unfamiliar repositories (`cal-bg2-rebate-hub-3000bps`, `cal-bg2-ingress-payload-cap-64k`), where `stock-env-fact-sheet` scored `2/6` (`33.3%`, `0` cutoffs).
- **Arms (`<= 420` chars on every workspace):**
  1. `stock-env-fact-sheet` (`primary[0]`): Exact `formatEnvFactSheet(baseFacts, { maxChars: 420 })` from `src/env-fact-sheet.mjs`.
  2. `char-matched-flat-filelist` (`$0-LLM` active control): Compact host/git header + alphabetical flat workspace file list truncated cleanly at `<= 420` chars.
  3. `lynch-hub-topology-sheet` (`primary[1]`): `$0-LLM` (`< 4ms`) compact host/git header + `package.json` `scripts:` + 2-level `districts:` + Top-4 static `in-degree` `hubs:` (`lynchSheet.length <= flatSheet.length <= 420` on `10/10` tasks).

### Differences from the plan and limits of the comparison

The frozen plan describes seven direct importers of the primary hub. All ten workspaces have six. Each secondary hub has four. The topology header matched the flat list in length on every task (394–420 characters).

The flat list counted omitted files before removing the last path to fit the suffix. That understated the count by one on three tasks. The payout task showed four omitted files instead of five, the incident task showed three instead of four, and the JWT task showed two instead of three. The original control is preserved for reproduction. The observations cannot separate the effect of the inaccurate count from the effect of the listing format.

### Paired Multi-File Results (`10` 16-File Workspaces × `3` Models = `90` Episodes)

| Model (`route`, `effort: low`) | `stock-env-fact-sheet` | `char-matched-flat-filelist` | `lynch-hub-topology-sheet` | Valid `F->P` / All Gains / Losses vs Stock | Valid `F->P` / All Gains / Losses vs Flat | Mean Discovery Calls (`Stock -> Flat -> Lynch`) | Turn-1 Hub Reads (`Stock -> Flat -> Lynch`) | Cost / Pass (`Stock -> Flat -> Lynch`) | Decision |
| --- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| `deepseek/deepseek-v4.1-flash-1214` (`pareto-inference/fp8`) | `1/10` (`10%`) | `4/10` (`40%`) | **`7/10` (`70%`)** | **`+3` / `+6` / `0`** | `+3` / `+5` / `2` | `2.1 -> 3.6 -> 2.8` (`-22.2%` vs flat) | `0 -> 0 -> 0` | **`$0.00200 -> $0.00088 -> $0.00052` (`0.26x`)** | **`ADVANCE`** |
| `mistralai/mistral-5-nano` (`mistral/contributor`) | `9/10` (`90%`) | `10/10` (`100%`) | **`10/10` (`100%`)** | `+1` / `+1` / `0` | `0` / `0` / `0` | **`2.5 -> 1.6 -> 1.5` (`-40.0%` vs stock)** | **`0 -> 7 -> 16`** | `$0.00028 -> $0.00033 -> $0.00031` (`-6.1%` vs flat) | **`HOLD`** *(ceiling `9->10`)* |
| `tencent/hy4.1-flash` (`tencent/fp8`) | `0/10` (`0%`) | `0/10` (`0%`) | **`1/10` (`10%`)** | `+1` / `+1` / `0` | `+1` / `+1` / `0` | `3.3 -> 6.5 -> 4.5` (`-30.8%` vs flat) | `0 -> 0 -> 0` | `null -> null -> $0.00172` | **`HOLD`** *(net `+1`)* |
| **Cohort Total (`30` paired builds/arm)** | **`10/30` (`33.3%`)** | **`14/30` (`46.7%`)** | **`18/30` (`60.0%`)** | **`+5` valid (`+8` all) / `0` losses** | **`+4` valid (`+6` all) / `2` losses** | **`79 -> 117 -> 88` total (`-24.8%` vs flat)** | **`0 -> 7 -> 16`** | **`$0.00056 -> $0.00059 -> $0.00047` (`-15.4%`)** | **`1 ADVANCE, 2 HOLD, 0 RETIRE`** |

### Mechanistic Findings & Cost Accounting

- **Zero Losses Across All 30 Paired Episodes (`10/30 -> 18/30`, `+80%` relative pass lift):** `lynch-hub-topology-sheet` suffered **`0` regressions** vs `stock-env-fact-sheet` across all three models while beating `char-matched-flat-filelist` (`14/30 -> 18/30`) at equal header lengths. Against the flat list, four failures and two invalid responses became passes. Two passes were lost, leaving four net passes and two net valid gains.
- **`deepseek-v4.1-flash-1214` `7x` Pass Rescue (`1/10 -> 4/10 -> 7/10`, `ADVANCE` at `0.26x` Cost/Pass):** Under `stock-env-fact-sheet`, `DeepSeek V4.1 Flash` applied only `2` total edits across `10` episodes (`5` `missed_primary_hub_contract` failures + `4` turn-exhaustion invalids). `char-matched-flat-filelist` partially helped (`4/10`) but still missed the late-alphabetical primary contract hubs (`runtime/`, `platform/`, `packages/`) `4` times. `lynch-hub-topology-sheet` reduced `missed_primary_hub_contract` on `DeepSeek` from **`5 -> 4 -> 1` (`-80%`)**, raised applied workspace edits **`2 -> 11 -> 16`**, and cut cost-per-pass by **`-73.8%`** vs `stock` (`$0.00200 -> $0.00052`) and **`-40.4%`** vs `flat` (`$0.00088 -> $0.00052`).
- **Discovery calls and first-turn hub reads.** Agents made `79` discovery calls with the stock header, `88` with the topology sheet and `117` with the flat list (`3.3 -> 6.5` discovery calls/episode on `HY4.1 Flash`). `lynch-hub-topology-sheet` cut discovery calls by **`-24.8%`** vs `flat` (`117 -> 88`), and on `mistral-5-nano` (`10/10 = 100%`) jumped direct **Turn-1 hub reads from `0` (`stock`) and `7` (`flat`) to `16`**, finishing in fewer turns (`5.0 -> 4.9 -> 4.6`), `-27.6%` fewer file reads (`58 -> 42`), and `-13.1%` fewer input tokens than `flat`.
- **Total Trial Spend:** **`$0.022332`** across all `90` multi-turn episodes (`445` pinned API calls, well below the `$0.30` budget).

## 4. What Are the Limitations, Failure Modes, and Nearby Reversal Regimes?

- **`effort: low` Action-Latency Bottleneck on `tencent/hy4.1-flash`:** Within a strict `5`-turn ceiling at `effort: low`, `HY4.1 Flash` spent its turns reading files (`51 -> 75 -> 74` reads) rather than transitioning to `edit_file` (`0 -> 0 -> 2` edits, `0/10 -> 0/10 -> 1/10`), showing that static Turn-1 topology maps cannot substitute for turn-budget pacing on non-editing exploration loops.
- **Nearby Reversal Regime (Dynamic Reflection / Zero-Fan-In Leaf Scripts):** In repositories wired via runtime string-based dependency injection, filesystem plugin globbing, or standalone `inDegree = 0` CLI leaf scripts where static ES-module `import` declarations do not reflect runtime coupling, static in-degree hub ranking provides no localization advantage over `grep_files` or task-keyword file search.

## Offline Verification & Reproduction

```bash
node research/interventions/turn1-hub-topology-sheet/check.mjs
node research/interventions/turn1-hub-topology-sheet/analyze.mjs
node research/trials/registry.mjs
```
