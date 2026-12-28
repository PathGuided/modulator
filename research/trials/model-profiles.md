# Model-specific decisions and runtime profiles

An intervention can advance for one model even if it does nothing for another. The unit of deployment is the exact set of reminders tested together for a model, host, role and inference configuration. A successful decision screen justifies a follow-up. It cannot enable a production reminder.

## Inspect existing evidence

From the repository root, run these offline commands.

```sh
node research/trials/registry.mjs --json
node research/trials/profiles.mjs --model openrouter-meta/meta/muse-ember-1.1
node research/trials/profiles.mjs
```

To investigate the reasoning setting itself, [look up paired evidence by workload and cap](effort.md). A reminder profile holds reasoning fixed. The effort report keeps those experiments separate.

For delivered work, [compare stack rule effects](stack-effects.md) across the two routes. That report checks contrary cases and distinguishes corrections from recovered cutoffs.

The registry includes historical notes and unfinished trials. The profile report groups completed comparisons by exact model label. Each row retains its trial, stage, primary comparison, gains, losses, costs and finding. Trials without registered criteria remain descriptive. Their original overall decision is preserved. Different tasks, repetitions or provider routes can give misleading pooled averages, so the report keeps comparisons separate.

The reported pass-rate difference counts all attempts. The 95% paired t interval uses the average difference per distinct task, so repeating one task cannot create extra degrees of freedom. The bounds are absent for a single task. Interpret them cautiously for small or selected samples and related task variants. The interval describes the comparison and does not establish that two models respond differently.

## Plan one comparison

Start with the [trial protocol](README.md) and [example profile study](profile.example.json). The example uses illustrative settings and thresholds. Set criteria before collecting responses. The same thresholds apply independently to each model.

| Criterion | How it works |
| --- | --- |
| `minNetGains` | Require at least this many paired failures corrected, less all lost passes. Recovering from an invalid control response or cutoff adds no credit here. |
| `minImprovedTasks` | Count distinct tasks where corrections outnumber losses across repeats. |
| `maxLosses` | Cap all regressions, including a cutoff or invalid answer where the control passed. |
| `maxCostPerPassRatio` | Divide total arm spend by accepted outcomes and compare with the control. A ratio of 1.1 allows a 10% increase. If either arm has no passes, the ratio cannot establish eligibility. |

The last row is the relative cost option. Use the absolute allowances below instead when a small dollar increase can buy a meaningful accuracy gain.

Use `criteria` without `profile` for a study of any mechanism, including witnesses or review strategies. For a reminder experiment, add `profile` to the plan. Record the host and role, plus provider, revision and reasoning level for each exact model. The low-cost development routes are Muse Ember 1.1 and HY4.1 Flash through OpenRouter. Record a known routing label when the provider has no immutable revision, and document that limitation.

**Define the treatment once.** Each entry in `variants` has an intervention ID, version, formulation, v2 `when` trigger, `tell` template and `limit`. Use `start` or `tool_result` with available detectors and facts. Set `per_session` and optionally `cooldown_turns`. An optional `escalation` switches to stronger advice after the indicated number of prior selections. Only a matching event can trigger it. Suppression does not count as a selection. The normal compaction rules apply. The template cannot change a tool, create an obligation, refuse completion or request another model.

Map every arm to its variant names. An empty list means the ordinary pack without extra guidance. A study runner can pass `modelProfiles: trialProfiles(plan, job)` to an isolated v2 `createEngine` call. Import `trialProfiles` from `research/trials/decisions.mjs`. The runner must use the planned host and inference route, preserve the original packs and keep treatment metadata away from graders. Do not load a personal profile into an experiment.

**Measure interactions.** For two variants, assign four arms to `[]`, `["a"]`, `["b"]` and `["a","b"]`. Set the primary comparison to the empty arm and the pair. The interaction is the pair's pass rate minus the two individual rates plus the baseline rate. A negative value means the combined gain was smaller than the sum of the individual gains. This descriptive contrast cannot establish statistical significance.

## Budget for the complete combination

Choose the minimum quality gain first. Then specify the maximum acceptable increase in dollars and elapsed time per attempt. For example, the [combined review plan](../interventions/reasoning-exit/trials/combined/plan.json) used these study-specific limits.

```json
{
  "criteria": {
    "minNetGains": 3,
    "minImprovedTasks": 3,
    "maxLosses": 0,
    "maxExtraUsdPerAttempt": 0.0003,
    "maxExtraMeanMs": 10000
  }
}
```

Use both absolute limits together in place of `maxCostPerPassRatio`. The first three quality checks still apply. Compare the full combination to the original control on each model. Divide the difference in total charges by all attempts per arm, including failures. Compare mean elapsed milliseconds using the same timing boundary for every attempt. Missing timing prevents advancement. The report also gives the dollar difference divided by additional passes when acceptance increases. The plan's `budgetUsd` still limits the entire experiment.

### Measure offsets

Run four arms on the same tasks and route. Set `primary` to the original and both changes together. Record `call.input`, `call.output`, `usd` and `elapsedMs` per outcome. For sessions, include every model call and measure end-to-end session time. Include reasoning tokens only once in output.

Call [measureOffsets(plan, log, first, second)](offsets.mjs) with the arm names of the two single changes. For each model, inspect `offsets[model]`.

- `firstChange` and `secondChange` measure each intervention against the original.
- `secondGivenFirst` measures what the second change adds when the first is already active. Negative tokens indicate a saving.
- `net` measures the actual combination against the original. A better result can justify a positive token balance. Check dollars and elapsed time independently because token prices and execution speeds vary.

[The review experiment](../interventions/reasoning-exit/README.md#can-a-shorter-prompt-pay-for-more-reasoning) shows why adding separate estimates can mislead. For changes that fire on different tasks, sample the expected workload mix and measure the whole policy against the original across that mix. Count unchanged sessions too. A saving in an unrelated trial cannot establish a deployment offset.

## Record the decisions

Use the paired scorer as usual. Include `elapsedMs` on every outcome if measuring time. Keep the aggregate `finding` and `next`. For a completed study with criteria, replace the overall decision with one entry per exact model in `byModel`. For example, a single entry could read as follows.

```json
{
  "decision": "hold",
  "finding": "Both gains came from repeats of the same task.",
  "next": "Test more distinct tasks before advancing."
}
```

Each decision is `advance`, `hold` or `retire`. Start with holds while reviewing the computed results. A model can advance only if it meets all thresholds. Excess losses or more losses than valid gains are flagged as harmful. Other misses are inconclusive. Passing is a prerequisite, not proof of generalization. Review the uncertainty, costs and failure types before advancing. For interrupted trials use the [incomplete format](README.md#read-or-write-a-scorecard).

## Validate the complete profile

1. Run a prospective `build` comparison against the ordinary pack, using independent final patch grading. Advance only the routes that warrant replication.
2. Plan a prospective `holdout` under the [independent grading contract](../../docs/evaluation/grader-and-holdout-contract.md). Set `profile.replicates` to the original build's plan hash. Use disjoint task IDs, the same model, route, host, role and exact candidate definitions. Keep active holdout data private. Use only cleared results for the shared registry.
3. After independent grading, record `independent: true` in each independently confirmed model decision. The framework verifies the link and task IDs. The study owner attests to actual independence and checks for leaks or renamed repeats.
4. Recompute the report. A later hold or retirement of the same treatment blocks older evidence, including same-day ties. A fresh build and confirmation can restore eligibility. `revalidateDays` counts UTC dates starting with the holdout date. Expiry marks the profile due for revalidation. Rerun on new tasks when routing, revision or treatment changes.

Two independently successful treatments cannot be silently combined. The generator can choose a validated combination containing all the exact variants. Otherwise competing candidates stay out of the export until a joint study or explicit retirement resolves the choice.

## Activate a reviewed export

The generator makes no network calls. It refuses an empty export or an existing output file. Choose a new path outside the checkout, inspect the report and use only a file you trust. The checksum detects accidental edits. It does not authenticate the author.

```sh
node research/trials/profiles.mjs --export "$PROFILE_FILE"
modulator config set model_profiles "{\"file\": \"$PROFILE_FILE\", \"context\": \"$PROVIDER/$REVISION/$REASONING\"}"
node src/cli/modulator.mjs explain --adapter pi --model "$MODEL" --json
```

Use an absolute path to a regular file up to 1 MiB, with no linked file or checkout-controlled path. Copy the exact context from the candidate report. The launcher declares provider, revision and reasoning because hosts do not consistently report them. Keep this declaration synchronized with routing and reasoning changes. The host, role and raw model label must match. Session model changes affect subsequent selections. Previously injected messages can remain in context. Claude Code subagents share ordinary session checks. They skip the parent’s profile because their inference settings can differ.

Supported host labels are `pi`, `harness`, `dsh`, `opencode`, `opencode2`, `hermes` and `claude-code`. Use `explain` on hosts supported by that command to see conditional reminder IDs and digests. The engine records each selection using the profile digest. Ordinary rules resolve first on each event. Profile reminders share remaining message budgets and cooldowns. Timing studies and Pi A/B runs ignore personal profiles.

No file is loaded by default. Run `modulator config unset model_profiles` to disable this layer. Start a new session to pick up changes. Expiry is checked at activation. Re-export after evidence changes. Existing exports do not consult the live registry, and revalidation never launches a paid trial automatically.
