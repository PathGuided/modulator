# Repeated-Operation Resource Accumulation Probe

## What failure did you observe, and where is the evidence?

In long-lived concurrent and event-driven systems, bugs often preserve single-call functional correctness while leaking one handle per failed, aborted, or timed-out invocation (for example, an unsuccessful Kubernetes workhorse build that leaked 632 goroutines across 128 calls while passing single-operation checks, whereas Opus measured resource accumulation across 200 repeated operations). Single-invocation unit tests pass while $O(N)$ accumulation of `EventEmitter` listeners, shared caller `AbortSignal` listeners, active `setTimeout` handles, pool leases, or singleflight waiter slots escapes undetected.

We evaluated whether a deterministic `$0-LLM` post-test accumulation probe diagnostic and 1-shot pre-finish zero-slope loop gate improve completion and leak detection on `meta/muse-ember-1.1` across 10 unrelated 12-file Node.js v24 ESM async/event/timer/pool tasks (`40` live paired episodes in [Trial 1 (`trials/ember-accumulation-probe/`)](trials/ember-accumulation-probe/observations.json)).

## Which concept might explain the failure?

In empirical performance and resource-leak falsification—[Empirical Study of Performance Bugs](https://doi.org/10.1145/2254064.2254075) (Guoliang Jin, Linhai Song, Xiaoming Shi, Joel Scherpelz, & Shan Lu, *PLDI*, 2012) and [ Goldsmith, Aiken, & Wilkerson's Trend-Prof asymptotic empirical complexity probing](https://doi.org/10.1145/1287624.1287681) (*ESEC/FSE*, 2007)—a linear resource leak $R(N) = R_0 + c \cdot N$ ($c > 0$) is indistinguishable from bounded $O(1)$ steady-state initialization $R(N) = R_0$ at $N = 1$, yet separates deterministically via a two-point warmup-differential probe $R(N_2) - R(N_1) = 0$ for $N_2 \gg N_1 \ge 1$ across mixed success, error, timeout, and abort outcomes.

- **Analogy**: `accumulation-guard.mjs` detects modules managing disposable runtime handles (`EventEmitter` `.on`/`.addListener`, `AbortSignal.addEventListener`, `setTimeout`/`setInterval`, pool/slot maps) and checks whether passing tests execute a loop of $N \ge 50$ repeated operations paired with a concrete count/delta assertion (`listenerCount`, active handle/slot count, or post-warmup `delta === 0`).

## What exactly changes for the agent, at what moment, and what stays fixed?

- **What changes across the four arms**:
  - `stock-build-loop` (`primary[0]`): Standard 12-file ESM build loop with native `node --test` and no resource-accumulation prose or runtime triggers.
  - `upfront-resource-leak-prose`: Appends a static system-prompt instruction telling the builder to run repeated mixed-outcome invocations ($N \ge 100$) after warmup and assert zero net growth in listeners, timers, pool slots, and waiter maps.
  - `accumulation-slope-advisory`: Emits a non-blocking `$0-LLM` (`< 3 ms`) `[modulator: single-shot-resource-tests]` diagnostic once per episode after a passing `node --test` run when zero test blocks run a repeated-invocation accumulation loop ($N \ge 50$).
  - `accumulation-slope-witness-gate` (`primary[1]`): Emits the post-test diagnostic plus a 1-shot pre-finish `[modulator: accumulation-probe-hold]` gate requiring one $N \ge 50$ mixed-outcome zero-accumulation test before `finish`.
- **At what moment**: Post-passing-test `tool_result` boundary (`evaluateAccumulationTestRun`) and first `finish` call (`evaluateAccumulationFinishGate`).
- **What stays fixed**: Identical 10 disjoint 12-file Node.js v24 ESM tasks (`tasks-part1.mjs`, `tasks-part2.mjs`; `30/30` leak mutants pass `verifySingleShotFunctionalProbe` yet fail the 140-operation mixed-outcome zero-slope oracle in `check.mjs`, plus `3` silent reversal controls), pinned OpenRouter `meta` route (`strict: false`, `allow_fallbacks: false`, `reasoning: { effort: "high" }`, `temperature: 0.2`, `max_tokens: 16384`), `<= 14` turns, and identical grading (`evaluator.mjs`).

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

1. **Clean negative result (`retire`, `10/10 -> 6/10`): verification-activity churn without underlying defect density.** On idiomatic Node.js ESM `EventEmitter`, `AbortSignal`, `setTimeout`, and connection-pool tasks, stock `Ember 1.1` wrote **zero** repeated-operation loop probes (`0/10`), yet placed `.off()`, `removeEventListener()`, `clearTimeout()`, and lease-release cleanup inside `try / finally` blocks cleanly on **all `10/10` tasks** (`0` leaks on the hidden 140-operation mixed-outcome oracle).
2. **Every arm demanding 100+ iteration async tests degraded completion and inflated output tokens (`+8.9%` to `+17.1%`):** Compliance with the accumulation loop probe rose from `0/10` to `8/10..10/10`, which increased mean turns from `10.2` to `12.6` as Ember debugged real-time 100-iteration async timer and circuit-breaker tests (`health-circuit-probe-runner`, `conn-pool-scoped-checkout`, `cache-singleflight-coalescer`), causing `1`, `2`, and `3` `unfinished_turn_cap` losses across prose, advisory, and gate arms respectively (plus `1` leak regression on `leader-lease-heartbeat-guard`).
3. **Applicability law for Modulator:** Triggering repeated-operation accumulation loops merely because a file *uses* timers, event listeners, or pools violates proportional verification—confirming the broader Ember benchmark observation that excess verification activity displaces completion when poorly targeted. Any future accumulation probe must gate strictly on **static acquire/release asymmetry** in the edited diff (e.g., `addEventListener`/`.on`/`setInterval`/`go func` lacking a paired cleanup path on an early-return or error branch), never on resource-API presence alone.

## Limitations

- Evaluated in Node.js ESM where lexical `try / finally` cleanup is idiomatic; languages with unstructured background concurrency (such as Go goroutines and unbuffered channel selects in the Kubernetes failure case) exhibit substantially higher baseline leak rates and warrant a separate static-asymmetry-gated study.
- Single-repeat (`repeats: 1`) under a `<= 14`-turn budget; longer turn caps could recover `unfinished_turn_cap` episodes at higher token and latency cost.

## Offline Reproduction & Verification

```bash
node research/interventions/repeated-operation-accumulation-probe/check.mjs
node research/interventions/repeated-operation-accumulation-probe/analyze.mjs
node research/trials/registry.mjs
```
