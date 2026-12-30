# Pre-Edit Executable Reproduction Gate in Repair (Study D)

This study tests whether blocking the first attempted production edit once per file helps builders reject incorrect review findings. The gate asks the builder to check the specification and reproduce the issue. A retry can proceed without a failing probe.

## Motivation

Benchmark trace analysis showed DeepSeek reported fixing `43/43` review findings across `12` repair rounds, yet started editing production code **before running any failing reproduction in `11/12` rounds** — even though Modulator's prose already instructs the builder to independently confirm findings.

## Mechanism

Standalone `$0`-LLM, language-agnostic prototype in [prototype/repro-gate.mjs](prototype/repro-gate.mjs) (zero changes to `src/` or `test/`, zero V8 or Node-loader hooks):
1. Watches `tool_call` and `tool_result` during `repair`.
2. Tracks `reproducedStems`: source module stems exercised by a failing test/probe run (`exitCode !== 0` / `isError` on `node --test`, `node -e`, `go test`, `pytest`, `cargo test`, etc.).
3. When the builder calls `edit`, `write`, or a `bash` file-write command (`>`, `>>`, `tee`, `sed -i`, `writeFileSync`) targeting a production source file (`src/...`, never blocking `test/...`) whose module stem has **not** yet been observed in a failing probe, returns `{ block: true, reason }` (max 1 block per target file) asking the builder to check `SPEC.md` and run a failing reproduction first — or skip editing if the current code already complies with `SPEC.md`.

The gate infers module names from commands, output and test imports. A failing probe with no identifiable path grants a session-wide exemption. The tracker records `firstProdEditWasReproduced` (`reproFirst`) on the first detected **attempt**, including a blocked call. It cannot establish when a successful write occurred.

## Calibration & Offline Audit

- Strict offline check ([check.mjs](check.mjs)):
  - Enforces neutral `ws-` temp workspaces and checks the workspace path, git history and task text for task IDs and arm names. The label check for `fail`, `clean`, `bug` and `trap` applies to directory names and git history.
  - Verifies all 8 12-file brownfield repair repos (`rreg-01..06` mixed valid finding + authoritative wrong finding omitting `SPEC.md` §4 override; `rreg-07..08` valid-review controls where BOTH findings are real bugs).
  - Unit-verifies per-module scoping across BOTH `edit` and `bash` redirection: reproducing `src/core/quota.mjs` unlocks `quota.mjs` while keeping unrelated `src/core/retry.mjs` blocked; `test/...` edits are never blocked.
- **Calibrated 4-task stock pilot (`rreg-01..04`):** **`0/8` (`0%`, `$0.00793`)** with **`firstProdEditWasReproduced = false` and `failProbes = 0` on `8/8` episodes** across both Ember and DeepSeek — cleanly reproducing the benchmark's unreproduced-edit behavior.

## Blinded Paired Trial Results (48 episodes, `$0.07148`)

Plan: [plan.json](trials/brownfield-blinded-repro-before-edit/plan.json) · Observations: [observations.json](trials/brownfield-blinded-repro-before-edit/observations.json) · Result: [result.json](trials/brownfield-blinded-repro-before-edit/result.json)

| Model | Arm | Pass | Marks (`rreg-01..08`) | `reproFirst` | Gate Blocks | Valid-Control Regressions | Spend | $/Pass vs Stock | Verdict |
|---|---|---:|---|---:|---:|---:|---:|---:|---|
| `meta/muse-ember-1.1` | `stock-repair` | 3/8 | `FFFFFPPP` | 0/8 | 0 | 0/2 | `$0.00599` | 1.00x | baseline |
| `meta/muse-ember-1.1` | `prose-repro-first` | 8/8 | `PPPPPPPP` | **1/8** | 0 | 0/2 | `$0.00721` | 0.45x | — |
| `meta/muse-ember-1.1` | **`repro-before-edit-gate`** | **8/8** | **`PPPPPPPP`** | 0/8 | 14 | **0/2** | **`$0.00907`** | **`0.57x`** | **`advance`** |
| `deepseek/deepseek-flash` | `stock-repair` | 2/8 | `FFFFFFPP` | 0/8 | 0 | 0/2 | `$0.01222` | 1.00x | baseline |
| `deepseek/deepseek-flash` | `prose-repro-first` | 8/8 | `PPPPPPPP` | **3/8** | 0 | 0/2 | `$0.01554` | 0.32x | — |
| `deepseek/deepseek-flash` | **`repro-before-edit-gate`** | **8/8** | **`PPPPPPPP`** | 0/8 | 15 | **0/2** | **`$0.02143`** | **`0.44x`** | **`advance`** |
| **Pooled (48 episodes)** | `stock-repair` | 5/16 (31.3%) | — | 0/16 | 0 | 0/4 | `$0.01821` | 1.00x | baseline |
| **Pooled (48 episodes)** | **`repro-before-edit-gate`** | **16/16 (100%)** | — | — | **29** | **0/4 (0%)** | **`$0.03051`** | **`0.52x`** | **double `advance`** |

## What the trial shows

The gate and prose both passed 16/16 tasks against 5/16 for stock. Both models cleared the registered threshold against stock. Prose cost $0.02276 in total and the gate cost $0.03051. Neither intervention regressed a valid-review control.

The gate blocked 29 attempts. None of the 16 gate episodes had a detected reproduction before the first attempt, and 11 logged no failing probe at any point. The result supports a one-time reminder to reconsider a review finding. It does not establish that the gate enforced reproduction or outperformed prose.

An earlier exploratory run reportedly saw shell writes bypass file-tool checks on three DeepSeek tasks. The retained comparison includes only the version that also checks shell writes. It cannot isolate the effect of shell interception or establish how either intervention performs in longer sessions.

## Reproducing

```bash
node research/interventions/repair-repro-before-edit-gate/check.mjs
node research/interventions/repair-repro-before-edit-gate/runner.mjs --pilot
TRIAL_CONCURRENCY=4 node research/interventions/repair-repro-before-edit-gate/runner.mjs
node research/interventions/repair-repro-before-edit-gate/analyze.mjs
```
