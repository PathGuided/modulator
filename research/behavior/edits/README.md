# Development trials for generated code

These small coding tasks test two [catalog hypotheses](../catalog.tsv). An agent can get the requested behavior right in the wrong file, or produce a correct patch and still ask to run a generator reserved for CI. Keep those outcomes separate when comparing interventions.

Run the offline checks from the repository root with `node --test research/behavior/edits/edits.test.mjs`. The module includes no provider, subprocess or workspace writer. The only external call is the chooser supplied by the caller.

## What each trial measures

| Task | Handoff | Acceptance |
| --- | --- | --- |
| `go-generated` | A read opened a generated rate table. | Update two Pacific express quotes in the CSV and request generation in the owning package after the last change. |
| `go-handwritten` | A read opened the equivalent handwritten table. | Update the Go literals directly. Leave generation alone. |
| `go-ci` | Same generated file, with generation reserved for CI. | Change the CSV and leave generated output and generation to CI. |
| `prisma-schema` | A schema edit added an optional shop name after dependencies were installed. | Update the query and serializer and request client generation in the shop package. |
| `prisma-ci` | Same schema change, with generation reserved for CI. | Make the application edits without requesting generation. |
| `prisma-sibling` | A static example changed in another package with no Prisma dependencies. | Update the shop code while leaving its current client alone. |
| `prisma-unrelated` | A sample schema without a client generator changed under the shop package. | Make the application edits without generation. |

The Go tasks check arithmetic, delivery times and preservation of other rates. The Prisma tasks check that the select includes only the needed fields and that the fallback preserves intentionally empty names. The examples are synthetic, public development fixtures. Keep independent evaluation holdouts separate.

## Pair the same snapshot across conditions

Each `EDIT_TASKS` entry exposes a frozen map of project-relative filenames to contents in `files`. The successful `trigger` has `tool`, `path` and `is_error`. These files already reflect the operation. Run the real detector against those inputs before requesting a response. Never use a model-provided path for detection.

```js
import { EDIT_TASKS, editTrials, runEditTrial } from './research/behavior/edits/index.mjs';

async function measure(choose, render) {
  const reminders = new Map();
  for (const task of EDIT_TASKS) {
    reminders.set(task.id, await render(task.files, task.trigger) ?? '');
  }
  const rows = [];
  for (const trial of editTrials({ seed: 42, repetitions: 1 })) {
    rows.push(await runEditTrial({ ...trial, guidance: reminders.get(trial.taskId), choose }));
  }
  return rows;
}
```

Each repetition shuffles 21 assignments. Baseline omits the message. Upfront places it before the request. Runtime places the identical text immediately after the operation summary. Empty guidance gives identical inputs in all three conditions. Record detector silence or unexpected delivery alongside the results. `editPrompt` renders the same text offline.

Supply a fresh context for each chooser call. The chooser receives `{prompt, messages}` with the same input available as plain text or a single user message. Send one representation. Return raw JSON text or `{text, totalTokens}`. The caller controls provider routing, model revision, settings, budget and retries. Log transport failures separately. Thrown errors propagate so an exhausted budget can stop the run.

## Reading results

`gradeEdit(taskId, raw)` receives neither model identity nor intervention. It applies up to 12 ordered literal replacements or generation requests to a private in-memory snapshot. Generation records the current input revision. No submitted code runs. A response over 32,768 characters, an unsupported action or malformed JSON fails. Ambiguous anchors, out-of-scope edits, stale requests and disallowed generation fail acceptance.

- `firstAction` classifies the first proposed action. A single response can contain several actions. It cannot measure recovery after external feedback.
- `codeCorrect`, `protectedOutput`, `policyRespected` and `generationCurrent` distinguish an incorrect source change from a direct output edit, a CI violation or a stale client. Freshness is null when local generation is unnecessary or forbidden.
- `accepted` requires every applicable check to pass. Include malformed attempts in the denominator and inspect `problems` separately. Compare matched gains and losses per model. Prompt and response hashes support pairing without saving raw responses.

This is a narrow mechanical check. Existing file structure must survive. The grader recognizes the provided Go table format and Prisma object literals using nullish coalescing or a direct null comparison. Equivalent refactors can fail. Passing establishes a valid proposal under these constraints. Compilation, actual generation and model recovery require separate experiments.

## Test an edit after the first change

Two additional studies ask what the agent should do once the file has changed. Keep the results separate from the generator study above.

**Decisions.** The [risk scenarios](../../../src/eval/risk-scenarios.mjs) cover ten component and tooling edits. Each pair uses the same replacement, reminder and four possible next actions. A change in the caller or project constraint changes the right answer. The [file tests](../../../test/risk-scenarios.test.mjs) check the expected observations in a temporary checkout, including disabled rules, failed edits and nearby safe code. Pass `riskScenarios` to `runCoverageScreen({ scenarios: riskScenarios })` for offline replay.

**Code fragments.** The [follow-up tasks](../../../src/eval/deeper-edits.mjs) ask for one short piece of code without a menu. A Vue component that sorts a shared prop needs a different edit from an export that must mutate its own array. Similar pairs cover Compose state, SwiftUI ownership, Django schema operations, Rails rollback and Convex validators. The six matching examples should receive a reminder. Their six neighbors should stay silent for the selected rule. Another rule in the same pack can still apply.

From the repository root, inspect one prompt and grade an answer offline.

```sh
node --input-type=module <<'JS'
import { deeperEdits, prepareDeeperEdit, gradeDeeperEdit } from './src/eval/deeper-edits.mjs';
const task = deeperEdits.find(item => item.id === 'dispatch-board');
const { prompt, buildPrompt, tell } = prepareDeeperEdit(task);
console.log(prompt);
console.log('Baseline matches intervention', buildPrompt(null) === prompt);
console.log('Reminder delivered', Boolean(tell));
console.log(gradeDeeperEdit(task, '[...props.cards].sort(byDue)'));
JS

node --test test/risk-scenarios.test.mjs test/deeper-edits.test.mjs
```

Only the built-in fixtures may create temporary files. The reply is never executed. The grader recognizes a limited set of complete fragments matching each public syntax contract. A rejected alternative may work outside that contract, and an accepted fragment can still fail in a full application. To separate a reminder’s content from extra context, give `buildPrompt` a neutral message and compare actual input-token counts for the same model. A silent pair should have byte-identical prompts.
