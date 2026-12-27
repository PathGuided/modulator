# Do builders save work by sending unchanged edit context once?

[PG17 edit calls](https://github.com/PathGuided/modulator/releases/tag/proof-pg17-sysver-v1) often contain overlapping context in the two halves of a replacement. The public replay has 90 successful native edits. An offline projection of the 68 in the initial segment saved 22,296 of 164,707 serialized argument bytes with all fields required. This is a possible saving on one component. A builder can choose different spans or spend more tokens reasoning about them.

Borrow the copy operation from [delta encoding](https://www.rfc-editor.org/rfc/rfc3284). Change the declaration and parser for edit in [openPiFileTools](../../../src/harness/pi-model.mjs) when the host offers native edits during build. Accept unchanged prefix and suffix once and expand before Pi validation and [ordinary execution](../../../src/harness/session.mjs). Compare stock against this format and a terse literal pair control. No new tool or extra user instruction. The [optional numbered editor](../line-scoped-edit/README.md) saw no uptake. Its short insertions already succeeded. Drop that workload.

Use real edits in active Git projects. Each builder locates the requested records in two existing files, makes coordinated changes, runs the supplied smoke check and finishes. Repeated nested objects require enough unchanged context to locate the intended records. Keep smoke, prompt, read tool, execution, error recovery, allowed paths and scripted review fixed. An independent grader checks every byte and verification after the last edit. Before scheduling, test references through each schema, omitted changes, edits to a neighboring record, unrelated reformatting and a missing verification.

If a builder sends fewer duplicate bytes without extra calls or wrong edits, users may get cheaper successful changes. Short, unique replacements can cost more with four fields. Misplaced newlines and incorrect anchoring can harm reliability. Track total cost and quality first. A win over the original declaration alone could be due to a shorter schema. A live benefit must survive the terse control.

## Calibration

**Hold both models.** The [offline projection](https://github.com/PathGuided/modulator/pull/674) fixed which spans to send. When builders chose spans, both stock routes already succeeded on both tasks. No route met the [plan](trials/pilot/plan.json) for expansion. The [results](trials/pilot/result.json) cover 12 separate builds and 58 billed turns costing $0.005811587756. A scripted reviewer checked the diff and returned pass in every completed build. Only the independent grader compared the submissions with the requested changes.

| Model | Edit format | P/F/I/C | Turns | Seconds | USD | USD/pass | Argument bytes | Failed tools |
| --- | --- | --- | ---: | ---: | ---: | ---: | ---: | ---: |
| DeepSeek | Stock | 2/0/0/0 | 9 | 19.547 | 0.001052 | 0.000526 | 3,832 | 1 |
| DeepSeek | Four fields | 2/0/0/0 | 11 | 27.279 | 0.001244 | 0.000622 | 4,624 | 4 |
| DeepSeek | Terse pair | 2/0/0/0 | 10 | 21.056 | 0.001033 | 0.000516 | 3,848 | 2 |
| Mistral | Stock | 2/0/0/0 | 8 | 14.813 | 0.000706 | 0.000353 | 3,896 | 0 |
| Mistral | Four fields | 2/0/0/0 | 12 | 22.720 | 0.001237 | 0.000618 | 8,369 | 4 |
| Mistral | Terse pair | 2/0/0/0 | 8 | 12.881 | 0.000539 | 0.000270 | 3,896 | 0 |

On the six-insertion task, DeepSeek sent six four-field hunks with no nonempty prefix or suffix. Mistral sent twelve hunks with nonempty context. The latter used 7,338 argument bytes against 3,471 for stock. The scripted reference used 2,409 bytes against 3,881. Bytes are serialized arguments summed over attempts. Failed tools include all error results, including declined commands. These aggregates cannot identify the cause of each failed call. Both routes spent least with terse pairs, a weak signal on two tasks. No user-facing change.

## Reproduction

The pilot used the active build harness at b5bf9495. Use Node 24 and the installed Pi tools. The schema comes from [the companion study](https://github.com/PathGuided/modulator/pull/674). Before that lands, point `EDIT_SCHEMA` at its `research/interventions/edit-factors/schema.mjs`. The loader verifies its digest. From the repository root run

```sh
D=research/interventions/edit-encoding
(cd "$D" && shasum -a 256 -c freeze.sha256)
node "$D/check.mjs"
node "$D/score.mjs"
```

To collect a fresh paid pilot, set `OPENROUTER_API_KEY` and run `node "$D/run.mjs" "$PRIVATE_LOG"` with a new path outside the repository. Pass that path to the scorer to regenerate the measurements.
