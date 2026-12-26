# Can specific diagnostic feedback improve multi-turn code repair?

**Incomplete (timed out). Partial data: 0 successful Turn-2 repairs across all feedback arms.** When Turn 1 fails, Turn 2 also fails regardless of whether feedback is generic, raw check IDs, or check IDs with expected/actual values. The bottleneck is diagnostic ability, not feedback specificity.

## Concept

Two-turn repair trial testing whether specific grader feedback improves repair success over generic "review and fix" prompts. Informed by prior Finding 46 (E9: section naming 12/22 vs 0/22) and trial #466 (raw check IDs 50% vs section-mapped 37.5% in single-turn synthesis).

## Arms

- **`no-feedback`**: "Some checks failed. Review the specification carefully and fix the issues."
- **`raw-check-ids`**: Lists failed check IDs with descriptions (e.g., "CHK-refill: Tokens refill based on elapsed time")
- **`check-with-values`**: Lists failed check IDs with expected vs actual values

## Partial Results

Trial timed out at 600s. Data from scratch logs:

| Task | Turn 1 | Turn 2 (all arms) |
|------|--------|-------------------|
| `token-bucket-limiter` | P (all) | — (no repair needed) |
| `lease-manager` | P (all) | — (no repair needed) |
| `sliding-window-counter` | F (all) | F/I/C (0 repairs) |
| `event-dispatcher` | F (all) | F/C (0 repairs) |

**0 successful repairs** across ~11 Turn-2 attempts where Turn 1 failed.

## Key Finding

**The bottleneck is diagnostic ability, not feedback specificity.** Models that produce broken code on Turn 1 cannot repair it on Turn 2 even when told exactly which checks failed and what the expected vs actual values are. Specific feedback doesn't help when the model can't diagnose the root cause.

This contrasts with Finding 46 (E9: 12/22 repair success) which was on **real repository tasks**. Synthetic single-file JS modules may be bimodal: either too easy (Turn 1 passes) or too hard (Turn 2 can't repair). Real repository bugs may be more "repairable" because they involve smaller, more localized changes.

## Limitations

1. **Incomplete**: Timed out before all model-task-arm combinations completed
2. **Bimodal task difficulty**: No "medium" tasks where Turn 1 fails but Turn 2 can succeed
3. **Synthetic tasks**: Single-file JS modules may not reflect real repository repair dynamics
4. **Two models only**: hy4.1-flash and deepseek-v4.1-flash (cheapest tiers)
5. **Bug in runner**: One sliding-window run crashed with "Cannot read properties of undefined" — `checkResults` was undefined in some edge case

## Next Steps

1. Use real repository tasks (like E9) instead of synthetic modules
2. Design synthetic tasks with "repairable" bugs (subtle but fixable with targeted feedback)
3. Fix the runner bug and complete the trial

## Offline reproduction

```sh
node research/interventions/multiturn-repair/check.mjs
```
