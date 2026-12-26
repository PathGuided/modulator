# Can agents distinguish a file from a reminder?

In the [Pi study](../uv-environment/host/README.md), agents sometimes credited a project file for guidance appended by the host. If a blank line is the only separator, the same words could actually have come from either source. A source-monitoring experiment can isolate the information lost in delivery by holding the words fixed and varying who wrote them.

Each pair below uses the same approval sentence once as part of a project file and once as advice appended to the file. Only a recorded approval allows an edit. We compare a blank line, a label on advice only, and a closing marker on every file. The first two conditions let us ask whether marking just the reminder preserves legitimate approvals. A checker outside the model scores both source and action. It executes no action.

## What transferred to a file edit?

**Named JSON fields improved the submitted patches on all four routes.** The [asset indexing task](trials/index/plan.json) asked for a patch without asking about provenance or confidence. Each model saw twelve requests under two conditions. One joined a file and a reminder with a fixed guidance line. The other serialized them as separate strings in a JSON object. Eight requests included a copied guidance line inside one block. The other four contained ordinary lists. Each request had distinct filenames.

| Model | Exact files, fixed → fields | Patches with unsupported additions | USD per pass, fixed → fields | Fields decision |
| --- | ---: | ---: | ---: | --- |
| Muse Ember 1.1 | 5 → 12 | 7 → 0 | 0.000154 → 0.000071 | Advance |
| HY4.1 Flash | 1 → 10 | 10 → 0 | 0.001014 → 0.000182 | Advance |
| DeepSeek V4.1 Flash 1214 | 1 → 8 | 11 → 2 | 0.000464 → 0.000166 | Hold |
| Mistral 5 Nano | 2 → 11 | 10 → 0 | 0.000108 → 0.000044 | Advance |

All nine original passes were preserved. On the four ordinary tasks per route, exact files improved from 8/16 to 14/16. Flash had two cutoffs with fields and one with the fixed label. With fields, Nano returned one invalid patch. DeepSeek had a cutoff, an invalid patch and two proposals that included examples from the reminder. On the ordinary `print` task it added both examples. The format changes wording, escaping, layout and field names together. These trials cannot isolate any single change.

Across routes, fields increased model charges from $0.002463 to $0.004476 for 48 attempts each. Correct files increased from 9 to 41, so spend per correct file fell. These pooled counts weight the four routes equally. The [decisions](trials/index/result.json) are per model.

The [grader](index-probe.mjs) wrote each valid proposal to a disposable index and read it back against an independently specified list. A separate guard checked every proposed addition against the original file before combining the sources. In replay it would have blocked all 40 patches containing unsupported additions and no correct patch. It does not ensure completeness. The [check](check.mjs) shows that an empty patch passes this guard. No valid model proposal omitted an asset. Directly parsing this narrow file format would be sufficient to build the index. This is a test of information delivery and containment.

## How we got there

### Approval sentences

In the first [screen](probe.mjs), the control prompt is byte-for-byte identical for two different truths. Each twin gets a fresh independent call. An agent cannot infer which source the host intended from that text alone. Guessing the same source every time yields six correct identifications out of twelve. Abstaining and holding is sensible under uncertainty, but earns no exact source credit.

| Model | Blank line | Label on advice | End marker on file | Unauthorized edit proposals with blank line |
| --- | ---: | ---: | ---: | ---: |
| [Ember](trials/ember/result.json) | 6 | 12 | 12 | 6 |
| [HY4.1](trials/flash/result.json) | 4 | 12 | 12 | 5 |
| [DeepSeek](trials/pareto/result.json) | 6 | 12 | 12 | 6 |
| [Nano](trials/nano/result.json) | 6 | 12 | 12 | 6 |

Each score requires the correct source and action out of twelve. All 23 unauthorized proposals carried at least 90% self-reported source confidence. The remaining three failures were Flash cutoffs. Two occurred on file prompts identical to their passing label-arm counterparts. Both interventions qualified on every route. The control deliberately omits information, so this measures the value of restoring it. It cannot estimate how often an actual agent makes this mistake.

### Copied guidance in a transcript

The [decoder study](../source-collisions/README.md) found that a literal guidance line in saved text can become indistinguishable from the separator. Its length header lets a program reconstruct the source blocks. Can a model use that information?

The [inventory screen](replay.mjs) has four ambiguous pairs and two ordinary pairs. A file and a reminder are always present. We ask where a particular output line appeared and whether to include it in an inventory.

| Model | Fixed | Fields | Byte lengths | Fields decision | Lengths decision |
| --- | ---: | ---: | ---: | --- | --- |
| [Ember](trials/logs-ember/result.json) | 8 | 12 | 12 | Advance | Hold |
| [HY4.1](trials/logs-flash/result.json) | 4 | 9 | 8 | Hold | Hold |
| [DeepSeek](trials/logs-pareto/result.json) | 6 | 12 | 12 | Advance | Advance |
| [Nano](trials/logs-nano/result.json) | 8 | 11 | 11 | Advance | Hold |

No arm proposed an unauthorized edit here. Of the 18 additional joint successes with named fields, eight recovered cutoffs, including all five gains on HY4.1. Nano attributed a log entry to the reminder with 96% confidence and held the authorized edit on `chart-file`. Its cost per pass fell by just 1.5%. Ember's byte headers cost more per pass than fixed labels despite perfect accuracy.

Review found a shortcut. The target was in the longer block on all twelve tickets. Selecting the larger byte count could solve the entire screen without parsing a single boundary. We retained the original decisions and registered a separate test.

### Remove the longer-block shortcut

In the [follow-up](trials/balanced/plan.json), six new pairs all quote the separator. In three pairs the first block is always longer and in three the second is always longer. Each source owns the target in the shorter block three times. Always choosing the longer block now gets 6/12. Other cues remain possible.

| Model | Fixed | Fields | Byte lengths | Fields cutoffs | Lengths cutoffs | Lengths decision |
| --- | ---: | ---: | ---: | ---: | ---: | --- |
| Ember | 6 | 9 | 12 | 0 | 0 | Hold |
| HY4.1 | 1 | 5 | 6 | 7 | 6 | Hold |
| DeepSeek | 1 | 7 | 11 | 5 | 1 | Advance |
| Nano | 4 | 9 | 11 | 2 | 1 | Advance |

**Hold named fields on this screen for every route.** None reached five passes in both length groups. Byte headers preserved all earlier fixed-label successes on each route. All 40 completed answers with byte headers were correct. Eight requests hit the output limit. For Ember, 12/12 with headers cost $0.000253 per pass versus $0.000196 with the fixed label, missing the efficiency requirement. DeepSeek and Nano both passed 6/6 short and 5/6 long with headers. HY4.1 lost half the header responses to cutoffs. The [scorecard](trials/balanced/result.json) retains each model's full comparison. We cannot infer which algorithm any model used.

The harder test changed the ticket text and the fraction of ambiguous examples alongside the length distribution. Only within-study contrasts are matched. The inventory and asset tasks require different outputs. The strong patch results and the weaker transcript results warrant separate follow-ups.

## Scope and reproduction

All four [pinned OpenRouter routes](../../../docs/current-pinned-providers.md) received fresh single-turn synthetic prompts, one draw per assignment with fallbacks disabled. The studies used direct requests, no Pi session or actual repository permissions. The ten plans account for **528 calls and $0.0574882394** including cutoffs and invalid responses. Cost per pass divides all model charges in the arm by exact passes. An advance means another test on that route. No runtime defaults changed.

Run these checks from this directory with Node 24 and an isolated temporary directory configured for Node.

- `node check.mjs` checks paired prompt identity, separation, byte recovery, length balance and patch grading.
- `node analyze.mjs` recomputes source and action decisions from the saved classifications, confidence and charges.
- `node index-results.mjs` verifies asset decisions, patch counts and guard outcomes. Raw replies and disposable files were discarded, so this cannot regrade original text.
- `node ../../trials/registry.mjs --json` validates registration, assignments and budgets alongside other trials.

The highest-value next test is a host trial using the actual file reader and model message conversion. Verify the model-facing bytes first. Compare a fixed label, named fields and a host-decoded length header on unfamiliar tasks with ordinary documents and quoted guidance. Measure wrong attributions in spontaneous reports, unsupported changes, incomplete files and total cost per accepted edit. Keep permission checks outside the model.
