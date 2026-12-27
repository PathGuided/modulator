# Can complete compiler logs fit the first preview?

## Transfer gate

The [public PG17 builds](https://github.com/PathGuided/modulator/releases/tag/proof-pg17-sysver-v1) contain nine large Bash results with repeated compiler options. On vanilla turn 162 the active preview dropped four failing assignments. The [source row experiment](https://github.com/PathGuided/modulator/pull/608) tried to infer which statement caused each error. Interleaved statements fooled the check. That study kept a subset of lines from the report. This study asks when the first tool result can deliver the entire original stream in order, including successful compilations and near-duplicate commands, without making any association.

- **Mechanism.** Extend the [earlier dictionary encoder](https://github.com/PathGuided/modulator/blob/235751fde915100e08f45494532b808df89fa245/research/interventions/compiler-source/preserve.mjs) to command strings only. Test whole identical options against common runs on both sides of changing flags. Keep a plain-text definition before the original rows. With two shared runs, a change in the middle stays in place between two references. The whole-option policy can move it into a separate definition. No interpretation of shell syntax, source markers, or repair intent.
- **Host.** Inside [compactOutput](../../../src/transforms/compact-output.mjs) before selecting lines for an ordinary compacted Bash result. Use the same raw text and exit status as stock. Trigger on repeated option text in plain compiler invocations. Keep only a complete result that fits the byte and line limits. Fall back to stock on collisions or insufficient space. Never alter short raw or stored oversized results.
- **Transfer.** Multi-file builds repeat include flags, change defines per translation unit and interleave arbitrary diagnostics. Active Pi replay checks delivery on real archive data and fresh compiler output. The archive was inspected during discovery and is excluded from scoring.
- **Benefit and risk.** Retain all commands, errors and context at once. A missing flag, reversed include order or hidden override could mislead the builder. Even reversible references might complicate reading or obscure the most useful diagnostic. Verify an independent decoder, complete reference, and mutations before registration. Model comprehension is a later decision.

## How the representation works

The [encoder](encode.mjs) accepts simple `cc`, `gcc` and `clang` command lines. For two-sided reuse a command might read `cc [opt1] -DMODULE=6 [opt2] -fsyntax-only shape.c`. Definitions precede the stream. Each reference expands once. The original compiler output, including non-command rows and the suffix from the compilation mode onward, stays in its original order. The candidate keeps the compact status line. It replaces generated line labels and any stock prioritization with the full stream. Decoding recovers even the original whitespace.

The `edges` arm chooses the shortest complete representation from whole repeated options, a common initial argument sequence and common sequences on both sides of a change. A whole-option win can cover more than one group of commands. No rewrite is allowed unless shorter than stock and within 120 lines and 8,192 bytes. Every candidate falls back to stock. This makes mechanical completeness monotone by design. The question is how often each policy actually fits.

## Archive replay

The [replay](archive.mjs) checks both archive digests and selects Bash results from each main event stream above 8,192 bytes with an exactly repeated option string. Only text enters the [active Pi build hook](../compiler-source/adapter.mjs). It uses inert commands and a status of 0 or 1 from the reported error bit, with universal rules apart from the unavailable self-review capability. The four storage events passed through unchanged with complete artifacts. Here are the other five events. Both entries on turn 195 come from one build and can overlap.

| Build and turn | Raw bytes | Whole | Front | Edges |
| --- | ---: | ---: | ---: | ---: |
| Vanilla 162 | 11,911 | 7,546 | 8,178 | 6,094 |
| Profiled 195a | 14,230 | 3,839 | 5,859 | 3,477 |
| Profiled 195b | 14,899 | 3,986 | 6,144 | 3,653 |
| Profiled 211 | 12,829 | fallback | fallback | 7,782 |
| Profiled 345 | 9,912 | fallback | fallback | fallback |

Stock and every fallback delivered 8,192 bytes with missing rows. Other cells give the bytes required for exact delivery. Profiled turn 211 needed both common runs. Vanilla turn 162 retained all four failing assignments and the nearby assignments to another field in source order. This replay describes current delivery. It cannot establish what either historical builder saw.

## Independent comparison

**Advance to a comprehension test.** [Frozen plan](trials/runs/plan.json) · [Results](trials/runs/result.json)

The [fixtures](project.mjs) compile separate C files against a shared header. A mismatched define causes a compile error on one translation unit in 15 cases. One successful build checks the error-free path. The include paths are synthetic build flags. Trusted syntax checks emit real diagnostics. Nothing links or runs the code.

| Policy | Exact reports / 16 | Failing invocation and headline / 15 | Headlines / 15 | Bytes across 14 unstored previews |
| --- | ---: | ---: | ---: | ---: |
| Stock | 1 | 3 | 15 | 109,637 |
| Whole repeated options | 3 | 5 | 15 | 97,102 |
| Common initial run | 6 | 6 | 15 | 95,457 |
| Shortest including both runs | 11 | 11 | 15 | 48,748 |

- **r01–r02** used identical options or two groups. Whole repeats recovered both. The common initial run failed on the second group.
- **r03–r10** varied defines, flag position, insertion, include order, error position, success and Unicode. The shortest representation recovered all eight. Stock already preserved the first failing invocation on r08.
- **r11–r13** had distinct flags throughout, a reference collision or too many lines. All policies kept stock. The long report in r13 still showed the failing invocation.
- **r14–r16** checked a short complete result and two stored reports. Each stored file retained all original bytes. Only the first preview counts, so these two were failures. Variable pointer sizes are excluded from byte totals.

The [independent decoder](grade.mjs) requires exact bytes, including order, every changed flag and every newline. It also checks status and literal non-command rows. The calibration fixtures scored stock 1/2 and edges 2/2. The reference passed and eight mutations failed. The post hoc check in [analyze.mjs](analyze.mjs) measured movement of the first error in the 12 compacted failures. It moved 2,415–3,335 bytes earlier in eight, stayed put in three and moved 39 bytes later on the early error.

The cases deliberately stress verbose include paths. The archival filter also favors repeated options. Neither is an incidence estimate. Decodability cannot show whether a builder notices changed options or can accurately reuse references. A follow-up should grade multi-file repairs with both shared and exceptional options. No runtime change or model calls.

## Reproduce

Use Node 24, Apple clang 21 as `cc`, Git and repository dependencies. Run from this directory with `TMPDIR` set to scratch storage. The archive command also requires `unzip` and both original transcript zips in the supplied directory. Compiler formatting affects exact sizes.

```sh
node check.mjs
node analyze.mjs
node archive.mjs "$archiveDirectory"
```
