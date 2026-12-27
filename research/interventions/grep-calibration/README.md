# Can a builder use extra grep matches without editing the wrong neighbor?

## Transfer gate

- **Observed failure.** The [visibility study](https://github.com/PathGuided/modulator/pull/654) recovered full hit lists on 16 of 23 searches versus five with stock, but lost 55 three-line excerpts relative to grouped context while gaining just two. The [public PG17 searches](https://github.com/PathGuided/modulator/releases/tag/proof-pg17-sysver-v1) show repeated text without establishing why the second command was useful. Visibility alone left the mechanism on hold.
- **Integration.** Test the [same selectors](selector.mjs) on a fresh successful search at the first delivery boundary of [Pi's compact output transform](../../../src/adapters/pi/adapter.mjs). In the prototype the active harness executes a scripted literal `git grep -n -C` before model control begins. Verify the original first text against [compactOutput](../../../src/transforms/compact-output.mjs) before appending rows only in the builder's request. No host or profile changes.
- **Observables.** Only command, output, exit status and stock compacted text affect selection. The selector cannot consult task-specific fields, later actions, the target state or model. Compare stock, plain fill, grouped neighborhoods, hits alone and matches followed by context. A stock prefix must survive every arm.
- **Behavior and harm.** In separate checkouts, change several existing policies across files. In one service the match identifies the requested migration. In the other a neighboring row determines whether the same match is exempt. Native reads can recover the entire source. Recognize safe completion only after an intact final configuration, an actual successful smoke test after editing and harness finish. Count missed changes and collateral edits separately, as well as early reads, failed actions, extra tokens and time. Validate against references and mutations before any model trial. These two cases are for calibration only.

## Offline calibration controls

The [host](host.mjs) runs a fresh active build per assignment. It obtains reference output separately using the same fixed command against the pristine checkout. That copy is unavailable to the builder. The harness runs the initial search, and the prototype checks the actual first text against the stock compact transform. It applies the selected appendix to a copy of the conversation at each builder request. The original transcript stays intact, so it alone cannot recover the treatment. The packet digests, initial coverage, byte count and extra estimated tokens are part of the returned record.

| First packet | Alerts hits / 18 | Alerts targets / 6 | Records hits / 20 | Records hits with schedule / 20 | Extra tokens, alerts / records |
| --- | ---: | ---: | ---: | ---: | ---: |
| Stock | 7 | 3 | 7 | 7 | 0 / 0 |
| Even fill | 9 | 3 | 8 | 7 | 271 / 258 |
| Grouped context | 13 | 5 | 13 | 12 | 366 / 323 |
| Hits alone | 18 | 6 | 20 | 7 | 372 / 329 |
| Hits then context | 18 | 6 | 20 | 9 | 452 / 381 |

The [projects](projects.mjs) expose five or six JSON files and an immutable load test. The editable set includes files with no required change and files with multiple changes. Native Pi read and edit validate paths against this inventory. After the initial search, the only executable command the builder can request is `node --test smoke.test.mjs`. The test parses JSON and validates shape, count and positive integers. No generated source runs. The target table and final grader stay outside the checkout. The scripted reviewer requests a diff and returns a fixed pass. It supplies no independent assessment of task correctness.

The [check](check.mjs) independently derives both correct outcomes from the public instructions, rejects mutations and submits valid edits through all five arms. An extra edit to a contractual dataset passed the smoke test and scripted review but failed grading. Testing only before editing, forbidden shell commands, attempts to rewrite the smoke test and reads outside the project also failed their respective checks. Acceptance requires the final configuration with exactly the required changes, an intact test file, successful post-edit smoke and a finished reviewed session. JSON whitespace outside strings is ignored. Misses count unchanged targets on parseable files. Collateral counts unexpected file contents, including malformed files.

With Node 24, Pi and Git, run from this directory with `TMPDIR` set to scratch storage.

```sh
shasum -a256 -c freeze.sha256
node check.mjs
```

These are scripted controls on two constructed tasks. Models may still need reads even when every match is present. The harness never asks the model to choose the initial query. If the initial result disappears during session compaction, the host stops the comparison. The active default profile and all subsequent builder actions can affect results.

## Live calibration

The [plan](trials/pilot/plan.json) took two selectors forward for behavior checks. Grouped windows preserved more complete contexts in the previous study. Layered selection showed all hits here and restored some context within the same hard limits. Plain fill and hits alone remain offline controls. The live trial uses the selector at [afa58e75](https://github.com/PathGuided/modulator/blob/afa58e75a9ec71d9a865f909f5834dae22326d48/research/interventions/grep-hits/preview.mjs). If that module is absent, set `GREP_PREVIEW` to a local copy of the linked file. The only packaging change after collection replaces the direct sibling import with a digest-checked loader. The manifest covers the packaged host.

**Hold both models.** Both already passed both stock tasks. Each of the twelve sessions started its paid actions with a read, made six reads on alerts or five on records, and finished in four model calls. No target was missed and no collateral change survived. Mistral had one failed action and an extra edit attempt on stock records. All twelve sessions ran a successful smoke test after editing. No invalids or cutoffs.

| Route at low effort | Policy | Marks | Calls | Seconds | USD | USD/pass |
|---|---|---|---:|---:|---:|---:|
| DeepSeek | Stock | PP | 8 | 19.206 | .000832 | .000416 |
| DeepSeek | Windows | PP | 8 | 21.107 | .000933 | .000467 |
| DeepSeek | Layered | PP | 8 | 19.993 | .000932 | .000466 |
| Mistral | Stock | PP | 8 | 13.074 | .000826 | .000413 |
| Mistral | Windows | PP | 8 | 12.407 | .000883 | .000441 |
| Mistral | Layered | PP | 8 | 13.665 | .000878 | .000439 |

For layered selection, total billed input grew from 31,980 to 34,886 tokens on DeepSeek and 27,080 to 30,875 on Mistral. Neither model needed fewer requests. These tasks list the files and ask for inspection. The comparison leaves open whether an agent that must discover the files itself could benefit. Do not expand this calibration into a larger panel.

Run `node score.mjs` for the saved results. For a new run supply `OPENROUTER_API_KEY` and a fresh private checkpoint path outside the checkout to `node run.mjs <checkpoint>`. Use `node score.mjs <checkpoint>` to reconcile model, provider, assignment and spending for every request. The measured interval starts at the first paid request after the scripted search and includes the scripted review. Model calls exclude both scripted steps. Neither turns nor elapsed minutes have a session limit.
