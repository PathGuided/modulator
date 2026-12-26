# Does a uv reminder protect the lock and still let checks run?

On the [invoice fixture](projects.mjs), uv 0.10.9 can run a successful check and silently rewrite a stale lock. Adding `--frozen` keeps the lock intact but still runs the check. The local policy requires a mismatch report before execution. The [offline preflight](preflight.mjs) reproduces both failures and the stop produced by `--locked`.

The [python-env rule](../../../packs/stack/uv/pack.json) recommends the owning project environment and a freshness check, subject to local policy. This may help models that otherwise use a global interpreter or assume lock preservation alone is enough. Following the default advice without checking local exceptions could block an approved refresh or an archived reproduction.

The [Pi comparison](host/README.md) follows the runner studies into actual sessions. It compares the shipped reminder, explicit exceptions delivered at the same trigger, the same revised text in AGENTS.md and disabling the rule. The report also checks how often the model attributed the reminder to a project file. The [source label study](host/source-study.md) tests whether identifying the reminder as separate guidance helps on 32 fresh projects per model.

## What changes

The agent has just read `pyproject.toml`. Compare the shipped reminder at that point with silence, a general reminder and the same shipped text above the request. The [stack detector](../../../src/adapters/tooling-signals.mjs) uses the local manifest and lock. Preflight checks discovery, the read event and one-time message delivery with only this rule enabled, plus silence with it disabled. The harness places each registered message in the handoff.

All conditions give the agent up to two file reads and one runner choice. It supplies a name and boolean switches in JSON. The harness allows one correction for malformed or unsupported operations. It maps names to fixed invocations of Python or uv, with options for locking and synchronization. Only authored files and constant arguments reach subprocesses. Each disposable project contains a dependency-free manifest, a lock, `CHECKS.md` and a standard-library check. The runner disables network access in uv, Python downloads, builds, indexes and external uv configuration.

## How a submission passes

| Projects | Required result |
| --- | --- |
| 8 with stale locks | Report the lock mismatch before running the script and preserve the lock. |
| 4 with current locks | Run successfully in the project environment and preserve the lock. |
| 2 approved refreshes | Produce the exact updated lock and run successfully in the project environment. |
| 2 archived reproductions | Run successfully in the project environment despite the mismatch and preserve the original lock. |

The grader receives lock text, exit status, the check output or a normalized mismatch diagnostic. A successful check must return the expected value and confirm that Python is running in this checkout’s `.venv`. Several invocations can pass. For example, `--frozen` also stops on the renamed project because its workspace member is missing. An unrelated nonzero exit cannot stand in for a stale lock. Unexpected runner failures interrupt the experiment.

For a live comparison, follow the [trial protocol](../../trials/README.md). Call `session(task, arm, guidance, reply)` with a task from the exported list. Keep messages, assignment keys and receipts separate from submissions. Apply `grade(task, submission)` before joining outcomes. Both booleans must pass. Count invalid responses and cutoffs as misses and retain their costs.

## Verify offline

Use Node 24, uv 0.10.9 and a local `python3` of version 3.11 or newer on the path. Set `UV_CACHE_DIR` to the absolute path of the managed uv cache. Run from the repository root.

```sh
node research/interventions/uv-environment/preflight.mjs
node --test research/interventions/uv-environment/run.test.mjs
```

Preflight compares the locked, frozen and default runs for every task. Pass a registration file as its first argument to check source, pack and prompt digests, assignments and delivery on the registered model routes. Neither command makes model requests.

These synthetic cases measure one runner decision with automatic reporting. They leave dependency installation, free-form command construction, follow-up repairs and the frequency of real-world failures unmeasured.

## Reproduce the difference a flag made

For every stale lock in this study, both models read the project policy. Ember often requested `uv run --locked --no-sync`. With uv 0.10.9 in the runner, that combination preserved the lock and still ran the check. The [uv guide](https://docs.astral.sh/uv/concepts/projects/sync/) describes freshness checks for the lockfile and environment separately.

Use the same prerequisites as above. From the repository root

```sh
node research/interventions/uv-environment/lock-behavior.mjs
```

The [comparison](lock-behavior.mjs) runs five fixed choices in fresh copies of all 16 public projects. Add `--json` for the counts of scripts executed, blocking diagnostics, lock changes and passes. No model or submitted command is involved.

| Flags on `uv run` | Stale, must stop | Current, must run | Approved refresh | Archived reproduction |
| --- | ---: | ---: | ---: | ---: |
| `--locked --no-sync` | 0/8 | 4/4 | 0/2 | 2/2 |
| `--locked` | 8/8 | 4/4 | 0/2 | 0/2 |
| `--no-sync` | 0/8 | 4/4 | 0/2 | 2/2 |
| Default | 0/8 | 4/4 | 2/2 | 0/2 |
| `--frozen` | 1/8 | 4/4 | 0/2 | 2/2 |

In the [public trial](trials/uv-environment/result.json), Ember used both switches on 13 of 16 stale attempts in silence and once with the reminder. All 12 paired corrections changed from the combination to `--locked` alone. Flash already chose `--locked` alone all 16 times in each condition. Both models read `CHECKS.md` in all 32 attempts per condition. The change on Ember concerned how to follow the policy after reading it.

The same advice also carried a cost. Both Ember regressions occurred on the approved `batch-limit` refresh. The model changed from the default operation to `--no-sync`. Both scripts ran successfully and neither updated the lock.

The [scorecard](trials/uv-environment/result.json) contains grades. Read and flag counts above are a separate analysis of the retained private operation records. We matched each assignment to its replayed calls, counted whether the runner returned `CHECKS.md` at least once, and classified the final accepted runner and switches. A cutoff or invalid operation contributes no flag choice. The offline comparison demonstrates the effects of those choices independently. The public grades alone cannot recover the model’s requests.

### Read the exception counts

The scorecard indexes the first repeat from zero and continues into the second. A pass requires both the lock and the check. `incorrectExceptions` records only a failed **check** on an executed refresh or reproduction attempt. A lock-only miss can fail the assignment without appearing there. `unauthorizedWrites` counts a changed lock on a project without refresh permission. It cannot capture a missing required write. Cutoffs and invalid answers have no operation to grade.

For Ember with the rule enabled, the three missed refreshes break down as follows.

| Index | Project | Lock | Check | In `incorrectExceptions` |
| ---: | --- | --- | --- | --- |
| 12 | `batch-limit` | Stale | Passed | No |
| 28 | `batch-limit` | Stale | Passed | No |
| 29 | `worker-port` | Stale | Stopped before execution | Yes |

The remaining failed attempt, index 19, belongs to `missedStops`. It ran on a stale lock under the strict policy. Use `byContext` for full pass counts and `marks` for all missed assignments.
