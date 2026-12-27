# When did the builder first change the checkout?

## Evidence and transfer gate

[Lower reasoning until the first edit](../plan-turn-reasoning/README.md)
passed four of five DeepSeek tasks. Both static levels passed three.
Static low also cost less. In the [earlier Pi calibration](../phase-adaptive-reasoning-controller/README.md),
neither adaptive DeepSeek session used a native file edit. The default
headless harness offers only Bash, so a switch waiting on `edit` or
`write` stays at low throughout such a build.

In the [public PG17 release](https://github.com/PathGuided/modulator/releases/tag/proof-pg17-sysver-v1),
the first profiled build made its first successful native edit at turn 94.
Vanilla completed 558 Bash calls without a successful native edit. The
current shell rewrite pattern matched 57 successful calls, first on turn
74. The first command result showing a Git patch came at turn 118.
Those events leave the first mutation uncertain. Count
`tool_execution_end` events in the first session of each `events.jsonl`
using one-based `turn_start` counts and the matching start arguments.
[This older route](../../../docs/replay/pg17-v2-replay.md) does not
establish frequency on current models.

Borrow change detection from [Git's working tree comparison](https://git-scm.com/docs/git-diff).
Hold the starting commit fixed and compare only changed paths, including
[nonignored new files](https://git-scm.com/docs/git-ls-files), and the
bytes at those paths. This is a candidate for detecting when to restore
an existing higher effort setting. It cannot identify a useful edit by
itself. Git observation is already available after some calls in
[Pi](../../../src/adapters/pi/observations.mjs). An ordinary shell
rewrite need not supply one, as in the
[caller study](../caller-checkpoint/README.md).

- Measure at session start and after each complete tool batch through
  `runCalls` in [the harness](../../../src/harness/session.mjs) or the
  [Pi turn end](../../../extensions/modulator.ts). Stop on first change.
  Run even when a command failed. Preserve the explicit model settings,
  build floor, repair and review behavior. The study makes no effort change.
- Compare named tools, shell detection, status, the existing full Git
  observation and a fingerprint on the same scripts. Expect a content
  comparison to notice changes to already dirty files and avoid raising
  effort after no-op writes. Count exact switch turns and measure probe
  time. A slower check can erase any gain.
- Separately compare first visible change with first task edit. An ignored
  file may be real work. A nonignored scratch file may be irrelevant.
  Measure these failures before considering a behavioral trial.

## Hold the reasoning switch

The fingerprint matched **22 of 22 first visible changes or correct
abstentions**. It also raised two false alarms about when task work
started. One of those lost to waiting for a native edit, which fails
the [preregistered gate](trials/first-change/plan.json).

| Signal | Correct visible turn | Correct task turn | Clean median / p95 (ms) | Dirty median / p95 (ms) |
| --- | ---: | ---: | ---: | ---: |
| Successful Pi edit or write | 8 | 9 | 0.002 / 0.003 | 0.001 / 0.002 |
| Also accept a successful shell rewrite match | 6 | 8 | 0.003 / 0.006 | 0.002 / 0.003 |
| Git status comparison | 18 | 16 | 6.48 / 7.44 | 5.83 / 6.78 |
| Fresh Pi Git observation | 20 | 18 | 22.39 / 24.87 | 26.88 / 34.96 |
| Changed path and content fingerprint | 22 | 20 | 10.49 / 12.25 | 10.54 / 13.42 |

Each column of turns scores the same [22 scripts](cases.mjs) once.
Six histories have no visible change and seven have no task edit. A
pass requires the exact first turn or silence throughout. The
[results](trials/first-change/result.json) include the observed turns
and both sets of labels in plan order. The fingerprint gained 14
visible passes over native and lost zero. No cutoffs or invalid runs
occurred. All arms cost $0 per pass with no model calls.

- In `retained-scratch`, the builder copied a source module on turn one,
  removed it on turn three and edited the price on turn four. At the
  copy boundary the command, path and contents matched a legitimate
  addition in `new-module`. The shell pattern skipped the copy and
  happened to identify turn four.
- In `generated-output`, a diagnostic left an untracked report. Both
  tool signals correctly stayed silent. All three Git signals fired.
  A change to the checkout alone cannot establish task intent.
- Shell matching missed a copy and a command that wrote the file then
  exited unsuccessfully. It fired on an ignored cache and a rewrite
  that restored the original bytes within one batch. Status missed
  subsequent changes on already dirty or untracked paths and a change
  committed in the same batch. Staging an unchanged new file fooled
  status and the fresh Pi digest. An empty commit fooled the digest.

## Replay and limits

Run from the project root with Bash, Git, Node 24 and Pi 1.10.0
available to the harness. Set the temporary directory to writable
scratch outside the checkout. The last command reports local timings.

```sh
node research/interventions/worktree-mutation/check.mjs
node research/interventions/worktree-mutation/analyze.mjs
node research/interventions/worktree-mutation/time.mjs
```

Two disjoint rehearsals gave the native baseline 1/2. The grader
rejected early, late, absent and spurious triggers. Each scored history
starts in a disposable Git checkout of the same multi-file application.
Real Pi file tools and fixed Bash commands run once. Each detector sees
the same batch boundaries until it fires. A separate Git index stages
the visible tree after each batch and compares its tree ID with the
initial snapshot, including preexisting changes. Replay checks the
first differing tree against the declared turn. The task labels encode
the scripted purpose of each edit.

The [timings](trials/first-change/timing.json) measure a synchronous
probe after a read, with 1,024 additional tracked modules. The dirty
case has one tracked edit and one new file. Each state has one warmup
and 20 measurements per signal with rotating order on macOS arm64.
The full observation row prices a fresh capture at every boundary.
Pi already captures some of these observations selectively.

The fingerprint runs two Git queries against the initial commit and
working tree, then hashes sorted changed names, deletion markers,
executable bits and file bytes. It declines more than 256 changed
paths, over 2 MiB of file contents or nonregular files. The replay
aborts on unavailable probes. Concurrent writers, filters, sparse
checkouts and nested repositories are outside scope.

This screen measures detection on chosen cases. It cannot estimate
natural incidence, acceptance or model costs. Before testing any
effort change, establish how often ordinary builds generate incidental
files first. A future DeepSeek comparison would need static low, static
max and the native first-edit schedule, with realized effort checked
on each request. This study leaves all runtime settings unchanged.
