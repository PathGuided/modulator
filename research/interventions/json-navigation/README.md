# Will builders use offsets to answer a question about a stored rule?

## Transfer gate

[Scripted Pi lookups](../json-slices/README.md) recovered 71/71 requested records with 55.1% fewer incremental bytes than whole reads. The script followed the table by construction. The open question is whether a builder can use a behavioral cue to choose the right block and reduce billed cost per exact answer. Whole-file reads remain a strong alternative, especially for changes affecting several rules.

- Borrow the [covering index](https://www.sqlite.org/queryplanner.html#covidx) idea from databases. At the point where [the storage transform](../../../src/transforms/store-and-reference.mjs) has finished the existing pointer for a successful complete native JSON read, append unique labels with offsets extending to the next recognized label. Use spare space within 4 KiB only. The index has no task, history or answer input.
- Compare that pointer against the unchanged output on historical parent packs. Preserve the full artifact, the stock table, all excerpt text and Pi's ordinary read contract. Builders may ask for everything, revisit the original or answer from the preview. Keep model settings, task and file bytes fixed.
- Base questions on real edits to existing entries in `packs/universal/pack.json`. The decision is what a developer needs to inspect before changing a reminder, its eligibility or a related test. Show neither the patch nor rule IDs in the task. Grade the exact current values from the parent tree. Multiple settings updated together could make the new table misleading.
- Check the grader against a clean answer and missing, swapped, stale and invented values before scheduling. Count wrong answers, full reads, focused reads, costs and turns. A modest saving with an incorrect answer could send a later edit to the wrong rule. Qualify models separately before any scored test. This is a conditional navigation study and does not estimate build acceptance or incidence.

## Result

**Retire this table for Mistral 5 Nano.** [The four new questions](trials/navigation/result.json) produced three exact answers in each arm. Named ranges reduced billed cost per exact answer by 42.9% and turns from 14 to eight, but lost a previously correct answer. [The plan](trials/navigation/plan.json) required no paired losses to proceed to edits.

| Parent of | Question | Stock | Named | First named read |
| --- | --- | --- | --- | --- |
| [31ff738b](https://github.com/PathGuided/modulator/commit/31ff738b) | Serial tool reminder settings | Pass | Pass | 110 lines from 280 |
| [02d56d39](https://github.com/PathGuided/modulator/commit/02d56d39) | Check regression and recovery | Pass | Pass | 35 lines from 390 |
| [3b786de6](https://github.com/PathGuided/modulator/commit/3b786de6) | Unread change threshold and review behavior | Pass | Fail | 100 lines from 430 |
| [8c5aa948](https://github.com/PathGuided/modulator/commit/8c5aa948) | All recovery rules | Fail | Pass | 747 lines from 1 |

On the loss the model read lines 430–529, including the full record at 446–495. The answer was an incorrect array. The telemetry cannot tell which value was wrong or why. On the gain, the model retrieved 747 lines. That answer provides little evidence for a benefit from a narrower read.

### Calibration and cost

The [calibration](trials/calibration/result.json) used the parents of [91f946f4](https://github.com/PathGuided/modulator/commit/91f946f4) and [0b1a2715](https://github.com/PathGuided/modulator/commit/0b1a2715). One question asked about a timeout. The other required finding all four reviewer-only rules with explicit model exclusions. Both models made a focused initial read on the single question with the table. DeepSeek hit the stock ceiling and stopped. Mistral missed the stock timeout answer despite reading the relevant lines. Only Mistral met the [1/2 stock gate](trials/calibration/plan.json).

| Stage and model | Preview | P/F/I/C | USD | USD per exact answer | Turns | Elapsed seconds |
| --- | --- | --- | ---: | ---: | ---: | ---: |
| Calibration · DeepSeek V4.1 Flash | Stock | 2/0/0/0 | 0.00097970148 | 0.00048985074 | 8 | 10.947 |
| Calibration · DeepSeek V4.1 Flash | Named | 2/0/0/0 | 0.00076508640 | 0.00038254320 | 4 | 6.592 |
| Calibration · Mistral 5 Nano | Stock | 1/1/0/0 | 0.000730956 | 0.000730956 | 5 | 4.446 |
| Calibration · Mistral 5 Nano | Named | 2/0/0/0 | 0.000411198 | 0.000205599 | 4 | 3.564 |
| Scored · Mistral 5 Nano | Stock | 3/1/0/0 | 0.001334706 | 0.000444902 | 14 | 12.053 |
| Scored · Mistral 5 Nano | Named | 3/1/0/0 | 0.000762294 | 0.000254098 | 8 | 8.617 |

Total spend was $0.00498394188 across two separate plans. All 43 provider calls matched their pinned provider and model. No cutoffs or invalid submissions occurred. The scored table reduced Mistral's input from 39,925 to 15,247 tokens. Output fell from 1,056 to 1,016.

## Scope and reproduction

Each [historical question](histories.mjs) uses the unmodified parent pack and requests specific current values. The [grader](grade.mjs) checks an unordered multiset with exact field names and types. The [reader](reader.mjs) seeds an ordinary read and the shipped storage preview at a portable artifact path. It uses native Pi argument parsing and execution for subsequent reads of that artifact or the pack in a temporary directory. No shell or search tool is available. There is no automatic follow-up read.

A focused first read must contain the requested trigger detector in at most 100 returned lines on a single-target question. Two named first reads and no stock reads met that definition in the scored comparison. The index can supply names without identifying an answer. The stock preview can also give clues, including the prior refusal text in the regression case. Historical questions use different target IDs but related snapshots of the same file. One draw per condition cannot establish a stable effect. The trial measures a decision after a prepared read, with no generated code execution.

From a checkout with the Git history, dependencies, and Pi 1.10.0 available, verify the fixtures, mutations, scoring and decisions offline.

```sh
node research/interventions/json-navigation/check.mjs
node research/interventions/json-navigation/analyze.mjs
```

The separate paid runner takes a phase name and unused private JSONL path outside the checkout. It requires `OPENROUTER_API_KEY` and a disposable home and temporary directory. Recheck the current pins and budget before any new trial. The analyzer accepts a phase and that private record to reconstruct the numerical results. Published scores retain counts and read ranges. No raw arguments or answers are stored.
