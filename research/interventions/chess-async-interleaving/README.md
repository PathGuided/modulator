# Does a decoupled `CHESS` deferred-promise schedule gate catch and repair async JavaScript concurrency bugs?

**No model advanced.** Compared with the static audit, Mistral 5 Nano held at 8/10 passes (1.04× cost per pass). HY4.1 Flash dropped from 9/10 to 8/10 (1.10×) and retired. DeepSeek V4.1 Flash rose from 6/10 to 8/10 (0.67×) but also retired. Three of its four static cutoffs became passes. No completed failure became a pass, and one passing task regressed.

Across 90 assignments (245 API calls, `$0.342165`), the CHESS arm recorded no verifier cutoffs or deadlocks. High initial pass rates on the reasoning models (80–90%) and calls to an unavailable `require('assert')` in 23 of 30 CHESS verifiers limited what the trial could establish about the scheduler’s ability to detect races.

## Four design questions

- **What failure did you observe, and where is the evidence?** Async JavaScript services using `await` across shared state (escrow balances, single-flight caches, write-behind dirty buffers, weighted semaphores, OAuth token refreshers) pass sequential `await` tests and `Promise.all` tests against instant `async () => val` mocks because V8 resolves instant promises strictly in FIFO microtask order. In disjoint 2-task calibration (`cal-chess-print-v5` and `cal-chess-fx-v5`), raw Call-1 (`C0`) builds passed the hidden adversarial `CHESS` schedule oracle on only `2/6` (`33.3%`) runs across the three lower-cost [pinned OpenRouter routes](../../../docs/current-pinned-providers.md), and adding a static `await`-hazard `Promise.all` verifier + repair gate (`static-await-hazard-gate`) reached `4/6` (`66.7%`, `0` cutoffs).
- **Which concept might explain the failure?** Distributed event ordering ([Lamport 1978](https://doi.org/10.1145/359545.359563)) and systematic preemption-bounded concurrency testing ([Musuvathi & Qadeer, *PLDI* 2007: Microsoft `CHESS`](https://doi.org/10.1145/1250734.1250785)) show that concurrency bugs hide in specific non-FIFO happens-before interleavings (`LIFO` reverse completion, mid-`await` concurrent arrival or invalidation, and transient rejection while peer waiters are suspended). Driving those schedules deterministically requires intercepting pending `io` promises in an explicit manual queue rather than relying on `Promise.all` over immediate mocks or wall-clock `setTimeout` sleeps.
- **What exactly changes for the agent, at what moment, and what stays fixed?** All three arms execute a decoupled 2–3 call pipeline (`Call 1` builds the service from an identical functional specification; `Call 2` writes an async verifier in a fresh context; the host runs `Call 2` inside a timer-free, same-realm `node:vm` sandbox in `<50ms`; `Call 3` repairs the service only if `Call 2` throws a non-timeout assertion or runtime error):
  - `fifo-async-unit-gate`: `Call 2` writes standard async unit tests `verifyService(createService)`.
  - `static-await-hazard-gate` (primary baseline / matched active control): `Call 2` explicitly audits every `await` suspension point for `TOCTOU`, out-of-order completion, mid-`await` arrivals/invalidations, and rejection cleanup, writing `Promise.all` concurrency tests `verifyHazards(createService)`.
  - `chess-deferred-schedule-gate` (primary treatment): `Call 2` receives `createChessScheduler()` (`wrap`, `stepIndex`, `rejectIndex`, `flushFIFO`, `flushLIFO`, `drainMicrotasks`) and writes `verifyChessSchedules(createService, createChessScheduler)` driving four canonical schedules (`LIFO` reverse-resolution, mid-`await` arrival/invalidation, transient in-flight rejection, and concurrent boundary).
- **What improvement do you predict? Where could the same intervention cause harm?** Under registered `criteria` (`minNetGains: 2`, `minImprovedTasks: 2`, `maxLosses: 1`, `maxCostPerPassRatio: 1.25`), we predicted `chess-deferred-schedule-gate` would expose and repair async races missed by `static-await-hazard-gate`. Conversely, an unvetted `Call 2` schedule test can fail due to sandbox/module errors or over-strict assertions not required by the specification, triggering unnecessary `Call 3` edits that spoil an already-correct `Call 1` service.

## Prospective results (`chess-schedules`)

[Trial plan](trials/chess-schedules/plan.json) (`planHash: 4cc0acf8bf26e7f11c92b8c7bd661ec1b010711035eaf06b2e612481dc694216`) evaluated 10 multi-method async services (`escrow-ledger-transfer`, `read-through-lease-cache`, `write-behind-dirty-buffer`, `weighted-semaphore-dispatcher`, `oauth-token-singleflight`, `keyed-cas-document-store`, `saga-step-compensator`, `stream-checkpoint-committer`, `rpc-hedged-quorum-client`, and `webhook-outbox-shipper`; `repeats: 1`, 90 paired assignments / 245 API calls, total spend `$0.342165` against a `$0.42` ceiling). Every `check.mjs` reference service passes the independent hidden `CHESS` schedule oracle in `2.3–5.9ms`, while every naive FIFO implementation passes `smokeVerify` and fails `hiddenOracleVerify`. See [anonymized observations](trials/chess-schedules/observations.json) and [scored results](trials/chess-schedules/result.json).

| Model (pinned provider) | `fifo-async-unit-gate` (`C0 -> final`) | `static-await-hazard-gate` (`C0 -> final`) | `chess-deferred-schedule-gate` (`C0 -> final`) | Cutoffs / deadlocks (`fifo / haz / chess`) | True fixes / `C0` spoiled (`haz` vs `chess`) | Cost / pass (`haz -> chess`, ratio) | Decision |
| --- | :---: | :---: | :---: | :---: | :---: | --- | :---: |
| `tencent/hy4.1-flash` (`tencent/fp8`) | 5 -> 7/10 | 6 -> **9/10** | 7 -> 8/10 | `0C` / `0C` / `0C` | `4 / 1` vs `1 / 0` | $0.000813 -> $0.000897 (`1.10x`) | `retire` |
| `deepseek/deepseek-v4.1-flash-1214` (`pareto-inference/fp8`) | 8 -> 6/10 | 9 -> 6/10 | 9 -> **8/10** | `3C` / `4C` / **`0C`** | `1 / 4` vs `0 / 1` | $0.012563 -> $0.008428 (**`0.67x`**) | `retire` |
| `mistralai/mistral-5-nano` (`mistral/contributor`) | 9 -> **9/10** | 8 -> 8/10 | 8 -> 8/10 | `0C` / `1C+1D` / **`0C`** | `1 / 1` vs `0 / 0` | $0.004287 -> $0.004473 (`1.04x`) | `hold` |

### Two empirical mechanisms behind the outcome

1. **Verifier completion.** DeepSeek hit the 32,000-token limit on four static verifiers and three FIFO verifiers. Mistral had one cutoff and one deadlock under the static gate. All 30 CHESS verifiers avoided both outcomes. Compared with the static gate, DeepSeek used fewer reasoning tokens (266,277 vs 314,713) and spent 32.9% less per pass. Of its four static cutoffs, `saga-step-compensator`, `rpc-hedged-quorum-client` and `webhook-outbox-shipper` passed under CHESS. The fourth, `oauth-token-singleflight`, failed. The decision rule excludes cutoff recoveries from `validGains` and counts `escrow-ledger-transfer` as a loss (`P -> F`). That leaves zero qualifying gains and one loss.
2. **Verifier errors.** Five of the 30 static verifiers cut off during generation. The VM supplied a global `assert`, but no CommonJS `require`. Post-hoc inspection found that 23 of 30 CHESS verifiers called `require('assert')` (10 HY4.1 Flash, 8 DeepSeek, 5 Mistral). These calls triggered repairs with `ReferenceError: require is not defined` in place of a schedule failure. DeepSeek’s initial `oauth-token-singleflight` build passed the oracle, then failed after repair.

## Scope and limitations

All 10 tasks were greenfield single-file async JavaScript factories (`repeats: 1`) with clean-slate specifications where reasoning models preemptively guarded most `await` boundaries during `Call 1`, whereas HY4.1 Flash (`effort = "none"`, `C0 = 5/10–7/10`) had substantial `Call 1` concurrency defects and benefited strongly from `static-await-hazard-gate` (`9/10`). Any follow-up `CHESS` gate trial should: (1) shim `require('assert')` / `require('node:assert/strict')` to the in-realm `assert` global and ignore harness `ReferenceError`/`SyntaxError` exceptions before `Call 3` (analogous to [Daubert witness admissibility filtering](../daubert-witness-gate/README.md)), and (2) evaluate brownfield async modules containing pre-existing multi-method race bugs rather than greenfield synthesis.

## Offline verification

Run these commands from the repository root without API access:

```bash
node research/interventions/chess-async-interleaving/check.mjs
node research/interventions/chess-async-interleaving/analyze.mjs
```
