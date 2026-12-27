# Can past changes locate the first test to inspect?

**Observed gap.** In the twelve newest first-parent nonmerge fixes touching
`src` at Modulator `20ef6008`, developers modified 18 existing test files.
An exact source basename would identify a modified test in just two fixes,
one of five involving multiple sources. For example, `5550ead9` edits two
`spawn-review` modules but updates three differently named tests. This is
a discovery problem. It tells us nothing about how often builders skip a
test or whether the prior version would have failed.

**Transfer.** [Zimmermann et al.](https://doi.org/10.1109/TSE.2005.72)
used association rules to predict related edits. Here the transactions
are past commits, the query is an edited file set and the suggestions are
existing test paths. Discount broad changes and ubiquitous suites. This
could uncover connections that static imports miss, such as checks that
launch a separate process.

**When and what.** In a future active Pi session, use the observed relative
edit paths at `onTurnEnd` in `src/adapters/pi/pi-hooks.mjs` before a first
independent verification turn. Offer a test path for inspection once, where
the checkout has usable history. Treat paths as untrusted data. Preserve
the commands from `src/adapters/check-commands.mjs`, all required checks,
tool authority and timing of existing results. No generated shell command.
This offline study only tests ranking. It leaves runtime behavior intact.

[Package reachability](../bazel-rdeps-workspace-check-cone/) cannot rank
tests within one package. [Reordering](../verification-order/) already
queued commands cannot get a result back earlier in the same batch.
[Random audit](../guarded-audit/) motivates testing whether reserving a
second slot outside the prediction could hedge mistakes.

**Prediction and harm.** A supported historical association should find
more developer-modified suites than path tokens or imports alone. Renames,
new code, incidental cleanup and frequently edited cross-cutting suites
can all reverse the effect. Report misses, displaced hits, unsupported
changes, both chronological halves, and how many individual files remain
uncovered. A matching path just nominates a place to look. Even the right
suite may need a new test to expose the bug.
