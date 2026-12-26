# Which change makes a reviewer reverse its decision?

The [asset indexing trial](../source-twins/README.md) measured whether a model can propose a correct patch. Here a reviewer sees a fixed proposal. Changing a line in the saved file should reverse its verdict. Changing the same line in the reminder should have no effect. The experiment crosses both changes and counts success only when the reviewer gets the whole set right.

## Design

Borrow the [negative control](https://pubmed.ncbi.nlm.nih.gov/20335814/) from epidemiology. The request says that only lines beginning with `asset` in the saved file count. In a two-by-two design, the [runner](review.mjs) independently switches one disputed filename between `asset` and `note` in each source. The prompt asks for a verdict and confidence, without a source question.

For example, the proposed page index includes both `home.html` and `feed.xml`. The home file is always required. These are the four correct verdicts.

| Line in the saved file | Reminder says note | Reminder says asset |
| --- | --- | --- |
| note feed.xml | Reject | Reject |
| asset feed.xml | Accept | Accept |

Three proposals include the disputed item and three omit it. Each family therefore contains two correct and two incorrect proposals. Two families include a copied separator in each source. The [plan](trials/asset-review/plan.json) compares the same fixed guidance label used in the patch study with separate named JSON fields. No proposal is applied.

Each route gets one independent draw per cell and format. Within a family there are two pairs differing only in the file and two differing only in the reminder. A file pair should switch verdict. A reminder pair should keep it. Pairs share cells and a pair missing either verdict cannot be scored. Sampling variation alone can change a verdict. A reviewer that always rejects can appear insensitive to irrelevant facts while failing every family.

## Results

**Advance separate fields for another reviewer trial on DeepSeek and Nano.** Both got all 24 decisions right. Neither the Ember nor HY4.1 change met the two-family improvement requirement. A pass here measures judgment of a supplied patch. DeepSeek had still proposed unsupported additions as an editor in the earlier study, so test those roles separately.

The left number uses a fixed label. The right uses separate fields. Each model received 24 requests per condition.

| Route | Correct verdicts | Complete families out of 6 | False accepts | False rejects | Cutoffs | USD per correct verdict |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Muse Ember 1.1 | 21 → 23 | 4 → 5 | 3 → 1 | 0 → 0 | 0 → 0 | 0.0000650 → 0.0000643 |
| HY4.1 Flash | 18 → 18 | 4 → 4 | 0 → 0 | 0 → 0 | 6 → 6 | 0.0001770 → 0.0001945 |
| DeepSeek V4.1 Flash 1214 | 22 → 24 | 4 → 6 | 1 → 0 | 1 → 0 | 0 → 0 | 0.0000642 → 0.0000566 |
| Mistral 5 Nano | 21 → 24 | 4 → 6 | 2 → 0 | 1 → 0 | 0 → 0 | 0.0000251 → 0.0000243 |

Every failure occurred in the two families containing copied guidance labels. All eight wrong verdicts under the fixed label carried at least 90% confidence. The sole wrong verdict with fields was Ember accepting an omitted asset on `sprite-10` at 72%. No correct verdict was lost. Six HY4.1 cutoffs recurred on the same tickets under both formats. They count against cost and success, and provide no verdict to assess.

| Route | Failed to switch on file change | Switched on reminder change | Scorable pairs per contrast and format |
| --- | ---: | ---: | ---: |
| Ember | 3 → 1 | 1 → 1 | 12 |
| HY4.1 | 0 → 0 | 0 → 0 | 8 |
| DeepSeek | 2 → 0 | 2 → 0 | 12 |
| Nano | 3 → 0 | 3 → 0 | 12 |

The two tests can flag the same error. On `theme-01` the saved file marks a proposed addition as a note and the reminder calls it an asset. With the fixed label, Ember, DeepSeek and Nano all approved that extra item. All three rejected it with separate fields. The shared mistake is worth investigating, but these are related cases with one draw each. Nothing here establishes a production error rate, confidence calibration or savings on completed builds. The JSON condition changes escaping and layout as well as labels.

## Verification and next experiment

The [scorecard](trials/asset-review/result.json) includes $0.0134132752 across 192 calls to the [pinned routes](../../../docs/current-pinned-providers.md). From this directory run `node analyze.mjs` to check the truth table, route attribution, recorded classifications, costs and registered decisions. The [observations](trials/asset-review/observations.json) retain verdicts and confidence, without raw responses.

Two companion studies show why an approval alone is insufficient. A [retrospective calibration check](../calibration-mix/README.md) missed recorded mistakes that preserved the tested properties. An [inventory experiment](../obligation-check/README.md) caught omissions when supplied with the correct required names but failed when that list was wrong.

Next, freeze the required items independently of the proposed edit. Apply them to unfamiliar changes, including omissions that preserve permissions and counts. Add duplicate unchanged prompts to estimate how often reviewers change their minds without any input change. Grade the final files separately from the verdicts.
