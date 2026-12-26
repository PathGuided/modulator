# Does two-phase shadow-frame commit guidance prevent partial-mutation leaks on transactional aborts?

**No route advanced (`hold` on Ember 1.1; `retire` on HY4.1 Flash, DeepSeek V4.1 Flash 1214, and Mistral 5 Nano).** Across 96 paired requests ($0.175924 total), Ember 1.1, DeepSeek V4.1 Flash, and Mistral 5 Nano committed zero partial-mutation abort leaks even under `direct` and `manual-rollback-advice`, while instructing models to separate strict SSA-style shadow-delta computation from commit inflated reasoning tokens by 36.6%–65.7% on Mistral 5 Nano and DeepSeek V4.1 Flash, inducing 24,000-token length cutoffs (`8/8 -> 7/8`).

**Grading limitation.** In the recorded `shard-ring-migration` trial, N2 held a 60 GB replica and had only 40 GB free. Placing a second 60 GB shard failed, so both plans aborted. The nine passes on this task show no successful commit, and the first plan never reached the rack conflict. The other three responses hit the token limit. Treat the pass counts and costs per pass below as historical scores. The saved observations contain no submissions to regrade.

The corrected driver uses a 40 GB second shard. The first plan must roll back after a rack conflict and the second must commit. To replay the original setup, call the shard task’s `testDriver(factory, { recordedSetup: true })`. The offline checks exercise both setups. The analysis reads the original marks.

## Four design questions

- **What failure did you observe, and where is the evidence?** In multi-entity stateful engines containing non-invertible in-place updates (`Set.prototype.add` over pre-existing members, `Math.max` high-watermarks, FIFO/LRU `.shift()` evictions, and auto-vivified secondary `Map` keys), mid-batch guard failures (#4 or #5 failing after earlier items mutate live structures) leak partial state if a coder attempts algebraic inverse-delta undo. Disjoint calibration on two multi-collection engines (`cal-pnr-v2` and `cal-reactor-v2`) produced a 5/8 (62.5%) baseline pass rate across the four [pinned routes](../../../docs/current-pinned-providers.md).
- **Which concept might explain the failure?** Raymond Lorie's System R shadow paging ([*ACM TODS* 1977](https://doi.org/10.1145/320521.320523)) and Static Single Assignment compute-then-commit ([Cytron et al., *ACM TOPLAS* 1991](https://doi.org/10.1145/115372.115320)) eliminate undo logic by computing new values in a shadow frame and swinging live pointers only after every guard succeeds. That database recovery guarantee is an analogy until tested as prompt guidance, because an LLM may already snapshot pre-images or over-engineer staging descriptors.
- **What exactly changes for the agent, at what moment, and what stays fixed?** Each call implements one missing atomic batch/chain method inside a ~70-line JavaScript module (`temperature: 0.2`, `max_tokens: 24000`, fenced `js` output). The contract, starter module, model route, and multi-sequence `node:vm` oracle stay fixed; only the single trailing atomicity paragraph varies across `direct` (no extra rule), `manual-rollback-advice` (matched active reminder to roll back all partial changes to maps, arrays, and counters on mid-operation failure), and `shadow-frame-commit` (two-phase read-only pre-validation + shadow-delta computation followed by unconditional commit).
- **What improvement do you predict? Where could the same intervention cause harm?** We predicted `shadow-frame-commit` would reduce `partial_mutation_leak_on_abort` failures relative to `manual-rollback-advice` (`primary: ["manual-rollback-advice", "shadow-frame-commit"]`). Conversely, if models already handle single-closure atomicity via pre-image cloning, mandating strict read-only delta computation could inflate reasoning tokens and trigger output-length cutoffs on coupled graph or bill-of-materials tasks.

## Prospective results (`shadow-commit`)

[Trial plan](trials/shadow-commit/plan.json) (`planHash: f0782dbd8c08bc3a87b555ce2b8a53193df792a3a91ca2c471513a8eb7df20c8`) evaluated 8 disjoint systems tasks (`clearinghouse-netting`, `dag-workflow-batch`, `gang-lease-swap`, `bom-kit-assembly`, `rbac-cascade-grant`, `shard-ring-migration`, `subscription-seat-reorg`, `cdn-purge-invalidation`) across all four pinned endpoints (`repeats: 1`, 96 calls, total spend `$0.175924` against a `$0.35` ceiling). See [anonymized observations](trials/shadow-commit/observations.json) and [scored results](trials/shadow-commit/result.json).

| Model (pinned provider) | `direct` passes | `manual-rollback-advice` passes | `shadow-frame-commit` passes | Abort leaks (`dir / rb / sh`) | Cutoffs (`dir / rb / sh`) | Cost / pass (`rb -> sh`, ratio) | Decision |
| --- | ---: | ---: | ---: | :---: | :---: | --- | :---: |
| `meta/muse-ember-1.1` (`meta`) | 8/8 | 8/8 | 8/8 | 0 / 0 / 0 | 0 / 0 / 0 | $0.000802 -> $0.000855 (`1.07x`) | `hold` |
| `tencent/hy4.1-flash` (`tencent/fp8`) | 0/8 | 1/8 | 0/8 | 0 / 0 / 0 | 8 / 7 / 8 | $0.026478 -> n/a | `retire` |
| `deepseek/deepseek-v4.1-flash-1214` (`pareto-inference/fp8`) | 7/8 | 8/8 | 7/8 | 0 / 0 / 0 | 1 / 0 / 1 | $0.001823 -> $0.003119 (`1.71x`) | `retire` |
| `mistralai/mistral-5-nano` (`mistral/contributor`) | 8/8 | 8/8 | 7/8 | 0 / 0 / 0 | 0 / 0 / 1 | $0.000929 -> $0.001346 (`1.45x`) | `retire` |

### Why `shadow-frame-commit` lost to `manual-rollback-advice`

1. **Spontaneous pre-image cloning eliminates algebraic undo bugs inside single-closure state machines.** The 70 completed responses had no recorded abort leaks. Nine of those responses used the limited shard check above. Rather than attempting fragile element-by-element inverse arithmetic (`Set.delete` or reversing `Math.max`), Ember 1.1, DeepSeek V4.1 Flash, and Mistral 5 Nano spontaneously deep-cloned the closure collections—either simulating forward on a cloned `Map` under `direct` (`23/24` passes across those three routes) or snapshotting pre-images (`backupMembers`) and restoring them on guard failure under `manual-rollback-advice` (`24/24` passes). For in-memory closures, pre-image backup restoration is algebraically isomorphic to shadow paging without restructuring the mutation loop.
2. **Strict SSA delta-computation phrasing inflates reasoning traces into token cutoffs.** Forcing a pure read-only delta-computation phase before any mutation caused DeepSeek V4.1 Flash to spend 84,203 reasoning tokens vs 50,812 on `manual-rollback-advice` (+65.7%, triggering a 24,000-token cutoff on `rbac-cascade-grant`) and caused Mistral 5 Nano to spend 63,689 reasoning tokens vs 46,621 on `manual-rollback-advice` and 28,348 on `direct` (+36.6% vs rollback, +124.7% vs direct, triggering a 24,000-token cutoff on `bom-kit-assembly`). HY4.1 Flash saturated the 24,000-token reasoning budget on 23 of 24 calls across all three arms (`0/8`, `1/8`, `0/8`).

## Scope and limitations

All eight tasks were single-file in-memory JavaScript closures (~70 starter lines, `repeats: 1`) where deep-cloning live `Map`/`Set` state in O(N) memory is cheap and side-effect-free. Two-phase shadow staging may remain relevant only when mutations cross external I/O boundaries or multi-megabyte tables that cannot be pre-image cloned, and even then should be enforced via host transaction APIs rather than prompt prose. No profile changes follow from this study.

## Offline verification

Run these commands from the repository root without API access:

```bash
node research/interventions/shadow-paging-commits/check.mjs
node research/interventions/shadow-paging-commits/analyze.mjs
```
