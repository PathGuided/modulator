# Can a named JSON record fit in one follow-up read?

## Why investigate?

A build that changes both a rule and its detector may follow a rule ID from a test into a pack. Passing this repository's [universal pack](../../../packs/universal/pack.json) through the shipped [storage transform](../../../src/transforms/store-and-reference.mjs) produces a 647-line artifact. Some page labels in its sparse table of contents are just closing braces. The full artifact is recoverable with a second Pi read. The question is whether a builder who knows an identifier can recover a complete record with fewer bytes.

An exploratory file-size screen found no single source line above Pi's 50 KiB read limit in seven public development trees. That line-limit idea lacks evidence. Here the trigger is an actual structured file offloaded by the default pack at 300 lines or 16 KiB, before Pi hits either native limit.

## Transfer gate

- **Mechanism.** A database [covering index](https://www.sqlite.org/queryplanner.html#covidx) stores the information a lookup needs alongside the key. Adapt that idea to a flat index carrying both the offset and limit of a named object. This analogy predicts a saving only when the key is known and the object has an unambiguous boundary.
- **Integration.** In `src/transforms/store-and-reference.mjs`, for successful, complete native JSON file reads, append record ranges using only spare preview bytes. Keep all existing preview text, flags, permissions, artifact bytes and the 4 KiB preview ceiling. The index sees only the captured text and available bytes. It never sees a lookup request or opens another file. Restrict labels to safe, unique identifiers. Skip unrecognized or incomplete input.
- **Comparison.** Match a key to a range in the pointer then read the advertised artifact through Pi. Compare stock fallback to a whole read, a simple fixed window, a window ending at the next record and a range ending at the closing brace. The [landmark study](../store-reference-landmark-toc/README.md) investigated structural headings in reports. [Named entry](../named-entry/README.md) handed an example to the model before an edit. Here the existing pointer must support arbitrary subsequent lookups.
- **Prediction and risk.** Exact boundaries may preserve complete evidence on long records and reduce overreading. A simple next-marker rule may do just as well. Wrong identifiers, large records and crowded previews may erase the saving. Missing labels must fall back to a whole read. Verify the delivered record independently against the parsed source and track total delivered bytes, including index overhead. A builder may still need neighboring rules.

## What happened

**Retire the closing-brace logic.** Stopping at the next named start recovered every requested object. Finding the closing brace saved a further 1.3% of bytes, below the [registered 5% threshold](trials/records/plan.json). The simpler method merits a builder study.

| Follow-up read | Complete out of 71 | Whole-file requests | Added index bytes | Reply bytes | Sum |
| --- | ---: | ---: | ---: | ---: | ---: |
| Whole artifact | 71 | 71 | 0 | 1,222,945 | 1,222,945 |
| 32 lines | 64 | 24 | 22,500 | 515,180 | 537,680 |
| 64 lines | 67 | 24 | 22,500 | 556,387 | 578,887 |
| Up to next start | 71 | 24 | 22,240 | 527,156 | 549,396 |
| Through closing brace | 71 | 24 | 22,210 | 519,844 | 542,054 |

[All 355 lookups](trials/records/result.json) completed without invalid outcomes or cutoffs. The sum counts the extra pointer text and the entire following tool reply including Pi's continuation footer. The original pointer and any prior source line are identical between arms and excluded. The 55.1% saving against a whole reread applies only to these incremental bytes. There were no model calls, turns, usage charges or latency measurements. Spend and cost per pass were $0.

### Where did it work?

- The 23 pack lookups fell from 394,565 bytes to 31,180 using the next start. A 32-line window clipped three real rules, including `shell-output-compact`. A 64-line window sufficed for the pack but still clipped four definitions in the schemas.
- All 18 profile lookups fell back to a whole read. The existing preview left too little room for the table. Omitting it kept the original context intact.
- Six record-schema names, including `cost` and `decision`, were ambiguous between properties and definitions. They also fell back. Skipping ambiguous names lengthened adjacent ranges, so closing-brace detection saved 7,480 bytes in that one file.

## What the replay establishes

[Cases](cases.mjs) use five files at [d6cbb86d](https://github.com/PathGuided/modulator/tree/d6cbb86d9de8c3acb3a62bc559f2bee7c65eb84f). For each of 41 pack and profile rule IDs, the replay first reads a line that quotes it from one of 15 source or test files. For the other 30 cases it takes a locally referenced definition from one of three JSON schemas. These are constructed lookups grounded in actual references. Related keys in a few documents give descriptive counts only. The second profile repeats the same IDs and was excluded.

[The replay](replay.mjs) runs native Pi reads through active Modulator hooks in a fresh temporary checkout. It disables only isolated self-review, which the local adapter lacks. A normal JSON read must yield a visible pointer and an identical stored file. [The intervention](ranges.mjs) then simulates an appendix to the delivered pointer. A scripted reader uses an exact match or asks for the whole artifact when no match exists. It sends the follow-up through the same Pi tools and approval checks. [The grader](grade.mjs) independently parses returned objects and compares them with the intended value in the original document. Extra neighboring records are allowed.

The comparison assumes a known key and one follow-up. It cannot tell us whether builders would prefer search, notice an existing preview clue, need siblings, or use these offsets correctly. The whole-read policy gives a reliability reference. A live test should allow free navigation and measure unnecessary lookups, wrong records and patch quality. Include absent keys because an unused table adds bytes. Two-space indentation, unique simple identifiers and full JSON documents limit coverage. The matching heuristic is a prototype, unsuitable for arbitrary nesting or alternative layouts.

## Reproduce

Use a checkout with the pinned Git revision, dependencies installed, and Pi available locally. Tested on Node 24.9 and Pi 1.10.0. Run from the repository root.

```sh
node research/interventions/json-slices/check.mjs
node research/interventions/json-slices/analyze.mjs
```

The disjoint event-schema calibration yielded 1/2 fixed 32-line passes and 2/2 for whole, next and closing-brace ranges. Checks reject shifted, shortened, substituted and corrupted objects. The replay verifies the plan hash and [saved results](trials/records/result.json). A change to Pi's footer or the amount of preview space left after a machine-specific artifact path may change the measured bytes or fallback count.

## Follow-up with builders

[Historical navigation](../json-navigation/README.md) tested whether the simpler index reduced cost per exact answer. Mistral answered three of four questions correctly in each arm and spent 42.9% less per correct answer with the index. It lost one previously correct response after reading the complete target record, so the follow-up retired this version.
