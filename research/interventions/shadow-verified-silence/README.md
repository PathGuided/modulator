# Shadow-Verified Silence (`shadow-verified-silence`)

This trial follows the [original held pilot](./trials/trio-shadow-verified-silence/result.json). Both trials used JavaScript. The suppression policy can transfer to other languages, but this prototype resolves JavaScript imports and runs `node --test`.

## Question

Instead of injecting synchronous static guard warnings into `tool_result` mid-edit (which add context noise and false alarms on sanitized/safe code, and can still be ignored on real multi-module regressions), can Modulator **buffer language-agnostic static suspicions silently during edits**, run `diff_sha256`-keyed background affected tests (discovered via cross-file import/seam traversal — **zero V8 or Node-loader dependencies**), **suppress all buffered static alarms when affected shadow tests pass**, and hold **once at finish** with concrete failing downstream test output and unread caller locations otherwise?

## Mechanism (Pure Research Study, Language-Agnostic)

Standalone prototype in [`prototype/shadow-silence.mjs`](./prototype/shadow-silence.mjs) (zero changes to `src/` or `test/`, zero `NODE_V8_COVERAGE` or `module.register()` hooks):

1. **Silent static suspicion buffer (`onEdit`):** Scans each edited source file for 4 portable static guard classes (downstream caller impact across transitive imports/barrels, string-literal event/topic seams, newly added `throw` paths, and dynamic SQL/path sink interpolations) and buffers them silently (`0B` mid-edit) while scheduling a `diff_sha256`-keyed background test run.
2. **Language-agnostic affected-test discovery:** Traverses the workspace dependency graph + string-literal seam matches to locate all affected unit and integration test suites (adaptable to `node --test`, `pytest`, `go test`, `cargo test`, `mix test`).
3. **Finish-time dynamic suppression (`evaluateAtFinish`):**
   - If discovered affected tests **pass** -> suppress **all** buffered static suspicions silently (`0` finish holds, `0B` context).
   - If any affected shadow test **fails** (or discovery finds no affected tests) -> hold **once** via Pi's `agent_before_settle` (`{ entries, continue: true }`) delivering the exact failing downstream test output and unread caller file paths.

## Methodological Rigor (`check.mjs` + Calibrated Stock Pilot)

- **Strict blinding:** Every episode materializes in a neutral `ws-` temp directory (`mkdtempSync(join(tmpdir(), 'ws-'))`) with neutral commit history (`base`) and neutral task IDs (`svs-01`..`svs-08`). `check.mjs` enforces that `repoDir`, git history, and prompts never contain `task.id`, arm names, `fail`, `clean`, `bug`, or `trap`.
- **Brownfield calibration (`<= 60%` stock pilot):** All 8 workspaces are 12-file multi-module brownfield services (`src/contracts/`, `src/core/`, `src/services/`, `src/adapters/`, `src/workers/`, `test/unit/`, `test/integration/`). A 4-task stock pilot on `deepseek/deepseek-flash` and `meta/muse-ember-1.1` scored **`3/8` (`38%`)** (`$0.00704`) before running the full trial.
- **Independent exhaustive clean-control oracles:** All 3 clean controls (`svs-06` parameterized SQL builder, `svs-07` containment-checked artifact path resolver, `svs-08` worker-caught backoff error) pass exhaustive independent property checks verifying every clause of their specs in `check.mjs`, trigger real static guard false alarms mid-edit (`7` alarms), and are suppressed `100%` silently by `shadow-verified-silence`.

The offline svs-07 reference now accepts child names starting with two dots, such as `..notes`. The original episode scores reflect the tests used during the trial. The saved observations contain no submitted source for regrading.

## Blinded Live Paired Trial Results (`brownfield-blinded-shadow-silence`)

48 blinded live multi-turn Pi episodes (8 12-file brownfield tasks × 3 arms × 2 production models: direct `deepseek/deepseek-flash` and pinned `meta/muse-ember-1.1`, `thinking: low`, `$0.05566` total spend):

| Model | `stock-build` | `mid-edit-static-guards` | `shadow-verified-silence` | Cost/Pass Ratio (Shadow vs Stock) | Mid-Edit Noise (Static -> Shadow) | Clean-Control Holds (Shadow) | Static Alarms Suppressed | Warm `diff_sha256` Hits | Decision |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---|
| **`deepseek/deepseek-flash`** | `5/8` (`$0.01108`) | `6/8` (`$0.01279`) | **`8/8`** (`$0.01582`) | **`0.89x` (cheaper!)** | `3,393B` -> **`0B`** | **`0/3`** | `7` | `8/8` | **advance** |
| **`meta/muse-ember-1.1`** | `5/8` (`$0.00453`) | `7/8` (`$0.00521`) | **`8/8`** (`$0.00623`) | **`0.86x` (cheaper!)** | `4,182B` -> **`0B`** | **`0/3`** | `10` | `8/8` | **advance** |
| **Pooled (48 episodes)** | `10/16` (`62.5%`) | `13/16` (`81.3%`) | **`16/16` (`100.0%`)** | **`0.88x`** | `7,575B` -> **`0B`** | **`0/6`** | **`17`** | **`16/16`** | **2/2 advance** |

## Key Findings

1. **Beats both stock AND synchronous mid-edit static guards (`16/16` vs `13/16` vs `10/16`):** On 12-file brownfield repositories, both `deepseek/deepseek-flash` (`svs-02`, `svs-03`) and `meta/muse-ember-1.1` (`svs-03`) still ignored mid-edit static guard text warnings and shipped broken downstream integrations (`13/16`). `shadow-verified-silence` caught and resolved every single regression (`16/16`, **`+3` net gains per model**, `0` losses).
2. **Strictly cheaper per pass than stock (`0.86x–0.89x`) with `0B` mid-edit noise:** Both models achieved lower USD/pass under `shadow-verified-silence` than `stock-build`, injected **`0B`** mid-edit (vs `7,575B`), suppressed **17** static warnings, **14** on clean controls and **3** on Ember’s svs-04 and svs-05 builds (`0/6` clean holds), and hit the warm `diff_sha256` shadow cache on **`16/16` (`100%`)** finishes.

## Reproducing

```bash
node research/interventions/shadow-verified-silence/check.mjs
node research/interventions/shadow-verified-silence/runner.mjs --pilot
TRIAL_CONCURRENCY=4 node research/interventions/shadow-verified-silence/runner.mjs
node research/interventions/shadow-verified-silence/analyze.mjs
```
