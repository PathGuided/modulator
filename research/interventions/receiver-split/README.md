# Which missing properties share a repair?

## Failure

The [compiler ranker](../../../src/transforms/compact-output.mjs) keeps one example when at least three files share an error code and a quoted symbol. TypeScript reports the missing property before its receiver. A missing `reason` on three types therefore has one key. A local TypeScript 6.0.3 strict checkJs probe of the harness session import graph produced this collision across four files. This diagnostic stress test says nothing about how often users see the note. Many dense logs exhaust the budget before the first repeated family is rendered.

## Analogy

In [stratified sampling](https://online.stat.psu.edu/stat506/Lesson06), separate samples preserve groups that a single allocation could miss. Here we take an example from each named type. The idea motivates a selection rule. Different types can still share a faulty base definition.

## Intervention

After the stock Bash transform in `src/transforms/compact-output.mjs` renders a TS2339 collapse note, spend unused preview space on up to three more source diagnostics with that property and different named receivers. Keep the original lines, status, line numbers, bytes and line ceilings. A second control takes the same number of other occurrences in file order. No repository access, task labels, new tools or extra requests enter selection. Leave unrelated errors and fully occupied previews alone.

## Prediction and risk

A dropped property across independent contracts should take fewer compiler cycles to restore. Extra examples could elicit changes to healthy contracts or waste tokens on one shared fault. Compare time to the first correct repair and verify final scope independently. Even a clean result on generated projects needs a separate incidence estimate before deployment.

## Transfer and grading

Use real compiler diagnostics on generated TypeScript consumers and separate declaration files. The model can inspect files, edit with Pi and recheck repeatedly. The first recheck after editing is the decision point. A successful repair restores every missing declaration, with the requested type, and preserves every other file and member. Exercise reference, omitted repair, wrong type, extra change and altered client before registration.

## Results

**Hold both families.** Mistral corrected billing on its first recheck with either receiver selection or evenly spaced examples. The [panel](trials/panel/result.json) required two gains over stock and a lead over both sampling controls. All 24 final patches passed. No additional compiler checks, unverified finals or edits outside the affected files were needed with typed selection. These six projects vary the same repair template.

| Mistral panel | First recheck | Final | Rechecks | Reads | Turns | USD | Seconds |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Current | 5/6 | 6/6 | 7 | 265 | 45 | 0.003977 | 57.53 |
| File order | 4/6 | 6/6 | 8 | 232 | 42 | 0.003556 | 51.97 |
| By receiver | 6/6 | 6/6 | 6 | 312 | 41 | 0.003646 | 50.32 |
| Even spacing | 6/6 | 6/6 | 6 | 288 | 42 | 0.003597 | 49.49 |

For billing, receiver selection took eight turns and 56 reads against stock's seven turns and nine reads. That saved recheck cost more in total. Even spacing found the second receiver with four turns and eight reads. Reads count successful tool invocations. Distinct paths were not logged.

The [pilot](trials/pilot/result.json) used two other projects. DeepSeek passed 2/2 at first recheck in all three arms, with 56 successful reads on each run. Mistral passed 1/2 in stock and file order and 2/2 by receiver. The pilot included one unchanged preview to measure variation. On that project alone Mistral made 20, 32 and 56 reads with the same input. The [pilot decision](trials/pilot/plan.json) admitted only Mistral to the [panel](trials/panel/plan.json). Neither study had invalid sessions or length cutoffs.

## Scope and replay

Each workspace has eight interfaces and 48 integration files. Clients of a single type share a template. The panel groups types by file, alternates them or places a rare type near the end. After the stock representative, file order takes the first remaining diagnostic per file, including another line in the original file. Even spacing samples at the end for one extra line or at middle and end for two. Both controls use the receiver arm's extra count. This isolates position given a count. It does not establish the effectiveness of choosing a count without parsing.

The runner exposes only the compiler as a shell action. In a real workspace search could substitute for some reads. The TypeScript API checks syntax and semantic diagnostics on a closed in-memory file set without standard libraries. Only fixed declarations reach it. The independent grader compares the entire tree byte for byte. No submitted code runs. The adapter check reproduces the active harness preview for the same diagnostics with the harness exit line included. The paid runner appended status separately. Compiler line choices agree despite different status and header text.

Use Node 24, Pi 1.10.0 and TypeScript 6.0.3. Set `TSC_JS` to the TypeScript module path if it is outside normal resolution. Run from the repository root.

```sh
D=research/interventions/receiver-split
node "$D/check.mjs"
node "$D/adapter.mjs"
node "$D/analyze.mjs" pilot
node "$D/analyze.mjs" panel
```

For an authorized paid replay set `OPENROUTER_API_KEY` and run `node "$D/run.mjs" pilot "$SCRATCH/pilot.jsonl"` with a new private file outside Git. Pass the same arguments to `analyze.mjs` to reconstruct the scores. Substitute `panel` for the separate schedule. Both studies together used 255 billed calls and $0.023764.
