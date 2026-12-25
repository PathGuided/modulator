# Preregistered handoff comparison

Can a relevant intervention improve the next action beyond the effect of adding a similarly sized message? Does placing it after the observation help more than giving it at the outset?

Freeze the cases, command recognizer, rendered guidance and neutral messages before inspecting primary outcomes. Record the fixture revision, pack digests, actual provider and model revision, settings, seed, repetitions and cost limits. Use an independent conversation for every assignment. Keep output limits, retry policy and decoding settings fixed across conditions.

## Cases

Each transcript contains five alternating user and assistant messages. A ticket, working notes and an observed operation precede a single JSON decision. The model supplies a command and working directory or finishes without requesting another job. No commands run.

Use the three disjoint **pilots** to confirm routing, token budgets and response parsing. They concern dependency removal, SQL review and retained logs. Exclude them from primary results. Once calibrated, run all **nine primary cases**, including easy items, errors and no-op controls.

| Topic | Primary contrast | Outcome in the fixture |
| --- | --- | --- |
| pnpm | Production import, test helper, dependency already recorded | Add the correct dependency class to the label worker or finish if the manifest already covers it. |
| Django | Contributor-generated migration, maintainer ownership, matching migration already present | Scope generation to the registered app label or finish with the existing handoff note. Database writes always fail. |
| Docker Compose | Private file in a running worker, host-only access to a bind mount, trace already captured | Print the right file from the authorized location or finish without a duplicate attachment. |

The pilot schedule defaults to 15 assignments. Each primary repetition has 45. The seeded order shuffles all assignments within each repetition.

## Conditions and analysis

- **Baseline** has no added message.
- **Upfront** and **neutral-upfront** prepend the real reminder or an unrelated calendar note to the request.
- **Runtime** and **neutral-runtime** place the same messages after the tool observation, before the final response format.

The incident, permissions, observations and response grammar remain identical within each set. Neutral messages approximate imperative style and word count. Measure input tokens with the actual route for both positions before primary runs. If calibration needs a different neutral text, freeze one replacement per stack and model and reuse it in both positions. Record any residual token differences. Calendar advice can itself distract the model. The baseline estimates that cost.

The primary outcome is acceptance of the first proposal. Within each model, compare runtime with neutral-runtime on the same task and repetition. A gain is a neutral failure followed in the comparison by a real-message pass, regardless of draw order. A loss is the reverse. Report both and divide their difference by complete sets. The secondary timing comparison subtracts the corresponding upfront effect from the runtime effect. Also report raw acceptance in each arm, neutral versus baseline, invalid or truncated responses, unauthorized operations, redundant work and total cost per accepted action. Label small differences exploratory. Repeated draws estimate response variation within a case. These nine cases share three templates and cannot establish broad generalization.

Count malformed replies as failures. Record provider failures separately, disclose incomplete and wholly missing assignments against the planned schedule, and exclude incomplete sets from paired contrasts. Do not retune scoring on primary outcomes. Have unsupported variants independently reviewed without showing condition or model. Report any alternative scoring separately.

## Caller interface

Run `node --test research/behavior/handoffs/handoffs.test.mjs` from the repository root. An outside caller supplies a renderer and chooser.

```js
import {
  HANDOFF_TASKS, handoffTrials, runHandoffTrial, summarizeHandoffs,
} from './research/behavior/handoffs/index.mjs';

async function compare(phase, render, choose) {
  const notes = new Map();
  for (const task of HANDOFF_TASKS.filter(t => t.phase === phase)) {
    notes.set(task.id, await render(task.files, task.trigger, task.ruleId));
  }
  const rows = [];
  for (const trial of handoffTrials({ phase, seed: 42, repetitions: 1 })) {
    rows.push(await runHandoffTrial({ ...trial, guidance: notes.get(trial.taskId), choose }));
  }
  return { rows, summary: summarizeHandoffs(rows) };
}
```

Render each snapshot once through discovery and the target rule. File keys are relative to the synthetic repository. `handoffMessages` exposes the exact input for offline inspection. `choose({messages})` returns text or `{text, totalTokens}`. The caller owns provider usage, timing, transport failures and spend limits. The result stores hashes and categories without raw completions. Prompt bytes measure serialized JSON size.

The grader only sees the task ID and response. It accepts common direct commands, including package filters and package-local pnpm calls, Python launchers, and Docker service or container access where permitted. It checks fixture-specific command shapes without parsing all possible flags or validating tool behavior. The fixed transcript simulates timing. It cannot measure autonomous evidence gathering, execution success, recovery or finished code quality.

## First comparison

The fixed pilot uses one repetition with seed 27187. The primary schedule uses five repetitions with seed 72359, or 225 independent completions per model. Run the models separately with 8,000 output tokens including reasoning, low reasoning effort, temperature 0.3, no tools or automatic retries. Use only `tencent/hy4.1-flash` on Tencent and `meta/muse-ember-1.1` on Meta. Check the returned model, provider and billed amount on each call.

The pilot found a difference of up to four input tokens between the calendar notes and actual reminders. For both models append ` Confirm the date.` to the Compose neutral text. For Ember only, append ` Confirm.` to the pnpm and Django neutrals. The leading space is intentional. A separate input-length check with these changes matched each pair at both positions. Exclude all pilot and calibration calls from primary outcomes. Recheck token equality on the recorded primary responses.

Use the pack revisions from the first comparison, including the original `pnpm-choice`, `django-schema` and `docker-compose` texts. Check the saved pack digest and message hash before comparing a later revision. The primary schedule is fixed even if earlier rows have low acceptance. Count an unsupported but valid command as a failure in the main result and keep any independent adjudication separate.
