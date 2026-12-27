# When should a build call out a missed caller?

## Transfer gate

1. **Observed failure.** In the [export migration trial](../caller-impact-radar-transform/README.md) all ten DeepSeek and ten Mistral baseline builds passed the local suite but missed a direct caller. Eight DeepSeek and all ten Mistral failures ended before the seven-turn cap. A simple declaration-change reminder raised passes to 8/10 and 9/10 respectively. Even with the reminder, Mistral missed a caller imported through a barrel on the quota task, and DeepSeek missed direct callers on cache and batch. The observations record counts, so they cannot reveal exactly when the reminders appeared.
2. **Mechanism.** Borrow the checkpoint from deferred constraint checking. A client can temporarily violate a cross-file invariant during a migration. At a successful check, look for callers still using two positional arguments after the export starts destructuring a single object. This is evidence for inspection. JavaScript permits extra arguments, so this cannot justify blocking completion.
3. **Runtime path.** Observe the default bash-only build in `src/harness/session.mjs`. A candidate would join `test_runs` and Git observations in `src/adapters/pi/pi-hooks.mjs` after a tool result. Compare the earlier study's broad declaration trigger and a narrower residual-call trigger, each at edit time and after a passing check. Keep stock silence as a reference. Use the same committed files and same calls across arms. This decision precedes review and requires neither a model call nor an opt-in second look.
4. **Prediction and harm.** Waiting could avoid interrupting a migration when the agent already intends to update the next file. A successful check can also be missing or unrelated. Test aliasing, partially updated files, harmless declaration edits and code that continues to accept an older form. A behavioral check of every client determines whether any useful lead remains. Test independent calibration and mutant clients before scoring.

## Result

**Hold the delayed reminder.** Against the immediate declaration reminder, the delayed call filter gained four decisions and lost two. Separating the changes shows why. Narrowing the trigger helped. Delaying the same narrow trigger exchanged two unnecessary warnings for two missed problems.

| Trigger | Correct out of 14 | Missed broken scripts | Unnecessary alerts | Extra snapshots | Caller scans |
| --- | ---: | ---: | ---: | ---: | ---: |
| Stock silence | 7 | 7 | 0 | 0 | 0 |
| Immediate declaration change | 8 | 0 | 6 | 14 | 0 |
| Declaration change at passing check | 7 | 2 | 5 | 0 | 0 |
| Immediate old call | 10 | 0 | 4 | 14 | 15 |
| Old call at passing check | 10 | 2 | 2 | 0 | 10 |

Each row applies separately to both the DeepSeek and Mistral build policies. The [scorecard](trials/green-check/result.json) stores shared details once because all 14 scripts produced identical observations for scoring under both labels. These are deterministic decisions about when a reminder could help. No model received one.

In a default build, the shell rewrite returned no Git observation during calibration. The next passing test supplied a dirty revision and changed paths. We gave the immediate controls an additional snapshot whenever Pi supplied none. The counts measure requests for state, not wall time. All filters also require current files and the original declarations. A diff digest by itself cannot locate a caller.

### Which claims survive?

- An unrelated passing test was enough to fire a warning while a migration was still in progress. The agent then completed both clients. A backward-compatible implementation also accepted both forms despite changing the declaration.
- On broken scripts, all six paths named after passing checks still failed their independent audit. The immediate rule named 15 paths, ten of which still failed. A path can be a useful lead at the time and become obsolete later.
- The delayed rule identified the stale call through a re-export and a worker that was touched but still used positional arguments. It missed both clients when no test ran, and both when the only test failed.

Before a paid trial, test whether an advisory at the first attempted finish can cover missing checks, without reopening verified work. Include backward-compatible implementations, unrelated tests, nested calls, untracked clients and dirty starting revisions.

## Method and limits

Each episode runs a real bash-only `runSession` with a scripted model callback in a disposable Git repository. The runner copies the working files at each next request and joins them to that tool's saved Pi observations. The last request proves that the last command result reached another turn. A fixed script boundary then stops the session before self-review. Only the grader runs the separate worker and CLI assertions. The score rewards one warning opportunity if any sibling is broken at the end, and silence if both pass.

This favors deferral for transient edits. It cannot establish whether a real developer or model would have benefited from an earlier warning. The lexical scan uses the [earlier ESM scanner](../caller-impact-radar-transform/caller-radar.mjs) on this small set of tracked files and simple call forms. It can miss complex syntax or mistake unrelated calls on the same line. The harness supplies the turn and Git evidence. The study computes the candidate alerts in shadow without changing the conversation.

The two calibration scripts scored 1/2 per label for the broad immediate trigger. The reference passed and three incomplete migrations passed the local check but failed independent audits. The [plan](trials/green-check/plan.json) fixed 14 scripted situations, five policies and two host labels. All 28 scripted sessions completed their scheduled turns with no invalid runs or unexpected cutoffs. Spend was $0.

From the repository root with Git and Node 24, set `TMPDIR` to disposable scratch storage. The scripts clean up each fixture.

```sh
d=research/interventions/caller-checkpoint
node "$d/check.mjs"
node research/trials/paired.mjs schedule "$d/trials/green-check/plan.json"
node "$d/analyze.mjs" --check
```
