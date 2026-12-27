# Compositional Verification

**Retire for these tasks.** Compositional generation passed the recorded scenarios in 3 of 4 attempts across two tasks and two models. Single-call generation passed all 4. Each compositional pass cost 3.3× as much on average.

## Design

The [trial](trials/unit-decomposition/plan.json) compared a single call with the full specification against three calls. The first two calls generated separate units, such as priority ordering and cancellation in the event dispatcher. The third combined them using a contract that explained how the rules interact. Both arms used the same final scenarios. The earlier SCC grouping experiment (#460) grouped rules within one prompt.

## Results

| Arm | Passes | Cost | Calls | Cost per pass |
|-----|--------|------|-------|---------------|
| Monolithic | 4/4 | $0.000492 | 4 | $0.000123 |
| Compositional | 3/4 | $0.001234 | 12 | $0.000411 |

Across the [eight observations](trials/unit-decomposition/observations.json), composition used three times as many calls and cost 2.5× as much in total.

- **HY4.1 Flash** passed both tasks in one call each. With composition, it passed the event dispatcher and returned an invalid result for the lease manager. The record does not identify which call failed. Cost per pass rose to 5.2× the baseline.
- **DeepSeek V4.1 Flash** passed both tasks in both arms. Cost per pass rose to 2.5× the baseline.

## Limits

Each model tried each task once per arm. A pass means the output passed the [recorded scenarios](services.mjs). The dispatcher cancels on both emits, so cancellation that persists between emits can go undetected. The lease checks compare only the final operation in each sequence. For example, a renewal that extends the lease but returns false can pass if the final check sees the extended lease.

Neither model gained a pass. A follow-up could test more complex specifications where single-call generation regularly fails, with separate checks for each operation and an uncancelled second emit.
