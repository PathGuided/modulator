# Can specific diagnostic feedback improve multi-turn code repair?

**Incomplete.** The run timed out after 600 seconds. The partial logs show no successful second-turn repair. They cannot establish whether specific feedback helps or why the repairs failed.

## Design

The first prompt asks for a JavaScript module. When it fails the grader, a second prompt includes the specification, the previous code and one of three kinds of feedback.

- `no-feedback` asks for a review and a fix without naming checks.
- `raw-check-ids` lists failed checks and their descriptions.
- `check-with-values` gives check IDs and expected and actual values.

[Earlier work](../check-to-section/README.md) reported 12 repairs in 22 attempts when given the correct section and zero in 22 with a wrong section. The [original plan](trials/raw-check-feedback/plan.json) incorrectly calls the latter comparator generic. In a separate single-turn experiment, raw IDs yielded 8 passes in 16 attempts and section mapping yielded 6 in 16.

## What the interruption left unresolved

The notes report first-turn passes on the token bucket and lease manager and failures on the sliding counter and dispatcher. The repair notes include invalid answers and cutoffs. They list three generic-feedback outcomes for the counter despite only two planned assignments. The number of distinct attempts is unknown. The [incomplete result](trials/raw-check-feedback/result.json) records the known cost of $0.035 and omits grades under the [stopped-run policy](../../trials/README.md).

One run crashed while preparing feedback. The original grader could omit check results on load or initialization failure and lose the expected value when a method threw. The counter also carried future hits into earlier windows, and the dispatcher prompt left the handler arguments unspecified. The refill and cancellation checks could miss excess tokens and cancellation persisting across emits. These limitations prevent conclusions about task difficulty or diagnostic ability.

## Offline checks

The current fixtures correct those problems. Each counter scenario starts fresh. The dispatcher specification explains how to cancel an emit. The grader probes the sixth request after refill and a second emit without cancellation. Both diagnostic prompts report when code could not load or initialize. The values prompt includes thrown errors.

```sh
node research/interventions/multiturn-repair/check.mjs
```

This checks the fixtures and prompts locally. It does not replay the interrupted run. Register a new trial before using the corrected fixtures to compare feedback, and retain a receipt and outcome for each assignment.
