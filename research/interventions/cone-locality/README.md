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

## Transfer gate for live follow-up

The offline result justifies asking whether recovered calls improve the finished change. Reproduce the same 400-file failure with a generated policy and an untouched caller hidden behind earlier directories. Generate a real Git diff and use the shipped second-look prompt, parser, abstention logic and feedback format. The recovery arm changes the source pool. A nonempty cone also activates the shipped instruction to audit callers. Results measure this combined prompt. The changed-file-only control can see the producer and still lacks its caller. Both billed arms receive the same initial edits. We omit unconditional nearby order because of the observed regression.

A separate builder gets the review only when the reviewer flags an issue. It can inspect all the participating modules and use Pi edits. Limit the requested scope to decimal settings in the policy and require byte preservation elsewhere. Validate the settings against actual client semantics and check all unchanged bytes, including the client. Check a known correct repair and at least three distinct mutants in every project. Incorrect recovery, needless review on a clean patch and more costly follow-up are possible harms. Record outcomes separately for each reviewer paired with the other family as builder. This measures the final review and correction phase of a build, starting from a scripted candidate.

### [Live calibration](trials/pilot/result.json)

Only DeepSeek reviewing Mistral qualified for a separate panel under the [pilot plan](trials/pilot/plan.json). The draft scheduled delivery after 15 seconds instead of 15 minutes. DeepSeek abstained with stock, then flagged the draft with recovered context. Mistral repaired it. In the other direction Mistral flagged dispatch with both scans, and DeepSeek repaired both. Neither reopened retention. These were two shared tasks, with no invalid answers or cutoffs. We verified byte-identical stock and pin prompts and omitted separate billing for pin.

| Reviewer → builder | Scan | P/F/I/C | Turns | USD | USD/pass | ms |
| --- | --- | --- | ---: | ---: | ---: | ---: |
| DeepSeek → Mistral | Stock | 1/1/0/0 | 2 | .000167 | .000167 | 5,870 |
| DeepSeek → Mistral | Fallback | 2/0/0/0 | 6 | .000392 | .000196 | 7,999 |
| Mistral → DeepSeek | Stock | 2/0/0/0 | 5 | .000297 | .000149 | 6,657 |
| Mistral → DeepSeek | Fallback | 2/0/0/0 | 5 | .000285 | .000143 | 6,098 |

The 18 responses cost $0.00114122238. The next panel pairs identical proposed patches with two different callers. One caller needs a repair and one would be harmed by that repair. This checks whether review responds to the call site while keeping the task, diff, pool and builder tools fixed. These are four new task families with two variants each.

### [Matched caller panel](trials/panel/result.json)

**Advance DeepSeek review with Mistral follow-up to independent replication.** All four pairs had an identical stock review prompt within the pair. With the fallback, only the caller context varied between the two members. The [plan](trials/panel/plan.json) required at least three net gains in three families, no lost passes, no extra clean reopens, at least three correct pairs, no invalid runs or cutoffs and at most double the cost per pass.

| Scan | P/F/I/C | Broken reopened | Clean reopened | Turns | Input / output tokens | USD | USD/pass | Experiment ms |
| --- | --- | ---: | ---: | ---: | --- | ---: | ---: | ---: |
| Stock | 5/3/0/0 | 1/4 | 1/4 | 14 | 10,999 / 15,167 | .003713 | .000743 | 132,627 |
| Fallback | 8/0/0/0 | 4/4 | 0/4 | 23 | 22,286 / 6,146 | .002184 | .000273 | 56,955 |

Stock reopened both reserve variants and neither version of the other tasks. The fallback reopened just the broken variant in every family. Mistral fixed the extra send, the unit mismatch in the archive limit and the missing visible row in pagination. Both arms fixed the reserve percentage. Both preserved every clean change. Model, provider and usage checks passed for all 37 billed responses, costing $0.005896934364.

Cost per pass fell 63%. One stock review on the clean send limit produced 5,182 output tokens and took 43 seconds. Omitting that workspace from both arms as a sensitivity check leaves a 53% reduction per pass. The registered result includes all workspaces. One generation per condition and different cache histories leave considerable uncertainty about savings.

These are eight generated workspaces in four related pairs. To isolate the trigger, the catalog sorts first. Two task directories would otherwise have appeared before the catalog in an early draft. Neither the conditional reliability improvement nor the savings estimate can be extrapolated to a normal stream of builds.

### Additional checks

- **Snapshot parity.** The trial runner staged only the original policy in a temporary Git index and took a path-specific diff against that index. It called the existing prompt builder directly. In a separate reproduction, `parity.mjs` created a tracked 408-file HEAD for each project and used the harness's `changeSnapshot`. All ten diffs and all twenty assembled prompts agreed exactly with the corresponding fixture method. No model responses are needed for this check.
- **Attribution.** A delivery means that at least one pick parsed. It can reopen the builder even for the wrong reason. A builder can inspect the worker after any delivery. We can measure selective reopening and repair separately. We cannot identify which part of a nonempty prompt or which reason caused the outcome. Experiment elapsed time includes creating a disposable tree, constructing all comparison views and validating the stock view in every job. It cannot estimate a change in production scan latency.
- **Natural opportunities.** After registration, `history.mjs` replayed the most recent 40 first-parent changes touching `src` through the pinned Modulator commit. In 27, the diff named multiple eligible source paths, outside this trial. Of the other 13, the scan included the changed file in 12. The fallback recovered context only for [afa1ceb5](https://github.com/PathGuided/modulator/commit/afa1ceb5). This uses historical trees and the current scanner. No evidence says a live second look ran on that commit or needed the recovered context.

### Reproduce the builder checks

```sh
node "$study/check-live.mjs"
node "$study/parity.mjs"
node "$study/score-live.mjs" pilot
node "$study/score-live.mjs" panel
node "$study/history.mjs"
```

The checks require Git and Pi 1.10.0. The optional history count also uses the compiler dependency above and needs project history. For a billed rerun set `OPENROUTER_API_KEY` in the environment and pass a trial ID and unused private JSONL path outside the checkout to `node "$study/run.mjs"`. Supply the same two arguments to `score-live.mjs` for a fresh reconstruction. Score arrays follow plan order. Tool logs and raw replies stay out of the repository.

### Baseline after deployment

[The production scanner gained the single-file fallback](https://github.com/PathGuided/modulator/pull/592). The fixture and replay commands now load the original `src/harness/second-look.mjs` directly from the pinned Modulator Git revision above. Git must have that commit locally. The pinned module still uses the checkout's helper imports. Score-only audits need no historical blob. The plans and recorded outcomes are unchanged.

To check a checkout that includes the fallback against the registered rescue output, add `--compare-runtime` to the collector checks. The tracked parity check also compares the current production prompt and full change snapshot.

```sh
node "$study/check.mjs" --compare-runtime
node "$study/check-live.mjs" --compare-runtime
node "$study/parity.mjs" --compare-runtime
REPOS="$scratch" node "$study/analyze.mjs" --replay --compare-runtime
```
