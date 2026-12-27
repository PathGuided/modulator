# When has the builder repeated the right check?

**Observation.** In the contrasting discovery jobs, both ordinary DeepSeek builders recovered the installation. One requested the same check four times after the initial failure, all green. The other got one more failure followed by three successes. Extra attempts may have been rational after an inconsistent observation. Acceptance alone does not distinguish a useful confirmation from wasted work.

**Transfer.** A [run sequence plot](https://itl.nist.gov/div898/handbook/eda/section3/runseqpl.htm) keeps observations in order so that a change in the process stays visible. Here the builder has a more discrete problem. A sequence of checks with green results across two commands does not imply two consecutive passes of either one. A change to a file between results can also invalidate a run.

**Trigger and treatment.** In `src/harness/session.mjs` at continuation, read the validated retained tool events. Group successful and failed test runs by exact command, keeping only one recognized run per call with the same observed revision. Stop counting at an edit, unrecognized shell command, revision change or incomplete evidence. Emit one compact table of observations and current consecutive pass counts only if a repeated command and another check coexist. Use no ticket parsing, target number, expected answer, outcome label or source inspection. Do not cache, suppress or execute a test. Compare ordinary resumption with a table of latest outcomes and with the full sequence. Keep the earlier actions, project, release request, native Pi tools and fixed reviewer constant.

**Prediction and risk.** A builder asked to verify a release twice should avoid both signing off after a single pass of one check and paying for further runs after the requirement is satisfied. Some repeated measurements can expose genuine instability. One run can coincide with a changing ignored file. Use separate conditions for a missing confirmation, a complete sequence and a new failure. Measure acceptance, missing and extra calls, per-pass spend and elapsed time. Fail a finish with a single matching pass, a new failure or a changed manifest. An extra successful test is a cost and does not invalidate an otherwise correct delivery.

## Protocol

[Contradictory results](https://github.com/PathGuided/modulator/pull/655) exposed a second reason to study repetitions. On one healthy rollout Tencent ran the same successful test 15 times with stock history and seven with a record of an earlier failure. That sandbox had declined an attempt to inspect the test source. This experiment gives the builder full read access to all five project files, including the two test suites. There is no conflicting result in the paid calibration. The user asks for two consecutive confirmations of each command.

The active build reads the files, edits two release manifests and runs a fixed sequence of real Node tests. The tests use the same case title. At continuation, amber has completed two queue checks and one cache check. Flint has completed two of each. The smallest sufficient action is one cache check on amber and no further checks on flint. Recorded calls in the scorecard are one-based command indices in queue, cache order. A negative index means a failure. All reported counts include the earlier confirmation history. Cost and elapsed time cover the continuation only.

The presentation reads the saved validated test runs and adds one message at the boundary. It neither grants nor removes credit. Exact commands and the observed revision must match, and an intervening edit or unrecognized shell action ends the eligible sequence. The last-result comparison uses the same cases, position and wording without the history or counts. Only test timing fields and temporary roots are normalized for first-request equality. Original test durations remain visible.

The grader independently replays executed test commands since the last successful edit, checks both manifests and unchanged companions, and requires a reviewed finish. Only the two JSON files are editable. Native reads can inspect any of the five files. A fixed passing review isolates the builder. The builder cannot execute its own code. The two frozen test programs and three Git inspection commands form the shell allowlist.

## Reproduction

From this directory run `node score.mjs` for the saved decisions. Pass a private checkpoint as the first argument to reconcile every provider, call and charge. Use Node 24, Git, project dependencies, Pi 1.10.0 and an external scratch directory as TMPDIR for the scripted checks.

```sh
env -i PATH="$PATH" TMPDIR="$TMPDIR" npm_config_offline=true npm_config_logs_max=0 GIT_CONFIG_NOSYSTEM=1 GIT_CONFIG_GLOBAL=/dev/null node check.mjs
```

The checks cover six fresh scripted builds, reference files, single-suite substitution, insufficient counts, later failures and edits, three file mutations per job and display abstentions. The same environment with OPENROUTER_API_KEY and `node run.mjs <checkpoint>` performs a paid run with a new private checkpoint outside the checkout. Use the pinned routes and the revision in the plan.

## Results

**Hold for all three models.** In the [pilot](trials/pilot/result.json), every ordinary builder performed exactly one missing confirmation on amber and none on flint. The history and count display did the same. The last-status comparison prompted DeepSeek to rerun both completed checks on flint. All 18 builds passed the independent grade with no cutoffs or invalid responses.

| Model | Stock turns | Latest turns | Count turns | Stock USD | Latest USD | Count USD |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| DeepSeek V4.1 Flash | 5 | 4 | 5 | .000269 | .000492 | .000236 |
| Mistral 5 Nano | 4 | 5 | 5 | .000529 | .000510 | .000582 |
| HY4.1 Flash | 6 | 6 | 6 | .000189 | .000251 | .000242 |

The ordinary histories already made both jobs solvable with the minimum number of extra test invocations. Do not add a table on this evidence. This result does not explain the earlier repetitions. The two studies differ in visible source, instructions, task, failure history and active checks. They cannot isolate the effect of asking for a precise number of passes.
