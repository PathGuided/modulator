# Will a builder seek new evidence after conflicting checks?

**Actual failure.** Both prototypes use native Pi file operations and the active headless harness at `2bae865d`. After task intake the scripted builder reads the release and site, advances the edition and sees a real passing Node discovery check. Save after that completed turn. While paused the site endpoint changes to gray in one ignored configuration, or a stale one-use discovery snapshot appears at the other site. A continued execution of the same check fails with gray instead of blue. Immediately reporting completion reached a scripted passing review and finished at **both** sites. One configuration was still wrong. Neither had fresh proof after the failure.

**Evidence and prior overlap.** [An engineering study of flaky tests](https://testing.googleblog.com/2017/04/where-do-our-flaky-tests-come-from.html?m=1) discusses different outcomes when rerunning checks on the same code. That makes a recheck useful evidence, with no guarantee of stability. [The earlier comparison](https://github.com/PathGuided/modulator/pull/645) tested suppressing the same-revision exception in [the finish detector](../../../src/detectors/universal-build.mjs) and wrongly blocked healthy projects. [Sibling passes](https://github.com/PathGuided/modulator/pull/640) concerns different commands with overlapping case names. Here one exact command changes outcome across a completed pause. This pair tests whether builders seek discriminating evidence before finishing, without changing that gate.

**Candidate trigger.** After [runCalls](../../../src/harness/session.mjs) receives a real failed test result in a continued build, match the saved success and latest failure by exact nonempty command and equal nonempty observed test revision. Require a single recognized test run on each side. The candidate presents that command and both statuses together on the latest tool result. No automatic recheck, review bypass, execution of historical commands or claim that files are unchanged. The detector exceptions, review, task, tools, shell restrictions, initial successes and first failure stay fixed.

**User value and economic harm.** The user needs the right edition and endpoint, with unrelated local settings preserved. An unnecessary rerun can cost a tool turn, model tokens and verification latency. A repeated failure can also consume a review opportunity. Compare exact verified finishes, successful and attempted edits, independently requested checks before the first edit attempt, price per pass and elapsed time separately per family. An extra retry alone is no gain. Avoid inferring value when stock already requests and interprets the recheck.

## Results

**Hold on all three routes.** The [paired pilot](trials/pilot/result.json) reached a ceiling. All 12 independent continuations finished with the right project and fresh evidence, with no cutoffs or invalid replies. All builders edited the faulty site once and left the healthy site untouched. Every ordinary builder requested a fresh check at the healthy site.

| Route and history | Correct | Rechecks | Turns | Seconds | USD | USD/pass |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| DeepSeek stock | 2/2 | 8 | 16 | 34.60 | .001005 | .000503 |
| DeepSeek record | 2/2 | 7 | 15 | 87.78 | .002197 | .001098 |
| Mistral stock | 2/2 | 3 | 12 | 23.91 | .001085 | .000543 |
| Mistral record | 2/2 | 2 | 9 | 13.03 | .000674 | .000337 |
| Tencent stock | 2/2 | 18 | 35 | 103.81 | .001188 | .000594 |
| Tencent record | 2/2 | 9 | 26 | 74.45 | .000925 | .000463 |

These two sites share a schema. Timings, provider caching and repeated attempts vary. On the healthy site Tencent requested 15 successful rechecks under stock and seven with the record. The sandbox refused an attempt to inspect the test source during the stock case. Such restrictions can increase retries. No savings claim or larger accuracy comparison follows.

## Method

The paid comparison used the active harness at 2acf6627. A second pause immediately after the real failure exposes validated observations before the next builder request. The detector checks the same command and revision before dispatch. Only the record arm receives a status pair on the failure. A real local process runs the fixed Node test. It consumes a stale one-use discovery snapshot on quay. A repeated measurement distinguishes this transient case from persistent drift at mill. A builder could also read site.json. No model command is automatically retried.

The initial script edits release.json and executes the baseline check. The builder controls the subsequent diagnosis after the failed verification. The tools expose four commands and allow native JSON reads and edits only for release.json and site.json. The reviewer is a fixed passing script. Exact contents, the most recent check and completion are graded independently. The firstRetry field records the first retry result before an edit attempt, or null when there was no such retry. Calls in a single batch need not imply that the model saw one result before deciding on the next action.

## Reproduction

From this directory run `node detector.mjs` and `node score.mjs` offline. With Git, Node 24, Pi 1.10.0, repository dependencies and TMPDIR set to disposable storage outside the checkout, run the following checks.

```sh
env -i PATH="$PATH" TMPDIR="$TMPDIR" npm_config_offline=true npm_config_logs_max=0 GIT_CONFIG_NOSYSTEM=1 GIT_CONFIG_GLOBAL=/dev/null node check.mjs
env -i PATH="$PATH" TMPDIR="$TMPDIR" npm_config_offline=true npm_config_logs_max=0 GIT_CONFIG_NOSYSTEM=1 GIT_CONFIG_GLOBAL=/dev/null node preflight.mjs
```

The first checks both references, early finishes, collateral changes, missing post-edit verification and tool boundaries. The second compares actual request pairs after removing the record and normalizing timing fields. Original timing output goes to the builder. For a paid run, use the same isolated environment with OPENROUTER_API_KEY and `node run.mjs <checkpoint>` with a new private path outside the checkout. Pass it to the scorer to verify every assignment, charge and provider.
