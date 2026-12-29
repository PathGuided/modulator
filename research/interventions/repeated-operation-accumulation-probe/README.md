# Repeated-Operation Resource Accumulation Probe

## What failure did you observe, and where is the evidence?

In long-lived concurrent and event-driven systems, bugs often preserve single-call functional correctness while leaking one handle per failed, aborted, or timed-out invocation (for example, an unsuccessful Kubernetes workhorse build that leaked 632 goroutines across 128 calls while passing single-operation checks, whereas Opus measured resource accumulation across 200 repeated operations). Single-invocation unit tests pass while $O(N)$ accumulation of `EventEmitter` listeners, shared caller `AbortSignal` listeners, active `setTimeout` handles, pool leases, or singleflight waiter slots escapes undetected.

We evaluated whether a deterministic `$0-LLM` post-test accumulation probe diagnostic and 1-shot pre-finish zero-slope loop gate improve completion and leak detection on `meta/muse-ember-1.1` across 10 unrelated 12-file Node.js v24 ESM async/event/timer/pool tasks (`40` live paired episodes in [Trial 1 (`trials/ember-accumulation-probe/`)](trials/ember-accumulation-probe/observations.json)).

## Which concept might explain the failure?

In empirical performance and resource-leak falsification—[Empirical Study of Performance Bugs](https://doi.org/10.1145/2254064.2254075) (Guoliang Jin, Linhai Song, Xiaoming Shi, Joel Scherpelz, & Shan Lu, *PLDI*, 2012) and [ Goldsmith, Aiken, & Wilkerson's Trend-Prof asymptotic empirical complexity probing](https://doi.org/10.1145/1287624.1287681) (*ESEC/FSE*, 2007)—a linear resource leak $R(N) = R_0 + c \cdot N$ ($c > 0$) is indistinguishable from bounded $O(1)$ steady-state initialization $R(N) = R_0$ at $N = 1$, yet separates deterministically via a two-point warmup-differential probe $R(N_2) - R(N_1) = 0$ for $N_2 \gg N_1 \ge 1$ across mixed success, error, timeout, and abort outcomes.

`accumulation-guard.mjs` detects modules that register listeners, timers or other resources. It looks for a loop bound or array length of at least 30, a resource metric and an assertion in the same non-baseline test file. This lexical check cannot establish the number of executed calls or whether the assertion measured growth.

## What exactly changes for the agent, at what moment, and what stays fixed?

- **What changes across the four arms**:
  - `stock-build-loop` (`primary[0]`): Standard 12-file ESM build loop with native `node --test` and no resource-accumulation prose or runtime triggers.
  - `upfront-resource-leak-prose` asks the builder to clean up resources on every exit path and verify repeated invocations.
  - `accumulation-slope-advisory` emits `[modulator: single-shot-resource-test]` once after a passing run without a qualifying test. It suggests ten warmup calls followed by at least 120 mixed outcomes.
  - `accumulation-slope-witness-gate` (`primary[1]`) adds a one-time `[modulator: accumulation-slope-hold]` at `finish` if the same lexical check still fails.
- **At what moment**: Post-passing-test `tool_result` boundary (`evaluateAccumulationTestRun`) and first `finish` call (`evaluateAccumulationFinishGate`).
- **What stays fixed**: Identical 10 disjoint 12-file Node.js v24 ESM tasks (`tasks-part1.mjs`, `tasks-part2.mjs`; `30/30` leak mutants pass `verifySingleShotFunctionalProbe` yet fail the mixed-outcome zero-slope oracle in `check.mjs`, plus `3` silent reversal controls), pinned OpenRouter `meta` route (`strict: false`, `allow_fallbacks: false`, `reasoning: { effort: "high" }`, `temperature: 0.2`, `max_tokens: 16384`), `<= 14` turns, and identical grading (`evaluator.mjs`).

## What improvement do you predict? Where could the same intervention cause harm?

- **Prediction**: Pre-registered in `trials/ember-accumulation-probe/plan.json` (`planHash = b0803a1257209b1912318cd145b999f9635871c7df63a4338f771372ebea9483`): `minNetGains: 2`, `minImprovedTasks: 2`, `maxLosses: 1`, `extraUsdPerAttempt <= $0.025`, and `extraMeanMs <= 60000 ms` on `accumulation-slope-witness-gate` versus `stock-build-loop`.
- **Where it could cause harm**:
  1. Writing and debugging 100-iteration async timer, `AbortSignal`, and backoff-probe loops can consume multiple turns and hit runner timeouts or turn caps even when the underlying `try / finally` implementation already has zero leaks.
  2. Late-turn edits made under turn pressure to speed up a slow 100-iteration async test can inadvertently break cleanup logic.

---

## Trial Results

### Prospective 4-Arm Trial on Muse Ember 1.1 (`trials/ember-accumulation-probe/`)

`40` live paired episodes (`4` arms × `10` tasks, `repeats: 1`, `<= 14` turns, `0` cutoffs, `0` invalid replies, total spend **`$0.2108`** against `$1.00` budget).

| Arm | Passes (`/10`) | Single-Shot Functional OK | `resource_leak_accumulated` | `unfinished_turn_cap` | Accumulation Loop Written | Mean Turns | Output Tokens | Spend (`$/pass`) | Paired $\Delta$ vs `stock` |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| `stock-build-loop` (`primary[0]`) | **`10/10`** | **`10/10`** | **`0`** | **`0`** | `0/10` | **`10.2`** | **`119,763`** | **`$0.0476`** (**`$0.00476`**) | — |
| `upfront-resource-leak-prose` | `9/10` | `9/10` | `0` | `1` | **`10/10`** | `10.8` | `140,281` (`+17.1%`) | `$0.0559` (`$0.00621`) | `+0 / -1` |
| `accumulation-slope-advisory` | `8/10` | `8/10` | `0` | `2` | `8/10` | `12.6` | `130,391` (`+8.9%`) | `$0.0533` (`$0.00666`) | `+0 / -2` |
| `accumulation-slope-witness-gate` (`primary[1]`) | `6/10` | `7/10` | `1` | `3` | `9/10` | `12.6` | `131,664` (`+9.9%`) | `$0.0540` (`$0.00901`, `1.89x`) | **`+0 / -4` (`retire`)** |

### Key Findings

1. **Stock passed all ten tasks without a detected loop test.** All ten passed the hidden resource checks. The recorded outcomes do not identify which cleanup patterns the builder used.
2. **Higher loop coverage coincided with fewer completions.** Prose, advisory and gate had ten, eight and nine loop flags respectively and one, two and three turn caps. The gate held `finish` on `health-circuit-probe-runner` and `cache-singleflight-coalescer`. Both hit the cap. The gate arm also failed the leak oracle on `leader-lease-heartbeat-guard`, finishing with six passes.
3. A follow-up could limit reminders to cases where a resource acquisition lacks a matching release. This trial tested resource registration as the trigger and did not evaluate that narrower rule.

## Limitations

- **Deviation from the plan.** The plan specified 140–150 invocations per oracle. Each task used ten warmup iterations. Five tasks then ran 130 iterations and four ran 140. `health-circuit-probe-runner` ran only 110 after warmup, for 120 total. Together the ten oracles ran 1,420 iterations including warmups for the stock arm. The recorded scores use these original workloads.
- Single-repeat (`repeats: 1`) under a `<= 14`-turn budget; longer turn caps could recover `unfinished_turn_cap` episodes at higher token and latency cost.

## Offline Reproduction & Verification

```bash
node research/interventions/repeated-operation-accumulation-probe/check.mjs
node research/interventions/repeated-operation-accumulation-probe/analyze.mjs
node research/trials/registry.mjs
```
