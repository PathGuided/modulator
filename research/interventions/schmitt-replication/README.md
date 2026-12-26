# Does temperature moderate the Schmitt-trigger hysteresis benefit? (Replication of #469)

**CRITICAL NEGATIVE RESULT: The #469 hysteresis benefit (42% cost savings) is a sampling-temperature artifact.** At production temperature 0, hysteresis is **3.4x MORE expensive** than immediate escalation. The #469 advance decision should be **reversed**.

## Research Question

Trial #469 showed Schmitt-trigger hysteresis saving 42% cost at temperature 0.5. But at production temperature 0, retries are deterministic — same prompt produces same output. Does the hysteresis benefit survive?

## Design

2×2 factorial: **temperature** (0 vs 0.7) × **policy** (immediate-escalate vs hysteresis). 8 tasks, up to 3 attempts each, starting from hy4.1-flash.

## Results

| Temperature | Policy | Pass | Cost/Pass |
|-------------|--------|------|-----------|
| **0** (production) | immediate-escalate | 6/8 | $0.000284 |
| **0** (production) | hysteresis | 6/8 | **$0.000971 (3.4x worse)** |
| **0.7** | immediate-escalate | 7/8 | $0.000229 |
| **0.7** | hysteresis | 6/8 | $0.000203 (11.4% savings, but lower pass rate) |

## Key Finding

**Hysteresis requires sampling variation to function.** At temperature 0:
- Retries produce identical output (deterministic)
- Hysteresis wastes calls retrying the same failing output before escalating
- On `hard-event-cancel-priority`: hysteresis spent $0.005368 vs immediate's $0.001276 (**4.2x more**)

At temperature 0.7:
- Retry variation allows occasional retry success
- But pass rate is LOWER (6/8 vs 7/8) — variation helps both policies differently
- Savings (11.4%) are much smaller than #469's 42% (small-sample artifact)

## Impact on #469

The #469 PR (#469) reported "ADVANCE" for hysteresis-based escalation. This replication **reverses** that decision:
- #469 used temperature 0.5 and 6 tasks (small sample)
- This trial used temperature 0 and 0.7 with 8 tasks
- At production temperature 0, hysteresis is actively harmful

**Recommendation**: Update PR #469 with this replication result. Do not deploy hysteresis-based model escalation.

## Mechanism Explanation

```
Temperature 0 (deterministic):
  Attempt 1 (hy4.1): FAIL → output A
  Attempt 2 (hy4.1, hysteresis): FAIL → output A (IDENTICAL — wasted call)
  Attempt 3 (deepseek, hysteresis): PASS
  Total: 2 hy4.1 calls + 1 deepseek call

  Attempt 1 (hy4.1, immediate): FAIL → output A
  Attempt 2 (deepseek, immediate): PASS
  Total: 1 hy4.1 call + 1 deepseek call  ← 1 fewer call

Temperature 0.7 (stochastic):
  Attempt 1 (hy4.1): FAIL → output A
  Attempt 2 (hy4.1, hysteresis): PASS → output B (DIFFERENT — variation helped)
  Total: 2 hy4.1 calls (cheaper than escalating)
```

## Offline reproduction

```sh
node research/interventions/schmitt-replication/run.mjs
```
