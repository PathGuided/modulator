# Can a batch of checks share setup without sharing writes?

A builder submits a repair. The [witness replay loop](../../../src/adapters/pi/witness.mjs) reruns up to three frozen checks serially. Each calls copyProject, which fetches a commit into a private repo, applies the patch, mirrors new files and copies installed dependencies. [Skipping checks by module coverage](https://github.com/PathGuided/modulator/pull/691) missed a regression. Can we keep every check and reduce the cost of making the same copy repeatedly?

Borrow the template method used to start independent processes from one clean image. At replayWitnesses entry, use the number of frozen probes in the batch. For multiple probes on a stable project, materialize the ordinary isolated Git worktree once. Give earlier probes separate recursive copies of that entire private container, including its private Git repo. Before calling Git in each copy, verify and relocate the two linked-worktree pointers. Verify Git resolves both private paths. Use the untouched original for the last probe. A single check keeps the stock path. No change to the builder, search, commands, classifier or prompt. The research arm accepts only a known disposable directory layout.

Compare stock, the template and deliberately sharing one writable checkout. Use authored multi-file checks after a repair. Observe every execution, test outcome, file contents, Git state and cleanup. Include ordinary probe writes, ignored dependencies, new files and a known broken repair. Require the reference to pass and reject realistic mutants before registering. Calibrate contamination on separate cases with the naive shared workspace. Stock is the correctness reference for the speed comparison.

We predict less wall time when Git setup dominates. Copying many small files can erase the gain. A concurrent change after the snapshot can make the result stale. Probe writes can affect later checks if pointers, files or links are shared. Include an external change between probes as a separate disqualifying test for unconditional reuse. This measures ordinary writes in trusted fixtures. Copies provide no OS isolation. No claims about malicious probes, concurrent edits being safe, or model acceptance.

## Hold unconditional reuse

On 16 three-check batches with a stable builder, the median of paired template times divided by fresh times was 0.567. Every stable batch matched stock. When a file outside Git changed after the first probe, both template batches kept the old total of 12. Stock saw 13 and reported both later failures each time. An untracked file can change contents without changing its name or Git status.

| Workspace | P/F/I/C batches | Stable | Changed | Full builds | Extra copies | Total seconds |
|---|---|---|---|---:|---:|---:|
| Fresh per check | 24/0/0/0 | 22/22 | 2/2 | 64 | 0 | 45.48 |
| Private template | 22/2/0/0 | 22/22 | 0/2 | 24 | 40 | 27.87 |
| Shared writable | 4/20/0/0 | 4/22 | 0/2 | 24 | 0 | 25.53 |

All arms executed 64 checks in 24 batches on 12 variants of one invoice service. The only shared successes were the single check and the broken repair without side effects, twice each. The private template preserved both index and config independence. A correct result can include reporting failed probes. No provider, no model turns and $0 per pass.

These are local timings under concurrent machine load. Even the identical single-check code paths took 1.95 and 1.32 seconds in aggregate. Order was reversed across the two blocks. Do not extrapolate the speedup to other filesystems or large dependency trees. Before considering deployment, try reusing only a committed base and reapply all mutable inputs at each check. Changing status alone cannot reliably detect edits to untracked contents.

## Reproduce

Use Node 24.9 and Git 2.49 on macOS at 2fc43ada with this study directory added. The harness loader checks the witness source digest. The experiment uses a single serial module instance and touches only disposable fixture paths. The replay checks observations and counts while retaining the recorded times.

```sh
D=research/interventions/probe-template
(cd "$D" && shasum -a 256 -c freeze.sha256)
node "$D/check.mjs"
node "$D/analyze.mjs"
node "$D/analyze.mjs" --replay
```

To collect fresh timings, pass --measure followed by a new log path outside the checkout. The observations follow the first block in shuffled task order with arms grouped by task, then the exact reverse. The marks in the scorecard follow plan order.
