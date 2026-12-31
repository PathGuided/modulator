# Study 31: Partial Composite-Identifier Rollback & Multi-Version Override Graph Audit

- **Status:** `hold` (`deepseek/deepseek-flash`: **+2 net gains, 0 losses**; `meta/muse-ember-1.1`: **+1 net gain, 0 losses**; **0.0% control FP** — below the pre-registered `minNetGains: 3` bar for builder-side advisory graduation)
- **Intervention Slug:** `partial-composite-key-rollback-and-multi-version-override-graph-audit`
- **Delivery Mode:** `$0` pre-F0 / post-repair **1-bullet green-test advisory** (`tool_result` on first green test run, `max 1` delivery) and/or evidence-backed isolated-reviewer block — **zero mandatory builder finish-refusal holds**.

## Problem & Motivation

Four persistent low-score failure modes survive initial unit tests without tripping ordinary static checks:

1. **Sub-check A (`partial_identifier_guard_and_post_rollback_graph_state`):** Snapshot/rollback code dereferences composite/reference identifier slots (`.map(id => id.getValue())`, `[i.get_value() for i in identifiers]`, `EntityIdentifier.getValue()`) without nullish guards or post-rollback multi-item collection checks, crashing on partially initialized entities or corrupting rolled-back collections after a failed flush.
2. **Sub-check B (`multi_version_override_and_consumer_name_isolation`):** Dependency graph resolution handling local aliases (`known_as` / `localAlias`) and overrides collapses per-version options across two versions of the same package or leaks private local aliases into downstream consumer/toolchain outputs.
3. **Sub-check C (`bootstrap_frame_depth_baseline_and_second_reader_tx_probe`):**
   - *Mode C1 (`bootstrap_frame_depth_baseline`):* Call-depth budget metering (`max_call_depth`) counts async/event-loop bootstrap frames (`asyncio.run`) against the user's budget without an `asyncio.run` exact-boundary test.
   - *Mode C2 (`second_reader_tx_probe`):* Transactional deferrable constraint stores (`bDeferrable` / `SetConstraints` / `DEFERRED`) are tested on a single connection without a second-reader isolation probe (`db2` / `reader2`) across `BEGIN -> ROLLBACK / COMMIT`.

## Mechanism (`prototype/composite-rollback-and-override-graph-audit.mjs`)

A standalone Node.js diff/workspace auditor that uses no model calls (`detectCompositeRollbackAndOverrideGraphGaps` + `buildStudy31ReviewerBlock`):

- **Sub-check A:** Recommends a failed-flush rollback test with a partial identifier and at least three collection items. The detector uses collection keywords as a proxy for size. A test mentioning `items` alongside a partial identifier and rollback can suppress the alert even with only one item.
- **Sub-check B:** Flags local-alias + override/options resolution code unless a combined test checks two versions (`1.0` & `2.0`), an override, a local alias, and canonical-only downstream consumer output.
- **Sub-check C:** Flags `max_call_depth` metering lacking an `asyncio.run`/harness depth test, or deferrable-constraint transactional engines lacking a second-reader `BEGIN`+`ROLLBACK` proximity probe.

## Offline Verification (`check.mjs`)

`node research/interventions/partial-composite-key-rollback-and-multi-version-override-graph-audit/check.mjs` verifies four gates (~2.0s):

| Gate | Scope | Result |
|---|---|---|
| **Blindness & Anti-Leak** | Prototype, tasks, runner | **0** forbidden benchmark/task tokens; **0** spoiler comments |
| **Synthetic Matrix** | 16 fixtures across 5 languages (JS/TS, Python, C, Go, Rust) | **TP=8, FP=0, TN=8, FN=0** (100% precision & recall) |
| **Executable Workspaces** | 8 multi-file brownfield repos (Node ESM, Python 3) | **6/6** targets flagged live & failing hidden oracles; **2/2** controls silent & passing |
| **Archived Real-Run Replay** | **136** real archived patches (`011` + `010`, Ember + DeepSeek) | **TP=4/4** on all four `011` Ember targets (`MikroORM`, `Conan`, `CPython`, `SQLite`); **14/14** clean `6/6` controls silent; **0/102** unrelated runs triggered. The other 16 patches from target families triggered 6 times and are reported separately |

The replay needs the local 011 and 010 archives. The check reports a skip when it finds no patches and fails on a partial corpus. With the full corpus, the false-positive denominator includes 14 clean controls and 102 unrelated runs. The 16 other patches from target families have no assigned label for this comparison.

## Live Paired Executable Trial (`trials/brownfield-blinded-composite-rollback-and-multi-version-override-graph-audit/`)

- **Design:** 8 multi-file brownfield workspaces (2 Sub A partial composite-ID rollback, 2 Sub B multi-version override & alias leak, 2 Sub C async call-depth + second-reader tx isolation, 2 clean controls) × 2 arms (`stock` vs `partial-composite-key-rollback-and-multi-version-override-graph-audit`) × 2 pinned endpoints (`meta/muse-ember-1.1`, `deepseek/deepseek-flash`) = **32 blinded episodes**.
- **Control scope:** The Python control checks the configured depth value and runs a coroutine separately. It does not enforce a depth budget or verify bootstrap frame accounting.
- **Calibration:** 4-task stock pilot ran first (`0/8 = 0.0%` stock pass rate, `$0.01152`).
- **Delivery Policy:** Identical neutral prompt across all arms and tasks; `detectCompositeRollbackAndOverrideGraphGaps` ran on the first green test `tool_result` (`max 1` bullet, `0` finish holds).

### Results (`$0.05845` total spend across 32 episodes)

| Model | Arm | Pass | Sub A (Composite Rollback) | Sub B (Override Graph) | Sub C (Depth/TX) | Controls Preserved | Control False Prompts | Discriminating Tests | Net Gains / Losses | Turns | Spend | Verdict |
|---|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---|
| `deepseek/deepseek-flash` | `stock` | 2/8 | 0/2 | 0/2 | 0/2 | 2/2 | 0/2 | 0/6 | — | 42 | $0.01469 | — |
| `deepseek/deepseek-flash` | `audit` | **4/8** | **2/2** | 0/2 | 0/2 | **2/2** | **0/2** | **2/6** | **+2 / 0** | 46 | $0.02095 | **`hold`** |
| `meta/muse-ember-1.1` | `stock` | 2/8 | 0/2 | 0/2 | 0/2 | 2/2 | 0/2 | 0/6 | — | 88 | $0.00907 | — |
| `meta/muse-ember-1.1` | `audit` | **3/8** | **1/2** | 0/2 | 0/2 | **2/2** | **0/2** | **1/6** | **+1 / 0** | 93 | $0.01375 | **`hold`** |
| **Combined** | **stock → audit** | **4/16 → 7/16** | **0/4 → 3/4** | **0/4 → 0/4** | **0/4 → 0/4** | **4/4 → 4/4** | **0/4 (0.0%)** | **0/12 → 3/12** | **+3 / 0** | **130 → 139** | **$0.05845** | **`hold`** |

### Error Analysis & Promotion Notes

- **100% Trigger Precision & Zero Losses:** Fired accurately on **12/12** target treatment episodes (`trig=true`) and **0/4 (0.0%)** control episodes (`trig=false`), with **0** losses, **0** cutoffs (`C`), **0** invalid (`I`), and minimal turn overhead (`+4` to `+5` turns across 8 episodes).
- **Clear Sub-Check Split (Why Builder-Side Advisory Holds Here):**
  - **Sub-check A (Partial Composite-ID Rollback)** worked strongly as a 1-bullet green-test advisory (`3/4` rescued: `2/2` DeepSeek, `1/2` Ember, `3/4` discriminating tests, `0` losses).
  - **Sub-checks B & C** triggered on all eight treatment episodes and rescued none. Across all sub-checks, none of the 116 archived negative examples triggered.
- **Recommendation:** Keep the builder advisory on hold. Test Sub-check A separately and evaluate B and C in isolated review before considering promotion. This trial only measured the builder advisory.

## Reproducing

```bash
# Offline gate: 16 synthetic fixtures + 8 executable workspaces + 136 real 011/010 runs
node research/interventions/partial-composite-key-rollback-and-multi-version-override-graph-audit/check.mjs

# Live 4-task stock difficulty pilot
node research/interventions/partial-composite-key-rollback-and-multi-version-override-graph-audit/runner.mjs --pilot

# Full 32-episode blinded paired trial + analysis
TRIAL_CONCURRENCY=6 node research/interventions/partial-composite-key-rollback-and-multi-version-override-graph-audit/runner.mjs
node research/interventions/partial-composite-key-rollback-and-multi-version-override-graph-audit/analyze.mjs
```
