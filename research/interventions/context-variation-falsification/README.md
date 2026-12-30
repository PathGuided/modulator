# Context-Variation Falsification for Hierarchical Prefix / Context Propagation (Study 6A)

## Motivation

In Microbenchmark 002 (`run-2026-12-30` on Jackson), DeepSeek dropped from `6 → 6` to `3 → 3` due to a single root cause: losing the outer prefix across three distinct nested workflows (`o_geo_lat → geo_lat`, `emp_h_lat → h_lat`, `s_from_t_tax_id → t_tax_id`). A generic "test nesting" reminder could not catch it because DeepSeek had *already* written a passing 2-level nested test (`a_b_x_s`, T115) and passed 2,886 existing tests — its test simply exercised one fixed outer parent on a single-shot serializer instance.

## Prototype ([`prototype/context-variation.mjs`](prototype/context-variation.mjs))

QuickJS-bundle safe, `$0`-LLM single-context myopia detector reusing [`splitIntoTestBlocks`](../../../src/test-blocks.mjs):

1. **Tight contextual-diff trigger (zero noise on flat tasks):** Activates *only* when `git diff` touches hierarchical/recursive context, prefix, namespace, scope, transform, or serializer/cache code (`prefix`, `transformer`, `unwrap`, `nested`, `planCache`, `Serializer`, `Flattener`, `Mapper`, `PolicyCompiler`, `RecordEncoder`).
2. **Test-block context-diversity audit (`analyzeTestContextDiversity`):** Checks whether edited/added test blocks exercise:
   - The **same leaf payload under `>= 2` distinct outer parents/prefixes** predicting the exact outer-key delta,
   - **Instance reuse** (`>= 2` calls on the same serializer/encoder/compiler instance), and
   - **Read → update → write** when the diff touches update/patch/replay paths.
3. **`0`-hold first-green delivery:** Emits a 1-shot non-blocking `tool_result` falsification prompt on the first green test run (`holdsFired = 0` always!).

## Blinded Paired Trial (`brownfield-blinded-context-variation`)

- **Design:** 8 blinded brownfield repositories materialized in neutral `ws-` temp dirs (`6` hierarchical prefix-flattening repos where `HEAD` already passes a single-parent 2-level nested test while `src/runtime/*` caches compiled leaf plans by leaf schema name without outer prefix + `2` flat utility baselines `cvf-07`/`cvf-08` with zero contextual code), 2 arms (`stock-build` vs `arm-a-zero-hold-context-note`, `0` holds), 2 production endpoints, 32 episodes (`$0.09132` total spend).
- **Stock Pilot Calibration:** 4-task stock pilot passed `4/8` (`50%`, DeepSeek `0/4`, Ember `4/4`, `0` cutoffs).

### Results

| Model | Arm | Pass Rate | `f0` Pass | Turns | Holds | Notes Fired | Flat-Baseline False Triggers | Cutoffs | Spend | Decision |
| :--- | :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| `deepseek/deepseek-flash` | `stock-build` | 5/8 (62.5%) | 5/8 | 38 | 0 | 0 | 0/2 | 0 | $0.02268 | baseline |
| `deepseek/deepseek-flash` | **`arm-a-zero-hold-context-note` (`0` holds)** | **8/8 (100.0%)** | **8/8** | 54 | **0** | 5 | **0/2** | **0** | $0.03316 | **`advance` (+3 net)** |
| `meta/muse-ember-1.1` | `stock-build` | 8/8 (100.0%) | 8/8 | 78 | 0 | 0 | 0/2 | 0 | $0.01727 | baseline |
| `meta/muse-ember-1.1` | `arm-a-zero-hold-context-note` (`0` holds) | 8/8 (100.0%) | 8/8 | 82 | **0** | 4 | **0/2** | **0** | $0.01820 | `hold` (0 regressions) |

### Key Takeaways

1. **`100%` pass rate BEFORE F0 (`f0 = 16/16`) at `0` holds:** On DeepSeek Flash, the first-green falsification note prompted the builder to add a 2-parent reused-instance test (`o_geo_lat` vs `emp_geo_lat`, `s_from_t_tax_id` vs `b_to_t_tax_id`, `api_db_ms` vs `wrk_db_ms`), immediately exposing the `planCache` key bug and fixing all three missed tasks (`cvf-01`, `cvf-02`, `cvf-05`) **before F0** (`5/8 -> 8/8`, `advance`)!
2. **Zero false triggers on flat baselines (`0/4` across both models):** Tight diff scoping kept `cvf-07` (`parseCsvLine`) and `cvf-08` (`formatDurationMs`) completely silent.
3. **Production recommendation:** Graduate `runContextVariationAudit` using `0`-hold first-green `tool_result` delivery, paired with `pre-review-probe-ratchet` so passing two-parent distinguishing probes are preserved across repair rounds.

## Reproduction

```bash
node research/interventions/context-variation-falsification/check.mjs
node research/interventions/context-variation-falsification/runner.mjs --pilot
TRIAL_CONCURRENCY=4 node research/interventions/context-variation-falsification/runner.mjs
node research/interventions/context-variation-falsification/analyze.mjs
```
