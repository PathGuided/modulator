# Which workspace package needs a dependency after pnpm refuses a root add?

## Transfer gate

- **Failure.** In the [published workspace repair](../stack-repairs/pnpm.mjs), a production preview dynamically imports `pdf-lib` inside a callback passed to a sibling. The sibling already has the same development pin. Both retained repeats of `label-preview` failed in all four conditions on both Ember and HY Flash in the [paid scorecard](../stack-repairs/trials/pnpm-uninterrupted/result.json). These are 16 attempts on one project. The [audit](../../trials/stack-effects.md) documents several removals of the other job's existing pin. The grader counts such removals against both ownership and preservation, so a multiple-failure mark cannot identify an individual mistake.
- **Mechanism.** Borrow the [relational anti-join](https://www.postgresql.org/docs/current/functions-subquery.html#FUNCTIONS-SUBQUERY-EXISTS). Identify a package by both its name and the manifest that encloses a literal import. Match a declaration only in that same manifest. Use unpaired uses as leads, never as edit instructions. Compare both inputs independently and against a plain quoted-text scan. A declaration elsewhere is not evidence that an import resolves in an isolated install.
- **Host.** Alongside [the shipped diagnostic](../../../src/detectors/stack-diagnostic.mjs) on a failed `pnpm add` at the workspace root, [Pi's result hook](../../../src/adapters/pi/pi-hooks.mjs) can observe the command, status, captured diagnostic and checkout. The [stack rule](../../../packs/stack/pnpm/pack.json) asks the builder to identify the importer. The [existing workspace check list](../../../src/adapters/check-commands.mjs) describes checks and reverse dependencies. Neither supplies this package-specific join. Hold the default reminder and original shell output fixed. This study changes no runtime behavior.
- **Transfer and harm.** Run the actual offline command in fresh multi-package Git workspaces and verify delivery at the next builder request. Compare candidate paths with an independent list of manifests requiring edits for each release. Detect false leads as well as misses. A present dev pin may still require a production promotion. An alias, unrelated importer or another workspace pattern can change whether the cue is useful. A before-and-after inventory must show no project installation. Test the exact-set grader with correct, incomplete, extra and wrong-owner answers before freezing a panel.

## What reaches a builder

Each of 20 [fresh, hand-labelled workspaces](trials/workspaces/plan.json) has two applications, two libraries and root tooling. The [harness probe](host.mjs) scripts one Bash call, captures the next builder request and ends the session without an edit. The harness blocks the unchanged build as expected. The shell, Git checkout, stack reminder and pnpm process are real. The assistant replies are scripted. Only the shipped diagnostic reaches the builder. We apply the six [selectors](owners.mjs) offline to the same observation.

With the pnpm stack enabled, 18 of 19 real adds produced `ERR_PNPM_ADDING_TO_ROOT` and the reminder. Of those, 17 had a supported literal command. The missing alias in case 15 received a reminder but the selector abstained. A separate command printing the same diagnostic from a log in case 18 received no reminder.

One workspace pattern in case 19 produced `ERR_PNPM_NO_OFFLINE_META` instead. The installed pnpm 10.33.4 root guard requires more than one package pattern. Our two-pattern fixtures use `packages/*` and `apps/*`. We cannot infer the behavior of pnpm 9.15.0 pinned by the historical fixtures. Their one-pattern workspaces used a scripted refusal. Replaying those 12 **inputs** separately identifies 10 exact sets for both the joined and import selectors. They fail on different pairs. The join misses an upgrade and a scope change, while imports alone flag two satisfied users.

[Pi](../../../extensions/modulator.ts) can discover this stack from the workspace. The [harness](../../../src/harness/modulator.mjs) needs it enabled. On a calibration workspace the same refusal reached the next request with no reminder when we omitted the stack. We have no estimate of how often these conditions occur in normal builds.

## Path accuracy

The [registered scores](trials/workspaces/result.json) count a pass only for the exact set of manifests needing changes. The shipped reminder supplies no paths, so it gets credit on all seven empty sets. A builder can still find paths on its own.

| Evidence | Exact sets / 20 | Missed paths | Extra paths | Joined gains / losses |
| --- | ---: | ---: | ---: | ---: |
| Shipped reminder | 7 | 14 | 0 | 8 / 1 |
| Existing declarations | 5 | 12 | 14 | 12 / 3 |
| Literal imports | 8 | 3 | 10 | 8 / 2 |
| Quoted strings minus declarations | 12 | 4 | 4 | 3 / 1 |
| Literal imports minus declarations | 14 | 5 | 1 | — |
| Literal imports minus production declarations | 10 | 4 | 6 | 5 / 1 |

The join found both required paths in case 4 and left an already satisfied third user alone. It avoided plain text and comments in cases 5, 8 and 20, but lost to plain text on an indirect plugin load in 16. It missed a development pin that needed promotion in 12, an old version in 13 and the two trigger gaps in 15 and 19. Its one false lead came from an injected function named `require` in 17. The small fixture families share code. Their distribution of source forms and intended release decisions determines the size of these differences.

**Advance to a builder test only.** Compare shipped guidance, quoted evidence and joined evidence on fresh projects. Present file and line references with the observed declaration scopes. Require an independent check of the final manifests, including preservation of unrelated pins, and score each model separately. A candidate is a place to inspect. These observations cannot determine whether to install, remove or promote anything. The line matcher does no name binding, and the inventory covers only small tracked trees (128 paths, 64 KiB per scanned file, 512 KiB total). Production would also need bounds on Git enumeration before collecting its output, safe handling of arbitrary paths and a check of the working directory.

## Reproduce

Use Node 24, Git, the repository's normal harness dependencies and an existing pnpm 10.33.4 executable on PATH. Choose a temporary directory with space for disposable Git repositories. pnpm runs offline with scripts and version switching disabled and lockfile-only mode enabled. We check Git status including ignored paths after every command. No project dependency installation, model calls or provider charges occurred.

```sh
node research/interventions/pnpm-owners/check.mjs
node research/interventions/pnpm-owners/analyze.mjs
```

The check covers two disjoint calibration projects (shipped 1/2, joined 2/2), five incorrect path sets, a correct reference, five invalid observations and the separate historical replay. The analysis checks the frozen plan hash, verifies command outcomes and delivery, then recomputes every mark. The 20 scored sessions each used two scripted replies. All 120 selector outcomes were valid with zero cutoffs, zero paid turns and $0 per exact set. Provider latency and repair success remain unmeasured.
