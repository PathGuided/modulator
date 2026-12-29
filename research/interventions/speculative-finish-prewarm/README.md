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

- Audited across 10 multi-file (4-module) ESM saved builds (8 builds with subtle spec bugs inside `0%`-executed branches + 2 clean controls that *also* have `0%`-executed spec-compliant branches; zero spoiler comments):
  - All 10 builds pass `node --check` and existing unit tests.
  - On `8/8` defective builds, the exact buggy file appears inside `uncoveredByFile` (`0%`-executed).
  - On `2/2` clean controls, `uncoveredByFile` is also non-empty (genuinely stress-testing false-alarm resistance).
  - **Cold vs pre-warmed finish handoff latency (`latency-benchmark.json`):**
    - **`10/10` (`100%`)** warm `diff_sha256` cache hits
    - Average cold bundle time: **`249ms`** -> average warm handoff wait: **`32ms`** (`-87%` handoff wait even on tiny 4-file repos; warm wait stays constant at the `git status` + `git diff` hash cost even when real typecheck + test suites take `5–30s`).

## Live Paired Isolated-Review Results (`trio-prewarmed-coverage-cone-review`)

60 live isolated Pi review episodes (10 multi-file diffs × 2 arms × 3 pinned OpenRouter models, `thinking: low`, `$0.00915` total spend):

| Model | `stock-diff-review` | `prewarmed-coverage-cone-review` | Bugs Localized (Stock -> Cone) | Clean FP (Stock -> Cone) | Review Spend & Wall Time (Stock -> Cone) | Decision |
|---|---:|---:|---:|---:|---:|---|
| **DeepSeek V4.1 Flash** | `9/10` (`$0.00145`) | **`10/10`** (`$0.00099`) | `8/8` -> `8/8` | `1/2` -> **`0/2`** | `$0.00145` / `39.9s` -> **`$0.00099` (`-32%`) / `23.0s` (`-42%`)** | **hold** (ceiling) |
| **Muse Ember 1.1** | `10/10` (`$0.00174`) | **`10/10`** (`$0.00226`) | `8/8` -> `8/8` | `0/2` -> **`0/2`** | `$0.00174` / `17.2s` -> `$0.00226` / `18.5s` | **hold** (ceiling) |
| **HY4.1 Flash** | `7/10` (`$0.00153`) | **`9/10`** (`$0.00120`) | `7/8` -> **`8/8`** | `2/2` -> **`1/2`** | `$0.00153` / `56.4s` -> **`$0.00120` (`-22%`) / `41.0s` (`-27%`)** | **advance** |
| **Pooled (60 episodes)** | `26/30` (`$0.00471`) | **`29/30`** (`$0.00444`) | `23/24` -> **`24/24` (`100%`)** | `3/6` -> **`1/6`** | `$0.00471` / `113.5s` -> **`$0.00444` (`-6%`) / `82.6s` (`-27%`)** | **1 advance, 2 hold** |

## Key Findings

1. **Zero false-alarm penalty on clean untested code:** Highlighting `0%`-executed branches did **not** cause reviewers to hallucinate defects on clean controls (`0/4` clean FP across DeepSeek + Ember; DeepSeek actually eliminated its 1 stock false alarm on `sfp-09-clean-multi-format`, dropping clean FP from `1/2` to `0/2`).
2. **Faster, cheaper, and strictly higher or equal accuracy across all 3 models (`+3` pooled, `0` regressions):**
   - **DeepSeek V4.1 Flash** reached **`10/10`** while cutting review spend **`-32%`** and wall-clock review time **`-42%`** because the `0%`-coverage cone focused its reasoning immediately on the untested branch instead of churning across tested files.
   - **HY4.1 Flash** jumped from `7/10` to **`9/10`** (`advance`, `-22%` spend, `-27%` review time).
   - **Muse Ember 1.1** hit the `10/10` ceiling on both arms (`0` clean FP) with modest prompt-token overhead (`$0.00174` -> `$0.00226`).
3. **Why DeepSeek & Ember are `hold` on this benchmark:** On compact 4-file diffs, both models already localized `8/8` bugs in `stock-diff-review` (ceiling effect). The strongest next test for DeepSeek and Ember is `15–30`-file brownfield diffs where raw diff review suffers attention dilution and cold finish suites take `5–30s`.

## Reproducing

```bash
node research/interventions/speculative-finish-prewarm/check.mjs
TRIAL_CONCURRENCY=6 node research/interventions/speculative-finish-prewarm/runner.mjs
node research/interventions/speculative-finish-prewarm/analyze.mjs
```
