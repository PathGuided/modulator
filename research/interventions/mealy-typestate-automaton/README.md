# Mealy/Moore typestate automaton representation rule

Replaces ad-hoc boolean mode flags and scattered imperative timer/actuator cleanup with an explicit single-enum typestate automaton (`state`), `(state, event.type)` Mealy transition dispatch, atomic replacement/disposal of mode-scoped context (`modeCtx`), and state-derived Moore hardware/resource posture synchronization.

## Failure observed

On multi-cycle protocol, connection, lease, PLC, and hardware-driver controllers with 6–10 operational phases, concurrent timer handles, deferred barrier intents (e.g. graceful sleep/drain requested mid-checkpoint or mid-FLR), and multi-cycle fault/recovery loops, unguided models (`direct`) frequently encode lifecycle posture as **Boolean Flag Soup** (`isConnected`, `isPaused`, `isResetting`, `sleepPending`, `isDraining`, `isLockedOut`) alongside scattered timer IDs and imperative actuator calls. Across 6–12 transitions—especially cross-cutting faults, aborts, or deferred shutdowns—models forget to clear one stale boolean flag, forget to cancel one superseded timer handle in the event wheel, or toggle ordered hardware interlocks redundantly or out of order, corrupting subsequent cycles. Standard defensive advice to "audit and reset every boolean flag and counter on transitions" (`boolean-reset-hygiene`) still leaves illegal hybrid flag combinations representable in memory.

## Concept

Combines **Sequential Circuit Theory** (Mealy, *A Method for Synthesizing Sequential Circuits*, Bell System Technical Journal 1955; Moore, *Gedanken-Experiments on Sequential Machines*, Automata Studies 1956) with **Typestate Engineering** (Strom & Yemini, *Typestate: A Programming Language Concept for Enhancing Software Reliability*, IEEE TSE 1986):
- A controller with $k$ boolean flags permits $2^k$ bit vectors even when only $7\text{--}10$ operational modes are legal; representing control state as a **single mutually exclusive string enum `state`** (splitting compound sub-modes like `FLR_LIVE`, `FLR_QUIESCED`, and `FLR_SLEEP` into explicit named states) makes illegal flag combinations unrepresentable.
- Dispatching transitions through an explicit **`(state, event.type)` Mealy switch/table** validates whether an event or timer callback is legal in the current state before mutating any state.
- Storing phase-scoped transient fields and armed timer handles inside a **mode-scoped sub-object (`modeCtx`)** disposed and replaced atomically inside a single `transition(nextState, nextCtx)` helper eliminates stale timer leaks structurally, while synchronizing external hardware interlocks as a **pure Moore function of `nextState`** (stepping down dependents before prerequisites) eliminates redundant or out-of-order actuator violations.
- This is a structural software-architecture analogy tested empirically here: forcing a flat 1D enum can hurt if a domain genuinely consists of $m$ orthogonal concurrent state components whose Cartesian product explodes ($|S_1 \times \dots \times S_m|$), causing the model to omit product states or bloat code length.

## What changes for the agent

Across 10 multi-cycle protocol, transaction, and hardware-interlock controllers (each graded against 205 multi-cycle event traces = 2,050 traces total in `node:vm` with `#private` timer-wheel and Moore-interlock violation detectors) and 4 pinned OpenRouter endpoints, task specifications, host classes, token limits (`maxTokens: 24000`, `temperature: 0.2`), and single-call budget stay fixed while architectural prompt guidance varies across three 1-call arms:
1. `direct` (unguided baseline): synthesize `function solve(input)` directly from the specification.
2. `boolean-reset-hygiene` (matched active control): adds explicit imperative defensive-hygiene guidance instructing the model to audit every state variable, boolean status flag, timer handle, actuator state, and counter on every transition, timeout, and error path so stale state from prior phases is cleared.
3. `mealy-typestate-enum` (primary treatment): adds the 4-part Mealy/Moore typestate rule—(1) forbid boolean mode flags in favor of a single explicit string enum `state` over mutually exclusive modes, (2) validate transitions via an explicit `(state, event.type)` Mealy dispatch table, (3) isolate phase-specific fields and timer IDs in `modeCtx` disposed/replaced atomically inside `transition(nextState, nextCtx)`, and (4) synchronize host Moore hardware posture inside `transition(...)` as a pure function of `nextState`.

## Predicted improvement and failure modes

Predicted to outperform both `boolean-reset-hygiene` (primary active control) and `direct` at **matched 1-call token cost** by eliminating leaked timer handles (`activeTimers`), Moore hardware interlock violations (`violations`), and Cycle-1-to-Cycle-2 stale-flag bleed. Potential harms:
- Enumerating compound product states explicitly (e.g. `COMMIT_LIVE`, `COMMIT_PAUSED`, `COMMIT_REBAL`, `COMMIT_UNSUB`) can omit one product branch if the developer/model fails to enumerate the full reachable subset of modes, whereas orthogonal booleans handle truly independent axes compactly.
- Extra architectural boilerplate inside `transition(...)` slightly increases output code tokens (~10%–25%), which could increase cost-per-pass if accuracy gains are zero.

## First trial results (`multi-cycle-lifecycles`)

Prospective 10-task, 3-arm decision trial (`planHash` `8e9674d9700a03320038d28d6145e502f491c2b157be54646d26d1b0012d89a2`, 120 cells, 2,050 multi-cycle event traces per arm, `$0.1210` total spend vs `$0.35` budget, `2` runtime exceptions scored as invalid (`I`), `7` cutoffs (`C`)) across all four pinned OpenRouter routes (`allow_fallbacks: false`), primary comparison `boolean-reset-hygiene` vs `mealy-typestate-enum`:

| Model (Pinned Route) | `direct` | `boolean-reset-hygiene` | `mealy-typestate-enum` | `F->P` vs `hygiene` | `F->P` vs `direct` | Moore Viol (`D/H/M`) | Timer Leaks (`D/H/M`) | Verdict |
| --- | ---: | ---: | ---: | ---: | ---: | :---: | :---: | --- |
| `meta/muse-ember-1.1` (`meta`) | `9/10` (`$0.0096`) | `9/10` (`$0.0100`) | `7/10` (`$0.0121`) | `+1 / -3` | `+1 / -3` | `0 / 0 / 0` | `1 / 1 / 1` | **`retire`** |
| `tencent/hy4.1-flash` (`tencent/fp8`) | **`3/10`** (`$0.0036`) | `1/10` (`$0.0039`) | `1/10` (`$0.0047`) | `+1 / -1` | `+0 / -2` | `4 / 7 / 2` | `1 / 0 / 4` | **`retire`** |
| `deepseek/deepseek-v4.1-flash-1214` (`pareto-inference/fp8`) | **`4/10`** (`$0.0054`) | `3/10` (`$0.0051`) | **`4/10`** (`$0.0077`) | **`+3 / -2`** | `+2 / -2` | `2 / 3 / 1` | `2 / 2 / 3` | **`hold`** |
| `mistralai/mistral-5-nano` (`mistral/contributor`) | `8/10` (`$0.0165`, `1C`) | `8/10` (`$0.0182`, `2C`) | `6/10` (`$0.0243`, `4C`) | `+0 / -2`* | `+0 / -2`* | `0 / 0 / 0` | `1 / 0 / 0` | **`retire`** |
| **Total (40 cells/arm)** | **`24/40` (`60.0%`, `$0.0350`)** | **`21/40` (`52.5%`, `$0.0371`)** | **`18/40` (`45.0%`, `$0.0488`)** | **`+5 / -8`** | **`+3 / -9`** | **`6 / 10 / 3`** | **`5 / 3 / 8`** | `1 hold, 3 retire` |

*\*On `mistralai/mistral-5-nano`, `6/6 (100%)` non-cutoff `mealy-typestate-enum` controllers passed all 205 traces; both losses vs `boolean-reset-hygiene` were `P -> C` `24,000`-token cutoffs caused by mandatory `minimal` reasoning token growth (`11,490 -> 13,027 -> 18,299` mean reasoning tokens).*

### Scoring limitations

The direct Tencent Kafka controller and the Mealy DeepSeek NVMe controller threw runtime exceptions. Both count as invalid under the registered outcome rule.

Two frozen prompts allow conflicting interpretations on scored traces.

- For `pcie-dma-ring-engine`, the prompt lists live operation and reset as the states that accept `UNQUIESCE`. The oracle also restores bus mastering from the paused state on four traces.
- For `oauth-refresh-circuit-pool`, the prompt specifies both `UNMOUNTING_REJECT` and `UNAVAILABLE` for an API call during a refresh with a pending unmount. The oracle expects `UNMOUNTING_REJECT` on two traces.

A single mismatch fails the entire controller. The scores retain the original oracle decisions. The records do not establish whether prompt interpretation contributed to regressions on these two tasks.

### Key mechanistic findings

1. **100% architectural adoption & 70% reduction in Moore hardware interlock violations:** `36/36 (100%)` of non-cutoff `mealy-typestate-enum` replies implemented a centralized `transition(...)` helper (`0/40` in `direct`, `0/40` in `boolean-reset-hygiene`). Centralizing hardware actuator updates as a pure Moore function of `nextState` cut primary-failure interlock violations from **`10` (`boolean-reset-hygiene`) and `6` (`direct`) down to `3`** (`7 -> 2` on HY4.1 Flash; `3 -> 1` on DeepSeek V4.1 Flash). Notably, imperative `boolean-reset-hygiene` **worsened** hardware interlock violations (`6 -> 10`) because non-thinking models blindly reset already-off actuators on every transition.
2. **Harel's (1987) flat-automaton superstate gap on cross-phase timers:** Both predicted harms in `README.md` materialized. When a lifecycle includes a background periodic timer (such as a session heartbeat, MMIO health check, or visibility-lease renewal) that must stay armed without resetting its cadence across sub-mode transitions (`LIVE <-> PAUSED <-> COMMITTING/FLR`), forbidding auxiliary sub-flags and atomically disposing `modeCtx` inside every 1D `transition(nextState, nextCtx)` may have led models to cancel, re-arm, or orphan cross-phase timers (`timer_leak` rose `3 -> 8`, and Muse Ember 1.1 regressed `9/10 -> 7/10` despite fixing `nvme-wear-gc-controller`). As Harel (*Statecharts*, 1987) showed for sequential circuits, shared cross-phase timers belong to a parent **superstate**, not a flat 1D leaf state's disposable `modeCtx`.
3. **Mandatory-reasoning token tax on `mistralai/mistral-5-nano`:** Constructing an explicit 1D product enum and `(state, event.type)` table inflated `Mistral 5 Nano`'s mandatory `minimal` reasoning trace by `+59.3%` over `direct` (`11,490 -> 18,299` reasoning tokens), increasing `24,000`-token cutoffs from `1 -> 4` even though every completed `mealy-typestate-enum` response (`6/6`) passed `205/205` traces cleanly.
4. **Actionable design synthesis:** Only `deepseek/deepseek-v4.1-flash-1214` (`reasoning: none`) gained over `boolean-reset-hygiene` (`3/10 -> 4/10`, `+3/-2` `F->P`, rescuing `gpu-mig-slice-scheduler`, `stripe-webhook-idempotency-worker`, and `optical-dwdm-amplifier-link`). Future work should decouple the **pure Moore actuator-posture synchronizer** (which reliably eliminated redundant/out-of-order hardware toggles) from flat 1D `modeCtx` timer disposal.

### Offline verification

```sh
node research/interventions/mealy-typestate-automaton/check.mjs
node research/interventions/mealy-typestate-automaton/analyze.mjs
```
