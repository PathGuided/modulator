# Ground a linker diagnostic in the failure Node actually reported

**Observed gap.** [The earlier linker study](../cardelli-esm-linker-diagnostic/)
passed a known entry file into a simulator. In Pi the caller must first
be recovered from shell output. At `bc32b0e7`, `extractEntryCandidates` in
`src/adapters/pi/esm-linker-facts.mjs` recognizes "imported from" and
stack frames, not the standalone file URL atop a Node syntax error.
The same module clears explicit CommonJS property exports when it sees
a nonliteral assignment to `module.exports`. In real repairs
[Fastify b73b8121](https://github.com/fastify/fastify/commit/b73b812146eba3a8994e94e1e5b6164694ae5e05)
and [ba03e103](https://github.com/fastify/fastify/commit/ba03e1037ccb78db13cdb14494a3f5aad04c834f)
added properties **after** that assignment to support named imports.
Inferring a broken consumer from this pattern risks undoing valid work.

**Transfer.** [Node describes the CommonJS named export analysis as
heuristic](https://nodejs.org/api/esm.html#commonjs-namespaces).
Treat a loader rejection as a direct observation. Use a corroborating
source location and a bounded list of provider declarations to localize
it. Separate observed failures from inferences about adjacent imports.
A declaration is evidence about source structure, never proof of a
runtime value.

**Proposed boundary.** At the existing active build shell failure hook
in `src/adapters/pi/pi-hooks.mjs`, consider the same stderr and workspace
before delivering a note. Verify the header against the import still on
disk. Show the relevant local provider and declaration locations, with
no consumer rewrite. Separately evaluate declining speculative CommonJS
warnings when the source also explicitly assigns the requested properties.
Keep raw output, user authority, execution order and tools unchanged.
Only trusted stand-ins execute. No runtime files change.

**Prediction and reversal.** More missing named or default exports should
receive grounded notes. Fewer passing siblings should be mislabeled when
an unrelated module fails. Restricting notes to the first observed failure
may lose real secondary defects. A shadowed assignment, an unsupported
import form or a stale source line can reverse the advantage. Score the
whole set of failing edges using independent Node runs and count silence
and incorrect assertions separately. This does not test model behavior.

## Loader replay · advance only to builder evaluation

[Plan](trials/loader/plan.json) · [Scores](trials/loader/result.json)

**The model-visible difference is four cases.** Node already prints
the first failing import, and often suggests a CommonJS workaround.
The standalone Pi note improved on 12 cases without losses, but eight
of those improvements were redundant for localization once we included
the shell output. The smaller combination of header recovery and filtering
matched the full proposal on visible coverage and added fewer bytes.

| Resolver | Exact note /20 | Exact with stderr /20 | Missed edges in notes | Incorrect edges in notes | Total note bytes |
| --- | ---: | ---: | ---: | ---: | ---: |
| Shipped | 6 | 14 | 13 | 3 | 2,054 |
| Header recovery | 11 | 13 | 4 | 5 | 3,902 |
| Filter speculative CommonJS claims | 9 | 17 | 13 | 0 | 1,513 |
| Header and filter | 16 | 18 | 4 | 0 | 2,923 |
| Both plus direct declaration evidence | 18 | 18 | 2 | 0 | 3,247 |

Raw stderr alone identified the complete set in 13 cases. Two projects
loaded cleanly. The other 18 had 25 independently confirmed broken edges.
A pass requires naming the right importer and specifier for every broken
edge, with no passing sibling labeled broken. Clean projects require
silence. The grader measures locations only. It gives no credit for
declaration text or advice quality and cannot tell if a builder would
choose the right repair.

**Recovery alone made some advice worse.** In link-03 a healthy
CommonJS provider attaches a named property after assigning
`module.exports`. A sibling with a missing extension causes Node to
reject the graph. The shipped note correctly names the sibling but
also recommends default import and destructuring for the working edge.
In link-06 recovering the importer for a missing ESM export activates
a similar spurious CommonJS warning.

Both remaining misses in the full intervention (link-10 and link-11)
involve a second missing default import through a star re-export.
The resolver does not check default imports during graph traversal.

**Post hoc harm outside the 20.** An old `module.exports.speed = 4`
inside a block comment made the filter silently drop a genuinely broken
second import that stock caught. This counterexample is preserved in
`check.mjs`. Do not ship the lexical filter as written. Resolve uncertain
assignment forms before a builder experiment.

### Method and reproduction

Each trusted project has two imports. Run the combined entry once, then
run separate probe files in the same directory, each with one unchanged
import. For a failing re-export the broken edge belongs to the re-exporter.
No installed packages or external repository code are involved.
A process-local Node hook substitutes just the fact resolver imported by
Pi. All arms use the same real stderr, active build controller, empty
rule packs and turn-end steering. The stock calibration message is also
checked directly against the unmodified resolver. The header treatment
supplies a verified local importer to the resolver without changing the
agent's raw output. The filter withdraws speculative claims only when all
requested names appear assigned. The full treatment also directly reports
a verified local error with up to four declaration heads from the provider.

From this directory on Node 24.9.0, use `node check.mjs` for disjoint
calibration, grader mutations, deduplication, opt-out, role and mode gates,
stale lines, bundler mode and the adverse comment case. Use
`node analyze.mjs` to reproduce the scores, optionally with `--trace`.
No model calls or timeouts. Provider spend was $0. The cases share
patterns by design. The replay covers single-line relative imports in
small graphs with bare Node output. It does not estimate frequency or
transfer to test-runner formatting, arbitrary source code or other
Node releases.

[The subsequent runtime change](https://github.com/PathGuided/modulator/pull/591)
altered both header recovery and CommonJS inspection. Replaying this
historical comparison requires the original resolver. With full Git
history, `resolvers.mjs` loads the two fixed blobs used in
[the follow-up builder study](../linker-builder/). The original scores
are unchanged. Use `node ../linker-builder/compare.mjs` to see the updated
resolver scored separately without making model calls.
