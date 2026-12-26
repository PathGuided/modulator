# Can Schmitt-trigger hysteresis reduce model escalation costs without losing pass rate?

**Advance: hysteresis achieves 100% pass rate (6/6) at 42% lower cost per pass than immediate escalation ($0.000026 vs $0.000045).** Across 6 tasks × 3 escalation policies with up to 3 attempts each ($0.00065 total), dual-threshold escalation (escalate after 2 consecutive failures, de-escalate after 1 success) matches immediate escalation's pass rate while avoiding unnecessary upgrades.

> **Distinction from [antiwindup-backpressure-control](../antiwindup-backpressure-control/README.md):** That intervention applies Schmitt trigger hysteresis as *prompt-level guidance* — teaching the model to implement hysteresis in the code it writes (e.g., hi/lo watermarks in a rate limiter). This intervention applies Schmitt trigger hysteresis as *model routing policy* — deciding which model tier processes each repair attempt. Different mechanism, same source metaphor.

## Failure observed and prior evidence

Coding agent systems that route across model tiers face a cost-quality tradeoff: cheaper models ($4.66/1B) fail more often, requiring escalation to expensive models ($9.36/1B). Naive escalation (upgrade on first failure) wastes money when the cheap model would succeed on retry. Never escalating (fixed-cheap) saves money but loses pass rate on hard tasks.

Prior work (private agent-eval-benchmarks FINDINGS.md) established that model tier matters for checking quality (Finding 26: Ember best checker) but did not test **when** to escalate. The cost distribution across tiers (2x price difference between cheapest and most expensive) means escalation policy directly impacts total spend.

## Borrowed mechanism: analogy versus evidence

**Schmitt trigger (electronics, 1930s)**: A comparator circuit with dual thresholds — the output switches HIGH when input exceeds the upper threshold, but doesn't switch back LOW until input drops below the lower threshold. This **hysteresis** prevents rapid oscillation when the input hovers near a single threshold.

The transfer to model routing: instead of escalating on every failure (single threshold), require **N=2 consecutive failures** at a tier before escalating (upper threshold), and **de-escalate after M=1 success** (lower threshold, M<N). This prevents wasting money on premature escalation while still succeeding on genuinely hard tasks.

This is an engineering analogy, not a claim about model internals. The question is whether dual-threshold escalation reduces cost at equivalent quality.

## What changes and what stays fixed

Three escalation policies across 6 tasks (2 easy, 2 medium, 2 hard), each with up to 3 attempts at temperature 0.5:

- **`fixed-cheap` (floor):** Always hy4.1-flash ($4.66/1B). Baseline cost floor, expected pass rate ceiling.
- **`immediate-escalate` (ceiling):** Escalate on every failure: hy4.1 → deepseek ($6.10/1B) → ember ($9.36/1B). Baseline cost ceiling.
- **`hysteresis` (candidate):** Start at hy4.1. Escalate after 2 consecutive failures at a tier. De-escalate after 1 success. Prevents oscillation.

**Held constant:** task specifications, grading, max attempts (3), temperature (0.5), output contract.

**Predicted gain:** hysteresis matches immediate-escalate pass rate at lower cost by retrying at the cheap tier before escalating.

**Predicted harm regime:** When tasks are genuinely hard for the cheap tier (consistent failures, not retry-able), the extra retry attempt wastes a small amount before escalating. When temperature is 0 (no retry variation), hysteresis provides no benefit over immediate escalation.

## Results (`trials/hysteresis-escalation`)

6 tasks × 3 policies, up to 3 attempts each. **$0.00065 total.**

| Policy | Pass | Cost | Cost/Pass | Avg Attempts |
|--------|------|------|-----------|--------------|
| `fixed-cheap` | 5/6 (83.3%) | $0.00022 | $0.000044 | 1.50 |
| `immediate-escalate` | 6/6 (100%) | $0.00027 | $0.000045 | 1.17 |
| **`hysteresis`** | **6/6 (100%)** | **$0.00016** | **$0.000026** | **1.17** |

### Per-difficulty breakdown

| Policy | Easy | Medium | Hard |
|--------|------|--------|------|
| `fixed-cheap` | 2/2 | 1/2 | 2/2 |
| `immediate-escalate` | 2/2 | 2/2 | 2/2 |
| `hysteresis` | 2/2 | 2/2 | 2/2 |

### Key finding: the cost savings mechanism

On `medium-sliding-window-boundary`, hy4.1 produced invalid code (load-error) on attempt 1:
- **immediate-escalate:** escalated to deepseek ($0.000126) which succeeded
- **hysteresis:** retried hy4.1 ($0.000015) which succeeded on attempt 2 (temperature variation)

That single task cost **8.4x more** with immediate escalation. Hysteresis avoided the unnecessary upgrade by giving the cheap model a second chance.

### Limitations

1. **Small sample:** 6 tasks, 3 policies. Need replication with more tasks.
2. **Difficulty calibration was off:** hy4.1 solved the 'hard' tasks on first attempt. The cost savings came from medium tasks, not hard ones.
3. **Temperature 0.5:** Introduces retry variation that may not reflect production (typically temperature 0). At temperature 0, retry may produce identical output, eliminating the hysteresis benefit.
4. **Single differentiating task:** The cost savings are concentrated in one task (medium-sliding-window). More medium-difficulty tasks needed to confirm the effect.
5. **Only 3 tiers:** More model tiers would create more complex hysteresis dynamics.

### Next steps

1. Replicate with 12+ tasks and better difficulty calibration
2. Test at production temperature (0) to see if the effect persists
3. Optimize the hysteresis threshold (N=2 vs N=3 consecutive failures)
4. Test with more model tiers (4+)

## Offline reproduction

```sh
node research/interventions/schmitt-hysteresis/check.mjs
```
