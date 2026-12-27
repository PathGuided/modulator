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
Those are clues, not a reconstruction of the first mutation. Count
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
