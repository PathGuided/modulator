# Preserve the first test suggestion and diversify the second

**Problem.** In [60 Modulator fixes](https://github.com/PathGuided/modulator/pull/577),
choosing a test by historical association displaced ten correct path-based
first picks. Even two import picks missed every developer-modified suite in
19 fixes. Keeping the import leader and then suggesting the highest distinct
history candidate recovered nine and displaced two relative to two imports.
That combination was chosen **after** scoring. This study tests it on other
projects with no reuse of those fixes.

**Mechanism.** [Mining version histories](https://doi.org/10.1109/TSE.2005.72)
can reveal co-edits invisible to import analysis. Here the question is
whether the two signals make different enough errors to justify a second
suggestion. Compare retaining the first import pick and adding a name match
instead, to check if history is needed.

**Transfer.** After source edits and before the first independent check,
a future Pi host could show two existing test paths at `onTurnEnd` in
`src/adapters/pi/pi-hooks.mjs`. Both suggestions are optional data for
inspection, never shell commands. The first import suggestion is itself
a proposed control. Pi does not currently rank these tests. Preserve
user choice, every required check and all execution permissions. Only the
source paths and parent checkout including prior history are available
when ranking. A missing history signal falls back to imports.

**Prediction and risks.** Suggesting a frequently co-edited file after
the closest importer might help when many tests use a shared entry point.
It could displace a second, equally useful direct test where names track
source files closely. Compare different repository layouts and score
single-source and multi-source fixes separately. A newly written test or
a fixture change can make a relevant suite invisible to the score. No
outcome here establishes that running the suite would catch a regression.

## Public fixes · retire

[Plan](trials/public-fixes/plan.json) · [Scores](trials/public-fixes/result.json)

The Modulator result did **not** transfer. History changed the second
suggestion on 43 of 72 fixes, gaining three hits but losing five. All
five losses came from the 36 multi-source fixes. Among fixes where
neither original pick matched, history recovered only one. It left two
previously covered fixes without a match.

| Pair | Second hits /72 | Either /72 | All /72 | Files missed /110 |
| --- | ---: | ---: | ---: | ---: |
| Two imports | 14 | 45 | 23 | 55 |
| Import then history | 12 | 44 | 24 | 57 |
| Import then path | 16 | 46 | 26 | 53 |
| Two paths | 17 | 46 | 26 | 53 |
| Two by history | 11 | 39 | 23 | 64 |

The registered score measures the **second file itself**. Both primary
arms have the same first choice, so this isolates the additional file's
contribution. Use the pair columns to compare alternatives with different
first choices. "All" requires a nonempty target set covered in full.
Seven fixes modified no qualifying existing test and count as misses.

| Slice | Fixes | Second hits, imports → retained | Either, imports → retained | Second gains / losses |
| --- | ---: | ---: | ---: | ---: |
| Fastify | 24 | 2 → 1 | 6 → 6 | 0 / 1 |
| Axios | 24 | 6 → 6 | 20 → 18 | 2 / 2 |
| ESLint | 24 | 6 → 5 | 19 → 20 | 1 / 2 |
| Single-source | 36 | 0 → 1 | 22 → 22 | 1 / 0 |
| Multi-source | 36 | 14 → 11 | 23 → 22 | 2 / 5 |

For example, in [Axios b0842e8d](https://github.com/axios/axios/commit/b0842e8d)
the first choice missed and history displaced the edited browser cookies
test with the cancellation test. In [ESLint c5bc78b3](https://github.com/eslint/eslint/commit/c5bc78b3)
it recovered the edited no-useless-assignment test after both import
suggestions missed. These examples illustrate the scored differences.
There is no evidence here that either prior test would fail.

### Selection and calibration

We chose projects with different test layouts and sufficient prior local
history. Each supplied 12 single-source and 12 multi-source fixes,
balanced deliberately. The newest eligible fix and positions 14 and 15
in each stratum were reserved for calibration. The scored fixes at
positions 2 through 13 per stratum are ordered oldest first within each
project. Single-source fixes can cover a shorter calendar interval.
The methods use prior history as it stood at each fix. Adjacent fixes
can share earlier changes, so the observations are dependent.

In the first six calibration cases two imports found at least one target
five times. Expanding to 18 gave 12 hits, then 13 after resolving relative
package-root imports through the package entry file. The second pick
alone hit 5/18 with that resolution. We froze that more specific outcome
and kept pair coverage before scoring the separate 72 fixes.

We count a first-parent nonmerge commit as a fix if it changes a scoped
JavaScript source and any line of its commit message starts with `fix`
(case-insensitive). The selector uses `git log -i --grep=^fix`. Three
of the 72 scored commits matched only on a `Fixes` line in the body
(`eslint-07`, `eslint-10` and `eslint-19`). All 18 calibration commits
matched on the subject.

Sources are `lib/` plus Fastify's `fastify.js` or Axios's `index.js`. Candidate paths
come from the parent tree. Fastify uses `test/` and Axios `tests/` with
a `.test.js`, `.test.mjs` or `.test.cjs` suffix. ESLint uses `tests/lib/**/*.js`.
Count only modifications to these existing paths, with rename detection
disabled. A source edit set is known in full to the replay, an optimistic
assumption in a live build. The graph scans relative literal imports and
requires, including extensionless JavaScript, index files and package
entry points present in scope. It can miss aliases and dynamic links or
match comments. Weighted associations use the previous 128 first-parent
nonmerge commits touching scoped paths.

### Reproduce with bare copies

Use Node 24 and Git. Supply a directory containing bare repositories named
`fastify`, `axios` and `eslint` with the pinned commits and their history.
Sources are [Fastify](https://github.com/fastify/fastify/tree/683453c4734ec0e15e11de66d1ce659a232a9776),
[Axios](https://github.com/axios/axios/tree/336118113ba94460b58e93842315e8701163ab9f)
and [ESLint](https://github.com/eslint/eslint/tree/1f911d79da7333141dcb4cc2ab6cd57da2aa9a11).
The replay reads Git objects only. It fetches nothing, installs no
dependencies and runs no target code.

From this directory, with `REPOS` set to that directory, run
`node check.mjs "$REPOS"` and `node analyze.mjs "$REPOS"`. Append
`--trace` to the latter for the selected revisions and individual picks.
No model calls, session caps or timeouts. Provider spend was $0.
