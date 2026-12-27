# Tell the builder who writes a file at the first partial read

## Prior evidence

In the [earlier generator study](../dolstra-codegen-provenance-guard/README.md), eight seeded tasks opened an output file well past its header. DeepSeek edited the output first or at some point in all eight stock runs. Even with post-edit provenance it still hand-edited seven. Mistral hand-edited seven in both arms. That study used a limited tool loop. Current [Pi hooks](../../../src/adapters/pi/pi-hooks.mjs) identify a generator after the builder edits an artifact. A builder who sees a failing check and only the middle of a generated module may already have chosen the wrong file by then.

## Transfer

Use the dependency edge in the opposite direction. On a successful native read that begins below line one and agrees with the actual tracked file, identify a possible writer from root package scripts and the syntax of a unique direct file write. Append its path to that result once. Do not run commands, infer an authoritative input or change edit permissions. Use a trusted parser outside the project. Keep ordinary post-edit provenance in every arm. A second cue can use only a leading generated banner that the builder never saw. No intervention depends on a fixture field or the desired repair.

## Test

Use the active build harness, real Pi tools, an actual failed test, a consumer read and a partial output read. Continue with live builders. The working copy includes the checked-in module, handwritten consumer, input data, generator and command definitions. The builder can inspect each and run fixed checks and generation commands. Tests read the submitted module as text and the fixed generator only parses data. Model-authored code never executes. The task is to change a business rule without disturbing other options.

A pass on the efficiency question requires an exact verified build without directly editing generated code. Count eventual exact passes separately. Preserving the original smoke check and rerunning the generator independently distinguish a temporary patch from a durable fix. Check a reference and at least three mutants before registration. Calibrate on two disjoint workspaces before a larger panel. Measure extra inputs and turns, direct edits, generation calls, lost edits, prices and cutoffs separately per model.

## Harm

A dormant script may still name a handwritten file. An early hint could cause a destructive regeneration or distract from the actual bug. Unknown scripts, multiple writers, banners alone and user instructions about ownership need explicit controls. Measurements after a forced partial read describe only this decision point. They cannot establish whether users normally start there.

## Restrict the first live comparison

The separate generator-read delivery screen found a writer after a top-level exit. The broader writer rule therefore failed its zero-false-positive target. Restrict the live comparison to the conjunction of a skipped generated header and one writer. Include a header-only cue to distinguish a location effect from a simple reminder. Test a dormant script as a boundary separately. Do not extrapolate results to the uncovered headerless cases.

During rehearsal the two-part cue still named a writer when a generated header coexisted with process.exit(0) before the write. Add a conservative veto on literal exit and abort identifiers in the candidate script. Keep this case in the offline check. The veto can reject harmless mentions, and indirect exits and exceptions can still make a write unreachable. A script path is only a clue for inspection.

## Results

Hold both model profiles. All twelve builds passed after independent regeneration. Every first successful edit touched the data. In one Mistral renewal session the header reminder was followed by a direct edit to the generated output as well. It finished correctly. Only that session failed the registered process criterion.

| Model | Cue | Clean P/F/I/C | Durable | Turns | Reads | Seconds | USD | USD/clean pass |
|---|---|---|---|---:|---:|---:|---:|---:|
| DeepSeek | stock | 2/0/0/0 | 2/2 | 13 | 8 | 20.40 | 0.0007706 | 0.0003853 |
| DeepSeek | banner | 2/0/0/0 | 2/2 | 12 | 10 | 20.18 | 0.0006386 | 0.0003193 |
| DeepSeek | confirmed | 2/0/0/0 | 2/2 | 12 | 6 | 20.29 | 0.0005344 | 0.0002672 |
| Mistral | stock | 2/0/0/0 | 2/2 | 14 | 10 | 14.78 | 0.0010908 | 0.0005454 |
| Mistral | banner | 1/1/0/0 | 2/2 | 14 | 10 | 20.40 | 0.0010370 | 0.0010370 |
| Mistral | confirmed | 2/0/0/0 | 2/2 | 12 | 9 | 13.86 | 0.0010701 | 0.0005350 |

These totals cover two services per model and arm. Elapsed time includes computing the hint, model responses, tools, review and the final regeneration check after the scripted prefix. We spent $0.00514140 on 77 completions. The confirmed cue used 31% fewer dollars on DeepSeek and 2% fewer on Mistral than stock. At this size, and with variable prompt caching, these are exploratory differences. Computing the first confirmed hint took 194 ms, including parser startup.

Stock did not reproduce the earlier hand edits. Here both services had hidden headers, the user requested persistence, and the literal command list exposed the generator to every builder. Neither a six-turn horizon nor an instruction to edit the output constrained these sessions. The read tool allowed all six files. Only the data and checked-in output were editable. Successful smoke checks established the target line, and a separate exact-tree comparison before and after regeneration established durability.

## Reproduce

Use the harness at f071a910, installed Pi tools and a trusted TypeScript 5.9.3 bin/tsc in TS_FIVE. If the [read cue](https://github.com/PathGuided/modulator/pull/702) is in another checkout, set CUE to its research/interventions/generator-read/cue.mjs file. The loader checks its digest. Run these commands from the repository root.

```sh
D=research/interventions/generator-entry
(cd "$D" && shasum -a 256 -c freeze.sha256)
node "$D/check.mjs"
node "$D/score.mjs"
```

The checks run six scripted repairs, verify the exact grader against corruptions and cover a handwritten header and unreachable writer. The paid runner takes OPENROUTER_API_KEY and a fresh external log path as its argument. Give the same path to score.mjs to reconstruct the scorecard. Keep that ledger private. An offline rehearsal corrected the first-request comparison to account for the status line after the cue. The paid schedule matched the resulting prefixes outside the intervention, with elapsed, token estimate and TAP durations normalized for the three scripted turns.
