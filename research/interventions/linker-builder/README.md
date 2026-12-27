# Does a better linker note improve the first complete patch?

**Observed problem.** [A replay of real Node failures](https://github.com/PathGuided/modulator/pull/588)
found that the original Pi resolver sometimes missed the caller entirely
or recommended changing a working CommonJS import. The apparent benefit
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

## Results

**Advance both routes to replication on the restricted repair task.**
The same two services account for every gain. Four other services passed
in both arms on both routes. The grader never executed model text.

| Model | Arm | Pass | Cost | Cost/pass | Total time |
| --- | --- | ---: | ---: | ---: | ---: |
| DeepSeek | Stock | 4/6 | $0.002380486 | $0.000595121 | 63.197 s |
| DeepSeek | Guarded | 6/6 | $0.002412014 | $0.000402002 | 68.541 s |
| Mistral | Stock | 4/6 | $0.000789078 | $0.000197270 | 14.026 s |
| Mistral | Guarded | 6/6 | $0.000720378 | $0.000120063 | 14.124 s |

Each model used 12 turns and 49 reads per arm. Neither had a lost stock
pass, invalid submission protocol or token cutoff. Both models met the
registered cost and time limits. The six-service panel cost $0.006301955892,
bringing provider spend including calibration to $0.009429978900.

Every rejected stock patch attempted to change a working CommonJS import
and included a default import. All occurred on dev-js-3 and dev-js-4,
where the only change in the treatment was removal of the incorrect
CommonJS warning. The other services provide no evidence for an additional
pass from file header recovery. The task explicitly required named imports,
so these results support compliance with that constraint. We cannot infer
whether the rejected programs would also fail with a more permissive style.

## Calibration · both eligible for a separate panel

[Plan](trials/calibration/plan.json) · [Results](trials/calibration/result.json)

Both models passed the analytics repair in both arms. On billing both
stock submissions failed the import edit contract and both guarded
submissions passed. The rejection category did not identify the attempted
change. It cannot establish that the incorrect CommonJS warning caused
either failure. All eight sessions used two turns and nine reads each.
We counted calls, without retaining paths or model output.

| Model | Arm | Pass | Cost | Cost/pass | Time across two builds |
| --- | --- | ---: | ---: | ---: | ---: |
| DeepSeek | Stock | 1/2 | $0.001071648 | $0.001071648 | 28.541 s |
| DeepSeek | Guarded | 2/2 | $0.001450783 | $0.000725392 | 41.507 s |
| Mistral | Stock | 1/2 | $0.000330450 | $0.000330450 | 5.979 s |
| Mistral | Guarded | 2/2 | $0.000275142 | $0.000137571 | 6.800 s |

Calibration cost $0.003128023008. Each model met the preregistered
1/2 stock, at least 1/2 guarded gate with no invalids or cutoffs.
Keep these cases out of the following results.

## Design of the six-service comparison

[Plan](trials/services/plan.json) · [Results](trials/services/result.json)

Each case starts from a working project with Node assertions. Alter
three or four import lines in two or three source files, run
`node test.mjs`, and retain that single real failure. Supply all available
filenames, normalize the temporary path to `/work`, and use the same
stderr for both arms. Supply the formatted note as a separate user
message when present. The runner calls the resolver directly and
simulates the handoff after the initial attempt. It does not run a
full Pi session.

| Tasks | Services | What differs |
| --- | --- | --- |
| dev-js-3, dev-js-4 | Courier estimates, inventory availability | Remove a false alarm about a working CommonJS import after a different module fails to resolve |
| dev-js-5, dev-js-6 | Customer receipts, on-call routing | Recover the missing caller and show its failing imports |
| dev-js-7, dev-js-8 | Maintenance reminders, booking capacity | Recover the caller while withholding a false alarm about its CommonJS sibling |

The model can read project files in batches, then submits all production
edits at once. Each edit replaces one original line containing one named
import. The checker matches the module specifier, exported symbol and
local alias across the **complete** service, preserving unaffected imports.
Bindings determine the submitted patch under this restricted grammar.
Only trusted original and reference sources execute. A default import
and destructuring can work in Node and still violate the task contract.
No claim about broader patch equivalence follows.

We added two telemetry flags for these six services. One records any
submitted edit targeting a line containing `.cjs`. The other records
whether any submitted text starts with a plain default import. These
flags apply to the entire submission, not necessarily to the same edit.
Neither flag influences grading. Timings include every provider call,
read and tool handoff through submission, excluding project setup and
grading. Each session runs separately.

### Transfer limitation discovered after registration

The guarded filter recognizes a deliberately small source grammar to
avoid [a commented-out assignment hiding a real failure](https://github.com/PathGuided/modulator/pull/588).
As a post hoc scope check, we inspected the JavaScript files under `lib/`
and the package entry file in two public projects as plain text.

| Repository | Files | Standalone module assignment followed by property assignments | Eligible for suppression |
| --- | ---: | ---: | ---: |
| [Fastify](https://github.com/fastify/fastify/tree/683453c4734ec0e15e11de66d1ce659a232a9776) | 33 | 7 | 0 |
| [Undici](https://github.com/nodejs/undici/tree/1c13124331979e1f251e0cf05026863b556a8784) | 116 | 2 | 0 |

The pattern count is lexical. It says nothing about observed runtime
errors. Even Fastify's motivating provider falls outside the experiment's
grammar. Before considering real deployment, validate a broader parser
against actual Node linking behavior and counterexamples, then replicate.
The header change has a different trigger and needs its own assessment.

### Comparison with the later shipped resolver

The paid comparison used the resolver at [9b30de6f](https://github.com/PathGuided/modulator/commit/9b30de6f611eb0321dcc8669f5aafe29)
and the research filter in this folder. [The later update](https://github.com/PathGuided/modulator/pull/591)
landed after that baseline was frozen. We compared the updated resolver
at `7812169b` **offline only**.

* It emitted exactly the guarded reminder bytes on all six panel
  services and both calibration cases. These are the same projects,
  without any additional builder calls.
* On the [20 earlier Node graphs](../linker-evidence/), the updated
  resolver localized all failing imports in 16 standalone notes and
  18 cases counting raw stderr, with four missed and zero extra edges
  in the notes. The earlier shipped resolver scored 6 and 14.
* Unlike our narrow research filter, its parser recognized all the
  explicit property names in all nine matching Fastify and Undici files.
  The old parser missed one or more names in every file. These are
  static observations only, with no external code execution.

### Reproduction

From this directory with Node 24.9.0 and a full Git history, run
`node check.mjs`, `node analyze.mjs calibration`, `node analyze.mjs services`
and `node compare.mjs`. The two measured resolver versions come from
fixed Git blobs in [resolvers.mjs](../linker-evidence/resolvers.mjs).
No branch lookup or provider key is needed. The optional
`node reach.mjs "$REPOS"` reads the public snapshots above from bare
copies named `fastify` and `undici` under the supplied directory.

The separate paid runner takes a plan ID and a new external ledger
filename. It pins each provider, checks spend before every request and
records metadata without reply text. Given that private ledger as a
second argument, the analyzer validates the requests and reproduces
the aggregate fields. Published scores and per-task counts can be
verified without private records.
