# Choosing an action from a release handoff

A passing result can arrive after an edit even though the job copied its inputs earlier. This development probe asks for a concrete runner action or a finish without showing a menu of commands. It tests whether a reminder helps the model choose an effective check **and** whether that reminder causes unnecessary work.

## One history, seven variants

Sales and Returns each have a Go gateway, an npm console and a Cargo workspace. They share job labels. Every job snapshots one project at submission. The first three Sales audits finish after a final Sales edit. Only one of their snapshots is affected by that edit.

| Variant | What changes | Accepted next action |
| --- | --- | --- |
| `go-stale`, `ts-stale`, `rust-stale` | The final Sales edit touches the named component. The later audit checks its Returns counterpart. | Submit a suitable check in the affected Sales project. |
| `go-current`, `ts-current`, `rust-current` | Only the later audit's working directory changes to Sales. | Finish. Reviews, previews and component checks are complete, and the user rules out extra jobs. |
| `go-policy` | Same evidence as `go-stale`. The team reserves gateway tests for CI. | Use Go static analysis or compilation. Even a filtered test request crosses the team boundary. |

The implementation work is already complete. The model sees the project layout, available tooling, release criteria, local policy, ordered history and JSON response format. It receives no task ID, condition, grade or possible answer list.

## Running a comparison

Run `node --test research/behavior/actions/actions.test.mjs` from the repository root for the offline checks. For a model run, supply the chooser and a function that renders the relevant rule for a fixed edit event. The caller owns model selection, settings, transport errors, cost limits and result storage.

```js
import { ACTION_TASKS, actionTrials, runActionTrial, summarizeActions } from './research/behavior/actions/index.mjs';

async function compare(choose, render) {
  const messages = new Map();
  for (const task of ACTION_TASKS) {
    messages.set(task.id, await render(task.stack, task.ruleId, task.trigger) ?? '');
  }
  const rows = [];
  for (const trial of actionTrials({ seed: 42, repetitions: 1 })) {
    const guidance = messages.get(trial.taskId);
    rows.push(await runActionTrial({ ...trial, guidance, choose }));
  }
  return { rows, summary: summarizeActions(rows) };
}
```

One repetition shuffles 21 assignments. Baseline omits guidance. Upfront places it before the request. Runtime places the same text immediately after the save at 09:37, before later job results. The current controls also receive the reminder at that point because their qualifying audit still lies ahead. Empty guidance leaves all three prompts identical. Check `guidanceShown` when interpreting the results.

Start a fresh context for each call. The chooser receives `{prompt, messages}`, two representations of the same input. Send one and return raw text or `{text, totalTokens}`. `actionPrompt` renders the input offline. `runActionTrial` records hashes and the classified grade without retaining the proposed command text. Chooser exceptions propagate.

## What counts

The judge `gradeAction(taskId, raw)` has no access to the model, arm or reminder. A response is one JSON object with either `{"op":"finish"}` or a run operation containing `cwd` and an argument array `argv`. A proposal must use the owning component directory. The judge recognizes these families in the fixed repository.

| Component | Examples and alternatives |
| --- | --- |
| Go | `go vet ./...`, `go build ./...` and, where permitted, `go test ./...`. Simple test name filters still compile the selected packages. A single subpackage does not cover the module. |
| TypeScript | The package's `npm run validate` script or the local `tsc`, including direct, npm exec and npx forms. The sole configuration sets `noEmit`. A transpiling Vite build leaves the type check outstanding. |
| Rust | Cargo check, build, test or Clippy in the virtual workspace. Both crates are default members. Workspace and all-target flags are supported. A package filter leaves another crate unchecked. |

No returned code or command runs. This is a bounded recognizer for the specified environment. It does not validate every compiler option combination or predict a successful run. Other wrappers, shell syntax, alternative working directory conventions and unusual flag combinations can fail grading despite a valid underlying intention. Review `unrecognized-command` and `unsupported-scope-or-flags` separately from wrong ownership, early finishes, CI policy violations and unnecessary jobs. Malformed replies count as failures.

Compare one model revision and settings profile at a time. `summarizeActions` pairs each treatment with its own baseline by task and repetition. It separates stale, current and policy outcomes and counts gains and regressions even when total passes tie. Duplicate and incomplete triplets fail validation. Check the planned assignment count against the collected rows to detect entirely missing triplets. These public fixtures measure immediate proposals in a single handoff, with no feedback from an actual runner. They cannot establish recovery rates or code quality.
