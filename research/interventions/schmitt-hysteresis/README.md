# Can Schmitt-trigger hysteresis reduce model escalation costs without losing pass rate?

**Hold.** Hysteresis passed six tasks and fixed-cheap passed five. The only difference was an invalid final reply from fixed-cheap. That leaves zero qualifying gains and zero improved tasks under the [registered criteria](trials/hysteresis-escalation/plan.json).

Hysteresis and immediate escalation both passed all six tasks. Hysteresis cost 42% less per pass in this sample. Only one task reached a retry in those two arms, and the candidate never switched tiers.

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

- **`fixed-cheap` (floor):** Always hy4.1-flash ($4.66/1B). Control for the primary comparison.
- **`immediate-escalate` (ceiling):** Escalate on every failure: hy4.1 → deepseek ($6.10/1B) → ember ($9.36/1B). Baseline cost ceiling.
- **`hysteresis` (candidate):** Start at hy4.1. Escalate after 2 consecutive failures at a tier. The policy would step down after one success, but the trial stops on the first pass.

**Held constant:** task specifications, grading, max attempts (3), temperature (0.5), output contract.

**Predicted gain:** hysteresis matches immediate-escalate pass rate at lower cost by retrying at the cheap tier before escalating.

**Predicted harm regime:** When tasks are genuinely hard for the cheap tier (consistent failures, not retry-able), the extra retry attempt wastes a small amount before escalating. When temperature is 0 (no retry variation), hysteresis provides no benefit over immediate escalation.

## Results (`trials/hysteresis-escalation`)

The [attempt histories](trials/hysteresis-escalation/observations.json) record 23 calls across 18 assignments, totaling **$0.0006480464**. Costs per pass include unsuccessful attempts.

| Policy | Pass | Cost | Cost/pass | Avg attempts |
|--------|------|------|-----------|--------------|
| `fixed-cheap` | 5/6 | $0.0002201995 | $0.00004404 | 1.50 |
| `immediate-escalate` | 6/6 | $0.0002704579 | $0.00004508 | 1.17 |
| `hysteresis` | 6/6 | $0.0001573890 | $0.00002623 | 1.17 |

Hysteresis cost 0.596× as much per pass as fixed-cheap, within the 2× limit. On `medium-sliding-window-boundary`, fixed-cheap returned three invalid replies. The [scoring rule](../../trials/decisions.mjs) counts only a graded failure followed by a pass across arms (`F → P`) as a valid gain. This pair was `I → P`. There were no losses.

### Per-difficulty breakdown

| Policy | Easy | Medium | Hard |
|--------|------|--------|------|
| `fixed-cheap` | 2/2 | 1/2 | 2/2 |
| `immediate-escalate` | 2/2 | 2/2 | 2/2 |
| `hysteresis` | 2/2 | 2/2 | 2/2 |

### Where the cost difference arose

On the sliding-window task, both immediate escalation and hysteresis received an invalid first reply. DeepSeek passed the retry for $0.0001260504. HY4.1 also passed the retry for $0.0000149485. Immediate escalation cost 8.43× as much for the retry and 4.35× as much for the complete task ($0.0001484454 versus $0.000034112).

### Limitations

- Six tasks, one run per arm and temperature 0.5 leave room for sampling variation. Fixed-cheap and hysteresis both used HY4.1 on every call. Their difference in passes cannot establish a benefit from switching tiers.
- Both harder tasks passed on the first attempt in the two escalation arms. Fixed-cheap needed a second attempt on the event dispatcher.
- Only immediate escalation switched models. No call reached Ember. Stopping on success precludes observing de-escalation, and the three-attempt limit leaves no call after a third failure.

### Next steps

Replicate at temperature 0 on at least 12 tasks, including tasks that require two retries. To compare thresholds of two and three failures, allow a fourth attempt. To test de-escalation, use a design that continues after success.

## Offline reproduction

```sh
node research/interventions/schmitt-hysteresis/check.mjs
```
