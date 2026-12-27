# Which two checks should a reviewer run on a configuration override?

A CLI and its host chose different storage directories when both shared and host variables were set. The CLI [fix](https://github.com/PathGuided/modulator/pull/89) also covered the case where the host variable was present but empty. A check that sets one source at a time cannot expose an ordering error.

Builders also missed a priority rule in all eight [Go build trials](../executable-witness/trials/large-oss-go-compound/result.json). In a [separate deployment of repeated probes](../repeated-and-crossover-panels/trials/saved-builds-replay/history.md), the repeated measurements flagged one of 17 rejected TypeScript builds. The report identifies failures to use supplied runtime methods. These are related examples of a choice between behaviors. Neither count estimates how often a configuration override fails.

## Transfer gate

- [Metamorphic testing](../executed-metamorphic-fuzz/README.md) compares related executions. Here a **documented** priority rule predicts that adding a lower-priority value leaves the selected result unchanged. An explicit empty value can be distinct from an absent one. Try one conflicting pair and one empty override, holding the fallback constant.
- At witness selection in `src/adapters/pi/witness.mjs`, before `runProbe`, a trusted project check can supply two safe setting values, the winning channel, the documented empty behavior and one observable output. Return a reproducible difference to the builder only when the unchanged contract requires it. Never infer priority from a variable name. This requires project fixtures and a runner already authorized for those checks. No scanning the user's environment, generated commands or automatic finish block.
- Use the same public multi-file source, isolated calls, settings and comparison oracle across probes. Compare singles, a conflicting pair in both directions, an ordinary conflict with shared fallback alone, and the mixed pair. Include a larger diagnostic grid. This tests execution, distinct from the [prose reminder](../contrastive-cases/README.md) and the [renamed key search](../env-config-referential-guard/README.md).
- The mixed pair could find empty-value mistakes without adding a third check. It can miss a missing fallback. A channel that intentionally merges lists or changes the winning source in review mode invalidates this rule. Measure both forms of harm before deciding whether to test on builders.

## Historical replay

The [replay](history.mjs) runs the public CLI's storage disclosure on both sides of the fix in a disposable directory. At `ebcc7bcd` both isolated settings picked the right directory. Setting both picked the shared directory even if the host requested another one. An empty host setting also failed to mask the shared one. At `ca5f5f2b` all four checks passed. This known defect motivated the probes and is excluded from scoring.

## [Registered comparison](trials/channel-pairs/result.json)

**Hold the mixed pair.** It caught seven mutations that isolated checks missed, but it lost three. The [decision rule](trials/channel-pairs/plan.json) allowed at most one loss. Each loss removed a fallback that mattered only when the host setting was absent.

| Input selection | P/F/I/C | Candidate calls | Mixed gains / losses against row |
| --- | --- | ---: | ---: |
| Host alone, shared alone | 5/7/0/0 | 24 | 7 / 3 |
| Conflict, empty host with shared value | 9/3/0/0 | 24 | — |
| Conflict, reverse conflict | 5/7/0/0 | 24 | 4 / 0 |
| Conflict, shared alone | 8/4/0/0 | 24 | 4 / 3 |
| Eight-input grid | 12/0/0/0 | 96 | 0 / 3 |

For example, a DSH setting used a truthiness test to select the disabled rules. A nonempty host value won and both isolated checks passed. But an empty host value allowed the shared rules back in. In a different mutation the OpenCode mode resolver stopped consulting the shared setting entirely. Both conflicts still passed because the host value was present.

The [fixtures](cases.mjs) make bounded call-site changes to the DSH, OpenCode and Claude Code adapters, four per adapter. The [runner](probe.mjs) loads the unchanged resolver and each changed module with its real dependencies. It compares the named result with the unchanged result for the same inputs. Empty-value validation errors count as an observable outcome. The check assumes the setting's contract is unchanged. It cannot decide whether a new priority rule is desirable.

Each panel selects from one common table of eight observations on each side of each change. The calls column counts logical candidate invocations without early stopping, excluding the reference. The actual table cost was 96 reference and 96 changed calls. All 12 mutations were distinguishable under the grid. A syntax error from combining nullish coalescing and logical OR aborted the first attempt before scoring. Parenthesizing inserted expressions allowed a complete restart under the original plan. No cases were dropped.

## Limits and follow-up

- **Exploratory selection.** Enumerating the same table after scoring found a stronger pair. Using shared alone and the empty host against a shared value caught 11/12. It missed a reversed role choice where the shared value equaled the default. Adding either direction of ordinary conflict caught 12/12 in 36 calls. This is selection on the same faults. Test all three checks on another project before claiming a saving.
- **False alarms.** Assuming every option always wins would reject three legitimate outcomes on unchanged code. OpenCode combines its stack and disabled-rule lists with the environment. In a DSH review, the review mode from the environment takes priority over the build overlay. These are separate negative controls. No automatic block is justified.
- These are selected mutations in one repository, with recurring fault families and shared helper code. Counts depend on that mix. There were no model turns, provider timings or cutoffs. All arms cost $0, including $0 per detected mutation. The study provides no model-specific repair estimates. No runtime behavior changed.

## Reproduce

Use Node 24, Git and tar in a checkout with the three pinned commits available locally. Run from the repository root.

```sh
node research/interventions/override-probes/history.mjs
node research/interventions/override-probes/check.mjs
node research/interventions/override-probes/analyze.mjs
```

The checks use temporary Git archives, an isolated home and explicit fixture settings. They verify two separate calibration cases (1/2 for singles and 1/2 for mixed), a third mutation, the legitimate combinations and the frozen scorecard. No model-supplied code runs.
