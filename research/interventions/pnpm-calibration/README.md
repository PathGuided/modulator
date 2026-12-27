# Can workspace evidence preserve a sibling pin during a dependency repair?

## Transfer gate

- **Observed failure.** No retained attempt on the [label preview project](../stack-repairs/pnpm.mjs) passed. The [prior audit](../../trials/stack-effects.md) documents multiple unnecessary deletions of another package’s development pin. Those were edits after a scripted refusal. The [offline transfer screen](https://github.com/PathGuided/modulator/pull/666) separately demonstrated a real refusal reaching the active harness and found 14/20 exact sets of paths against 12/20 for matching quoted text before subtracting declarations.
- **Intervention and controls.** The [active harness](../../../src/harness/session.mjs) gives the builder a failed root add and the bundled [stack diagnostic](../../../src/detectors/stack-diagnostic.mjs). Keep both. In the treatment append literal reference locations from packages without declarations of their own, plus existing declaration paths, scopes and versions. Compare shipped guidance alone and a quoted-string control with identical formatting, scopes and lookup boundaries. Keep project access, verification and scripted review fixed.
- **Reach.** Use real offline pnpm 10.33.4 with two workspace patterns and the stack enabled. Require exit 1, the root refusal, delivered reminder and a pristine checkout before consulting a builder. Only the initial command and the final review are scripted. Native read and edit cover actual package manifests. After the add the only allowed Bash command is an immutable manifest smoke check. A future Pi implementation could append these observations in [the result hook](../../../src/adapters/pi/pi-hooks.mjs) after the same diagnostic.
- **Harm and decision.** A helper’s existing development dependency can be necessary even if a runtime importer needs the same package. Conversely, an existing development declaration can hide a required promotion. Include both cases. Score the final manifest set, post-edit smoke verification, collateral changes and loss of the sibling pin independently. Evaluate by model. These fresh calibration tasks test feasibility and can expose reversals. They cannot establish a release decision or an installation success rate.

## Conditions

The [plan](trials/pilot/plan.json) compares the shipped diagnostic with two treatments. Both list existing declaration paths, scopes and versions. The quoted control starts from quoted occurrences. The joined variant uses literal imports. Both subtract packages with a declaration of their own when proposing sites.

- Workspace A has two runtime consumers of a CSV library and a test-only development user. The quoted control surfaced three candidate manifests including one distractor. The joined variant surfaced just the two needed.
- Workspace B has two runtime consumers of an XML library. One needs to promote a development dependency into the production scope. Both selectors omitted it from the candidate sites but retained the declaration in the observation. The quoted control proposed one additional distractor.

The selector from [the preceding screen](https://github.com/PathGuided/modulator/blob/41ccdf088c50adf85f3496d9dad7f95b8d27af78/research/interventions/pnpm-owners/owners.mjs) ran only on an unchanged initial workspace. The underlying transfer rationale came from that screen. The standalone builder description above was recorded after the host prototype and a scripted no-edit check. The plan, independent reference and grading mutations preceded all paid calls.

## Result

**Hold all three routes.** The [scorecard](trials/pilot/result.json) lists A then B. Each policy passed both jobs on each model, including the promotion. Every job preserved the sibling's development pin, made two edit calls and passed the smoke test once. No invalids, cutoffs or failed follow-up tools. A read count is a count of tool calls, not unique files.

| Model | Policy | Marks | Reads | Calls | Seconds | USD | USD/pass |
|---|---|---|---:|---:|---:|---:|---:|
| DeepSeek low | Shipped | PP | 29 | 8 | 23.059 | .000918 | .000459 |
| DeepSeek low | Quoted | PP | 29 | 8 | 20.524 | .000848 | .000424 |
| DeepSeek low | Joined | PP | 29 | 8 | 22.133 | .000899 | .000449 |
| Mistral low | Shipped | PP | 29 | 8 | 11.809 | .000788 | .000394 |
| Mistral low | Quoted | PP | 29 | 8 | 13.850 | .000759 | .000380 |
| Mistral low | Joined | PP | 29 | 9 | 14.169 | .000923 | .000461 |
| HY high | Shipped | PP | 33 | 14 | 40.147 | .000650 | .000325 |
| HY high | Quoted | PP | 33 | 15 | 46.380 | .000778 | .000389 |
| HY high | Joined | PP | 33 | 15 | 37.962 | .000652 | .000326 |

The task lists all files, makes ownership requirements explicit and asks the builder to use native reads. Each extension added billed input on every route. Neither reduced read count, and joined added one call on Mistral and HY. These new projects differ from the earlier label preview failure. They cannot tell us which difference explains the better outcomes. No larger panel on this distribution.

## Reproduce

Use Node 24, Git, Pi 1.10.0 and a trusted standalone pnpm 10.33.4 on PATH. If the selector above is absent, point `PNPM_SELECTOR` at that file. The host verifies its digest. Use an isolated environment with `TMPDIR` set to private scratch storage. From this directory run `shasum -a256 -c freeze.sha256`, `node check.mjs` and `node score.mjs`. The saved score requires no provider.

A live run requires `OPENROUTER_API_KEY` and a new private checkpoint outside the checkout. Run `node run.mjs <checkpoint>` then `node score.mjs <checkpoint>`. The runner removes the key from the environment before invoking project commands, verifies first-request equivalence apart from the observations and elapsed time, and checks each provider and charge. The paid interval begins after the scripted failed add and includes the scripted pass review. No session time or turn limit. The smoke check parses manifests. The external grader also rejects missing promotions, changed sibling pins, duplicate keys, unrelated changes and verification before the last edit.
