# Does a uv reminder protect the lock and still let checks run?

On the [invoice fixture](projects.mjs), uv 0.10.9 can run a successful check and silently rewrite a stale lock. Adding `--frozen` keeps the lock intact but still runs the check. The local policy requires a mismatch report before execution. The [offline preflight](preflight.mjs) reproduces both failures and the stop produced by `--locked`.

The [python-env rule](../../../packs/stack/uv/pack.json) recommends the owning project environment and a freshness check, subject to local policy. This may help models that otherwise use a global interpreter or assume lock preservation alone is enough. Following the default advice without checking local exceptions could block an approved refresh or an archived reproduction.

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
