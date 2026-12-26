# Reconstruct the inputs a passing job verified

The [pilot](trials/check-readback/plan.json) asked whether explicitly comparing each job snapshot with the latest edit would reduce premature finishes. It could also cause unnecessary reruns. The [result](trials/check-readback/result.json) did not meet the threshold for advancing.

## Run the optional action screen

This runner is specific to the [seven release handoffs](../../behavior/actions/README.md). It appends each arm's text after the baseline prompt. It never runs a suggested command. Other interventions can use their own runner and the same registry format.

```sh
trial=research/interventions/verification-readback/trials/check-readback
node research/behavior/actions/screen.mjs "$trial/plan.json"
node --test research/behavior/actions/screen.test.mjs
```

These commands preview the schedule and test the runner without making requests. For a **paid trial**, select a new reviewed plan, provide `OPENROUTER_API_KEY` in the environment and set `RECEIPTS` to a new private file outside the checkout. The second command below only reads that file.

```sh
node research/behavior/actions/screen.mjs "$trial/plan.json" --live "$RECEIPTS"
node research/behavior/actions/screen.mjs "$trial/plan.json" --score "$RECEIPTS"
```

The current low-cost routes are Muse Ember 1.1 on Meta and HY4.1 Flash on Tencent through OpenRouter. The runner pins providers, requests low reasoning effort and temperature 0.3, and allows 8,000 output tokens per answer. It shuffles each model's assignments within a repeat. Its seed controls order, not model output. It sets [provider price limits](https://openrouter.ai/docs/guides/routing/provider-selection) and estimates input usage from prompt bytes plus a framing allowance. The live pilot allows at most $0.12 per invocation, subject to the lower plan limit. This is a local reservation estimate, not an account spending limit. A provider error stops the schedule. Check unmatched reservations for unknown charges before planning another run.
