# Do file suggestions survive changes in naming conventions?

## Observed gap

In an exploratory replay over tracked directory names, requesting `tests/cache_test.py` instead of `tests/test_cache.py` put six other files first by edit distance. Those included `test_keys.py` and `test_rr.py`. In another project, `bash_test_completions.go` put six non-test files ahead of `bash_completions_test.go`. These are constructed requests. The names are real. Neither example establishes how a builder would respond.

## Intervention

Borrow bag-of-words matching from information retrieval. Compare a missing filename with each observed sibling by character edit distance and overlap of words in its stem. Swapping words can preserve strong evidence of identity. A generic word such as `test` could also promote an unrelated file.

## Transfer gate

- At [Pi's missing path observer](../../../src/adapters/pi/observations.mjs), order the existing listing when the read itself returns ENOENT. Use neither file contents nor other directory scans. Keep raw observations and tool permissions unchanged. The research question begins after detection. It excludes errors for which the observer has no directory evidence.
- Compare the current alphabetical delivery, six labels around the alphabetical insertion point, six by raw distance, distance with every small directory entry retained, and a word-aware ranking with the same retention rule. Pass every ordering through the [real detector](../../../src/detectors/universal-build.mjs) and bundled reminder template.
- Vary constructed requests over pinned public development layouts. Separate calibration and earlier discovery examples. Include a check above the observation limit. Grade the exact intended name from the original listing. An unrelated successful read in the same directory earns no credit.

## When would this hurt?

A wrong first suggestion may divert a builder even when the right entry is lower down. Count paired losses separately from net improvements. Hiding a formerly visible file is a different failure. Measure both before considering any live navigation study. Never automatically open a suggested path.

## Results

**Advance both word-aware rules to a navigation study.** The [registered comparison](trials/variants/plan.json) passed its offline gate. The hybrid gained 57 first places and lost one against distance at matched retention. It improved in six of seven projects and tied in one. Against exact word matching the margin fell to two, with ten gains and eight losses. This screen cannot establish whether builders would open fewer wrong files.

All arms saw the same 327 missing basenames. The first column of [scores](trials/variants/result.json) below counts an exact first-place match as a pass. Visibility anywhere in the rendered reminder is a separate measure. Bytes include the reminder text, summed over requests.

| Rule | First | Wrong first | Visible | Bytes |
| --- | ---: | ---: | ---: | ---: |
| Current alphabetical listing | 10 | 317 | 268 | 83,919 |
| Six near alphabetical insertion | 16 | 311 | 266 | 43,098 |
| Six by Levenshtein distance | 250 | 77 | 307 | 42,708 |
| Distance, retain small lists | 250 | 77 | 319 | 66,502 |
| Exact word sets, then distance | 304 | 23 | 326 | 66,516 |
| Word overlap plus distance | 306 | 21 | 327 | 66,599 |

All 1,962 renderings completed with no invalid or cutoff outcomes. Spend and cost per pass were $0 across arms. There were no model calls, agent turns or provider latency measurements.

### Which requests reversed?

| Change to original stem | Requests | First by distance | First by exact sets | First by hybrid |
| --- | ---: | ---: | ---: | ---: |
| Repeat middle character | 153 | 153 | 153 | 153 |
| Move first word to end and use camel case | 68 | 12 | 66 | 59 |
| Insert `old` after first word | 68 | 65 | 65 | 68 |
| Shorten one long word to three characters | 38 | 20 | 20 | 26 |

- Word rotation accounted for 47 of 57 gains over distance. For `testCommand.go`, exact matching ranked `command_test.go` first. The hybrid promoted `command.go`, losing the distinction between the test and the implementation.
- An extra or shortened word can defeat exact matching. For `test_con_key.py` the hybrid put `test_convert_key.py` first. Both distance and exact sets chose `test_config.py`.
- The sole loss against distance came from `she_completions.go`. The hybrid ranked `completions.go` ahead of the intended `shell_completions.go`, which fell to second.

### What remained visible?

The observer stores up to 100 names, the stock nearby fact takes 40, and the detector renders up to 20. Keeping all entries in the 12 directories at or below 20 names recovered 12 targets over a six-name distance list (237/237 versus 225/237). The extra context cost 23,794 reminder bytes across those 237 requests.

Only one directory exceeded 20 entries. In that directory of 41 names, each ranked arm showed six. The hybrid retained 90/90 targets, exact sets 89 and distance 82. All eight visibility gains over matched distance came from this directory. No ranked arm can retrieve an entry the observer omitted. An unscored 101-entry fixture confirms that limit.

## Scope and reproduction

[Layouts](layouts.json) pin immediate names and directory markers by public Git revision and tree. Twelve scored directories were explored earlier with other request forms. The study added a thirteenth directory and froze fresh variants before scoring. [The generator](fixtures.mjs) excludes earlier probes, existing paths, and ambiguous generated requests. Two separate calibration directories gave distance 1/2 and hybrid 2/2. Repeated names and related variants make these descriptive counts. They are neither independent trials of agent success nor an estimate of real typo frequencies.

[Ranking](ranking.mjs) uses up to 128 characters of each basename. It splits the stem at camel-case boundaries and punctuation and lowercases the words. The hybrid adds query length times one minus the Dice overlap of the two word sets to Levenshtein distance. Exact matching promotes equal sets and uses distance to break ties. Both retain the observed order for equal scores.

Run from the repository root with dependencies installed (tested with Node 24.9).

```sh
node research/interventions/stem-ranking/check.mjs
node research/interventions/stem-ranking/analyze.mjs
```

The replay creates temporary empty files and directories from the pinned layouts, supplies constructed ENOENT events and checks the rendered reminders against the saved scores. The [grader](grade.mjs) rejects invented or duplicated names and malformed text. This exercise excludes missing intermediate directories, stale targets, unrecognized tool errors and actual reminder delivery. A navigation study should track wrong opens and successful recovery separately, including requests for which no sibling is correct.
