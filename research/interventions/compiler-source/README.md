# What assignment caused this compiler error?

## Evidence and transfer gate

In the [public PG17 vanilla build](https://github.com/PathGuided/modulator/releases/tag/proof-pg17-sysver-v1), the second Bash call on turn 162 retrieved four compiler errors from a saved log. Each reported the same incompatible conversion from a boolean to a list pointer at a different location in `gram.y`. The builder read lines 5650–5735 on turn 163. Turn 164 applied four separate changes to the grammar's `options` assignments.

Replaying the 11,911-byte log with the current [compact output](../../../src/transforms/compact-output.mjs) kept all four headlines and none of their numbered source lines. It did retain four nearby assignments to a **different** field, `base.system_versioning`, with the same indices. The earlier stream does not establish which preview the original model received or why it reread the file. No three-file cascade was involved.

- **Mechanism.** Use dictionary coding for repeated compiler command prefixes. Keep one exact copy of the options and retain each input and output suffix. Spend recovered bytes on numbered source rows attached to matching diagnostics. This is distinct from [ranking compiler errors](../compiler-error-dominator-collapse/README.md) and [retaining assertion comparisons](../assertion-values/README.md).
- **Host.** The active Pi build receives a Bash result. At the end of `compactOutput`, match retained location headers to their own numbered rows in the same raw output. Use only in-memory strings. No source reads, inferred fixes, path lookups or model calls. Keep the current result on ambiguous or over-budget changes. Limit this experiment to ordinary 120-line, 8,192-byte compaction. Leave the storage path for larger reports untouched.
- **Controls.** Compare the shipped preview, using spare space only, appending the next line without a location check, and using repeated flags with a checked gutter. Replay the real historical output separately. Use trusted compiler syntax checks over new multi-file projects and the current Pi adapter. Include early visible diagnostics, repeated options, different flags, missing or mismatched evidence and oversize reports.
- **Gain and harm.** Preserve which statement actually failed under identical headlines. A neighboring line may belong to another invocation, and a repeated flag can have different semantics in a different command. Require exact source text and retention of every previously delivered diagnostic, status and distinct invocation. Check a complete reference and faulty variants before registration. Builder behavior is outside this screen.

## Replay the observed loss

[The archive check](archive.mjs) verifies the release digest and reads the recorded output as data. It uses an inert `cat build.log` stand-in. No archived command runs. The real active build hook with the universal rules returns the same compact preview as the shipped transform. The isolated adapter lacks review capability, so the unrelated `fresh-self-review` rule is disabled.

| Vanilla 162, second report | Bytes | Error headers | Failing assignments | Nearby other assignments |
| --- | ---: | ---: | ---: | ---: |
| Stock | 8,192 | 4 | 0 | 4 |
| Add only within unused space | 8,192 | 4 | 0 | 4 |
| Fold flags and take next row | 6,746 | 4 | 4 | 4 |
| Fold flags and check numbered row | 6,746 | 4 | 4 | 4 |

The log contained 41 lines. The affected locations were 5659, 5681, 5704 and 5727. The later edits changed `$12` to `$11`, `$15` to `$14`, `$13` to `$12` and `$16` to `$15`. The displayed compiler text comes from generated C and cannot supply trustworthy grammar patch text. The original source reread was still appropriate.

## Independent screen

**Hold.** [Registered plan](trials/gutters/plan.json) · [Results](trials/gutters/result.json)

The [candidate](preserve.mjs) compares the original report with line indices in the shipped preview. It recognizes a numbered row followed by a caret and requires the number to match the location in a retained error header. First spend unused bytes. If needed, store a repeated compiler option string once, then reference it on later commands. Every visible source and output filename remains. Keep the original preview when the whole addition would exceed either budget.

[The fixtures](reports.mjs) use Apple clang syntax checks on a shared header and multiple C files. Each report records the invocations and diagnostics, with four errors in one or two translation units. Nothing links or executes the sources. Four cases inject misleading text in place of the original row. The grader knows the intended statements from the fixture before parsing the preview. It reconstructs the original preview byte for byte, including command lines and output status. Every previously visible error must remain. Rows that were already visible anywhere in stock count toward the result. An arm must also avoid inserting incorrect context when the correct row is unavailable.

| Policy | Exact histories / 14 | Available statements / 40 | Wrong additions | Headers / 56 |
| --- | ---: | ---: | ---: | ---: |
| Stock | 5 | 10 | 0 | 56 |
| Spare space only | 5 | 10 | 0 | 56 |
| Fold flags and take next row | 7 | 28 | 16 | 56 |
| Fold flags and check numbered row | 10 | 28 | 4 | 56 |

- **h01–h04** lost every target statement in stock. The folded versions restored all 16.
- **h05–h07** retained three of four early and late statements and all four on a short raw report. Both folded variants preserved these and added the missing two. A separate post-screen check on a 10,266-byte compacted report retained all four early assignments unchanged.
- **h08** had distinct options on every command. No space was available and every policy missed the four source rows.
- **h09–h12** replaced the original rows. The number and caret checks prevented bad inserts on a wrong number, unrelated progress line and missing caret. The final case substituted a different field owner with the same line number and a matching caret. All four substitutions fooled the check. This is a constructed interleaving hazard. Its frequency is unknown.
- **h13–h14** triggered storage. Every policy retained the existing preview and all eight headers. The stored reports preserved the source, but the previews contained none of the eight requested rows. The grader scores the preview. The result omits sizes for these two pointers because the temporary address varies.

The disjoint setup checks gave 1/2 stock and 2/2 checked. The grader accepted a clean reference and rejected missing, extra, misnumbered and altered rows as well as a modified header and overflow. These are selected stress cases with long repeated include flags. No model measured the usefulness of these references. A follow-up could test reversible flag compression alone. The current check cannot establish which file produced a source row.

## Reproduce

Run from this directory with Node 24, Apple clang 21 as `cc`, Git and repository dependencies. Set `TMPDIR` to scratch storage. The historical check additionally needs `unzip` and the unchanged vanilla transcript zip from the release above. Compiler output formatting can vary across toolchains.

```sh
node check.mjs
node analyze.mjs
node archive.mjs "$vanillaArchive"
```
