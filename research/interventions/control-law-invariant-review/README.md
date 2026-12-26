# Control-Law Invariant Review for Stateful Controllers

**Retire on Tencent HY4.1 Flash; hold on DeepSeek V4.1 Flash and Mistral 5 Nano.** A generic
clause-and-trace checklist beat the control-law-specific review block on Tencent (19/20 vs 12/20)
and matched or beat it on the other routes. The route-level details are below.

## What failure did you observe, and where is the evidence?

Static review prompts have helped reviewers find missing obligations when they name the structure
to check: [weakest-precondition-backward](../weakest-precondition-backward/README.md) traces
invariants backwards, [near-miss-boundaries](../near-miss-boundaries/README.md) pairs close
boundary cases, and [callsite-subcontract-audit](../callsite-subcontract-audit/README.md) checks
call-site contracts. On the other hand, the study in
[cone-of-influence](../cone-of-influence/README.md) shows that a narrower review instruction can
also make a reviewer skip obligations that are outside its focus.

Before this trial, a disjoint scratch calibration on two controller families
(`calib-valve-regulator`, `calib-probe-thermostat`) gave `8/12` correct direct-trace verdicts and
indexes with `0` token cutoffs (`6/6` clean, `2/6` buggy). Reviewers at minimum reasoning effort
also gave concrete failure kinds:

- A clean 3-field controller was sometimes flagged `BUG` at index `0` (`false_alarm`).
- Mutated controllers whose first divergence occurred at event `16` or `19` were reported as
  `PASS` (`missed_bug`) or answered with an early guessed index (`wrong_index`), even when the
  implementation differed from the specification in a single control-law line.

The tested failure is therefore: when a reviewer has to decide whether a stateful controller
implementation matches its specification on one concrete input trace, it often either misses a
single mutated control-law line or reports the wrong first divergent snapshot index. On the 60
unguided `direct-trace` cells of this trial, all `30/30` clean cases were accepted, but only
`10/30` mutated cases were localized correctly (`0` cutoffs, `0` invalid).

## Which concept might explain the failure?

We borrow executable control-law invariants from control theory and queuing:

- **Åström anti-windup** — [Åström & Rundqwist, *Integrator Windup and How to Avoid It* (ACC 1985)](https://doi.org/10.23919/ACC.1985.4788700);
  [Åström & Hägglund, *Advanced PID Control* (ISA 2006)](https://www.isa.org/products/advanced-pid-control). Saturation is computed from the unsaturated command before any integrator/ledger update; the integral is guarded by the unclamped condition or a `kb * (sat - unsat)` back-calculation term.
- **Schmitt-trigger hysteresis** — [O. H. Schmitt, *A Thermionic Trigger*, J. Sci. Instrum. 15 (1938)](https://doi.org/10.1088/0950-7671/15/1/305). One latched stage/boolean is compared against asymmetric thresholds and a dwell timestamp instead of a single threshold.
- **Little's law backpressure** — [J. D. C. Little, *A Proof for the Queuing Formula L = λW*, Operations Research 9(3) (1961)](https://doi.org/10.1287/opre.9.3.383). Capacity is derived from `rate × deadline`, with ceiling rounding and latched high/low watermark ordering (service → resume → arrivals → clamp → pause).
- **AIMD and GCRA ledgers** — [V. Jacobson, *Congestion Avoidance and Control* (SIGCOMM 1988)](https://doi.org/10.1145/52324.52356); [J. S. Turner, *New Directions in Communications* (IEEE Commun. Mag. 1986)](https://doi.org/10.1109/MCOM.1986.1093086). Cooldown countdowns, floor/ceil decrease rules, backoff caps, and a theoretical-arrival-time ledger.

This is a mechanism transfer, not an analogy: the review block tells the reviewer which concrete
state variables and update order to check in the candidate code, then requires an event-by-event
trace of those variables until the first snapshot difference. The nearby regime where the same
intervention can cause harm is a mutation that is already caught by an ordinary full
clause-by-clause walk; the control-law block narrows attention to four laws and can crowd out
checking the rest of the specification, which is what we observed on Tencent HY4.1 Flash.

## What exactly changes for the agent, at what moment, and what stays fixed?

- **What changes**: every arm asks the same question about the same specification, implementation
  and input trace, and requires the same reply format: a `Trace:` section with one line per event
  index, then a final JSON object `{"verdict":"PASS"|"BUG","firstMismatchIndex":<index or null>}`.
  The two primary arms differ only in the appended block (word counts `135` and `134`):
  1. `direct-trace` (`plan.arms[0]`): no appended block.
  2. `spec-trace-checklist` (`primary[0]`): a generic specification clause-and-trace checklist
     (list input/state/snapshot fields, exact comparisons and boundaries, order of operations,
     initial values/resets, event-by-event walk, shape check).
  3. `control-law-invariant-review` (`primary[1]`): the Åström anti-windup, Schmitt-trigger
     hysteresis, Little's-law backpressure, and slew/AIMD/GCRA ledger checklist, walking those
     state variables event by event to the first divergent snapshot.
- **Timing**: at review time, after an implementation and one concrete input trace exist, before
  accepting the implementation.
- **What stays fixed**: the 20 cases (`10` controller families × `clean` + one single mutation),
  the specification, candidate code and input per case, the pinned OpenRouter routes
  (`tencent/fp8`, `pareto-inference/fp8`, `mistral/contributor`, `allow_fallbacks: false`), the
  reasoning settings (`none`, `none`, `minimal`), `temperature: 0`, `max_tokens: 24000`, and the
  deterministic grader that compares the final JSON verdict and first mismatch index against
  executing the reference and case implementations on the case input.

## What improvement do you predict? Where could the same intervention cause harm?

- **Prediction (pre-registered in [`trials/trace-localization-pair/plan.json`](trials/trace-localization-pair/plan.json), `planHash = 15ae57895034bb82d3595f015af36e1b4c99fa880f2fe5fd4f74a5f1b6017923`)**: at least `2` net exact cases per model over `spec-trace-checklist` (`minNetGains: 2`, `minImprovedTasks: 2`), at most `1` loss, and cost per pass at most `1.35×`, while not falling below `direct-trace`.
- **Where it could reverse or cause harm**: the control-law block is narrower than the generic
  checklist. If a reviewer follows the four control-law sections instead of the whole
  specification, an ordinary ordering or boundary clause outside those sections can be missed. On
  Tencent HY4.1 Flash this happened: `spec-trace-checklist` fixed `8` more bug cases than
  `direct-trace` (bug passes `1/10 → 9/10`), while `control-law-invariant-review` reached only
  `2/10` bug passes and lost `7` cases against the checklist.

## Trial Results (`trials/trace-localization-pair/`)

Pre-registered prospective 20-case review trial (`10` clean + `10` single-mutation cases,
`repeats: 1`, `180` total cells across 3 low-cost pinned routes, total spend **`$0.032187`** against
`$0.20` budget). Truth was computed deterministically from reference-vs-case execution on each
case input (`cases.mjs`, verified in `check.mjs`); no raw model prose is stored in the repository.

### Paired exact verdict + first-mismatch-index scorecard

| Model (Pinned Provider, Effort) | `direct-trace` | `spec-trace-checklist` (`primary[0]`) | `control-law-invariant-review` (`primary[1]`) | Clean / Bug split (`direct → checklist → control`) | Paired Δ vs checklist (valid / losses) | Δ vs direct | Cost / Pass (`checklist → control`) | Decision |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| `tencent/hy4.1-flash` (`tencent/fp8`, `none`) | `11/20` (`$0.00185`) | **`19/20`** (`$0.00459`) | `12/20` (`$0.00203`) | `10+1` → `10+9` → `10+2` | `+0 / -7` (`0` valid) | `+1 / -0` | `$0.000242` → `$0.000169` (`0.70×`) | **`retire`** |
| `deepseek/deepseek-v4.1-flash-1214` (`pareto-inference/fp8`, `none`) | `10/20` (`$0.00241`) | `11/20` (`$0.00504`) | `11/20` (`$0.00264`) | `10+0` → `10+1` → `10+1` | `+1 / -1` (`1` valid) | `+1 / -0` | `$0.000458` → `$0.000240` (`0.52×`) | **`hold`** |
| `mistralai/mistral-5-nano` (`mistral/contributor`, `minimal`) | `19/20` (`$0.00408`) | `18/20` (`$0.00527`) | `19/20` (`$0.00428`) | `10+9` → `10+8` → `10+9` | `+1 / -0` (`1` valid) | `+1 / -1` | `$0.000293` → `$0.000225` (`0.77×`) | **`hold`** |
| **Pooled (60 episodes / arm)** | **`40/60` (`66.7%`, `$0.00834`)** | **`48/60` (`80.0%`, `$0.01490`)** | **`42/60` (`70.0%`, `$0.00895`)** | `30+10` → `30+18` → `30+12` | `+2 / -8` | `+2 / -1` | `$0.000310` → `$0.000213` (`0.69×`) | **1 `retire`, 2 `hold`** |

### What changed on paired cases

- **Clean cases were at ceiling.** All three arms accepted `30/30` clean implementations; every
  failure was on a mutated implementation (`false_alarm = 0` in all arms). The decision therefore
  rests on the 10 mutated cases per arm and model.
- **The generic checklist was the strongest arm on Tencent HY4.1 Flash.** It repaired almost
  every missed mutation (`bugPasses 1/10 → 9/10`) with `0` cutoffs, while spending more per pass
  (`$0.000242`) than direct (`$0.000168`) and control-law (`$0.000169`). The control-law block did
  not transfer that gain: it recorded `3` missed bugs and `5` wrong indexes on Tencent.
- **DeepSeek V4.1 Flash stayed low.** All arms passed the 10 clean cases but localized at most
  `1/10` mutations (mostly `wrong_index`, with `1` missed bug in direct/control and `4` in the
  checklist). The checklist cost `$0.00504` against `$0.00264` for control-law; per-pass costs
  were still dominated by the tiny clean-case denominator (`0.52×` checklist→control).
- **Mistral 5 Nano was near ceiling.** It passed `19/20` (direct), `18/20` (checklist), and
  `19/20` (control-law) with `0` cutoffs. Its single remaining failure was a missed bug on
  `gcra-virtual-scheduling` in direct/control; the checklist missed `congestion-aimd-cooldown` and
  `circuit-breaker-window-hysteresis`.
- **Calibration vs trial.** The disjoint scratch calibration (`8/12`, `66.7%`, `0` cutoffs;
  `2/3` models per bug case) sat at the upper edge of the `25%–65%` target; the trial's
  `direct-trace` baseline was also `40/60` (`66.7%`) with `0` cutoffs, driven by `30/30` clean
  cases and `10/30` bug cases. The pre-registered plan was frozen only after that calibration.

### Interpretation

The control-law invariant block is **not** a free win over a generic clause-and-trace checklist
for this review format. The evidence says the reviewer already benefits from writing a per-event
trace and walking the specification's clauses; naming four control-law sections instead of the
full clause list made Tencent HY4.1 Flash skip most of the mutations and lose `7` cases outright.
The control-law block did reduce cost per pass relative to the much more verbose generic
checklist on all three routes (`0.52×–0.77×`), and matched or beat direct on DeepSeek and Mistral,
but it did not reach the pre-registered `minNetGains: 2` toward the checklist. Follow-up should
test whether a *combined* generic-plus-control-law checklist keeps the checklist's `19/20` on
Tencent without the cost, or whether the control-law block only transfers on tasks with many
control-law interactions (multi-mode host-interlocked controllers rather than single 2–4 field
controllers).

## Limits

- Twenty single-call frozen review cases (repeats: 1, 180 cells) with no tools for the reviewer;
  index localization depends on mental simulation and reasoning setting (`none`/`minimal`).
- Clean cases are at ceiling (`30/30` across arms); the trial carries signal only on the 10
  single-mutation bug cases per model.
- The control-law review block was narrower than the specification; this trial cannot separate
  "wrong invariants named" from "fewer clauses checked". The generic checklist arm shows the
  second effect is large.
- Provider and route conditions are the three lower-cost pinned endpoints only; Meta Muse Ember
  1.1 was intentionally omitted per the portfolio cost rule.
