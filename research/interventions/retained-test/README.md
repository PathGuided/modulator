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
