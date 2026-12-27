# Can Bash retrieve a flagged section without getting a second pointer?

## Transfer gate

A builder checks an API against a client manifest. The result is too large
for a tool message. The [headless harness](../../../src/harness/session.mjs)
offers Bash alone by default, yet the stored report can suggest
`read(path, offset, limit)`. A full shell read can be stored again.
[The adapter](../../../src/adapters/pi/adapter.mjs) exempts Pi's native
`read` on current-session artifacts from that second transform.

- **Evidence.** [The index study](../store-reference-landmark-toc/README.md)
  offered a line reader. [Capture status](../capture-status/README.md)
  tested whether the stored content was complete. Here each initial
  capture is complete, and the issue is the next tool result. A 301-line,
  23,367-character probe of the shipped transform displayed the read hint.
- **Mechanism.** Apply flow control to the requested range. The default
  [pack](../../../packs/universal/pack.json) considers Bash output for
  compaction from 8,193 bytes or 121 observed lines and for storage from
  16 KiB or 300 observed lines. A final newline adds an observed line.
  The compactor itself counts text rows without the trailing empty row.
  At the [stored report preview](../../../src/transforms/store-and-reference.mjs),
  a Bash-only host could use the first displayed flag and stored line
  sizes to suggest a range below both thresholds. Replace just the
  caption within the existing byte budget. The host knows file tool
  availability in [startModulator](../../../src/harness/modulator.mjs).
  Do not change other adapters or run suggested commands automatically.
- **Controls.** Compare a full shell read, the indexed section, a fixed
  radius around the first flag, a size-aware range and the same indexed
  section with native Pi file tools enabled. Follow a nested pointer once
  in the full-read arm. Use real tool results from isolated scripted
  sessions. The proposed caption is evaluated on the delivered pointer.
- **Failure modes.** A long section can hide evidence in another preview.
  A fixed range can split related values. A single enormous line can
  overwhelm even a one-line request. A decoy flag can redirect any
  reader. A gain would warrant testing whether builders use the hint.
- **Oracle.** Require the exact flagged mismatch and both values after
  one read. Reject incomplete, mixed and wrong findings. Verify the
  original pointer lacks a complete answer. Exclude two separate
  calibration reports from scoring.

The scripted trial uses no provider, model-generated commands or runtime changes.

## Results

**Advance to a builder decision trial.** In all twelve full-file Bash
sessions, `cat` returned a second pointer. Following that pointer with
`cat` returned a third. The stored content matched the original at every
step. A builder can use the absolute file path with a shell command that
prints just the lines it needs. Each zero in `metrics.full.nested`
means the third pointer lacked a complete finding. All twelve third
pointers were delivered.

| First retrieval | Complete findings | New pointers | Delivered bytes |
| --- | ---: | ---: | ---: |
| Bash, full file | 0/12 | 12 | 19,641 |
| Bash, whole indexed section | 3/12 | 7 | 45,928 |
| Bash, 15 lines on either side of the flag | 4/12 | 4 | 42,449 |
| Bash, 30 lines from the flag | 5/12 | 3 | 45,313 |
| Bash, range sized to fit | 8/12 | 1 | 69,558 |
| Native Pi read, whole indexed section | 11/12 | 0 | 218,694 |

The [registered comparison](trials/flag-window/plan.json) against the
whole indexed section gained five findings and lost none. The size-aware
caption took exactly the same 63 UTF-8 bytes as the shipped one. Every
other preview byte stayed unchanged. The requested output itself cost
more space. Bytes above sum the first text block in the twelve follow-up
results for each policy, excluding the separate success status, the
initial pointers and nested reads.

The [saved results](trials/flag-window/result.json) show four misses.

- A resolved incident appeared before the current discrepancy. All
  readers followed that first flag or missed the evidence entirely.
- A 17,000-character row between the two values blocked expansion. A
  7,300-character row also left too little space to reach the second
  value in a longer comparison.
- A 17,000-character flag line alone caused another pointer. In this
  case the fixed symmetric range worked because the preview of its new
  pointer included both nearby values. Another pointer need not mean
  the requested information is gone.

Native Pi read uses the same advertised section as the whole-section
shell request. The active adapter allows a current-session stored path
and skips repeat transformation for this tool. This comparison requires
`--pi-tools`. It gives an upper reference here and has a larger output
budget. It cannot establish that enabling file tools improves repairs.

## Method and limits

Each run uses a disposable Git project with a generated manifest report
and a script that prints it and exits with status 1. The active harness
stores the result and supplies an actual pointer, including a path with a
space and apostrophe. The worker verifies file contents, then applies the
shadow caption to the initial preview in memory. Only two integers from
the suggestion feed the fixed `sed` template. The file path is separately
checked against this session's scratch directory and shell-quoted.
The scripts never execute a command from report text.

The generated data vary section width and height, discrepancy spacing,
UTF-8 width, very large rows and a misleading marker. All cases use the
same format. The scripts always follow their policy. No model saw the
suggestion, and all 72 scored sessions cost $0 in model charges. A
follow-up should compare the shipped hint, a neutral caption and concrete
fixed and adaptive ranges using the same report. Measure how often
builders request the right lines and their total tokens through a
verified diagnosis. Include cases where the fastest path is searching
for a literal or inspecting source.

## Reproduce offline

Use Node 24, Git, Bash, `sed` and Pi file tools (tested with Pi 1.10.0).
From the repository root, set `TMPDIR` to a writable temporary directory
outside the checkout with a short path. The replay creates a disposable
home and loads only Pi's file tools. It checks a reference, three faulty
readings, two separate calibrations and the twelve paired reports.

```sh
node research/interventions/shell-report-window/check.mjs
node research/interventions/shell-report-window/analyze.mjs
```

## First model decisions

[Three-route calibration](choice.md) found no exact uptake in six opportunities and no gains. Hold the caption and stop before a scored expansion.
