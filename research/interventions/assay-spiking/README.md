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

1. **Pervasive spike incompleteness eliminated 1-turn early accepts.** Across all `70` submissions whose Turn 1 `runTests(solve)` passed, **zero (`0/70`) killed all 12 spikes** (mean `4.6` surviving spikes). Consequently, `spiked-assay-gate` triggered Turn 2 on `100%` of non-cutoff runs, forfeiting its predicted 1-turn cost-saving path and doubling spend relative to `test-gate` on `meta/muse-ember-1.1` (`$0.0334` vs `$0.0158`) without improving its `9/10` baseline (**retire** on Ember 1.1).
2. **Localized surviving spikes curbed open-ended Turn 2 spoilage and cutoffs.** Unfocused `blind-self-recheck` spoiled `4` already-passing Turn 1 implementations across `deepseek-v4.1-flash-1214` (`7 -> 5` passes; 1 invalid output, 1 cutoff) and `mistral-5-nano` (`9 -> 7` passes; 2 Turn 2 `24,000`-token reasoning cutoffs on `sliding-dedup` and `dependency-dag`) while rescuing `0`. Directing Turn 2 to concrete surviving spiked lines rescued `circuit-gate` (`F -> P`) on DeepSeek (`6/10`, `33.2%` cheaper per pass than `blind-self-recheck`) and kept Mistral at `0` cutoffs (`9/10`, `31.1%` cheaper per pass than `blind-self-recheck`), though neither reached the pre-registered `+2` net `F -> P` rescue bar (**hold**).
3. **Mechanistic audit prevented a false-positive promotion on `tencent/hy4.1-flash`.** Although `hy4.1-flash` numerically satisfied the `criteria` table against `blind-self-recheck` (`5/10` vs `3/10`, `+2` `F -> P`, `0` losses, `0.59x` cost/pass) and beat `test-gate` (`4/10`), [`analyze.mjs`](analyze.mjs) shows `hy4.1-flash`'s Turn 1 `runTests` threw an exception on `10/10` draws in `spiked-assay-gate`. Thus `surviving_spikes` feedback fired `0/10` times (`0` Turn 2 rescues), and the `+2` difference came entirely from Turn 1 sampling variance (`5` Turn 1 passes vs `3`). We **hold** rather than advance.

## Limitations

- Single draw (`repeats: 1`) across 10 single-module JavaScript tasks with `#private` in-memory host classes; Turn 1 `temperature: 0.2` variance across arms (`t1Passes` differed by up to 2 tasks on `hy4.1-flash` and `mistral-5-nano`) adds noise that a shared-Turn-1 replay design (like [`conservation-checks`](../conservation-checks/README.md)) would eliminate at one-third the Turn 1 cost.
- Triggering Turn 2 whenever *any* of 12 spikes survived was overly sensitive because Tier 4/5 cleanup and guard spikes frequently survived even on correct implementations.
- Does not measure multi-file shell test execution latency or escrow rollback of Turn 2 regressions.

## Offline reproduction

From the repository root, verify the spiker, all 260 reference oracle vectors, pre-registered plan hash, provider attributions, cost sums, and per-model decisions offline (no API key or network access required):

```sh
node research/interventions/assay-spiking/check.mjs
node research/interventions/assay-spiking/analyze.mjs
node research/trials/registry.mjs
```
