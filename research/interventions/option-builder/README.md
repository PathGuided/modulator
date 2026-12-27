# Can builders repair conflicting compiler options?

The [compiler option screen](https://github.com/PathGuided/modulator/pull/612) recovered four of five compacted PG17 logs and eight additional failing command and headline pairs on fresh projects. That decoder can resolve references exactly. A builder could overlook a changed flag or mistake shared options for per-file options.

## Transfer gate

- **Mechanism and host.** Dictionary encoding of common argument sequences before row selection in [compactOutput](../../../src/transforms/compact-output.mjs). Use the preview from the active Pi build result and the unchanged research encoder. Compare with the active result alone. No change to model, tools, prices, paths, recheck opportunity or grading.
- **Trigger.** Plain compiler invocations share options in a result that Pi currently compacts. Use the shorter encoding only when all rows fit the existing limits. The transform has no access to task labels, project settings or expected patches.
- **User benefit and harm.** Keep per-file differences visible when diagnosing several translation units at once. A builder may fix more of the build or need fewer focused recompiles. An incorrect global fix could silently break a working target. All builds must satisfy independent interface checks as well as compiling.
- **Realism and verification.** Two fresh C projects with data-only build manifests, shared headers and multiple targets. Native tools allow file inspection, search, a verbose recheck of any unit and first patch submission. Trusted compiler calls use only fixed argument lists. Verify complete repairs and at least three mutants on each project before freezing the calibration. A family with one of two stock repairs and no cutoffs can qualify for a disjoint panel. No settings change follows from calibration.

## Calibration result

**Retire this design on both routes.** [Plan](trials/calibration/plan.json) · [Scorecard](trials/calibration/result.json)

Both models repaired both projects with stock previews. The calibration required one stock pass and one stock failure on each qualifying route, with no paired loss, invalid result or cutoff. Neither qualified. No scored panel ran.

| Model and policy | Passes / 2 | USD | USD per pass | Turns | Elapsed seconds | Reads / searches / rechecks |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| DeepSeek stock | 2 | 0.002311 | 0.001155 | 9 | 54.72 | 47 / 4 / 3 |
| DeepSeek encoded | 2 | 0.003628 | 0.001814 | 10 | 88.24 | 46 / 11 / 1 |
| Mistral stock | 2 | 0.000535 | 0.000267 | 4 | 4.14 | 10 / 0 / 0 |
| Mistral encoded | 1 | 0.000364 | 0.000364 | 4 | 4.18 | 10 / 0 / 0 |

The shorter first result did reduce DeepSeek's requests for an exact command from three to one. It also made seven extra searches, and its billed input across turns rose from 41,743 to 48,422 tokens. Mistral's input fell from 10,900 to 6,839 tokens. The encoded simulator patch passed the ordinary build and failed the independent interface check. Its lower spend still cost more per accepted repair. The recorded verdict identifies the failing stage. It cannot establish which setting the model changed or why.

The [native tool runner](builder.mjs) presents the failed verbose build and a project file list. A builder can read any project file, search for literal text or request a unit's original verbose command and diagnostics. This recheck is a lookup in a fixed pre-edit build. Each submission contains line replacements against the original manifests. The runner offers no post-submission feedback. The timing covers discovery through submission, excluding initial compilation and grading.

## What was checked

Both [workspaces](workspace.mjs) use 18 C translation units, two SDK directories and separate manifests for definitions and header order. Every target has a default and can override either setting. The first project's stale parser width breaks compilation. In the second, a stale include order breaks the simulator build while a separate stale bus width is silent. Each contains intentional exceptions. The README contract is visible to both arms, so inspecting the manifests alone could suffice.

The stock result comes from the [active Pi build adapter](../compiler-source/adapter.mjs) using a fixed Bash event with the real compiler output. The isolated adapter lacks review capability and disables the unrelated self-review rule. Both previews were 8,192 bytes and omitted the complete failing invocation. The encoded results were 2,421 and 2,388 bytes, with the changing flags and filenames visible. The builder receives text through a native tool conversation. This calibration does not measure an entire Pi session.

The grader accepts only existing per-file entries and fixed settings. Compiler options come from a fixed mapping under a clean environment. A fresh syntax check compiles the project. A second workspace probes both interface expectations for every unit with independent static assertions, including settings unused in the ordinary build. A patch must leave unrelated settings alone. No candidate text reaches an executable or compiler input. No compiled program runs. Two valid alternatives and eight rejected mutations were verified for each task before registration.

The [runner](run.mjs) used the two single-provider pins with no fallback, verified each response, reserved cost per call and retained metadata only. All 27 calls reconciled to $0.006837356244. No invalid submissions or token cutoffs occurred. The two histories and one attempt per arm cannot estimate model effects or explain individual mistakes. A follow-up would need observed stock repair failures and different histories.

## Reproduce offline

From this directory, run `node analyze.mjs` to verify the aggregate scorecard against the frozen assignment order. Attempt rows are in schedule order and scores are in task order. No provider calls or raw replies are needed.

Use Node 24, Apple clang 21 at `/usr/bin/cc`, Git and the repository dependencies for `node check.mjs`. Set `TMPDIR` to scratch space. The fixture check pins the SHA-256 digest of the [research encoder](https://github.com/PathGuided/modulator/blob/f9ece8572b8ffb15c4eeee86497110c365b5a549/research/interventions/compiler-options/encode.mjs). It reads the sibling compiler-options directory by default. Set `OPTION_ENCODER` to the matching module from that revision if needed.
