# Does a per-file limit survive streaming?

## What changed?

[sd switched to line-by-line processing](https://github.com/chmln/sd/pull/328).
The public [CLI help](https://github.com/chmln/sd/blob/44febdf86343c653255ae4f20f5e1882dad6be17/sd-cli/src/cli.rs#L32-L40)
still describes a maximum per file. The [default entry point](https://github.com/chmln/sd/blob/44febdf86343c653255ae4f20f5e1882dad6be17/sd-cli/src/main.rs#L23-L38)
passes the same count to a [loop](https://github.com/chmln/sd/blob/44febdf86343c653255ae4f20f5e1882dad6be17/sd/src/lib.rs#L136-L173)
that calls the [replacer](https://github.com/chmln/sd/blob/44febdf86343c653255ae4f20f5e1882dad6be17/sd/src/replacer/mod.rs#L72-L119)
on each line. Each call starts its count again. With a cap of one and
three matching lines, that code path predicts three replacements.
This is a source inspection. No Rust code ran.

All four [limit examples](https://github.com/chmln/sd/blob/44febdf86343c653255ae4f20f5e1882dad6be17/sd-cli/tests/cli.rs#L192-L246)
added the same switch to preserve whole-file processing. They cover file
and standard input, with and without preview. A changed argument can be
legitimate. The [release notes](https://github.com/chmln/sd/blob/44febdf86343c653255ae4f20f5e1882dad6be17/CHANGELOG.md#L11-L14)
explicitly change how matching spans lines. The limit is a separate promise.

## Why look at the unit?

Use [metamorphic testing](https://doi.org/10.1145/3143561) to ask which
observable should remain stable after splitting an input. For independent
matching records and a cap per file, processing two parts of the same file
should respect one total cap. This makes no claim about cross-line patterns.
It also avoids treating a renamed flag or a hidden alias as evidence of a bug.

## What would the reviewer see?

At the optional [second look](../../../src/harness/second-look.mjs), before
the tool-less review request, offer one concrete probe. For a limit of
one and then two, split three matching records after the first. Check the
total within the documented unit. The question would carry the actual flag
and unit. No runtime behavior changes in this study.

All active policies require a single surviving short flag and scope in
the old and new help. Compare repeated examples that add a leading switch,
a new loop calling a method on a part, and both together. Keep the task,
existing review prompt, diff and question identical whenever the note is
included. Skip if the note would displace evidence. The prototype takes
a localized package with identified help and example sources in both
revisions. Automatic discovery of those files in large workspaces remains
untested.

## What could go wrong?

A reviewer might catch a limit that silently restarts. A healthy loop can
carry a remaining allowance or clip the final result. A repeated switch
might simply document an intentional change. A helper or iterator can hide
a real reset. Measure unnecessary notes and missed probes before asking a
model. The [registered screen](trials/partitions/plan.json) measures when a
note is appropriate. It cannot measure a builder's success, natural
incidence or willingness to act.

The [caller audit](../callsite-subcontract-audit/README.md) asks a reviewer
to reason about callers. The [environment study](../env-config-referential-guard/README.md)
checks for broken key references. Here names and types can all survive.

## Result

**Retire the combined trigger.** It tied stock on the [registered outcome](trials/partitions/result.json).
Adding the repeated-example requirement to the loop check avoided one
unnecessary note and lost two useful ones.

| Policy | Correct of 14 | Useful | Extra | Missed | Added prompt bytes |
| --- | ---: | ---: | ---: | ---: | ---: |
| Stock | 7 | 0 | 0 | 7 | 0 |
| Examples | 7 | 4 | 4 | 3 | 1,044 |
| Loop | 8 | 5 | 4 | 2 | 1,176 |
| Both | 7 | 3 | 3 | 4 | 786 |

The combined rule caught `output`, `queue` and `outline`. It also asked about
`export`, which carries the remaining count, and `invoice`, which clips the
merged output. In `logs` the code subtracts examined records instead of matches.
It fails four other comparisons but passes the exact probe, so the question
counts as extra. Two iterator implementations evaded the loop grammar.
Two further misses moved only one example or none.

Across all 14 histories, 12 of the 34 mismatches were excesses on the
scored probe. The other 22 all occurred on split inputs, including 10
on sparse inputs with nonmatching records. No unsplit or unlimited
comparison failed. The scorecard's `additionalMismatches` gives these
counts by history. Sparse and unlimited counts overlap the split and
unsplit categories.

The [14 scripted histories](fixtures.mjs) share eight operations. Results
depend on which migrations were included. Each history has a real Git
change with four files. The runner snapshots the change and builds the
actual review prompt. The independent oracle calls the same first-party
operations directly on four input shapes, each split and concatenated
with limits 1, 2 and unlimited. It compares against sequential selection
in the specified scope. One migration explicitly changes the scope to a
page. This is a targeting test. Stock never adds a probe, and a reviewer
could still identify a defect unaided. No model, cutoffs or reported
model latency. All arms cost $0 and $0 per correct decision.

## Reproduce

Use Node 24 and Git from the repository root with a disposable system
temporary directory. The calibration and replay require no network.

```sh
study=research/interventions/unit-scope
node "$study/check.mjs"
node "$study/analyze.mjs" --replay
```

Two separate pilot operations scored 1/2 for stock. The reference passed
and four mutants failed, covering a reset, zero allowance, an off-by-one
limit and reversed order. For a separate discovery check, set `DEV_SD`
to a local development checkout containing the linked revision. Add
`--dev` to the calibration command for an offline reconstruction removing
the four added switches. Add `--dev --history` to also fetch three public
source files with the GitHub CLI and repeat against the original help and
example changes. Both versions matched. The historical projection uses
the added library file and the two before/after file pairs, with unrelated
changes omitted. Neither path builds or executes that project.
