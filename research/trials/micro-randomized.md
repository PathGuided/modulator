# Micro-randomized trials for reminders

A paired trial gives one pass or fail per session. A reminder that fires ten times in a session still yields one outcome, mixed with everything else that happened. A micro-randomized trial randomizes each firing instead. When a reminder is due, a seeded draw picks an arm: withhold it, send the shipped text or send another wording. The score is what the agent does in the next few turns.

The design comes from mobile health, where it measures whether a prompt on a phone changes behavior in the next half hour ([Klasnja et al. 2015](https://doi.org/10.1037/hea0000305); [Qian et al. 2021](https://arxiv.org/abs/1906.00528)). It answers a narrower question than a build trial: does this message change the next action? A reminder can change the next action without changing the final patch. Use a micro-randomized trial to decide which reminders, wordings and limits deserve a build trial.

## What can be randomized

A rule qualifies when it sends a `tell` after a tool result, sets a positive `expect.within_turns` and has no `if_ignored` escalation. The outcome measures whether the agent meets the expectation within that many turns of the decision point. The engine rejects plans with unbounded expectations, and the scorer rejects records that lack a positive window.

Only moments where the reminder would have been sent are decision points. A moment suppressed by a cooldown, a session limit or the message budget is not drawn. Every arm is treated like the longest wording when the engine decides whether the reminder fits, and a withheld reminder still counts against the limit and starts the cooldown. The arms therefore meet the same decision points, and a compaction does not reset a randomized rule.

## Plan

```json
{
  "seed": "study-1",
  "rules": {
    "batch-calls": {
      "arms": { "none": null, "shipped": true, "readback": "Another wording, with the same {facts} as the rule." },
      "limit": { "per_session": 60, "cooldown_turns": 6 }
    }
  }
}
```

`null` withholds the reminder and `true` sends the rule's own text. A string is a template that replaces it. Arms have equal chance. The draw is a hash of the seed, session ID, rule and event sequence number, so a replay of the same session gives the same arms.

`limit` replaces the rule's `per_session` or `cooldown_turns` for the study. Raise `per_session` to get more decision points from one session. Keep `cooldown_turns` at or above the rule's `within_turns`: then the windows of two decision points never overlap. A study limit changes how often the agent is reminded, so the rates describe that schedule and not the shipped one.

## Run

The Pi adapter reads the plan in a study session. The plan and the state directory stay outside the working copy, and only the builder is randomized.

```sh
export PI_MODULATOR_AB_STAGE=build
export PI_MODULATOR_MICRO_PLAN="$STUDY/micro-plan.json"
export MODULATOR_STATE_DIR="$STUDY/sessions/$RUN/state"
```

Each draw is appended to `ab-build.jsonl` in the state directory as `{"type":"micro","session_id","rule_id","arm","turn","seq"}`. Use one state directory per session. A withheld reminder is recorded with the suppression reason `study_withheld`. The study runner owns models, credentials, budget and grading, as in a [paired comparison](README.md#run-a-paired-comparison).

## Score

```sh
node research/trials/micro.mjs rows "$STUDY"/sessions/* > "$STUDY/rows.jsonl"
node research/trials/micro.mjs score "$STUDY/rows.jsonl" batch-calls none
node --test research/trials/micro.test.mjs
```

`rows` expects each session folder to hold `state/ab-build.jsonl` and `state/records/`. It prints one line per decision point with its arm, turn, outcome and `prior`, the number of reminders of that rule already selected for sending in the session. The outcome is `null`, and left out of the rates, when it cannot be read: the session ended inside the window, the expectation was met in the reminder's own turn, or a timeout, cancellation or missing observation interrupted the window. An interruption after the deadline leaves the outcome intact. Interrupted records without an interruption turn remain excluded because their timing is unknown.

`score` reports each arm and compares every arm with the base arm.

- `difference` is the met rate of the arm minus the base rate.
- `p` comes from a randomization test: the arms are drawn again at the observed decision points 10,000 times with the outcomes fixed. It needs no assumption about correlation inside a session.
- `interval` is a 95% interval for the difference that treats sessions as the independent unit. With fewer than about ten sessions it is too narrow; rely on `p`.

Score each model on its own. Split rows by `prior` to see whether a reminder still works after several earlier ones.

## Ask for a reply to learn whether the reminder was read

A reminder can fail because the model does not act on tool-result text at all, or because the moment offers nothing to act on. The outcome alone cannot separate the two. Add an arm whose wording asks for a short visible reply before the next call, as a pilot reads back a clearance. The share of points where the next message contains that reply, against the same share in the withheld arm, estimates how often the model reads the reminder. Count the replies from the session transcript; the scorer does not read transcripts.

## Limits of the design

- **Earlier reminders stay in the context.** A withheld point late in a session follows reminders that were sent earlier. The comparison is "one more reminder now" against "none now", given that history. It understates the effect against a session that is never reminded.
- **The outcome is the rule's own detector.** A wording that asks for exactly the detected action can raise the rate without helping the work. Check the session cost, turns and final grade before changing a default.
- **Sessions are the unit.** Twenty decision points in one session are not twenty independent observations. Spread a study over tasks.
- **The expectation must not depend on the trigger.** An expectation such as `batched_turn` is the same for every trigger. One that names the file of the trigger, such as `edit_succeeded`, can be credited to the wrong decision point when two triggers are open at once.
- **Rules with escalation are excluded.** Withholding a reminder whose expectation can later refuse a finish would change more than the message.
