# Study 24: Repair-Boundary Purity & Structured CLI Stdout Contract Audit

- **Status:** `advance` (`meta/muse-ember-1.1`: **+4 net gains, 0 losses**; `deepseek/deepseek-flash`: **+5 net gains, 0 losses**; **0.0% control FP**)
- **Intervention Slug:** `repair-boundary-purity-and-stdout-contract-audit`
- **Delivery Mode:** `$0` pre-F0 / post-repair **1-bullet green-test advisory** (`tool_result` on first green test run, `max 1` delivery) and/or evidence-backed isolated-reviewer block — **zero mandatory builder finish-refusal holds**.

## Problem & Motivation

During post-F0 review-repair cycles, fixes frequently satisfy in-process unit tests while silently regressing two process-boundary contracts that unit tests never observe:

1. **Sub-check A (`cli_structured_stdout_subprocess_gap`):** A structured-stdout CLI entry point (`--format json` / JSON serialization on `stdout`) is paired with child-project/subproject manifest evaluation or shell-quietness swapping, while tests only invoke internal functions in-process (or slice prefix lines before parsing). When invoked from a clean child process on a multi-project workspace, build banners or lifecycle output leak onto `stdout` ahead of JSON and break strict CLI consumers.
2. **Sub-check B (`lazy_import_or_process_state_purity_gap`):** A function-local or global-cached lazy import (`global _mod; if _mod is None: import ...`, `let _helper = null; ... require(...)`, or delta-added indented imports relative to `F0`) is introduced inside a runtime governed by an explicit loaded-module / process-state purity contract (`sys.modules` / `require.cache` unchanged across lifecycle). Warm in-process tests already have the module loaded and pass, while a fresh cold subprocess observes an unexpected module-set delta.

## Mechanism (`prototype/boundary-purity-audit.mjs`)

A standalone, QuickJS-safe, zero-LLM static diff/workspace auditor (`detectBoundaryPurityAndStdoutContract`):

- **Sub-check A (`cli_structured_stdout_subprocess_gap`):**
  - Detects when production code (or bounded repo CLI entry points discovered under `cwd`) pairs structured JSON `stdout` output with child-project/subproject manifest evaluation or shell output/quietness handling.
  - Checks whether diff tests execute the public CLI via a real subprocess (`System.cmd`, `execFileSync`, `spawnSync`, `subprocess.run`, `exec.Command`, `Command::new`) and directly parse the **entire raw stdout** (`JSON.parse(stdout)`, `json.loads(stdout)`, `Jason.decode!(stdout)`, `json.Unmarshal(stdout, ...)`, `serde_json::from_str(stdout)`) without slicing or regex-stripping leading lines.
- **Sub-check B (`lazy_import_or_process_state_purity_gap`):**
  - Gates strictly on an explicit module-set / process-state purity contract in `SPEC.md`, tests, or production code (`sys.modules`, `require.cache`, unchanged loaded-module set, process-state purity).
  - Flags global-cached lazy imports (`global _x; if _x is None: import ...` / `let _x = null; ... require(...)`) or delta-added indented lazy imports introduced after `beforePatchText` (`F0`), when tests lack a cold-subprocess purity check snapshotting `sys.modules` / `require.cache` before and after the lifecycle.
- **Language-safe comment/string stripping:** Supports C/JS/TS/Java/Go/Rust/Python/Elixir comments and strings (with `isRust` lifetime guard scoped exclusively to `.rs` files).

## Offline Verification (`check.mjs`)

`node research/interventions/repair-boundary-purity-and-stdout-contract-audit/check.mjs` verifies four gates (~3.3s):

| Gate | Scope | Result |
|---|---|---|
| **Benchmark token and comment checks** | Prototype and task sources, plus F0 workspace files | **0** listed benchmark tokens in the sources and **0** explicit `BUG:` markers in F0 files |
| **Synthetic Matrix** | 16 fixtures across 5 languages (JS/TS, Python, Go, Elixir, Rust) | **TP=8, FP=0, TN=8, FN=0** (100% precision & recall) |
| **Executable Workspaces** | 8 multi-file brownfield repos (Node ESM, Python 3, Go) | **6/6** targets flagged live & failing hidden oracles; **2/2** controls silent & passing |
| **Archived Real-Run Replay** | 67 real archived patches (`010` + `009`, Ember + DeepSeek, `F0` vs `final`) | **TP=2** on both regressed targets (both **clean at F0**, flagged only on regressed final patch); **FP=0 / TN=65 (0.0% FP)** across all non-target and `6/6` control runs |

## Live Paired Executable Trial (`trials/brownfield-blinded-boundary-purity-audit/`)

- **Design:** 8 multi-file brownfield workspaces (3 Sub-check A CLI stdout leaks across Node/Python/Go, 3 Sub-check B lazy-import purity leaks across Python/Node, 2 clean controls) × 2 arms (`stock` vs `repair-boundary-purity-and-stdout-contract-audit`) × 2 pinned endpoints (`meta/muse-ember-1.1`, `deepseek/deepseek-flash`) = **32 episodes**.
- **Prompt blinding** applied to the request for formatter coverage and a green test suite. All arms and tasks received the same request. The workspace specifications disclosed the relevant contracts and explicitly labeled both controls.
- **Difficulty Calibration:** A 4-task stock pilot ran first (`1/8 = 12.5%` stock pass rate, `$0.01427`) before launching the full 32-episode trial.
- **Delivery Policy:** In the treatment arm, `detectBoundaryPurityAndStdoutContract` ran on the first green test `tool_result` and appended at most **1** advisory bullet (`notesDelivered <= 1`, **0 finish holds**).

### Results (`$0.06927` total spend across 32 episodes)

The runner counted a test as discriminating when the repaired workspace passed grading and copying the changed tests onto the original F0 workspace caused its suite to fail. The recorded flag does not identify the failing assertion or establish that the test launched a subprocess.

| Model | Arm | Pass | Sub-check A (CLI Stdout) | Sub-check B (Cold Purity) | Controls Preserved | Control False Prompts | Discriminating Tests | Net Gains / Losses | Turns | Spend | Verdict |
|---|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---|
| `meta/muse-ember-1.1` | `stock` | 2/8 | 0/3 | 0/3 | 2/2 | 0/2 | 0/6 | — | 74 | $0.00771 | — |
| `meta/muse-ember-1.1` | `audit` | **6/8** | **3/3** | **1/3** | **2/2** | **0/2** | **4/6** | **+4 / 0** | 94 | $0.01503 | **`advance`** |
| `deepseek/deepseek-flash` | `stock` | 2/8 | 0/3 | 0/3 | 2/2 | 0/2 | 0/6 | — | 41 | $0.01622 | — |
| `deepseek/deepseek-flash` | `audit` | **7/8** | **3/3** | **2/3** | **2/2** | **0/2** | **4/6** | **+5 / 0** | 62 | $0.03031 | **`advance`** |
| **Combined** | **stock → audit** | **4/16 → 13/16** | **0/6 → 6/6** | **0/6 → 3/6** | **4/4 → 4/4** | **0/4 (0.0%)** | **0/12 → 8/12** | **+9 / 0** | **115 → 156** | **$0.06927** | **`advance`** |

### Error Analysis & Promotion Notes

- **Sub-check A (CLI Stdout Contract):** Rescued **6/6 (100%)** across Node ESM, Python 3, and Go on both Ember 1.1 (`3/3`) and DeepSeek Flash (`3/3`), with failing F0 test replays in all six cases (`disc=true`).
- **Sub-check B (Cold-Process Module-Set Purity):** Fired accurately on **6/6 (100%)** treatment episodes (`trig=true`) and rescued **3/6** (`1/3` Ember, `2/3` DeepSeek). In the 3 remaining misses, the non-coercive 1-bullet advisory did not force a fix (consistent with zero mandatory finish-refusal holds), and no regressions or turn-cap cutoffs occurred (`0` `C`, `0` `I`, `0` losses).
- **Zero Control Friction:** Triggered on **0/4 (0.0%)** control episodes and preserved **4/4 (100%)** clean controls.
- **Promotion Recommendation:** Ready for promotion as a `$0` pre-F0 / post-repair 1-bullet green-test advisory (`max 1` delivery) and/or evidence-backed isolated-reviewer block for both `meta/muse-ember-1.1` and `deepseek/deepseek-flash`, keeping `0` mandatory builder finish-refusal holds.

## Reproducing

```bash
# Offline gate: synthetic matrix + 8 executable workspaces + archived 010/009 replay
node research/interventions/repair-boundary-purity-and-stdout-contract-audit/check.mjs

# Live 4-task stock difficulty pilot
node research/interventions/repair-boundary-purity-and-stdout-contract-audit/runner.mjs --pilot

# Full 32-episode blinded paired trial + analysis
TRIAL_CONCURRENCY=6 node research/interventions/repair-boundary-purity-and-stdout-contract-audit/runner.mjs
node research/interventions/repair-boundary-purity-and-stdout-contract-audit/analyze.mjs
```
