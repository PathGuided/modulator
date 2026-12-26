# Bioassay spiking finish gates

## Observed failure and evidence

When a runtime finish gate holds completion until tests pass, coding agents author both the greenfield implementation (`solve`) and the verification suite (`runTests`) within the same session. Across greenfield host-integration builds—where an agent must coordinate a newly created function against pre-existing stateful primitives with private caches, mixed `sec`/`ms` units, and half-open versus closed range queries—agents routinely pass their own test gate on the first turn using narrow happy-path assertions while leaving off-by-one boundaries, atomic rollback paths, and cache-invalidation branches both unexercised and defective. In our 2-task disjoint scratch calibration across all four pinned OpenRouter routes, the standard self-test finish gate (`test-gate`) passed only 3/8 runs (`37.5%`, 0 cutoffs), with 3 of the 5 failures passing `runTests(solve)` on Turn 1 while failing the independent reference oracle. Existing [`zero-token-runtime-traps`](../zero-token-runtime-traps/README.md) (`red-on-old`) cannot detect vacuous tests on greenfield functions that did not exist at `HEAD`, while [`mutation-guided-witness`](../mutation-guided-witness/README.md) required a separate paid post-build witness pass. Compare [`complementary-strand-tdd`](../complementary-strand-tdd/README.md), which separates test authorship before implementation rather than spiking the author's own assay at finish.

## Concept and source

In analytical chemistry and molecular bioassay quality control, a negative or in-range sample reading is rejected if internal positive spiked controls fail to amplify, because an inhibited or unreactive assay cannot distinguish absence of analyte from assay failure ([Bustin et al., 2009, *The MIQE Guidelines: Minimum Information for Publication of Quantitative Real-Time PCR Experiments*, Clinical Chemistry 55(4):611–622](https://doi.org/10.1373/clinchem.2008.112797); IUPAC Method of Standard Additions). By analogy—not direct physical equivalence—the agent's `runTests(solve)` is an assay measuring `solve`. Spiking deterministic syntactic faults (relational `<` vs `<=` shifts, comparator sign flips, unit offsets, `.delete`/`evictCache` bypasses, and guard bypasses) into aliquots of `solve` at zero LLM token cost measures whether the agent's assay has sensitivity on its own branches before accepting `finish`. Whether surviving-spike feedback improves greenfield code accuracy over a matched two-turn blind self-review is an empirical question tested here.

## Exact runtime change

All three arms receive the identical Turn 1 prompt asking for `function solve(input)` and `function runTests(solve)` in a single fenced ```js``` block, evaluated in an isolated `node:vm` sandbox with the read-only host class pre-loaded:

- `test-gate` (shipped finish-gate baseline): Run `runTests(solve)`. If it throws, refuse finish once with the error message for a Turn 2 repair; if it passes, accept finish immediately (1 turn).
- `blind-self-recheck` (matched 2-turn active control): Run `runTests(solve)`. If it throws, refuse finish once with the error; even when `runTests(solve)` passes, hold finish once and ask the model in Turn 2 to review `solve` and `runTests` against every boundary, host contract, tie-breaker, and rollback rule (always 2 turns unless Turn 1 cuts off).
- `spiked-assay-gate` (bioassay spiking finish gate): Run `runTests(solve)`. If it throws, refuse finish once with the error. When `runTests(solve)` passes, run [`spiker.mjs`](spiker.mjs) (`0` LLM tokens, up to 12 line-diversified spikes outside `runTests`). If `0` spikes survive, accept finish immediately in 1 turn; if `>= 1` spikes survive, refuse finish once and report the exact surviving spiked lines and operators for Turn 2 repair.

Model routes, temperature (`0.2`), `max_tokens` (`24000`), reasoning settings, host classes, and the hidden exhaustive 26-vector reference grader per task in [`tasks.mjs`](tasks.mjs) remain fixed across arms.

## Predicted improvement and potential harm

We predict `spiked-assay-gate` will increase exact oracle pass rates over `test-gate` by catching vacuous Turn 1 test suites, and beat or match `blind-self-recheck` at lower or comparable cost per pass by localizing exact unverified lines while skipping Turn 2 whenever Turn 1's assay already kills all spikes. Potential harms: (1) if a surviving spike corresponds to a semantically equivalent defensive guard or idempotent cache eviction, presenting it as an assay failure could mislead the model into breaking working Turn 1 code on Turn 2; (2) triggering Turn 2 on surviving spikes increases token spend relative to 1-turn `test-gate` whenever Turn 1 `solve` was already secretly correct despite weak tests.

## First trial results (`greenfield-host-seams`)

The prospective [plan](trials/greenfield-host-seams/plan.json) (`90a5965be8fe877a18bbbce058f8b505aa174ecbcb5204525667c91ed3742d05`), [120 anonymized observations](trials/greenfield-host-seams/observations.json) (217 API calls, `$0.289294` total against `$0.42` budget), and [scorecard](trials/greenfield-host-seams/result.json) evaluate 10 greenfield host-integration tasks across all four pinned OpenRouter endpoints. Zero-token [`spiker.mjs`](spiker.mjs) averaged `28.7 ms` per execution.

| Model (pinned route) | `test-gate` | `blind-self-recheck` | `spiked-assay-gate` | Primary (`spiked` vs `blind`) gains / losses | vs `test-gate` gains / losses | Cost per pass (`test` / `blind` / `spiked`) | Decision |
| --- | ---: | ---: | ---: | --- | --- | --- | --- |
| `meta/muse-ember-1.1` (`Meta`) | 9/10 | 8/10 | **8/10** | +0 / -0 (`0` valid) | +0 / -1 | `$0.00175` / `$0.00392` / `$0.00417` | **retire** |
| `tencent/hy4.1-flash` (`Tencent`) | 4/10 | 3/10 | **5/10** | +2 / -0 (`2` valid `F->P`)* | +2 / -1 | `$0.00249` / `$0.00391` / `$0.00231` | **hold** |
| `deepseek/deepseek-v4.1-flash-1214` (`Pareto Inference`) | 5/10 | 5/10 | **6/10** | +2 / -1 (`1` `F->P`, `1` `I->P`) | +2 / -1 | `$0.00464` / `$0.00754` / `$0.00503` | **hold** |
| `mistralai/mistral-5-nano` (`Mistral`) | 6/10 | 7/10 | **9/10** | +2 / -0 (`2` `C->P`, `0` `F->P`) | +3 / -0 (`1` `F->P`, `2` `C->P`) | `$0.00294` / `$0.00506` / `$0.00349` | **hold** |

### Key mechanistic findings

1. **No early finishes in the spike arm.** Across all arms, 62 first-turn self-test suites passed. Each left at least one of 12 spikes alive (289 survivors, mean 4.66). In the spike arm, 22 submissions received spike feedback and the other 18 received a self-test error. All 40 used two turns. On Ember, the spike arm cost $0.0334 for 8 passes versus $0.0158 for 9 with `test-gate`.
2. **None of the 22 spike-feedback turns changed the oracle grade.** Seventeen passes and five failures kept their first-turn grades. The spike arm’s only recovery, DeepSeek’s `circuit-gate` (`F -> P`), followed a self-test error with zero spikes. DeepSeek’s `tree-budget` went from a pass to a cutoff after a self-test error in the same arm.
3. **The blind arm lost four first-turn passes.** Three became cutoffs after mandatory rechecks (DeepSeek’s `tree-budget` and Mistral’s `sliding-dedup` and `dependency-dag`). DeepSeek’s `concurrency-pool` produced invalid code after a failed self-test. Mistral finished with 9 passes in the spike arm versus 7 in the blind arm at 31.1% lower cost per pass. Independent first-turn draws limit attribution of that difference to the feedback.
4. **Tencent met the numerical thresholds but never received spike feedback.** Its spike arm passed 5/10 versus 3/10 for blind recheck and 4/10 for `test-gate`. All 10 spike-arm self-tests failed on Turn 1 and the pass difference was already present before repair. We held Tencent after a post-trial check for an `F -> P` on a submission that received spike feedback. This additional check in [`analyze.mjs`](analyze.mjs) was outside the registered criteria.

## Limitations

- Each arm drew its own first-turn submission per task at `temperature: 0.2`. A shared first-turn replay could isolate the effect of the second-turn prompt. The table counts paired differences across arms, while the feedback analysis compares turns within an assignment.
- The `reactive-sheet` prompt describes `op` and `args` but omits their nesting under `expr` in `SET_FORMULA`. The grader expects `{ type: "SET_FORMULA", cell, expr: { op, args } }`. All 12 draws failed or cut off. These scores cannot distinguish a schema misunderstanding from an implementation defect. A replication should specify the full input shape.
- Does not measure multi-file shell test execution latency or escrow rollback of Turn 2 regressions.

## Offline reproduction

From the repository root, verify the spiker, all 260 reference oracle vectors, pre-registered plan hash, provider attributions, cost sums, and per-model decisions offline (no API key or network access required):

```sh
node research/interventions/assay-spiking/check.mjs
node research/interventions/assay-spiking/analyze.mjs
node research/trials/registry.mjs
```
