# Which callers fit in the second look?

## Evidence and transfer gate

A change confined to `src/adapters/pi/observations.mjs` at 41917680 produced an empty interface cone in this repository. Callers of `captureGitObservation` include the Pi, DSH and OpenCode adapters. A reviewer with no tools cannot retrieve the missing context. The [existing study](../second-look-interface-cone/README.md) compared presence and absence of context in small repositories. It did not test the file budget.

- Borrow spatial locality from working-set management. In `collectConeFiles` in `src/harness/second-look.mjs`, prioritize directories sharing more leading components with the changed path. Both the harness and `src/adapters/pi/spawn-review.mjs` already have the diff. Visit only directories discovered through the existing traversal. Never open a path supplied by a diff. Keep the same file checks, maximum 400 source reads, symbol matching, 55-line ceiling and output format.
- Compare shipped breadth-first order, rescuing the changed file alone, prioritizing its neighborhood and using locality only when the stock pool omits the changed file. The last variant can incur additional directory listing work before opening source files. A nearby directory can crowd out a remote caller. A missing source can also be unsupported, deleted or intentionally excluded.
- Replay actual multi-file repository trees at the boundary between the builder's change and a separate tool-less reviewer. Use one producer per probe. A static oracle separately resolves relative named imports and looks for bound calls. Grade exact path and source line in the evidence shown to the reviewer. This tests whether a caller is visible. It cannot establish that an edit breaks the caller or that a model uses this evidence.
- Calibrate on two separate small constructed projects with enough unrelated files to exercise the cutoff. Verify correct and mutated path, line and binding cases before registration. Keep whole-repository data, code and source excerpts out of the scorecard. No provider cost or execution of sampled project code.

## [Tracked source replay](trials/trees/result.json)

**Advance the fallback to a behavior trial.** Each cell counts producers whose sampled caller appeared in full at the correct location. The fallback passed the [registered threshold](trials/trees/plan.json) in each of the two larger samples. Prettier had only two eligible producers.

| Snapshot | Eligible files | Stock | Pin changed file | Always nearby | Fallback | Fallback gains / losses |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| [Modulator](https://github.com/PathGuided/modulator/tree/75f4e6993913d646b95b7c9f59b4268ddbfafc63) | 1,552 | 25/60 | 25/60 | 34/60 | 30/60 | 5 / 0 |
| [Vitest](https://github.com/vitest-dev/vitest/tree/6dcac14e55bd7143081a03f0d3fedf1c67d515e3) | 650 | 18/60 | 26/60 | 45/60 | 41/60 | 23 / 0 |
| [Prettier](https://github.com/prettier/prettier/tree/021c034ef15a1e82e58c300de127ba00a1f60565) | 718 | 0/2 | 0/2 | 1/2 | 1/2 | 1 / 0 |

The original scan found the producer in 44, 30 and 0 probes respectively. When it misses the only changed file, no export names or imports enter the renderer. Retrying only then protects existing results by construction. The always-nearby scan gained ten Modulator sites and lost one. Pinning the missing producer in the last slot recovered eight Vitest targets and none elsewhere. Bringing nearby consumers into the same scan mattered.

The fallback added 1,168 directory visits to 4,380 on Modulator, 2,030 to 4,800 on Vitest and 87 to 116 on Prettier. These counts describe the proposed policy, excluding control arms. Per retry the maximum was 73, 68 and 54 respectively. Directory counts omit directories with no eligible tracked sources, including ignored and untracked files. Timing, extra metadata reads, and contention in live trees remain open. The 400-file limit concerns reading file contents. Local traversal stops after 800 directories even if the file budget remains.

Only named direct function exports with statically resolved relative imports and bound identifier calls qualify. We used TypeScript 5.9.2 for the independent grader. No compiler is needed by the selector. The sampled callers come from `src` in Modulator and Prettier and `packages` in Vitest. The scan includes eligible files elsewhere. Producer order and call selection use frozen hashes. The motivating producer is excluded. A minimal Git diff header exercises the production path detector without fabricating a defect. Evidence can be irrelevant to a specific edit. Multi-producer diffs, supported language coverage, repair quality and false alarms require separate checks.

## Reproduction

Use Node 24, Git and TypeScript 5.9.2. Set `TSC_JS` to the local TypeScript compiler module if it is outside normal module resolution. The score audit alone needs only the project trial dependencies.

```sh
study=research/interventions/cone-locality
node "$study/check.mjs"
node "$study/analyze.mjs"
REPOS="$scratch" node "$study/analyze.mjs" --replay
```

The replay needs Git repositories named `vitest` and `prettier` under the provided scratch directory containing the linked revisions. Bare copies work. The current repository supplies the pinned Modulator tree. The replay reads regular blobs through Git, builds temporary source-only trees, checks every stock rendering against the original function and deletes the trees. The loader hook instruments only the trusted local harness module and checks that each substitution is unique. The first replay output line contains the recalculated scorecard before interpretation.
