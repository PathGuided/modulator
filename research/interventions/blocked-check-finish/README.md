# Finishing when the project's own check never ran

A build can finish after its real check was blocked by the environment. It then relies on weaker checks that cannot see the error. This idea holds the finish once when no project check has completed since the last edit, and names the blocked command and its remedy.

## What failure did you observe, and where is the evidence?

In saved Mistral 5 Nano builds of one private Elixir development task, 24 of 31 failures were compile errors that the grader found and the model never saw. `mix test` printed `Unchecked dependencies for environment test` with `the dependency is not available`. The model switched to parse-only checks (`Code.string_to_quoted`), which cannot report compile errors, and finished.

Shipped rules do not cover this case:
- `elixir-lock-mismatch` (`packs/stack/elixir/pack.json`, `src/detectors/language-diagnostics.mjs`) matches only the `lock mismatch: the dependency is out of date` form of the report.
- `green-checkpoint` holds a finish only for a check that passed earlier and then failed. Here the check never completed.
- `verify-after-edit` (off by default) counts any command that runs code as a check, including a blocked `mix test` or a parse-only script.

## Which concept might explain the failure?

The model treats "a command ran" as "the code was checked". When the real check is blocked, a weaker substitute looks like verification. This is an interpretation of the transcripts, not a tested cause.

## What exactly changes for the agent, at what moment, and what stays fixed?

At the finish of a build that edited source files, if no recognized project check (test runner or compiler) produced a completed run after the last edit and at least one attempt ended on an environment or setup error, Modulator refuses the finish once. The refusal names the blocked command, the error line, and the remedy the tool printed (for Mix, fetching dependencies). Everything else stays fixed.

Integration point if it advances: a detector beside `edits_unchecked` in `src/detectors/` with a rule in `packs/universal/pack.json`, plus a `not available` form for the Elixir stack diagnostic.

## What improvement do you predict? Where could the same intervention cause harm?

Prediction: fewer finishes with hidden compile errors where the remedy is available in the sandbox. Harm: where fetching is impossible, the refusal only adds a turn; the model must then say why the check cannot run.

## Trials

- [saved-session-replay](trials/saved-session-replay/history.md): offline replay of the gate on 1,007 saved build sessions. Decision: hold.
