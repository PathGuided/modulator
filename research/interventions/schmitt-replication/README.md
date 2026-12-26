# Does temperature affect the cost of delayed model escalation?

**Retire this policy for the tested setup.** At temperature zero, hysteresis cost 3.42 times as much per pass as immediate escalation at the same pass rate. At 0.7, it cost 11.4% less per pass and lost one task. It gained no passes at either temperature.

The [earlier six-task study](../schmitt-hysteresis/README.md) held the candidate against fixed-cheap. Its secondary comparison found 42% lower cost per pass than immediate escalation at 0.5. This study uses a different task set and omits fixed-cheap, so it cannot reverse that decision or explain the earlier savings.

## What the observations show

Each policy started on HY4.1 Flash and stopped on success or after three attempts. Immediate escalation switches tiers after one failure. Hysteresis retries once on the same tier before switching. Cost per pass includes spending on failed tasks.

| Temperature | Policy | Passed | Attempts | Total USD | USD per pass |
|---|---|---:|---:|---:|---:|
| 0 | Immediate | 6/8 | 13 | 0.0017020015 | 0.00028367 |
| 0 | Hysteresis | 6/8 | 14 | 0.0058244631 | 0.00097074 |
| 0.7 | Immediate | 7/8 | 12 | 0.0016049072 | 0.00022927 |
| 0.7 | Hysteresis | 6/8 | 14 | 0.0012186778 | 0.00020311 |

The [observations](trials/temperature-moderation/observations.json) record 53 attempts costing $0.0103500496. At zero, both policies failed `hard-event-cancel-priority` after three attempts. The difference on that task ($0.005368 versus $0.001276) accounts for 99% of the cost gap. At 0.7 only immediate escalation passed that task.

## Limits

- No hysteresis assignment passed on its second attempt. The records contain task totals without individual replies, model receipts or per-attempt charges. They cannot establish that retries were identical or that sampling variation caused the difference.
- All seven failures occurred on two tasks with incomplete specifications in [services.mjs](services.mjs). The LRU grader calls `has()` although the prompt requests only `get()` and `set()`. The event grader expects `emit()` to return an array of handler results. The prompt leaves its return value unspecified. We cannot tell which failures those gaps caused.
- There was one observation per task, policy and temperature. A replication should specify both contracts and retain per-attempt evidence.

## Offline verification

The [original plan](trials/temperature-moderation/original-plan.json) describes both temperatures but provides only eight score positions per policy. The [retrospective plan](trials/temperature-moderation/plan.json) preserves the original digest and uses two blocks of eight marks in task order, first at zero and then at 0.7. Each block represents a different temperature. The registry counts 13/16 versus 12/16 across blocks.

From the repository root, check the saved grades and charges against the scorecard without contacting a provider or executing model replies.

```sh
node research/interventions/schmitt-replication/check.mjs
```
