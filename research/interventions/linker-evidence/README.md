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
