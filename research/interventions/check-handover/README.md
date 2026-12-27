# Which checks need attention after a pause?

The [harness continuation test](../../../test/harness.test.mjs) named “an earlier type check counts only for the files it checked” describes a builder that can finish on the original files. After a change during the pause, the very same saved history leads to a refusal. The host [replays obligations](../../../src/adapters/pi/pi-hooks.mjs), but the model's first request carries the old conversation. A previously correct report can now be wrong.

The action list in the [I-PASS handoff](https://psnet.ahrq.gov/primer/handoffs) separates pending work from background history. That suggests checking whether a saved compiler result still covers current inputs before handing the task back. It gives no evidence about coding performance.

At the first resumed request in [session.mjs](../../../src/harness/session.mjs), compare the saved successful TypeScript check with the new start event. If the observed input digests differ or the proof is missing, add a one-time notice to run the typecheck. Give no assurance when silent. Do not change the previous transcript, check credits or refusal rules. Scope this screen to the active TypeScript stack, one known compiler invocation and a prior success claim. Editable history can never certify a pass.

The [plan](trials/handover/plan.json) compares that signal with trusting the last successful check, asking for a rerun every time and comparing whole Git patches. Stack evidence should spare unrelated edits. Ignored sources could break compilation behind identical digests. A file comment could require a new check for the host even though the compiler remains happy. Grade the first action with a scripted follower and independent checks. A model may disregard a cue or investigate of its own accord.

## Findings

**Hold.** The TypeScript input signal identified all nine imminent refusals. It stayed silent on one broken project that the host would accept with a scripted passing review. [Results in task order](trials/handover/result.json).

| First action policy | Correct pairs of 14 | Checks requested in 28 resumptions | Redundant checks | Unanticipated refusals | Compiler failures missed of 6 | Cue bytes |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Trust the earlier pass | 4 | 0 | 0 | 9 | 6 | 0 |
| Always recheck | 0 | 28 | 18 | 0 | 0 | 1,316 |
| Compare the whole patch | 10 | 12 | 3 | 0 | 1 | 786 |
| Compare TypeScript inputs | 13 | 9 | 0 | 0 | 1 | 591 |

Each pair requires the correct decision both before and after a shift. Always rechecking gets the ten required checks right and loses every pair because each has an unchanged control. Five refusals coincided with a real compiler failure. The other four involved a comment, a valid new module, package formatting or missing saved events. A clean compiler result alone cannot predict which finish attempts the host will refuse.

The missing case is `upload-timing`. An ignored `src/generated.ts` entered the compiler through the project's include pattern but changed neither digest. The host accepted the immediate finish with a scripted passing reviewer. TypeScript rejected the generated declaration. A valid declaration at the same ignored path in `warehouse-contact` needed no rerun. Merely detecting a generated file risks unnecessary checks.

## What the replay measures

- Use the 14 remaining public [typecheck repair projects](../typecheck-repairs/projects.mjs) after calibrating on two others. Reuse their source and reference declarations only. Each real Git checkout starts with the old API. Bash installs the reference, runs TypeScript 5.9.3 and checks status alongside a scripted passing claim. Interrupt at the next request, then parse the saved session twice. Both versions have the same visible messages.
- The [probe](probe.mjs) hooks the first resumed request in memory. It supplies the [policy](policy.mjs) only the saved session and the new opening event. The policy sees no current compiler output, task label, independent grader or future event. The two comparisons use digests already available at this point. No extra Git or compiler invocation is needed to produce either cue.
- For each resumption, attempt a stock finish and stop at the first TypeScript refusal or accept a scripted passing review. Independently run the compiler on the same checkout. The grader requires a recheck for either a refusal or a compiler failure. All four policies share these outcomes. A cue means the scripted follower would run a check. Counts and UTF-8 bytes are projected from that rule. The test does not deliver cues to a live builder or assess its patch.
- In calibration, one API rollback broke a client and a valid new module required fresh evidence. Trusting the earlier pass scored 2/4 individual choices and the input signal 4/4. Four grading mutants failed. The separate main screen used 14 distinct builds and 28 continuations, no invalid cases or cutoffs and no paid calls. It cannot estimate real interruption rates, behavior, latency or savings.

### Extra prompt check

An additional calibration assertion found that adding a source file changed the directory count in the system prompt. The frozen comparison requires identical conversation messages, so the replay reports system differences separately. After normalizing the transcript filename, four study pairs had different system prompts. They were the two generated sources and the two new visible TypeScript siblings. With only the ten matching prompts, input matching scored 10, patch matching 7, trusting the old pass 3 and always rechecking 0. This post hoc subset excludes the compiler miss and cannot justify advancing.

Before a builder pilot, test whether a bounded observation can tell when ignored sources enter compilation without raising an alert on every generated project. Keep the check advisory. Digest equality cannot authorize a finish.

## Reproduce

From the repository root use Node 24.9, Git, Bash and the repository dependencies. Set `TS_FIVE` to the absolute path of a trusted TypeScript 5.9.3 `tsc` executable and `TMPDIR` to a disposable scratch directory. The scripts create and remove their own temporary repositories.

```sh
node research/interventions/check-handover/check.mjs
node research/interventions/check-handover/analyze.mjs
```
