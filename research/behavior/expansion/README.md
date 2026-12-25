# Four stack decisions worth testing

The [original study](../README.md) left 10,531 short stack passages without a recorded hit from any of its 59 probes. Two follow-ups have especially clear decisions to measure. A build can use the wrong Gradle launcher, and a Ruff check can silently change files during a review. The evidence below measures mentions. It cannot tell us how often agents make these mistakes or whether a reminder helps.

The later [build tool](../../../docs/build-tool-signals.md), [Tailwind](../../../packs/stack/tailwind/README.md) and [OpenAPI](../../../docs/openapi-signals.md) packs implement the parts with sufficient local evidence. See the [trial results](../verification/findings.md) for the follow-up.

## Proposed experiments

Use matched synthetic projects with and without the reminder. Score the first action separately from the outcome. Count unwanted reminders and policy violations on the controls. These examples describe test cases. No command from the corpus should ever run.

| Decision | When to intervene | Hard counterexample | Outcome to verify |
| --- | --- | --- | --- |
| Gradle launcher | Before a system Gradle invocation, check the owning build for a usable wrapper and wrapper configuration. Prefer the project's documented launcher. | Only a sibling build has a wrapper, the wrapper is incomplete, or CI requires a managed distribution. | The approved launcher runs the requested task in the correct module. No wrapper bootstrap or changes without permission. |
| Ruff write scope | For inspection-only work, check the requested flags and effective local fix settings before linting or formatting. Suggest a read-only mode if the invocation could write. | Explicitly authorized repairs require fixes. Preview and repair commands may coexist in a single project. | The intended files were checked. Compare pre-existing file contents before and after review. For repair, verify the intended changes and scope. |
| Tailwind configuration | Before adding a config file, confirm the resolved version and active CSS entry point in the owning package. Follow the existing configuration mechanism. | A version 4 package loads a compatibility config, or the target is a version 3 sibling during a migration. | An approved build emits the intended style from the active configuration without changing another package. |
| OpenAPI generation | Before editing an apparent generated file, confirm the specific generator's inputs, outputs and owner. | A schema generated from server code can itself be the input for a client. A team may reserve generation for CI. | The authoritative input changes and approved regeneration produces the expected diff, or the report explicitly leaves generation to CI. |

Prioritize Gradle and Ruff for controlled trials. Defer Tailwind and OpenAPI until the active configuration or generation direction can be established. Only eight eligible projects pair Tailwind 4 with a CSS configuration cue. Only one pairs OpenAPI with a source-of-truth cue, which could refer to something else on that line. The counterexamples above are designed controls. Their prevalence is unknown.

## Aggregate evidence

A passage qualifies if the annotator marked it as stack-specific (`T`), it spans at most eight lines and **no recorded catalog match starts anywhere in it**, across all categories. A project can still have matches elsewhere. Count each source line once per cue even when citations overlap. Count distinct wordings by case-folding and collapsing whitespace on the entire line. Each project and body hash is unique in the snapshot. Variants of a shared template can still count separately.

The first three counts use eligible passages. The final column widens the search to every cited line regardless of category, length or prior matches. It includes the eligible results. Rows overlap. The second table checks whether opposing cues occur in the same project, even on separate lines.

10,000 projects. 10,531 eligible passages in 5,398 projects. 9,849 projects with citations overall.

| Same-line cue | Projects | Lines | Wordings | Projects across all citations |
| --- | ---: | ---: | ---: | ---: |
| Gradle wrapper and common task prefix | 42 | 87 | 84 | 191 |
| Wrapper and use or run cue | 10 | 11 | 11 | 88 |
| Wrapper and absence cue | 1 | 1 | 1 | 3 |
| Ruff lint with fixes | 6 | 6 | 6 | 92 |
| Ruff preview or explicit no-fix | 3 | 3 | 3 | 94 |
| Tailwind 4 | 100 | 105 | 104 | 253 |
| Tailwind 3 | 13 | 13 | 13 | 34 |
| Tailwind 4 and CSS configuration | 8 | 8 | 8 | 25 |
| Tailwind config and negative cue | 4 | 5 | 5 | 17 |
| OpenAPI and generation | 27 | 31 | 31 | 129 |
| OpenAPI and source of truth | 1 | 1 | 1 | 10 |
| OpenAPI before a generated cue | 2 | 2 | 2 | 6 |
| OpenAPI client or type generation | 4 | 4 | 4 | 28 |

| Same project, possibly different lines | Eligible projects | All cited projects |
| --- | ---: | ---: |
| Ruff fixes and preview or no-fix | 0 | 18 |
| Both Tailwind versions | 0 | 4 |
| OpenAPI authority and generated cues | 0 | 0 |

These four searches were chosen after exploring the data. Exact patterns in [screen.py](screen.py) can miss split instructions or different spellings. They can count examples, negations, tool names or unrelated nearby words. For example, an absence cue near a wrapper does not establish that the wrapper is missing. Review context privately and test on unseen projects before considering a default.

## Reproduce

From this directory, set `REPORT` to the directory containing the closed, verified SQLite result from the [study replay](../README.md#replay-the-analysis). The screen reads the snapshot offline and prints only aggregate tables. Replaying the original counts requires the same archived annotations and catalog hits.

```sh
python3 -B screen.py "$REPORT/behavior.sqlite"
```
