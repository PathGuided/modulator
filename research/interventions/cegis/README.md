# Can counterexamples help repair stateful JavaScript modules?

**Hold for both models.** Both models passed the event dispatcher on their second turn with counterexample feedback. Both passed on their first turn in the generic arm. The arms started with different answers, so these observations cannot tell us which feedback helped more.

## What the pilot recorded

The [original plan](trials/cegis-loop/original-plan.json) proposed different tasks, check IDs and minimized examples. The [retrospective comparison](trials/cegis-loop/plan.json) describes the four stateful tasks in the [observations](trials/cegis-loop/observations.json). The generic prompt gave a failure count. The counterexample prompt gave scenario names or sequence history with expected and actual values where available. Neither arm minimized inputs. The [earlier check-ID trial](../multiturn-repair/README.md) stopped early and supplies no reliable baseline.

Each assignment had up to three turns. P means pass, F means failure and I means invalid output. These are the original grades.

| Task | Model | Generic | Counterexample |
|------|-------|---------|----------------|
| sliding-window-counter | HY4.1 Flash | I→I→I | I→I→I |
| event-dispatcher | HY4.1 Flash | P | F→P |
| lease-manager | HY4.1 Flash | P | P |
| token-bucket | HY4.1 Flash | F→P | F→F→F |
| sliding-window-counter | DeepSeek | P | P |
| event-dispatcher | DeepSeek | P | F→P |
| lease-manager | DeepSeek | P | P |
| token-bucket | DeepSeek | P | P |

Of the assignments that started with F, two of three reached P with counterexamples and one of one with generic feedback. Including invalid starts gives two of four and one of two respectively. The 25 recorded iterations cost $0.0033874305 in total. The [scorecard](trials/cegis-loop/result.json) groups final marks and charges by model and arm.

## Limits and next comparison

The original grader called `allow(now)`, so each new timestamp selected a fresh key and the method received no time argument. The bucket grades cannot establish refill behavior. The dispatcher prompt also left the handler arguments unspecified. The records contain counts, marks and charges, without the replies or exact prompts needed to audit individual failures or regrade them.

A future comparison should give both arms the same failed first answer and repeat each comparison. The offline fixtures now use a stable bucket key, specify dispatcher arguments and preserve expected values when candidates throw. These changes apply to future checks only.

## Offline verification

From the repository root with dependencies installed, run

```sh
node research/interventions/cegis/check.mjs
```

This checks the fixtures, feedback and scorecard against the saved observations. It makes no model calls. Use only trusted code with the local VM helpers.
