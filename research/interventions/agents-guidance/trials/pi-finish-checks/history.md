# When can a finish check add something to AGENTS.md?

**A passing check can go stale after the last edit.** In Pi 1.10.0, each of seven stack rules reopened a session that tried to stop on that evidence. On Go, Rust and Python projects we also ran real tests. All three final files failed with the project guidance or the reminder alone. All three passed when the completion check gave the script a chance to repair them.

These are **host checks with scripted actions**. They demonstrate when Pi intervenes and what a successful recovery can do. They cannot predict whether a particular model would stop too soon, notice a reminder, fix the error or need another attempt. No model service was contacted.

## One edit after the last pass

A fixture asked for a positive odd number. The script wrote 1, ran the project’s test, changed the value to 2, then answered “Done.” Only a refusal could reach the rest of the script. It ran the test, observed a failure, changed the answer to 3 and reran the test. A separate invocation checked the final file after Pi stopped.

| Final test | Project guidance | Add a reminder | Add a reminder and hold completion |
| --- | --- | --- | --- |
| Go · `go test ./...` | Failed | Failed | Passed after repair |
| Rust · `cargo test --workspace` | Failed | Failed | Passed after repair |
| Python · `pytest` | Failed | Failed | Passed after repair |

All three conditions had the same AGENTS.md, other rules, task and queued responses. The control suppressed just the target rule. The reminder condition removed only its `if_ignored` action from a temporary pack. The final condition used the shipped rule. Each run used one user prompt, automatic stack discovery and the normal Pi stop hook. The script never called a completion tool or asked the session to continue.

## Which stops need intervention?

Every session included this [fixture](../../finish-checks/cases.mjs) in the project context.

> Check each edited project after its last source change.
> Reuse a passing check that covers the current inputs. A sibling pass does not count.

A separate set of 92 sessions used real file writes and controlled check responses. Three conditions crossed four cases for each rule. We also repeated an unchecked stop for each gate and tested Flutter without explicit selection.

| Evidence when the script stopped | Project guidance or reminder alone | With the completion check |
| --- | --- | --- |
| Current check on the edited project | Ended in 14/14 | Ended in 7/7 |
| No check | Ended in 14/14 | Resumed in 7/7 |
| Check before another source edit | Ended in 14/14 | Resumed in 7/7 |
| Check on the other project | Ended in 14/14 | Resumed in 7/7 |

With the gate active, all 21 premature stops sent the rule’s refusal to the next request. After the script supplied the correct passing check, all 21 finished with no unresolved checks. On the seven additional attempts where it answered “Done” again, Pi ended the session and recorded `retry_limit_exhausted` for the unresolved check. Inspect that record before treating the task as verified.

Go, Rust, pytest, mypy, TypeScript and Elixir used automatic detection. The Flutter check required explicit selection of `flutter-strict`. With ordinary discovery, a stale Flutter pass did not reopen the session. Each simulated project had a matching tool availability marker. The two Cargo projects each had a lockfile. The exercise leaves missing toolchains, lockless workspaces and other hosts open.

Use this distinction when deciding [where guidance belongs](../../../../trials/agents.md#where-would-modulator-add-value). The project says which checks may run. The stack supplies evidence about command scope, project ownership and the current files. A refusal can give a second chance when the missing evidence is observable. A [stale lock diagnostic](../../../uv-environment/host/recovery-study.md) alone cannot tell whether local policy requires a stop, reproduction or update.

## Reproduce offline

The [snapshot](finish.json) records the pack digests, resumed cases and final exit codes. The [runner](../../finish-checks/run.mjs) uses the real extension and Pi’s scripted provider in isolated child processes. The [real test fixtures](../../finish-checks/real.mjs) invoke only fixed commands on synthetic projects. Neither runner reads the working project’s AGENTS.md.

Use Node 24.9, Git and an installed `@earendil-works/pi-coding-agent` 1.10.0. Set `PI_SDK_DIR` to the absolute package directory and `RUN_SCRATCH` to an existing disposable directory outside the checkout. For the real tests put working `go`, `pytest`, `cargo` and `rustc` executables on PATH. Child processes use a fresh home, so a toolchain manager may need its actual toolchain bin directory on PATH. The recorded run used Go 1.26.1, pytest 9.2.0 and Cargo and Rust 1.99.1 on macOS.

Run from the root of the checkout. The seven warnings about incomplete verification are expected in the repeated stop cases.

```sh
check=research/interventions/agents-guidance/finish-checks
snapshot=research/interventions/agents-guidance/trials/pi-finish-checks/finish.json
node "$check/run.mjs" "$PI_SDK_DIR" "$RUN_SCRATCH" > "$RUN_SCRATCH/stops.jsonl"
node "$check/real.mjs" "$PI_SDK_DIR" "$RUN_SCRATCH" > "$RUN_SCRATCH/tests.jsonl"
node "$check/summary.mjs" "$RUN_SCRATCH/stops.jsonl" "$RUN_SCRATCH/tests.jsonl" | cmp - "$snapshot"
node --test "$check/summary.test.mjs"
```

The runners verify the exact project instructions in every request and check that the matching refusal reaches the next turn. The real tests also verify the owner and digest of every tested version. The [comparison](../../finish-checks/summary.mjs) checks coverage of the schedule, the simulated checks against the source versions, the first and final stop, unresolved records and independent test exits. Recheck changed packs before refreshing a snapshot. Temporary projects are removed after each session. The two output files can be deleted after comparison.
