# Raw-vs-Filtered Representation Consumer Sweep & Multi-Edit Search Cluster Ranking (Study 5)

## Motivation

In Microbenchmark 002 (`run-2026-12-30` on OPA), DeepSeek searched `ParsedModules` at `T73` (finding **10 production files**, including `cmd/deps.go:145`), read `cmd/deps.go:110–170` at `T74`, migrated 4 sibling files (`v1/bundle/store.go`, `v1/bundle/bundle.go`, `v1/repl/repl.go`, `v1/tester/runner.go`), and passed full `go test ./cmd` **five times** (T132–T180) — yet still failed `opa deps` because `cmd/deps.go:145` continued reading raw unfiltered modules.

Inspecting [`src/adapters/pi/search-ledger.mjs`](../../../src/adapters/pi/search-ledger.mjs) lines 195–260 revealed **two exact defects**:

1. **`cluster.hits.size <= 6` cutoff (line 228):** Dropped 7..10-file clusters as soon as every file was read (`uninspectedInCluster.length === 0`), even when 4 of 10 files in that cluster were edited!
2. **FIFO `active.slice(0, 3)` truncation:** Put 3 early 1-edit exploration clusters ahead of `T73`'s 4-edited-file `ParsedModules` cluster.

## Step 5A: Exact OPA `T73` 10-File Cluster Offline Replay (`check.mjs`)

Replayed against the exact 10-file `T73` `ParsedModules` cluster (4 edited, 6 read including `cmd/deps.go:145`) plus 3 early noisy 1-edit clusters (`bundle/bundle.go:57`, `v1/bundle/file.go:203`, `v1/rego/rego.go:1914`):

| Selector | Top Surfaced Cluster | Surfaced `cmd/deps.go`? | Top 3 Actionable Paths |
| :--- | :--- | :---: | :--- |
| Stock `search-ledger` (`hits.size <= 6`, FIFO `.slice(0, 3)`) | `c2-early-file` | **No** | early noisy hits only |
| Upgraded `evaluateUpgradedSearchLedger` (`edited >= 2` up to 24 files, entrypoint boost) | **`c4-T73-ParsedModules`** | **Yes** | `["cmd/check.go", "cmd/deps.go", "cmd/refactor.go"]` |

## Prototype ([`prototype/consumer-sweep.mjs`](prototype/consumer-sweep.mjs))

QuickJS-bundle safe, `$0`-LLM dual mechanism:
- **Multi-Edit Search-Cluster Ranker (`evaluateUpgradedSearchLedger`):** Retains multi-edit sibling clusters (`edited >= 2`, up to 24 hits) even after reading, ranks by `(editedCount DESC, entrypointUneditedCount DESC, turn DESC)`, and boosts entrypoint dirs (`cmd/`, `cli/`, `handlers/`, `routes/`, `tools/`).
- **Diff-Derived Raw-Accessor Consumer Sweep (`runRepresentationConsumerSweep`):** Detects any raw accessor/method replaced in `>= 2` production files (`git diff -U0 HEAD`), scans the repository for remaining unmigrated consumers lacking a shadowed/distinguishing-input test, and prompts the builder to either migrate + test with a shadowed input OR leave untouched if `SPEC.md` explicitly requires raw unfiltered output.

## Blinded 3-Arm A/B Trial (`brownfield-blinded-consumer-sweep-ab`, Go 1.26 + Node ESM)

- **Design:** 8 blinded multi-entrypoint repositories in neutral `ws-` temp dirs (**4 real Go 1.26 repos** with 8 `cmd/*` packages + **4 Node ESM repos** with 8 `src/handlers/*` modules: `6` unmigrated sibling consumer tasks + `2` raw-by-spec diagnostic exception controls `rcs-07`/`rcs-08` where leaving the consumer raw is required), 3 arms (`stock-build` vs `arm-a-first-green-consumer-note` [`0` holds] vs `arm-b-consumer-disposition-hold` [`1`-shot hold]), 2 production endpoints, **48 episodes** (`$0.15667` spend).
- **Stock Pilot Calibration:** 4-task stock pilot passed `1/8` (`13%`, `0` cutoffs; Ember `0/4`, DeepSeek `1/4`).

### Results

| Model | Arm | Pass Rate | `f0` Pass | `finalPass` (incl. `C`) | Rescued | Raw-by-Spec Controls | Turns | Holds / Notes | Cutoffs (`C`) | Spend | Registry Decision |
| :--- | :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| `deepseek/deepseek-flash` | `stock-build` | 3/8 (37.5%) | 3/8 | 3/8 | 0 | 2/2 | 47 | 0 / 0 | 0 | $0.02884 | baseline |
| `deepseek/deepseek-flash` | **`arm-a-first-green-consumer-note` (`0` holds)** | **7/8 (87.5%)** | **7/8** | **7/8** | 0 | **2/2** | **47 (+0)** | **0 / 5** | **0** | **$0.03105** | **`advance` (+4 net)** |
| `deepseek/deepseek-flash` | `arm-b-consumer-disposition-hold` (`1`-shot) | **8/8 (100.0%)** | 3/8 | 8/8 | **5** | **2/2** | 67 (+20) | 7 / 0 | 0 | $0.03799 | *(100% pass, +20 turns)* |
| `meta/muse-ember-1.1` | `stock-build` | 2/8 (25.0%) | 2/8 | 2/8 | 0 | 2/2 | 81 | 0 / 0 | 0 | $0.01614 | baseline |
| `meta/muse-ember-1.1` | `arm-a-first-green-consumer-note` (`0` holds) | 2/8 (25.0%) | 2/8 | 2/8 | 0 | **2/2** | 94 (+13) | 0 / 8 | **0** | $0.02014 | `hold` |
| `meta/muse-ember-1.1` | `arm-b-consumer-disposition-hold` (`1`-shot) | 1/8 (12.5%)* | 2/8 | **7/8*** | 1 | 0/2 (`C`) | 127 | 7 / 0 | **7** | $0.02252 | *(hit 15-turn cap)* |

*\*Diagnostic insight on Ember Arm B: Ember actually fixed **5 of 6** unmigrated consumers (`finalPass = 7/8` across the 8 repos!), but the extra hold cycle pushed 7 of 8 runs to turn 16 (1 turn past the 15-turn cap), including both raw-by-spec controls (`rcs-07`/`rcs-08`).*

### Key Takeaways

1. **Massive DeepSeek Flash win at `0` holds and `+0` extra turns (`3/8 -> 7/8`, `advance`, `3/3` on real Go 1.26!):** `arm-a-first-green-consumer-note` moved DeepSeek's Go score from `0/3 -> 3/3` and overall score from `3/8 -> 7/8` (`f0=7/8`, `47 -> 47` turns, `2/2` raw-by-spec controls preserved, `0` cutoffs), while `arm-b` reached `8/8 (100%)` at `+20` turns.
2. **Clear model-specific delivery lesson for Ember:** Ember preserved `2/2` raw-by-spec controls with `0` cutoffs under `0`-hold Arm A, whereas under Arm B it fixed 5/6 unmigrated consumers (`finalPass=7/8`) but burned turn budget when holds fired on raw-by-spec controls. Any hold-based promotion for Ember MUST filter explicit `SPEC.md` raw-by-spec exceptions first; for DeepSeek, `0`-hold first-green guidance is an immediate clean win.

## Reproduction

```bash
node research/interventions/representation-consumer-sweep/check.mjs
node research/interventions/representation-consumer-sweep/runner.mjs --pilot
TRIAL_CONCURRENCY=4 node research/interventions/representation-consumer-sweep/runner.mjs
node research/interventions/representation-consumer-sweep/analyze.mjs
```
