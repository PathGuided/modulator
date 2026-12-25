# Evidence for unattended builds

Use `--protocol` in the [headless harness](headless-harness.md) when an unattended build needs to explain how it checked the final change. The harness compares the agent's claims with its own observations before requesting review. The option is experimental and defaults to off.

```sh
modulator-harness build ../spec.md --protocol --budget 2 --minutes 15
```

This command uses your configured model and can incur charges. Start in a clean Git checkout with dependencies installed. Choose a task with a runnable, authorized check and state the command in the spec. Omit the flag for work that only a human can verify.

## How much structure does a task need?

The protocol adapts the [Junior Code Protocol](../src/junior-protocol.mjs) to the v2 harness. The [spec parser](../src/spec-parser.mjs) uses the size of the task and the number of named requirements and target files as proxies for complexity. The highest matching level wins.

| Level | Trigger | What changes |
| --- | --- | --- |
| Hard | At least eight requirements, six target files or 8,000 characters. Also applies at 4,000 characters with at least five requirements, or five level-two sections if there are no named requirements. | Require a plan before edits, a check for each ID, and inspection of the current diff. |
| Medium | At least three requirements, three target files or 1,500 characters. | Require evidence for the task as a whole. No separate planning turn. |
| Easy | Everything else. | No protocol prompt, checks or extra turns. |

The parser recognizes `REQ-*` IDs in Markdown bullets and headings outside code fences. It folds IDs to uppercase and counts repeated IDs once. Give distinct requirements distinct IDs. Hard specs without IDs and all medium specs use the single ID `TASK`.

## What happens during a run?

1. **Plan for hard tasks.** Before running shell commands or editing, the builder submits a JSON plan as a reply. It names the intended scope and one check or edge case per ID. The harness checks that every ID has a description. Each description and the scope must be 8–512 characters. With `--pi-tools`, the builder can read files during this phase. Bash becomes available after plan acceptance because it can modify the checkout.
2. **Implement and check.** The builder inspects the code, makes the change, then runs checks. A check counts only when the adapter recognizes it, observes success and can read the same Git diff before and after it. The check must still match the diff at completion. A failed rerun invalidates a prior pass for that command. Tests must print a recognizable passing summary or a named passing case. Compiler checks can pass silently. Help, version, collection and dry-run options cannot earn credit.
3. **Inspect for hard tasks.** The builder runs `git diff HEAD` on the current patch. The protocol tracks the files shown in complete diff results. If the harness truncates or compacts the patch, inspect each tracked file with `git diff -U0 HEAD -- <path>`. If a single file still exceeds the output limit, report it as unverified. Git omits untracked file contents, so the builder must inspect new files separately. A diff observation alone cannot establish that it read or understood every file.
4. **Report.** The builder cites exact passing commands in its final response. Missing or stale evidence causes a retry before review. A line such as `Unverified: the integration database is unavailable` ends the run as `blocked`. Normal limits, stack checks and the isolated review still apply.

For example, a hard task with two named requirements and six target files could begin with the following plan.

```json
{
  "scope": "Fix the parser and update its callers and focused tests.",
  "checks": {
    "REQ-EMPTY": "An empty argument returns a validation error.",
    "REQ-ZERO": "An explicit zero remains a valid input."
  }
}
```

The report can group IDs covered by the same check. Each ID must appear once.

```text
The parser now rejects an empty argument and preserves zero. Both cases passed.
Checked REQ-EMPTY REQ-ZERO: node --test parser.test.mjs
```

The harness never executes commands from the plan or report. Use the exact command line from a tool call in this run, without Markdown delimiters. Prefer standalone tests or compiler checks. A masked exit code, unavailable diff digest or unsupported command cannot earn credit. Use a standard test reporter if a custom one hides the results. The builder may run a different check than originally planned. Inspect both the plan and the commands to judge whether the tests actually exercise the requirements. For example, Node can report a passing file even when a name filter matched no tests. Scope and coverage remain judgments for review.

## Inspect the evidence

A successful run with an active protocol adds a `protocol` field to the result. It records the level, required IDs, plan (null on medium tasks), Git diff digest in `revision`, and the IDs, command and turn for each check. An unfinished run includes its level, IDs and any accepted plan. Compare the recorded commands with the corresponding tool results in the run's `events.jsonl`.

The flag applies to `build` and `continue` in active mode. Pass it again when continuing. The harness plans hard tasks again and requires fresh check evidence because the saved session can be edited. Silent and off modes skip the protocol. Standalone reviews reject the flag. Planning and retries use the same time, turn and spending limits as implementation.

## Reproduce without model calls

From a checkout of Modulator with Pi installed, run the focused harness scenarios.

```sh
node --test --test-name-pattern='build protocol' test/harness.test.mjs
```

The scenarios use scripted replies and disposable Git repositories. They exercise pre-edit refusals, a missing requirement, stale evidence, failed verification, commands that print help, truncated diffs and a change during review. They test enforcement. Measuring whether a particular model improves still requires matched runs on the same tasks with and without the protocol.
