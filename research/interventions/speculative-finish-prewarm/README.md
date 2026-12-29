# Speculative Finish Pre-Warming & `0%`-Coverage Cone Review (`speculative-finish-prewarm`)

## Question

1. **Latency hiding:** Can a `diff_sha256`-keyed background worker speculatively pre-warm finish checks (`node --check` syntax validation, affected unit tests, and exact character-level Node V8 `0%`-executed diff-line coverage) during LLM think time so finish/review handoff wait drops to a warm cache lookup (`~30ms`)?
2. **Review quality lift & FP safety:** Does handing that `$0`-LLM pre-warmed `0%`-executed diff-line coverage cone directly into isolated code review (`fresh-self-review` / `second-look` style) improve multi-file defect localization and speed — without causing reviewers to hallucinate false alarms on clean untested branches?

## Mechanism (Pure Research Study)

Standalone prototype in [`prototype/prewarm-worker.mjs`](./prototype/prewarm-worker.mjs) (zero changes to `src/` or `test/`):

1. **Speculative background bundle (`createSpeculativePrewarmController`):** On every edit, schedules a debounced `diff_sha256`-keyed background run via `createBackgroundJob` that executes:
   - `node --check` across changed JS/MJS files
   - Affected unit tests (`node --test`) under `NODE_V8_COVERAGE`
   - Exact innermost-range character-level V8 diff-line coverage separating executed vs `0%`-executed changed executable body lines
   - Compact `<prewarmed_verification_cone>` handoff text listing syntax/test status and exact `file:line` snippets for `0%`-executed lines.
2. **Zero-wait review handoff:** At finish / review start, `awaitOrComputeForReview()` verifies `diff_sha256` and returns the already-computed bundle immediately on cache hit.

## Deterministic Audit & Latency Benchmark (`check.mjs`)

- Audited across 10 multi-file (4-module) ESM saved builds (8 builds with subtle spec bugs inside `0%`-executed branches + 2 designated controls that also have unexecuted branches; zero spoiler comments):
  - All 10 builds pass `node --check` and existing unit tests.
  - On `8/8` defective builds, the exact buggy file appears inside `uncoveredByFile` (`0%`-executed).
  - On `2/2` clean controls, `uncoveredByFile` is also non-empty (see the control limitation below).
  - **Cold vs pre-warmed finish handoff latency (`latency-benchmark.json`):**
    - **`10/10` (`100%`)** warm `diff_sha256` cache hits
    - The saved averages were 249 ms cold and 27 ms warm after a simulated 600 ms think window. The offline check prints fresh timings without overwriting that sample.

## Live Paired Isolated-Review Results (`trio-prewarmed-coverage-cone-review`)

The original working directory included the task ID, which can expose the intended verdict and module in Pi’s prompt. Future runs use neutral paths. The historical scores use the original labels and may reflect those hints. The live runner supplied precomputed coverage, while a separate offline benchmark measured handoff time.

60 live isolated Pi review episodes (10 multi-file diffs × 2 arms × 3 pinned OpenRouter models, `thinking: low`, `$0.00915` total spend):

| Model | `stock-diff-review` | `prewarmed-coverage-cone-review` | Bugs Localized (Stock -> Cone) | Control flags / invalid replies (Stock → Cone) | Review Spend & Summed Time (Stock -> Cone) | Decision |
|---|---:|---:|---:|---:|---:|---|
| **DeepSeek V4.1 Flash** | `9/10` (`$0.00145`) | **`10/10`** (`$0.00099`) | `8/8` -> `8/8` | 1 / 0 → 0 / 0 | `$0.00145` / `39.9s` -> **`$0.00099` (`-32%`) / `23.0s` (`-42%`)** | **hold** (ceiling) |
| **Muse Ember 1.1** | `10/10` (`$0.00174`) | **`10/10`** (`$0.00226`) | `8/8` -> `8/8` | 0 / 0 → 0 / 0 | `$0.00174` / `17.2s` -> `$0.00226` / `18.5s` | **hold** (ceiling) |
| **HY4.1 Flash** | `7/10` (`$0.00153`) | **`9/10`** (`$0.00120`) | `7/8` -> **`8/8`** | 0 / 2 → 0 / 1 | `$0.00153` / `56.4s` -> **`$0.00120` (`-22%`) / `41.0s` (`-27%`)** | **hold** (invalid control) |
| **Pooled (60 episodes)** | `26/30` (`$0.00471`) | **`29/30`** (`$0.00444`) | `23/24` -> **`24/24` (`100%`)** | 1 / 2 → 0 / 1 | `$0.00471` / `113.5s` -> **`$0.00444` (`-6%`) / `82.6s` (`-27%`)** | **3 hold** |

## Interpreting the scores

- The only explicit control flag came from DeepSeek on stock `sfp-09`. For a negative length, the requested `slice(0, maxLen)` and the implementation’s clamp differ. For example, truncating `"abc"` at -1 gives `"ab"` under the specification and `""` in the fixture. This flag cannot support a claim of fewer false alarms.
- HY4.1 returned invalid JSON for both stock controls and for `sfp-09` with the cone. Those failures retain their original grades. The two-task gain meets the numeric threshold, but the missing verdict prevents confirming the zero-false-alarm condition on both controls. One stock response on a designated defective build was also invalid.
- DeepSeek and Ember each localized all eight designated defects in both arms. Neither gained the required two tasks. Times are sums of episode durations. The study cannot isolate how coverage affected speed or accuracy.

## Reproducing

```bash
node research/interventions/speculative-finish-prewarm/check.mjs
TRIAL_CONCURRENCY=6 node research/interventions/speculative-finish-prewarm/runner.mjs
node research/interventions/speculative-finish-prewarm/analyze.mjs
```
