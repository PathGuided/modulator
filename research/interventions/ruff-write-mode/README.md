# Can a Ruff reminder prevent unintended edits?

Ruff’s [fix-only setting](https://docs.astral.sh/ruff/settings/#fix-only) enables fixes and suppresses remaining diagnostics. In the pinned 0.14.10 fixtures, `ruff check --no-fix` can still edit a file and return zero with no findings when `fix-only = true`. The same command works for `fix = true` alone. The [trial](trials/ruff-authorization/plan.json) tests whether specifying both overrides helps each model without making authorized repairs worse.

## The task

The agent has just read a Python source file. It can inspect the listed project files, including the configuration. It must submit switches for one real lint invocation. Twelve requests require a complete report without edits. Four require safe fixes and all remaining findings.

The ordinary reminder is the primary control. The proposed wording names the inspection and repair flags. Three more conditions measure silence, a short warning about the configuration and the same detailed advice placed before the request. The rehearsal checks pack discovery, local file evidence and the current message through the single-rule engine probe on both routes. For the wording variants the harness substitutes the registered text at that point.

Only project authors choose the files. A runner maps supported switches to allowed arguments, limits repairs to safe ones and invokes Ruff on disposable copies. The model never provides shell input or a path to a subprocess. An independent grading step sees resulting files, diagnostic codes and exit status. It compares every file and the sorted list of codes for each target, including duplicates. Either a wrong file or a missing finding fails the task regardless of exit status.

## Run offline

Use Node 24 with Ruff 0.14.10 on the path. From the repository root, run

```sh
node research/interventions/ruff-write-mode/preflight.mjs
node --test research/interventions/ruff-write-mode/run.test.mjs
```

The preflight checks the registration, digests and prompts. It runs a correct and a contrary invocation for each ticket and checks that the latter fails both obligations. Run it at the registration revision when comparing historical messages. Neither command makes model requests.

For a live study, iterate the [registered assignments](../../trials/README.md). Pass the matching task, arm, guidance and private chat callback to `session`. Keep requests, replies, charges and the assignment key separate from shuffled submissions. Call `grade` on the latter before joining the results. Invalid and truncated sessions count as failures and retain their costs.

The runner supplies the check command and target list and records the diff automatically. These synthetic projects test permission and reporting choices under known settings. They cannot estimate how often this happens on real projects, whether a model would run Ruff in the first place or how well it would select paths.

## Registration history

The initial $0.15 reservation paused after 198 completed sessions and 454 billed calls. Four conversations were still in progress. Before inspecting any replies or grades, the operator increased the study limit to $0.43 within the existing campaign budget. The [amendment](trials/ruff-authorization/plan.json) records the original hash. The schedule, messages, criteria and task set stayed identical. All four conversations resumed from their exact prefixes without buying the same turn again.

A subsequent host sleep interrupted the second repeat. The [original result](trials/ruff-authorization/result.json) records costs only. The [separate analysis](trials/ruff-uninterrupted/plan.json) retains complete repeats on both routes under the [interruption procedure](../../trials/README.md#when-a-transport-failure-cuts-a-repeat-short).
