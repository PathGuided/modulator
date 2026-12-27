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
