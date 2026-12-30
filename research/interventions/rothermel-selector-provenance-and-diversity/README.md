# Rothermel Selector Provenance, Depth-3 Fast-Unittest Traversal & Subsystem-Diverse Batching (Study 1)

## Motivation

In Microbenchmark 002 (`run-2026-12-30` on Conan, T59 / T96–97), Ember edited `conan/internal/model/dependencies.py` (`NodeDeps.from_node`) and ran only its local unit tests. A 2-hop downstream consumer (`conan/tools/cmake/toolchain/toolchain.py`) broke its `unittest.mock.Mock` fixture (`test/unittests/tools/cmake/test_cmaketoolchain.py`).

The Python selector in [`rothermel-verify.mjs`](../../../src/adapters/pi/rothermel-verify.mjs) has three limits relevant to these fixtures.

1. `collectPythonAffectedTests` scans up to 450 unique files in seed, test, then source order. Tests can crowd unedited sources out of the scan.
2. Reverse-import traversal stops at two hops. A model → graph → tools → test chain needs three.
3. The selector ranks fast tests before slow tests, then sorts by score and uses the path to break ties. Five direct importers can fill all five slots ahead of a two-hop consumer.

## Cross-language audit

JS and TS traverse the reverse-import graph without the Python depth cap, then sort unrun tests alphabetically and keep five. Go and Rust lack dedicated affected-test selectors in this module. Subsystem diversity for JS/TS and package or crate dependency traversal for Go and Rust remain untested proposals.

## Offline Conan topology replay

The original synthetic fixture has 521 tests and 20 sources. It includes 260 client tests, 260 model tests and `test/unittests/tools/cmake/test_cmaketoolchain.py`. The first eight client tests import the model directly. The offline check also runs the planned 550-test variant with 29 more model tests.

| Profile | Edited files | Stock selector | Diverse selector |
| --- | --- | --- | --- |
| A | All 13 Profile B files plus `conan/tools/cmake/cmaketoolchain.py` | Selects the CMake test by name | Selects the CMake test |
| B | `conan/internal/model/dependencies.py` and 12 other internal model and graph files | Selects `client/test_a_001.py` through `005.py` | Includes the CMake test and client tests |

Profile B drops seven sources and 84 tests in the original replay, or seven sources and 113 tests at 550. The CMake test never reaches stock ranking. The diverse selector scans all sources in both cases. The separate eight-task fixtures exercise the five-test limit and depth cap.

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

DeepSeek Flash improved from 5/8 to 8/8 with three paired wins and no losses. Under the diverse selector, four initial failures (`rspd-01`, `03`, `04`, `06`) passed at the end. Each recorded one successful batch command. The stock arm had three initial failures and no rescues. Both models passed both control tasks in both arms.

The records contain grades and command counts. They cannot establish the cause of each initial failure or how many failed commands ran. The offline naive patches independently demonstrate that the diverse selector includes all six downstream tests missed by the stock simulation. A held-out trial could test whether this generalizes to production repositories.

## Reproduction

```bash
node research/interventions/rothermel-selector-provenance-and-diversity/check.mjs
node research/interventions/rothermel-selector-provenance-and-diversity/runner.mjs --pilot
TRIAL_CONCURRENCY=4 node research/interventions/rothermel-selector-provenance-and-diversity/runner.mjs
node research/interventions/rothermel-selector-provenance-and-diversity/analyze.mjs
```
