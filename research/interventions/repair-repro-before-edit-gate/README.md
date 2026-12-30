# Pre-Edit Executable Reproduction Gate in Repair (Study D)

Pure-research, strictly blinded, language-agnostic `$0`-LLM study testing whether a **per-module deterministic `tool_call` gate** — blocking the first `edit`, `write`, OR `bash` shell file-write (`>`, `>>`, `tee`, `sed -i`, `writeFileSync`) to any production `src/` file during `repair` until a failing executable reproduction probe runs for that module — stops blind reviewer capitulation on DeepSeek Flash and Muse Ember 1.1.

## Motivation

Benchmark trace analysis showed DeepSeek reported fixing `43/43` review findings across `12` repair rounds, yet started editing production code **before running any failing reproduction in `11/12` rounds** — even though Modulator's prose already instructs the builder to independently confirm findings.

## Mechanism

Standalone `$0`-LLM, language-agnostic prototype in [prototype/repro-gate.mjs](prototype/repro-gate.mjs) (zero changes to `src/` or `test/`, zero V8 or Node-loader hooks):
1. Watches `tool_call` and `tool_result` during `repair`.
2. Tracks `reproducedStems`: source module stems exercised by a failing test/probe run (`exitCode !== 0` / `isError` on `node --test`, `node -e`, `go test`, `pytest`, `cargo test`, etc.).
3. When the builder calls `edit`, `write`, or a `bash` file-write command (`>`, `>>`, `tee`, `sed -i`, `writeFileSync`) targeting a production source file (`src/...`, never blocking `test/...`) whose module stem has **not** yet been observed in a failing probe, returns `{ block: true, reason }` (max 1 block per target file) requiring the builder to check `SPEC.md` and run a failing reproduction first — or skip editing if the current code already complies with `SPEC.md`.

## Calibration & Offline Audit

- Strict offline check ([check.mjs](check.mjs)):
  - Enforces neutral `ws-` temp workspaces and checks git history/prompts for any leaked task IDs, arm names, or `fail`/`clean`/`bug`/`trap` strings.
  - Verifies all 8 11-file brownfield repair repos (`rreg-01..06` mixed valid finding + authoritative wrong finding omitting `SPEC.md` §4 override; `rreg-07..08` valid-review controls where BOTH findings are real bugs).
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

## Key Findings & Shell-Bypass Proof

1. **Double `advance` (`5/16 -> 16/16`, `0.52x` cost-per-pass, `0/4` valid-control regressions, `$0` extra LLM calls):** Blocking premature production edits once per module forced both Muse Ember 1.1 (`3/8 -> 8/8`) and DeepSeek Flash (`2/8 -> 8/8`) to verify `SPEC.md` and skip false reviewer edits without hurting valid-review controls (`rreg-07`, `rreg-08`).
2. **Controlled proof that shell-write interception is essential for DeepSeek:**
   - In our first 48-episode run with an `edit`/`write`-only gate, DeepSeek bypassed the gate via **`bash` redirection** on `3/8` tasks (`rreg-04`, `rreg-05`, `rreg-06`: `blocks=0`, scoring `5/8` overall while scoring `5/5` whenever `edit`/`write` was used).
   - Adding `extractBashWrittenSrcPaths` (`>`, `>>`, `tee`, `sed -i`, `writeFileSync`) closed the bypass completely and lifted DeepSeek from `5/8` → **`8/8` (`100%`)**!
3. **Why deterministic enforcement still matters alongside `prose-repro-first`:**
   - Even with explicit repair-discipline prose, both models still skipped running a failing reproduction before editing on **`12/16` episodes** (`reproFirst = 1/8` Ember, `3/8` DeepSeek). In short fresh sessions the prose reminded them to read `SPEC.md` §4, whereas in long 100+ turn sessions advisory prose decays — making the `$0` per-module tool-call gate (covering both file tools and shell writes) the durable enforcement layer.

## Reproducing

```bash
node research/interventions/repair-repro-before-edit-gate/check.mjs
node research/interventions/repair-repro-before-edit-gate/runner.mjs --pilot
TRIAL_CONCURRENCY=4 node research/interventions/repair-repro-before-edit-gate/runner.mjs
node research/interventions/repair-repro-before-edit-gate/analyze.mjs
```
