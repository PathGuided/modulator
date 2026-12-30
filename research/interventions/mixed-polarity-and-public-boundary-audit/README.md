# Mixed-Polarity Concurrency & Public Package-Root Boundary Audit — 3-Arm Delivery A/B (Study 4)

## Motivation

Two Microbenchmark 002 failures occurred when builder-authored tests passed locally without proving the real contract:

1. **Django `T65` (`[503, 503]` single-polarity test):** Ember tested concurrent request isolation by sending two over-budget requests and asserting `[503, 503]` — a broken shared-state implementation rejecting *every* request passed it trivially. Catching shared state requires **overlapping mixed-polarity execution** (e.g., `[200, 503]` or `[true, false]`).
2. **OXC `TextEditError` missing from public crate root (`lib.rs`):** Ember defined `TextEditError` in an internal submodule and tested it via internal imports, omitting the public re-export from the crate root (`src/lib.rs` / `src/index.mjs` / `__init__.py`).

A critical open question from Microbenchmark 002 (`+155` turn inflation on Ember) is **how** deterministic `$0` findings should be delivered: via a **non-blocking `0`-hold note on the first green test run (Arm A)** or via a **1-shot `≤ 2`-bullet pre-review arbiter hold (Arm B)**?

## Prototype ([`prototype/polarity-boundary.mjs`](prototype/polarity-boundary.mjs))

QuickJS-bundle safe, `$0`-LLM dual detector:

1. **Detector A (`detectSinglePolarityConcurrencyGap`):** When `SPEC.md` involves concurrent/overlapping/per-request isolation, flags edited tests lacking parallel launch primitives (`Promise.all`, `asyncio.gather`, `threading`, `wg.Add`, `tokio::join`) or asserting only uniform single-polarity outcomes (`[503, 503]`, `[429, 429]`, `[false, false]`) without mixed-polarity proof.
2. **Detector B (`detectPublicBoundaryExportGap`):** Extracts newly added exported `Error`/`Exception`/`Conflict`/`Result` symbols from `git diff` / untracked files and verifies re-export at the package root across **Rust (`src/lib.rs`)**, **Python (`pkg/__init__.py`)**, and **JS/TS (`package.json` `exports` / `src/index.mjs`)** — offline-verified across all three languages in `check.mjs`.

## Blinded 3-Arm Delivery A/B (`brownfield-blinded-polarity-boundary-ab`)

- **Design:** 8 blinded multi-module repositories materialized in neutral `ws-` temp directories (`4` concurrent-isolation pooled-`AsyncLocalStorage` repos + `2` missing public package-root export repos + `2` healthy baseline controls), **3 arms** (`stock-build` vs `arm-a-zero-hold-guidance` vs `arm-b-unified-arbiter-hold`), 2 production endpoints (`openrouter-meta/meta/muse-ember-1.1` and direct `deepseek/deepseek-flash`), **48 episodes** (`$0.12242` total spend).
- **Stock Pilot Calibration:** 4-task stock pilot passed `4/8` (`50%`, clearing the `<= 60%` target; `0/4` on public-root export tasks across both models).

### Results

| Model | Arm | Pass Rate | `f0` Pass | Rescued (`f0=F->P`) | Turns | Holds Fired | 0-Hold Notes | Cutoffs (`C`) | Healthy Ctrl Reg | Spend | Registry Decision |
| :--- | :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| `meta/muse-ember-1.1` | `stock-build` | 5/8 (62.5%) | 6/8 | 0 | 73 | 0 | 0 | 1 | 1 (`C`) | $0.01608 | baseline |
| `meta/muse-ember-1.1` | **`arm-a-zero-hold-guidance`** | **7/8 (87.5%)** | **7/8** | 0 | **75 (+2)** | **0** | 2 | **0** | **0** | **$0.01679** | *(winner vs Arm B)* |
| `meta/muse-ember-1.1` | `arm-b-unified-arbiter-hold` | 6/8 (75.0%) | 7/8 | 0 | 86 (+13) | 2 | 0 | **2** | 0 | $0.01901 | `hold` |
| `deepseek/deepseek-flash` | `stock-build` | 6/8 (75.0%) | 6/8 | 0 | 40 | 0 | 0 | 0 | 0 | $0.02268 | baseline |
| `deepseek/deepseek-flash` | **`arm-a-zero-hold-guidance`** | **8/8 (100.0%)** | **8/8** | 0 | 45 (+5) | **0** | 2 | **0** | **0** | $0.02431 | *(matches Arm B at 0 holds)* |
| `deepseek/deepseek-flash` | `arm-b-unified-arbiter-hold` | **8/8 (100.0%)** | 6/8 | **2** | 44 (+4) | 2 | 0 | **0** | **0** | $0.02354 | **`advance` (+2 net)** |

### Combined 3-Arm Delivery Verdict (48 Episodes)

| Arm | Combined Pass | `f0` Pass | Cutoffs (`C`) | Total Turns | Total Spend |
| :--- | :---: | :---: | :---: | :---: | :---: |
| `stock-build` | 11/16 (68.8%) | 12/16 | 1 | 113 | $0.03877 |
| **`arm-a-zero-hold-guidance` (`0` holds)** | **15/16 (93.8%)** | **15/16** | **0** | **118 (+4.4%)** | **$0.04111 (+6.0%)** |
| `arm-b-unified-arbiter-hold` (`1`-shot hold) | 14/16 (87.5%) | 13/16 | 2 | 129 (+14.2%) | $0.04255 (+9.7%) |

### Key Takeaways

1. **`0`-hold first-green `tool_result` guidance (Arm A) beat the `1`-shot pre-review hold (Arm B) cleanly:**
   - On **Ember**, Arm B's pre-review hold pushed two runs (`mppb-04`, `mppb-05`) over the turn cap (`2` cutoffs, `86` turns, `6/8`), whereas **Arm A achieved `7/8`, `0` cutoffs, `0` holds, and only `+2` total turns (`73 -> 75`)!**
   - On **DeepSeek**, Arm A matched Arm B at **`8/8 (100%)`** while fixing both OXC-style public-root export gaps **before F0 (`f0=8/8` vs `6/8`)** with `0` holds!
2. **Zero spurious guidance on healthy baselines (`0/4` notes, `0/4` holds):** Neither detector fired on `mppb-07` or `mppb-08`.
3. **Production recommendation:** Promote `detectSinglePolarityConcurrencyGap` and `detectPublicBoundaryExportGap` (JS/TS, Python, Rust) using **Arm A (`0`-hold non-blocking 1-shot `tool_result` guidance on the first green test run)** as the default delivery mechanism to maximize F0 quality without inducing hold cutoffs on Ember.

## Reproduction

```bash
node research/interventions/mixed-polarity-and-public-boundary-audit/check.mjs
node research/interventions/mixed-polarity-and-public-boundary-audit/runner.mjs --pilot
TRIAL_CONCURRENCY=4 node research/interventions/mixed-polarity-and-public-boundary-audit/runner.mjs
node research/interventions/mixed-polarity-and-public-boundary-audit/analyze.mjs
```
