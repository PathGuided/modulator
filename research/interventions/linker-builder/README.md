# Does a better linker note improve the first complete patch?

**Observed problem.** [A replay of real Node failures](https://github.com/PathGuided/modulator/pull/588)
found that the current Pi resolver sometimes misses the caller entirely
or recommends changing a working CommonJS import. The apparent benefit
shrank after counting raw stderr, from twelve extra complete notes to four
additional fully localized projects. The question is whether the narrower
improvement matters to a builder.

**Mechanism.** Reconcile [Node's heuristic detection of CommonJS
exports](https://nodejs.org/api/esm.html#commonjs-namespaces) with the
specific import Node rejected. In the active build shell error path of
`src/adapters/pi/pi-hooks.mjs`, the resolver in
`src/adapters/pi/esm-linker-facts.mjs` could recover the importer from
a file URL header verified against the quoted line on disk. Suppress
speculative warnings about named properties only in simple, explicit
CommonJS declarations. Abstain from filtering if there may be a comment
or another ambiguous source form. Keep the original shell output,
permissions, settings and tools fixed. This experiment changes no defaults.

**Builder transfer.** Apply the proposed rule only on failed Node runs.
The rule observes stderr, checkout-relative source and package data.
Several service modules can depend on the same adapter, so changing
a working import or fixing only the first reported location can leave
the program broken. Use fresh multi-file services, native tool calls
and real Node output. Charge for all discovery and submission turns.
No time limit and no execution of model-generated code.

**Prediction and harm.** A more accurate note should reduce unnecessary
edits or locate a secondary failure before submission. A confident
diagnosis could also distract from a further dependency. Compare
complete import-only patches by binding, including unaffected imports.
Exercise trusted references and rejected mutants before freezing the plan.
This is a constrained repair task, without post-submission feedback.
