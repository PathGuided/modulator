# Raw-vs-Filtered Representation Consumer Sweep & Multi-Edit Search Cluster Ranking (Study 5)

## Motivation

In Microbenchmark 002 (`run-2026-12-30` on OPA), DeepSeek searched `ParsedModules` at `T73` (finding **10 production files**, including `cmd/deps.go:145`), read `cmd/deps.go:110–170` at `T74`, migrated 4 sibling files (`v1/bundle/store.go`, `v1/bundle/bundle.go`, `v1/repl/repl.go`, `v1/tester/runner.go`), and passed full `go test ./cmd` **five times** (T132–T180) — yet still failed `opa deps` because `cmd/deps.go:145` continued reading raw unfiltered modules.

The [stock search ledger](../../../src/adapters/pi/search-ledger.mjs) keeps an all-read cluster actionable only when it has at most six files. It then shows the first three actionable clusters in search order.

## Offline replay of the OPA T73 cluster

The replay models the ten T73 hits as read, with four edited. Of the three earlier clusters in `check.mjs`, only `c2` and `c3` have an edited file. The size cutoff alone excludes T73 even with a slot available.

| Selector | Top Surfaced Cluster | Surfaced `cmd/deps.go`? | Top 3 Actionable Paths |
| :--- | :--- | :---: | :--- |
| Stock `search-ledger` (`hits.size <= 6`, FIFO `.slice(0, 3)`) | `c2-early-file` | **No** | early noisy hits only |
| Upgraded `evaluateUpgradedSearchLedger` (`edited >= 2` up to 24 files, entrypoint boost) | **`c4-T73-ParsedModules`** | **Yes** | `["cmd/check.go", "cmd/deps.go", "cmd/refactor.go"]` |

A separate synthetic case isolates FIFO. It adds an edit to `bundle/bundle.go` and leaves `cmd/deps.go` unread. Stock shows T73 with two earlier active clusters and drops it with three. The upgraded ranker puts T73 first in both the all-read replay and the crowded case. The live trial below exercises the diff-based sweep only.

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
| `meta/muse-ember-1.1` | `arm-b-consumer-disposition-hold` (`1`-shot) | 1/8 (12.5%) | 2/8 | **7/8** | 1 | 0/2 (`C`) | 127 | 7 / 0 | **7** | $0.02252 | *(hit 15-turn cap)* |

## What the observations show

- **DeepSeek Flash** passed 3/8 tasks in stock and 7/8 in Arm A, using 47 turns in each. It passed all three Go migration tasks in Arm A and preserved both raw-by-spec controls. Of the four gains, `rcs-01` and `rcs-02` received a note. `rcs-03` and `rcs-05` improved without one. The comparison measures assignment to Arm A, so it cannot attribute all four gains to a delivered note. Arm B passed 8/8 using 20 extra turns.
- **Ember** passed 2/8 in both stock and Arm A. In Arm B the final oracle passed on five of six migration tasks and both controls, but only one run passed within budget. Seven runs reached turn 16. Six of those received a hold, including both raw-by-spec controls. `rcs-03` reached the cap without a hold. A follow-up could test whether excluding explicit raw-by-spec exceptions reduces cutoffs.

## Reproduction

```bash
node research/interventions/representation-consumer-sweep/check.mjs
node research/interventions/representation-consumer-sweep/runner.mjs --pilot
TRIAL_CONCURRENCY=4 node research/interventions/representation-consumer-sweep/runner.mjs
node research/interventions/representation-consumer-sweep/analyze.mjs
```
