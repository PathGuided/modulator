# Which checks need attention after a pause?

The [harness continuation test](../../../test/harness.test.mjs) named “an earlier type check counts only for the files it checked” describes a builder that can finish on the original files. After a change during the pause, the very same saved history leads to a refusal. The host [replays obligations](../../../src/adapters/pi/pi-hooks.mjs), but the model's first request carries the old conversation. A previously correct report can now be wrong.

The action list in the [I-PASS handoff](https://psnet.ahrq.gov/primer/handoffs) separates pending work from background history. That suggests checking whether a saved compiler result still covers current inputs before handing the task back. It gives no evidence about coding performance.

At the first resumed request in [session.mjs](../../../src/harness/session.mjs), compare the saved successful TypeScript check with the new start event. If the observed input digests differ or the proof is missing, add a one-time notice to run the typecheck. Give no assurance when silent. Do not change the previous transcript, check credits or refusal rules. Scope this screen to the active TypeScript stack, one known compiler invocation and a prior success claim. Editable history can never certify a pass.

The [plan](trials/handover/plan.json) compares that signal with trusting the last successful check, asking for a rerun every time and comparing whole Git patches. Stack evidence should spare unrelated edits. Ignored sources could break compilation behind identical digests. A file comment could require a new check for the host even though the compiler remains happy. Grade the first action with a scripted follower and independent checks. A model may disregard a cue or investigate of its own accord.
