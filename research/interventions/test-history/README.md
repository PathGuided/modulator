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

## First check · hold

[Plan](trials/first-check/plan.json) · [Paired scores](trials/first-check/result.json)

The path baseline found the target on both initial calibration cases. We
expanded to all twelve explored fixes and got 6/12. The scored block is
the next 60 first-parent nonmerge fixes touching `src` after excluding the
newest fourteen. Two extra exclusions avoid possible exposure. We registered
the replay before scoring and froze the methods on historical data. Each
ranking sees the eventual source edit set, an optimistic approximation of
the paths known during an unfinished build. It sees no test changes from
that fix, subjects, or future history.

A hit means **at least one** developer-modified existing test among the
first one or two suggestions. All 60 fixes had some prior co-edit evidence,
44 touched multiple sources, and three had no modified test to find.
There were 103 modified and four newly added test paths across the fixes.
New files cannot be recommended. The miss column counts modified paths
still absent after two suggestions, including partial hits.

| Ranking | First /60 | Older /30 | Newer /30 | Multi-source first /44 | First two /60 | Files missed /103 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Exact stem with frequency fallback | 14 | 10 | 4 | 12 | 27 | 69 |
| Frequency alone | 12 | 10 | 2 | 10 | 23 | 73 |
| Exact stem then path tokens | 26 | 14 | 12 | 20 | 35 | 61 |
| Shortest import path | 29 | 14 | 15 | 22 | 41 | 52 |
| Latest co-edit | 23 | 9 | 14 | 16 | 34 | 61 |
| Weighted history | **33** | **20** | 13 | **24** | **48** | **44** |

History gained 17 first choices and lost 10 against path tokens. The
registered limit was three losses. It gained 17 and lost 13 against
imports, which won in the newer half. A uniform random second pick from
all remaining files after history yields 33.812 expected hits in 60,
well short of 48. This measures retrieval only. Random checks could still
catch defects outside files edited by the developer.

**Post hoc.** Preserving the first path pick and adding history's highest
different suggestion hit 46/60, gaining 12 and losing one against two
path picks. Preserving the first import pick hit 48/60, gaining nine and
losing two against two import picks. Test that second-suggestion policy
on other repositories before considering a builder study. None of these
methods justifies dropping checks.

### Two real failures, opposite recommendations

After scoring we chose a gain and a loss with self-contained regression
tests. In disposable directories we overlaid the developer's fixed-version
test on both the prior and fixed sources. Each failed on the intended
assertion before the fix and passed after it.

* In fix-10 (`706d3e9e`), another passing test incorrectly cleared a
  named regression. History selected `test/test-runs.test.mjs`. The path
  baseline selected `test/core-engine.test.mjs`.
* In fix-05 (`0a311623`), a dangling link prevented isolated review.
  The path baseline found `test/pi-adapter.test.mjs`. History picked
  `test/v2-e2e.test.mjs`.

Both checks were **new assertions**. These examples confirm relevant
suite locations only. They cannot establish whether a prior test would
catch the bug or how often a chosen command would fail.

### Reproduction

From this directory with Node 24 and full Git history, run
`node check.mjs` for calibration and grader mutations, `node analyze.mjs`
to verify the recorded result or `node analyze.mjs --trace` for individual
picks. The optional `node examples.mjs` runs only the two named regression
tests on both revisions. It needs Git, tar and POSIX symlink support.

Ranking uses a 128-commit window of nonmerge changes to source or test
files along the first-parent history. Only `test/` paths ending in
`.test.mjs` qualify. The graph uses a lexical approximation to relative
imports and can miss aliases and dynamic paths or include quoted examples.
The window overlaps across fixes. Results describe one repository and do
not estimate independent build outcomes, cost savings or wall time. No
provider calls, token limits or session timeouts. Model spend was $0.
