# Harel hierarchical statechart superstates and pure Moore projection

## 1. What failure did we observe, and where is the evidence?

In [`mealy-typestate-automaton`](../mealy-typestate-automaton/README.md) (`trials/multi-cycle-lifecycles`, PR #441), replacing boolean flag soup on multi-cycle protocol and hardware-interlock controllers with a **flat 1-D Mealy enum** (`state`) plus atomic `modeCtx` timer disposal and Moore hardware synchronization cut Moore hardware interlock violations by **70% (`10 -> 3`)**, **but regressed overall pass rates (`24/40` `direct` -> `18/40` `mealy-typestate-enum`, `1 hold, 3 retire`)** due to two concrete architectural defects:

1. **Flat-automaton superstate timer destruction (`3 -> 8` timer leaks):** When an active session maintains a continuous periodic timer (such as a cluster gossip heartbeat, PMU phasor sync, O2 life-support scan, or WAL lease renewal) that must stay armed without resetting its cadence across 4–6 active sub-mode transitions, atomically disposing `modeCtx` on every 1-D `transition(nextState, nextCtx)` caused models to cancel, re-arm, or orphan cross-phase superstate timers. Replicated here on 10 richer 3-actuator controllers, `flat-mealy-enum` collapsed to **`8/30 = 26.7%`** (`0/10` on `HY4.1 Flash`, `2/10` on `DeepSeek V4.1 Flash`).
2. **Cartesian state-space reasoning inflation (`1 -> 4` `24,000`-token cutoffs on `Mistral 5 Nano`):** Forbidding orthogonal superstate flags and splitting `(subMode × deferredExitIntent)` into a flat 1-D product enum inflated `Mistral 5 Nano`'s mandatory `minimal` reasoning trace by `+59.3%` in PR #441 (`+85.1%` here: `10,574 -> 19,574` mean reasoning tokens, reproducing `1 -> 4` `24k` cutoffs).

## 2. Which concept explains the failure?

- **Hierarchical Statecharts & Orthogonal Superstates** — David Harel (*Statecharts: A Visual Formalism for Complex Systems*, *Science of Computer Programming* 8(3):231–274, 1987, https://doi.org/10.1016/0167-6423(87)90035-9): Flat finite-state machines suffer exponential blowup ($|S_1 \times S_2|$) and duplicated exit/entry bookkeeping when representing nested lifecycles and orthogonal cross-phase behaviors. Factoring control into a **parent superstate** (`outerState`, owning session-wide periodic timers, epochs, and deferred superstate-exit intents) and a **nested XOR sub-state** (`subState = { mode, subTid }`, owning sub-mode-only one-shot timers) reduces complexity from multiplicative $|Outer \times Sub|$ to additive $|Outer| + |Sub|$ while guaranteeing by structure that sub-mode transitions never disturb superstate timers and superstate exit disposes all tiers in one place.
- **Pure Moore Output Projection** — Edward F. Moore (*Gedanken-Experiments on Sequential Machines*, *Automata Studies*, Annals of Mathematics Studies 34:129–153, 1956): Deriving external 3-actuator hardware interlocks via a single pure function `projectOutputs(outerState, subState)` synchronized in reverse-dependency step-down-before-step-up order preserves PR #441's interlock safety without coupling actuator posture to flat 1-D timer disposal.
- **Analogy vs. evidence:** Harel's additive superstate hierarchy directly targets both bottlenecks diagnosed in PR #441, but whether workhorse models actually adopt the two-tier split cleanly—and outperform **both** `flat-mealy-enum` and unguided `direct` synthesis—requires prospective paired evaluation.

## 3. What changes for the agent, at what moment, and what stays fixed?

The trial covers **10 multi-cycle controllers** with 205 deterministic event traces each. Seven hosts have two mutually exclusive actuators sharing one prerequisite. Three (Raft, RDMA and XA) require a chain of three actuators. Each controller has a continuous session timer and a deferred exit. The tasks are disjoint from PR #441 and the calibration probes.

- **`direct` (unguided 1-call baseline):** Synthesize `function solve(input)` directly from the controller specification.
- **`flat-mealy-enum` (PR #441 active control, `primary[0]`, 1 call):** Appends PR #441's 4-part flat 1-D Mealy/Moore rule (single string enum `state` splitting compound phases into named states, `(state, event.type)` dispatch switch, atomic `modeCtx` timer disposal in `transition(nextState, nextCtx)`, and Moore posture sync).
- **`harel-two-tier-moore` (Harel 1987 treatment, `primary[1]`, 1 call):** Appends the Harel two-tier rule:
  1. `outerState` holds the coarse lifecycle superstate (`OFFLINE` / `ACTIVE` / `LOCKED`), monotonic session epoch, uninterrupted session-wide periodic timer handle (cancelled **only** in `exitActive(nextOuter)`), fault counters, and orthogonal deferred superstate-exit flag (explicitly avoiding JS reserved keyword `super`),
  2. `subState = { mode, subTid }` holds only the active sub-mode tag and sub-mode one-shot timer handle updated via `setSubMode(nextMode, nextSubTid)`, and
  3. `projectOutputs(outerState, subState)` computes desired 3-actuator flags purely from `(outerState, subState)`, applied in reverse-prerequisite step-down-before-step-up order.
- **What stays fixed across all 3 arms:** All 10 `#private` host hardware classes and 2,050 event traces, the three lower-cost pinned OpenRouter routes (`tencent/fp8`, `pareto-inference/fp8`, `mistral/contributor`, `allow_fallbacks: false`), minimum reasoning effort (`none` on HY4.1 Flash and DeepSeek V4.1 Flash; `minimal` on Mistral 5 Nano), `temperature: 0`, `maxTokens: 24000`, single-call budget, and the `node:vm` grader.

## 4. What improvement do we predict, and where could it cause harm?

- **Prediction:** `harel-two-tier-moore` will achieve `>=2` net valid `F -> P` task gains per model over `flat-mealy-enum` (`maxLosses: 1`, `maxCostPerPassRatio: 1.35`) AND non-inferior/higher passes against unguided `direct`, eliminating cross-phase `timer_leak` failures and curbing `Mistral 5 Nano` reasoning-token inflation.
- **Where it could cause harm:**
  1. **Residual mandatory-reasoning cutoffs on `Mistral 5 Nano`:** Even additive architectural instructions add prompt structure that can still push a few complex controllers past `24,000` tokens on mandatory-CoT endpoints relative to bare `direct`.
  2. **Over-structuring simple 2-state toggles:** Two-tier separation adds ~15–20% output code tokens over bare `direct` if applied to trivial controllers without nested sub-modes or cross-phase timers.

---

## Prospective trial results (`trials/two-tier-superstate-controllers`)

- **Frozen `planHash`:** `2d004b4d013ceeeb906aff3fc8e1abba0054115671240cd7bd3807e492ab83ae`
- **Schedule:** 3 pinned models × 3 arms × 10 controllers × 1 repeat = **90 jobs** (`90` single-turn LLM calls, `2,050` traces graded per model-arm)
- **Total spend:** **`$0.092935 USD`** (within `$0.25` budget)
- **Registered criteria (`harel-two-tier-moore` vs `flat-mealy-enum`):** `minNetGains: 2`, `minImprovedTasks: 2`, `maxLosses: 1`, `maxCostPerPassRatio: 1.35`, plus `harel.passes >= direct.passes`

### Per-model paired scorecard

| Model (Pinned Provider) | `direct` | `flat-mealy-enum` | `harel-two-tier-moore` | Valid `F->P` / Losses vs `flat-mealy` | Gains / Losses vs `direct` | Cost / Pass (`direct` / `flat` / `harel`) | Decision |
| --- | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| `tencent/hy4.1-flash` (`tencent/fp8`) | 2/10 (`20%`) | 0/10 (`0%`) | **7/10 (`70%`)** | **`+7 / -0`** | **`+7 / -2` (`+5` net)** | `$0.00167` / `n/a (0P)` / **`$0.00057`** | **`hold`**\* |
| `deepseek/deepseek-v4.1-flash-1214` (`pareto-inference/fp8`) | 4/10 (`40%`) | 2/10 (`20%`) | **10/10 (`100%`)** | **`+8 / -0`** | **`+6 / -0` (`+6` net)** | `$0.00124` / `$0.00331` / **`$0.00063` (`0.19x`)** | **`advance`** |
| `mistralai/mistral-5-nano` (`mistral/contributor`) | **7/10** (`1C`) | 6/10 (`4C`) | **7/10** (`2C`) | `+0* / -3` (`+4` `C->P`) | `+1 / -1` | **`$0.00221`** / `$0.00444` / `$0.00303` (`0.68x`) | **`retire`** |
| **Pooled (30 cells / arm)** | **13/30 (`43.3%`)** | **8/30 (`26.7%`)** | **24/30 (`80.0%`)** | **`+15 valid` (`+19` raw) / `-3`** | **`+14 / -3` (`+11` net)** | **`$0.00183` / `$0.00471` / `$0.00131`** | **1 `advance`, 1 `hold`, 1 `retire`** |

*\*On `tencent/hy4.1-flash`, `harel-two-tier-moore` jumped from `0/10` (`flat-mealy-enum`, `$0.00444`) and `2/10` (`direct`, `$0.00333`) to **`7/10` (`$0.00400`, `-9.9%` less total USD than `flat-mealy-enum` and `0.34x` [`-65.7%` lower] cost per pass than `direct`)**. Under `research/trials/decisions.mjs`, `0` passes on `primary[0]` leaves `controlCost = null`, which conservatively flags `"cost per pass"` (`status: "inconclusive"` -> `hold`).*

### Primary failure categories and token counts

Each arm has 30 submissions and at most 6,150 trace executions. The [grader](tasks.mjs) skips cutoffs and stops at the first failing trace. Each failure contributes to one category. The `timer_leak` category means the returned active timer count differed from the oracle. A submission can fail earlier for another reason.

The marker column counts non-cutoff responses containing both `outerState` and `subState`, plus either `projectOutputs` or a match for `project(`. These text matches cannot establish whether a function is pure or how the controller manages state.

| Arm | Passes (`30` cells) | Moore Interlock Violations | Timer Count Mismatches | Trace / Cadence Mismatches | Runtime Throws | `24k` Cutoffs (`Mistral` Mean CoT) | Both State and Projection Markers | Total USD (`USD / pass`) |
| --- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| `direct` | 13/30 (`43.3%`) | 2 | 4 | 10 | 0 | **1** (`10,574` tok) | 0/29 (`0.0%`) | **`$0.02379`** (`$0.00183`) |
| `flat-mealy-enum` | 8/30 (`26.7%`) | 4 | 3 | 10 | 1 | 4 (`19,574` tok) | 0/26 (`0.0%`) | `$0.03769` (`$0.00471`) |
| `harel-two-tier-moore` | **24/30 (`80.0%`)** | **2** | **0** | **2** | **0** | 2 (`15,239` tok) | **28/28 non-cutoff (`100%`)** | `$0.03145` (**`$0.00131`**) |

### Key mechanistic findings

1. **`100%` (`10/10`) sweep on `DeepSeek V4.1 Flash` (`advance`) and `3.5×` lift (`2/10 -> 7/10`) on `Tencent HY4.1 Flash`:**
   On the two routes with reasoning effort set to `none`, the direct prompt passed 6/20 tasks, the flat enum prompt passed 2/20 and the Harel prompt passed 17/20. DeepSeek passed all ten Harel tasks at 0.19× the cost per pass of the flat enum prompt and 0.50× that of the direct prompt.
2. **The grader recorded no primary timer count mismatches for Harel.**
   Four direct submissions and three flat enum submissions failed first on timer count. Trace mismatches accounted for 10 failures in each control and two in the Harel arm. All 28 non-cutoff Harel submissions matched both marker checks. These observations are consistent with improved timer handling, but they cannot identify what caused the difference or rule out later failures.
3. **`Mistral 5 Nano` mandatory-reasoning CoT tax reduced (`19,574 -> 15,239` tokens, `4C -> 2C`), but retired due to `P -> C` swaps:**
   Compared with the flat enum prompt, the Harel prompt cut `Mistral 5 Nano`'s mean reasoning tokens by **`22.1%`** (`19,574 -> 15,239`), halved `24,000`-token cutoffs (`4C -> 2C`), cut cost per pass by **`31.8%`** (`0.68x`), and raised raw passes from `6/10` to `7/10` (matching `direct`). However, because `decisions.mjs` credits `0` `validGains` for the `4` `C -> P` cutoff recoveries while counting `2` `P -> C` cutoffs (`raft-lease-quorum-node`, `distributed-2pc-xa-coordinator`) and `1` `P -> F` (`rdma-qp-memory-registration`) as losses (`+0 valid / -3`), `Mistral 5 Nano` is retired. Harel two-tier prompting should therefore be targeted specifically at non-thinking / low-CoT workhorse routes (`DeepSeek V4.1 Flash`, `Tencent HY4.1 Flash`).

### Limitations & offline verification

- Single-file synchronous JavaScript discrete-event controllers (`10` tasks, `205` multi-cycle traces each = `2,050` traces, `repeats: 1`, `90` jobs across the three lower-cost pinned OpenRouter endpoints).
- Reproduce all 2,050 multi-cycle oracle traces (`0` hardware violations), prompt checks, and scorecard reconciliations offline without API keys:

```bash
node research/interventions/harel-hierarchical-statecharts/check.mjs
node research/interventions/harel-hierarchical-statecharts/analyze.mjs
node research/trials/registry.mjs
```
