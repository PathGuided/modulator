# Can an editor transmit unchanged context once?

## Transfer gate

[Public PG17 builds](https://github.com/PathGuided/modulator/releases/tag/proof-pg17-sysver-v1) contain 90 successful native edit calls with 222 hunks. A discovery calculation found duplicated complete lines in 79 calls that could shrink if the caller omitted empty fields and chose the shorter representation per hunk. It saved 25,014 of 188,994 serialized argument bytes. This favorable estimate excludes failed calls, schema overhead and repeated context. No recorded command is executed.

- **Mechanism.** Borrow prefix and suffix factoring from delta encoding. A caller sends the unchanged surroundings once. The host expands each hunk into the same literal replacement Pi already executes. The [prior insertion tool](../line-scoped-edit/README.md) required numbered reads and an additional tool which neither model used. The [context guard](../edit-context-splice/README.md) intervened after generation. Here the existing edit tool changes its arguments before generation and all four fields are required.
- **Host signal.** In [openPiFileTools](../../../src/harness/pi-model.mjs), wrap only the native edit declaration and parser. Expand to ordinary edits before [runFileCall](../../../src/harness/session.mjs) reaches the approval and execution hooks. No repository knowledge, fresh reads, alternate matching, implicit separators or additional commands. Compare with stock and a shortened literal schema.
- **Multi-file behavior.** A public trace estimates repeated schema and message volume. Independently reconstruct literal requests from real multi-file Git changes and invoke Pi in memory. Test the full file, mixed hunks, ambiguous targets and malformed combinations. Historical argument savings need not translate to model adoption or billed savings.
- **Falsification.** Check a clean reference and corrupted outputs before scoring. Test short context where the additional keys may lose, and charge for carrying the declaration and prior calls. A valid compact payload can encode the wrong edit if a caller misplaces the split. No lossless codec can establish intent.

## Calibration

One line of context per side gave one complete change out of two under all three policies. The native editor failed on one of the three files in `b5bf9495` and recovered all four files in `2acf6627`. A hand-built reference passed and the grader rejected a missing insertion, duplicate insertion, unrelated change and refusal. Additional checks cover a repeated target, overlapping hunks, identical prefix and suffix choices, CRLF, Unicode, literal markers, deletion and mixed grammar attempts.

A separate discovery census uses the [shared archive reader](../context-inventory/archive.mjs) to read the profiled build up to first compaction and the repair segment once. It includes failed calls. The vanilla archive has no native edits. A second repair log duplicates the profiled stream's last session. These are the only natural actions in this study. The independently scored Git traces below reconstruct requests for actual historical changes. They cannot establish what a model would have generated.

## Registered replay

**Hold general use.** The one-line comparison saved 5.47% of generated argument bytes against the terse control, below the 10% bar. All representations had identical native inputs, exact final files or refusals and returned byte counts across 324 in-memory Pi executions (36 files × 3 representations × 3 context policies). No wrong final files were accepted.

| Git context per side | Exact change sets out of 16 | Refused files out of 36 | Shorter factored calls | Literal argument bytes | Factored argument bytes | Response bytes per format |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| One line, primary | 8 | 10 | 29 | 106,495 | 100,666 | 4,023 |
| Three lines | 16 | 0 | 36 | 143,305 | 120,873 | 3,287 |
| Greedily trimmed from one | 8 | 10 | 19 | 96,177 | 95,507 | 4,023 |

An additional count after scoring found repeated exact targets in ten of 100 one-line hunks. Each belonged to a distinct refused file. With three surrounding lines Git also merged nearby hunks, producing 89 targets, all unique. Widening context improved reconstruction for **all** formats. Factoring saved 15.65% against the literal control there. The trim control drops common outer lines while the remaining match is unique. It cannot fix a target that was already ambiguous. It left a 0.70% argument advantage for factoring.

## What gets charged

Declaration sizes in serialized UTF-8 bytes were 1,211 stock, 553 terse and 688 factored. Each historical change set starts a new conversation with one request per modified file and one last request to receive the final result. All calls use the native editor with memory-only operations. No source from the historical revisions runs. The [scorecard](trials/replay/result.json) reports generated arguments, returned content and input volume. One-line totals follow.

| Policy | Declaration across 52 requests | Fresh input | Repeated input | Generated arguments |
| --- | ---: | ---: | ---: | ---: |
| Stock | 62,972 | 129,894 | 144,221 | 106,495 |
| Terse | 28,756 | 119,366 | 120,533 | 106,495 |
| Factored | 35,776 | 115,697 | 118,746 | 100,666 |

Fresh input includes the first declaration and one presentation of each generated edit and its response. Repeated input includes subsequent copies of these items and the schema. The declaration column is already included. The warm proxy weights fresh, repeated and generated bytes by input, cache-read and output rates from the [pinned table](../../../docs/current-pinned-providers.md) at registration. The cold proxy weights all input at the ordinary input rate. Both assume equal bytes per token and identical calls. Here are the ratios of factored to terse edit traffic under the warm proxy.

| Context | DeepSeek | Mistral | HY | Ember |
| --- | ---: | ---: | ---: | ---: |
| One line | 0.951 | 0.953 | 0.951 | 0.950 |
| Three lines | 0.849 | 0.851 | 0.849 | 0.848 |
| Trimmed | 0.998 | 1.0002 | 0.998 | 0.997 |

With cold input the trimmed projection was more expensive for every rate table (1.004–1.008). These are mechanical sensitivities for the affected traffic only. Provider-side schema conversion, tokenization, cache behavior, all other message content and changes to model decisions remain unmeasured. No provider calls were made.

## Natural workload check

Using the same strict four-field grammar, all 83 edit calls in the two public segments expanded back to their original pairs. The preliminary discovery estimate above used a different optional-field codec on all successful calls. The table here uses no optional fields and counts all attempts in the two uncompacted segments.

| Segment | Requests | Shorter calls | Literal → factored arguments | Response bytes | Terse → factored repeated input | Warm ratios across four rates |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Initial build | 255 | 62/68 | 164,707 → 142,411 | 9,362 | 18,832,530 → 16,502,032 | 0.870–0.874 |
| Repair | 106 | 10/15 | 29,287 → 27,622 | 1,446 | 981,505 → 940,510 | 0.946–0.952 |

The short grammar rejects malformed combinations, extra keys and the legacy top-level single-pair form. A production integration would need to preserve compatibility and check the prompt and compaction logic for assumptions about `oldText`. The wrapper targets only edit calls with the declared array shape. No production behavior changes. A narrow behavioral study should test long repeated anchors against the terse control, including retries, wrong writes, elapsed time and actual charges.

## Reproduce

Use Node 24.9, Pi 1.10.0, a full project history and standard Git diff settings. Run from the repository root. The last command accepts a directory containing both public PG17 transcript archives. It verifies their digests and prints only aggregate data.

```sh
d=research/interventions/edit-factors
node "$d/check.mjs"
node "$d/analyze.mjs"
node "$d/archive.mjs" "$PG17_ARCHIVE_DIR"
```
