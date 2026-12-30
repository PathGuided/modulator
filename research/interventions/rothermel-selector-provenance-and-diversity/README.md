# Rothermel Selector Provenance, Depth-3 Fast-Unittest Traversal & Subsystem-Diverse Batching (Study 1)

## Motivation

In Microbenchmark 002 (`run-2026-12-30` on Conan, T59 / T96–97), Ember edited `conan/internal/model/dependencies.py` (`NodeDeps.from_node`) and ran only its local unit tests. A 2-hop downstream consumer (`conan/tools/cmake/toolchain/toolchain.py`) broke its `unittest.mock.Mock` fixture (`test/unittests/tools/cmake/test_cmaketoolchain.py`).

Inspecting [`src/adapters/pi/rothermel-verify.mjs`](../../../src/adapters/pi/rothermel-verify.mjs) revealed **three structural defects** in `selectAffectedPythonTests`:

1. **450-file scan starvation (line 612):** `const files = [...orderedTests, ...prioritizedSources].slice(0, 450);` places test files *ahead* of production source files in a single 450-file slice. In a 550-test-file repository like Conan, `orderedTests` consumes nearly the entire budget, dropping `conan/tools/**` source files before their imports are even parsed!
2. **Depth-2 BFS cap (line 626):** `if (depth >= 2) continue;` drops 3-hop chains (`model -> graph -> tools -> test`).
3. **Alphabetical top-5 eviction (line 649):** `return [...selected].sort().slice(0, 5);` sorts affected tests alphabetically, so `test/unittests/client/*` and `test/unittests/model/*` systematically evict `test/unittests/tools/*` — even when `tools/*` is reachable!

## Cross-Language Audit of `src/adapters/pi/rothermel-verify.mjs`

| Language | Current `rothermel-verify.mjs` behavior | Starvation / Eviction Risk | Recommended Parity Fix |
| :--- | :--- | :--- | :--- |
| **Python** (`L545–653`) | Single `.slice(0, 450)` puts `orderedTests` ahead of `prioritizedSources`; `depth >= 2`; alphabetical `.sort().slice(0, 5)`. | **High (reproduced on Conan):** Drops `conan/tools/**` sources and alphabetically evicts `tools/*` tests. | Separate source & test scan budgets (full `.py` import-header scan), depth-3 fast-unittest traversal, `git diff` symbol/Mock caller boost, subsystem-diverse round-robin batching (up to 12 fast unit tests in 1 command). |
| **JS / TS** (`L700–797`) | No 450-file scan cap (reads all files in repo), **but** still uses alphabetical `.sort().slice(0, 5)` at `L751–756` and `depth >= 2`. | **Medium:** Alphabetically early `test/a_*` or `test/client/*` files evict downstream `test/tools/*` / `test/routes/*` tests. | Apply the same subsystem-diverse round-robin ranking + `git diff` symbol boost (keeping max batch size bounded). |
| **Go** | **No affected-test selector** in `rothermel-verify.mjs` (falls back to generic test heuristics). | **High on multi-package Go repos (Chi, OPA):** Editing `pkg/internal/` never selects downstream `cmd/` or sibling package tests. | Add `$0` `go.mod` + `import "..."` reverse-importer selector returning package paths (`go test ./pkg/a ./pkg/b`) with subsystem diversity. |
| **Rust** | **No affected-test selector** in `rothermel-verify.mjs`. | **High on Cargo workspaces (OXC):** Editing a core crate never selects downstream workspace crate tests or external integration tests (`tests/*.rs`). | Add `$0` `Cargo.toml` workspace + `use <crate>::` reverse-importer selector surfacing downstream crate / `tests/*.rs` targets. |

## Step 1A: 550-Test-File Conan Topology Offline Provenance Replay (`check.mjs`)

Replayed against a 521-test-file, 20-source-file synthetic Conan topology (`test/unittests/client/test_a_001..460.py`, `test/unittests/model/*`, `test/unittests/tools/cmake/test_cmaketoolchain.py`, plus `conan/internal/{model,graph}/*` and `conan/tools/cmake/toolchain.py`):

| Profile | Seed Files | Stock `.slice(0, 450)` + `.slice(0, 5)` | Upgraded `selectDiverseBatchedPythonTests` |
| :--- | :--- | :--- | :--- |
| **Profile A** | `conan/internal/model/dependencies.py` + `conan/tools/cmake/toolchain.py` | Found `test_cmaketoolchain.py`? **Yes** (only because `tools/cmake` itself was edited) | Found `test_cmaketoolchain.py`? **Yes** |
| **Profile B** (Conan T59) | 13 `conan/internal/{model,graph}/*` files (no `tools/cmake` edit) | Found `test_cmaketoolchain.py`? **No** (`7` source files dropped, `84` test files dropped; selected only `client/test_a_001..005.py`) | Found `test_cmaketoolchain.py`? **Yes** (diverse subsystems `["client", "tools/cmake"]`, `0` dropped sources) |

## Step 1B & 1C: Blinded Paired Live Trial (`brownfield-blinded-python-selector-diversity`)

- **Design:** 8 blinded multi-package Python 3 repositories materialized in neutral `ws-` temp directories (`6` 2-hop/3-hop `unittest.mock.Mock` downstream regressions + `2` healthy baseline controls), 2 arms (`stock-selector` vs `diverse-batched-selector`), 2 production endpoints (`openrouter-meta/meta/muse-ember-1.1` and direct `deepseek/deepseek-flash`), 32 episodes total (`$0.07056` spend).
- **Stock Pilot Calibration:** 4-task stock pilot passed `4/8` (`50%`, clearing the `<= 60%` target; DeepSeek `0/4`, Ember `4/4`).
- **Prototype:** [`prototype/selector.mjs`](prototype/selector.mjs) (QuickJS-bundle safe, `$0` LLM, single-mechanism contrast).

### Results

| Model | Arm | Pass Rate | `f0` Pass | Rescued (`f0=F->P`) | Spoiled | Healthy Ctrl Reg | Turns | Cutoffs | Spend | Decision |
| :--- | :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| `deepseek/deepseek-flash` | `stock-selector` | **5/8 (62.5%)** | 5/8 | **0** | 0 | 0 | 56 | 0 | $0.01794 | baseline |
| `deepseek/deepseek-flash` | `diverse-batched-selector` | **8/8 (100.0%)** | 4/8 | **4 (100%)** | 0 | 0 | 69 | 0 | $0.02422 | **`advance` (+3 net)** |
| `meta/muse-ember-1.1` | `stock-selector` | 8/8 (100.0%) | 8/8 | 0 | 0 | 0 | 84 | 0 | $0.01306 | baseline |
| `meta/muse-ember-1.1` | `diverse-batched-selector` | 8/8 (100.0%) | 8/8 | 0 | 0 | 0 | 85 | 0 | $0.01534 | `hold` (0 regressions) |

### Key Takeaways

1. **100% rescue rate on DeepSeek Flash (`+3` net paired wins, `0` losses):** Every single `f0` downstream `Mock` failure under `diverse-batched-selector` (`rspd-01`, `rspd-03`, `rspd-04`, and the 3-hop chain `rspd-06`) was caught in **1 batched command** and fixed (`4/4` rescued, `8/8` final), whereas `stock-selector` rescued **0/3** (`5/8` final) because alphabetical top-5 evicted `tests/unittests/tools/*`.
2. **Zero collateral damage on healthy controls & Ember:** `0` control regressions, `0` cutoffs, and only `+1` total turn across 8 tasks on Ember (`84 -> 85`).
3. **Production recommendation:** Graduate `selectDiverseBatchedPythonTests` (separate source/test scan budgets, depth-3 fast-unittest traversal, diff-symbol caller boost, subsystem-diverse batching, and structured selector provenance telemetry) into `src/adapters/pi/rothermel-verify.mjs`, and apply the same subsystem-diverse ranking to JS/TS plus Go/Rust follow-ups.

## Reproduction

```bash
node research/interventions/rothermel-selector-provenance-and-diversity/check.mjs
node research/interventions/rothermel-selector-provenance-and-diversity/runner.mjs --pilot
TRIAL_CONCURRENCY=4 node research/interventions/rothermel-selector-provenance-and-diversity/runner.mjs
node research/interventions/rothermel-selector-provenance-and-diversity/analyze.mjs
```
