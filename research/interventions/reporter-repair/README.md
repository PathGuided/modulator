# Does asking for a missed Node test help builders repair a rollout?

## Failure and evidence

The [scope replay](https://github.com/PathGuided/modulator/pull/709) found that a green name filter could miss a regression. The [reporter panel](https://github.com/PathGuided/modulator/pull/714) distinguished presentation flags from selection. It caught all eleven failing reruns but made three entirely unnecessary requests. Those scripted builds measured first decisions. They left open whether builders would have found and repaired the issue themselves.

## Transfer

Distinguish presentation from selection in query processing. [Node reporters](https://nodejs.org/download/release/latest-v24.x/docs/api/test.html) generally change how results appear. A name filter can omit a consumer check. Parse reporter options with their arguments before granting credit to explicit test paths. Treat unknown filters conservatively, even though a productive filter can justify the same confidence as the full file.

## Trigger and controls

Only vary the paths credited for successful direct Node test commands by [Pi hooks](../../../src/adapters/pi/pi-hooks.mjs). The existing [Rothermel finish gate](../../../src/adapters/pi/rothermel-verify.mjs) decides when to ask for missing downstream tests. The observable signal consists of the command and exit status in a build with a native source edit. No service internals, test labels or hidden grading facts enter the policy.

In fresh Git projects, a trusted native edit changes a shared release selector. Two different clients consume it. One real command checks the first client with a reporter. Another passing command filters the second. Give the builder the resulting history. It chooses whether to investigate, repair or finish. Hold paths, task, permissions, initial observations, reviewer and model settings fixed across arms. A fixed passing reviewer isolates builder behavior.

## Prediction and reversal

A timely request should expose an omitted contract and help repair the data. It may also add turns or break correct data when the filtered check already exercised the contract. Test both regimes per model. A builder who independently verifies everything leaves little room for improvement.

Only trusted fixture code runs. Builders may read project files, edit an existing data file with native tools and request exact checks from a closed list. Service code reads JSON as data using fixed paths. Grade the final service with independent tests and exact data constraints, including preserved entries. Before registration use two other calibration builds, a clean reference and at least three faulty repairs. The decision is whether to replicate on fresh workloads.
