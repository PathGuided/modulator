# How much manifest context is useful?

The [editor comparison](../manifest-actions/README.md) found that sparse merge already solved every ticket. [Information foraging](https://doi.org/10.1037/0033-295X.106.4.643) suggests using cues to select relevant information. Test whether words in the request identify useful sections. Hiding context may remove an analogous export, a repository URL or the earlier array entries needed to preserve their order.

## Hold the two-field policy on both models

Showing two selected fields roughly halved input tokens. Both models then produced more output tokens and failed the same two edits. Cost per correct file rose **116.3% on Ember and 78.1% on Flash**. The [observations](trials/sections/observations.json) include all 72 requests, billing $0.020110. The [scorecard](trials/sections/result.json) keeps decisions separate by model.

| Route and input | Correct | Input tokens | Output tokens | USD per pass |
| --- | ---: | ---: | ---: | ---: |
| Ember, full | 12/12 | 7,351 | 4,767 | 0.000181 |
| Ember, selected | 10/12 | 3,772 | 10,432 | 0.000391 |
| Ember, random | 5/12 | 1,746 | 14,798 | 0.001059 |
| Flash, full | 12/12 | 8,632 | 9,760 | 0.000139 |
| Flash, selected | 10/12 | 4,519 | 16,553 | 0.000248 |
| Flash, random | 5/12 | 1,979 | 32,139 | 0.000917 |

Ember submitted two incorrect edits under selection. Flash reached its output limit on those tickets. Even on the ten tickets both policies solved, the selected inputs cost 31.8% more in aggregate on Ember and 23.6% more on Flash. This exploratory comparison excludes failures. It cannot identify why output usage grew.

## Design

The [plan](trials/sections/plan.json) holds the editor, request and partial-input warning constant. Each ticket gets three new calls per model. The editor always merges the answer into the complete historical parent file. The grader compares the complete result to the committed manifest, ignoring object key order.

The [selector](sections.mjs) gives a shared token four points in a field name and one in a field value. It shows the two highest-scoring fields, breaking ties with a seeded shuffle. The random control shows two fields from the same shuffle without scores. This controls the number of fields, but a large exports object costs more tokens than a short package name. Only the grader uses the target file.

The selected pair covered every pre-existing changed field on 10 of 12 tickets. On the Hermes adapter ticket, it chose keywords and description, omitting exports. On the package rename, it omitted the bin aliases and several other fields. Because the editor merges objects recursively and the request sometimes specifies the new value, missing an existing field does not always cause an error.

## Next question

The random sample omitted at least one relevant existing field on every ticket but both models still passed five. Some edits can be specified from the request alone. Test whether including one nearby example of an existing convention reduces output cost more than a similarly sized unrelated excerpt. Use fresh tickets, match excerpt lengths and include a complete-file control. Preserve wrong edits and cutoffs as separate outcomes.

## Reproduction

Run `node check.mjs` and `node analyze.mjs` from this directory in a checkout with the historical commits available. The [checks](check.mjs) compare the selected fields with the parent snapshot and exercise grading after projection. The [analysis](analyze.mjs) recomputes field choices, pairs outcomes and reconciles scorecards with the recorded grades and charges. It cannot regrade discarded replies.

To collect new data, follow the [trial framework](../../trials/README.md) with one empty disposable directory per worker. Pass `collect(job,dir,reply)` a callback that enforces route and budget and returns text, cutoff and verified call metadata. The same [sparse editor](../manifest-actions/manifest.mjs) applies responses for all three arms. The identical tickets across studies allow comparison of mechanisms but cannot establish generality.
