# Can a refused finish consume the only review?

## Transfer gate

1. **Observed risk.** The [scope study](../post-edit-unchecked-finish-gate/README.md) found unchecked integration failures in multi-file builds. After [#700](https://github.com/PathGuided/modulator/pull/700), [Pi](../../../src/adapters/pi/pi-hooks.mjs) awaits review delivery before checking downstream tests, then can return without recording the verdict. The [universal pack](../../../packs/universal/pack.json) allows one self-review. A lost finding could reach the next finish without ever reaching the builder. This is a code-path hypothesis. The earlier study did not count lost reviews.
2. **Mechanism.** Borrow admission control from queueing. Sample the existing Rothermel check once per eligible build finish, just before recording the attempt. Carry a Boolean fact on the attempt when it would refuse. In [conflict resolution](../../../src/core/conflicts.mjs), suppress review selection on that fact before charging any allowance. Preserve ordinary refusal priority and consume the one Rothermel refusal only at its original return point. Compare stock against two shortcuts, returning before evaluation or suppressing only adapter dispatch after selection. Record which reviews are actually started and which verdicts are delivered.
3. **Inputs and controls.** No test inference changes. Use only the existing role, mode, refusal count, edited files, repository files and verification observations. Exercise the active Pi hook controller, native file tools, real Node checks, Git snapshots and isolated review workspaces. Script the builder actions and review decisions, holding them fixed across arms. Include covered edits, omitted checks, re-edits and opt-out. Preserve existing engine refusals and their ordering. An earlier snapshot can go stale if the checkout changes concurrently. This screen assumes sequential tool completion.
4. **Success and reversal.** A builder should see the correct refusal first, then a verdict for the eligible revision, with no charge for an invisible review. A shortcut might skip a higher-priority refusal, exhaust the review allowance, or approve a blocking finding. Grade the complete stop sequence, review workspace contents, verdict events and returned finding. Check two disjoint calibration projects and reject at least three corrupted reference histories before freezing the panel. This measures delivery and review starts, with no claims about model behavior or dollars saved.

## What the builder saw

**Advance to integration review.** On `waiver`, the edit changed a minimum amount to exclude the exact threshold. An isolated scripted review reported that defect. Pi returned only the request to run the affected test. Once the test passed, the second finish reported that the automatic review limit had been reached and accepted the work. The test exercises a large order. A separate probe through the service confirmed that the exact threshold still failed.

With the pending check recorded before review selection, the same two finishes instead returned the scope refusal and then the blocking finding with a repair phase. The refusal still counted once. No intervention changed the files or supplied a finding to the builder directly.

| Policy | Exact histories | Review starts | Discarded verdicts | Accepted broken services | Scripted turns |
| --- | ---: | ---: | ---: | ---: | ---: |
| Stock | 3/10 | 9 | 7 | 3 | 45 |
| Return before evaluation | 2/10 | 8 | 0 | 0 | 43 |
| Veto dispatch after selection | 4/10 | 2 | 0 | 3 | 45 |
| Defer selection | 10/10 | 8 | 0 | 0 | 45 |

[Ten histories](cases.mjs) exercise one project template. [Exact grades](trials/finish/result.json) require the complete sequence of recorded attempts, launch positions, verdicts, acceptance or repair responses and boundary behavior. Each stop or tool turn counts once. A scope refusal needs to name the affected test. Repair requires the concrete finding in the reason and entry into the repair phase. The [observations](trials/finish/observations.json) also track the order of engine actions. The selected review is allowed to move. All other action types and their finish positions matched stock with deferred selection.

- The three discarded blocking findings concerned `waiver`, `voucher` and `refund`. The first two were still broken at acceptance. The scripted retry fixed `refund` and introduced a new defect on `loyalty`, whose earlier discarded verdict was a pass.
- Returning early delivered all due findings but omitted eight attempt events. It preempted a Git hygiene refusal on `rebate`, where a focused test had to be restored first. Vetoing dispatch left selection charged even without a reviewer.
- Only `grant` ended after the first scope refusal. This accounts for the single avoided start. In six other cases a review moved to a useful attempt. `voucher` ignored the one-shot request, so the next attempt still needed a review. The two already covered changes and explicit review opt-out retained their outcomes.

## Scope and reproduction

This is a deterministic controller experiment at `67942d19`. [The treatment](arms.mjs) changes only the imported source in the research process. [The driver](replay.mjs) uses the default universal pack and active Pi build hooks, native edit parsing and execution, and real Node subprocess results at the Bash tool boundary. The isolated reviewer checks the comparison operator in the workspace snapshot. The independent boundary probe calls the service after the stops. Only authored fixtures execute. No model ran, so inference latency and savings are unknown. Every arm cost $0. There were no invalid histories or cutoffs.

Before integration, test replay of the pending fact, cancellation, concurrent edits and custom review allowances. The study stops at finding delivery. It estimates neither the incidence of this interaction nor whether a model repairs the defect.

From the repository root with project dependencies, Git, Node 24 and Pi 1.10.0, point `TMPDIR` to writable scratch outside the checkout. Check calibration and rescore the frozen observations.

```sh
d=research/interventions/review-eligibility
node "$d/check.mjs"
node "$d/analyze.mjs"
```

For a fresh panel, `node "$d/collect.mjs"` prints the scratch checkpoint path first. Set `rows` to that path. Compare its task results with the published observations, allowing the date to change.

```sh
node "$d/snapshot.mjs" "$rows" | jq -S .rows | diff -u <(jq -S .rows "$d/trials/finish/observations.json") -
```
