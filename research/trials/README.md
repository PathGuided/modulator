# Trial framework

**Goal.** Find out when changing a coding agent's working conditions improves the work it delivers, what the change costs and when the agent does better without it.

The first milestone is to take one candidate from an observed failure through a controlled decision study to independent grading of finished patches on unfamiliar tasks. An intervention advances only when it meets its recorded decision rule. A negative result, an inconclusive comparison or a cheaper way to get the same result is worth recording.

The [intervention catalog](../interventions/README.md) describes ideas. This framework describes how to test them. Each idea can have many trials with different tasks, models or treatments. See the generated [Research Status Index](../STATUS.md) for an at-a-glance standing across every intervention (`node research/trials/registry.mjs --status --write`). The registry reads their plans and scores offline. It has no provider, price, prompt or task dependencies. A study supplies its own runner and independent grader.

The [AGENTS.md trial history](agents.md) connects source topics to experiments and model decisions. Run `node research/trials/registry.mjs --agents --rule python-env` to trace the uv reminder through its follow-ups.

## Decide separately for each model

An intervention can advance for one model while another model holds or retires it. Use [model-specific decisions and runtime profiles](model-profiles.md) to register thresholds, compare reminder combinations, check for regressions and inspect evidence by model. Existing trials retain their original decisions.

**Judge the complete combination.** A change that improves accuracy can spend more tokens or time. Test the baseline, each change alone and both together. [Set allowances for the combination](model-profiles.md#budget-for-the-complete-combination) and measure whether one change offsets another on the same tasks. Keep the original hard study budget.

Use the [reasoning effort report](effort.md) to compare settings on the same model, provider pin, task and response allowance. It separates corrected errors from recovered cutoffs and shows what each call cost.

See [which stack rules helped each model](stack-effects.md) for paired results on submitted patches and runner choices. The [fresh project comparisons](stack-replications.md) test which gains repeated, how exception wording affected authorized work and where a cheaper intervention lost a passing result.

The [paired tool comparisons](tool-comparisons.md) also track cost per correct outcome, including how often both methods succeeded and the tool cost less. Run `node research/trials/tool-comparisons.mjs` to inspect the results offline.

The [Casework evaluation](casework-evaluation.md) ranks six candidate operations and shows how to probe their behavior and graders before a live trial.

The [Casework build trials](casework-builds.md) report what happened when agents previewed changes and authorized file exports. They also cover diagnostic planning and which verification shortcuts missed faults.

[Seven intervention studies](seven-transfers.md) compare selective review, preset edits, reusable checks, conversation compaction, model routing and execution permissions.

[Checking CI shard migrations](../interventions/conservation-checks/README.md) compares review triggers, job lists and executable moves. It includes a replication on ordered fallback priorities.

## Measure a reminder at the moment it fires

A paired comparison scores whole sessions. To learn whether one reminder changes the agent's next few turns, randomize each firing instead. [Micro-randomized trials for reminders](micro-randomized.md) describes the plan, the Pi study variable and the offline scorer.

## Handoff for another agent

> Log your trial under `research/interventions/<idea>/trials/` following `research/trials/README.md`. Use the existing evidence, including failed attempts and costs. Label past work retrospective and link the original study. If only summary data survives, use `history.md`. Do not rerun paid work to fill gaps. Run `node research/trials/registry.mjs` and report the entry path, decision and largest uncertainty.

## Log a trial

From the repository root, run `node research/trials/registry.mjs` to list trials, validate plans and compare results. It works offline. Search the list for the failure and mechanism before repeating work. Each trial owns one folder under `research/interventions/<idea>/trials/`. Choose a unique descriptive name so concurrent entries can merge independently. Use a new folder for a replication or revised treatment and cite the earlier entry.

**To log existing work**, copy the structure of [check-freshness/history.md](../interventions/stopping-criteria/trials/check-freshness/history.md). Include the original source, model and route, problem, intervention, control, task count, repeats, gains and regressions, failed attempts, cost, limitations and next decision where available. Mark missing information unknown. A past trial with complete paired outcomes can instead use the scored format with `design` set to `retrospective`. Never infer paired outcomes from totals.

**To start a new study**, copy [the plan template](plan.example.json) into a new folder. Set `id` to the folder name. Record the plan before observing replies. Preserve its printed hash with the run. A hash detects changes against a saved copy. It cannot establish when the plan was written.

1. Name the observed failure, the field and the mechanism you are borrowing. Explain why it might transfer and what result would count against it. Include a nearby case where the correct action reverses.
2. Specify the trigger, exact treatments, baseline and primary comparison in control-first order. Include silence where practical. A general reminder controls for some effects of extra attention. Use matched text if input length matters.
3. Fix the task order, repeats, assignment seed, model routes, settings, source revision, grader, budget, stop conditions and decision rule. Count failures, false alarms, regressions and cost. Keep the grader independent of treatment labels.
4. Record the result in the same folder. Run the registry again. Keep private inputs, replies, credentials, receipts and active holdout material out of the repository. Only share approved, anonymized findings. Use opaque task identifiers where needed.

Use `offline` for deterministic rehearsal, `decision` for immediate actions, `build` for finished development tasks and `holdout` for independent evaluation under the [grading contract](../../docs/evaluation/grader-and-holdout-contract.md). A screen can nominate a candidate. Before changing defaults, compare final patches, total cost per pass and regressions on fresh tasks under the [evaluation protocol](../../docs/evaluation/README.md). Repeats on one task do not create independent tasks.

## Run a paired comparison

These commands operate offline. Replace the example with the study plan. Set `OUTCOMES` to the private JSON file your runner writes outside the checkout.

```sh
plan=research/trials/plan.example.json
node research/trials/paired.mjs schedule "$plan"
node research/trials/paired.mjs score "$plan" "$OUTCOMES"
node --test research/trials/paired.test.mjs
```

The schedule returns a `planHash` and `jobs`. Each model receives a separate block for every repeat, with task and arm combinations shuffled inside the block. The seed fixes assignment order only. For OpenRouter, use an [approved model and provider pair](../../docs/current-pinned-providers.md) with a single provider in `only` and `allow_fallbacks` set to `false`. Record the exact pin, returned model and provider, sampling settings, caps and charges. Stop a comparison on a route mismatch. The framework never contacts a provider. The study runner owns authorization, budget enforcement before each call and interruption handling.

Pass the selected treatment to the model and the unlabeled response to the study grader. Keep the original schedule hash. The runner returns a JSON object with `planHash`, UTC start date `date` (YYYY-MM-DD) and `outcomes`. Each outcome copies the four job fields and adds the grade and cost. A single graded job looks like this.

```json
{"model":"meta/muse-ember-1.1","repeat":1,"task":"go-current","arm":"silence","mark":"P","usd":0.00025}
```

The scorer checks every planned assignment exactly once regardless of completion order. It rejects missing prices, unknown assignments and over-budget comparisons. If a study has different pairing or blinding requirements, follow its own protocol and log the permitted summary.

## Read or write a scorecard

Use the output of the scoring command above as the starting point for `result.json`. For a trial without registered criteria, add `finding`, `next` and `decision` (`advance`, `hold` or `retire`). Describe the observed failure modes and why the decision follows from the plan. For a stopped run, use `decision: "incomplete"`, record `knownUsd` and any unknown costs in the finding, and omit scores.

A scored result contains the `planHash`, UTC start date (`date`) and one row in `scores` per model and arm. Each row has `model`, `arm`, total billed `usd` and `marks`. Write one mark for each task in plan order, then repeat for the next block. For instance, `PFIC` on two tasks means a pass and a failure on the first repeat, then an invalid reply and a cutoff. Only P counts as a pass. The registry pairs outcomes by position and compares each arm with the first arm in `primary`. Inspect cutoffs and invalid responses before interpreting any gain as a behavioral change.

For a study with only aggregate data, use the historical note format. Never publish hidden task outcomes or invent per-task scores to satisfy the registry.

## When a transport failure cuts a repeat short

An interrupted study keeps an `incomplete` result and its known charges. No grades enter that result. When the cause is unrelated to the outputs and other whole repeats can still be used, a **separate retrospective comparison** can omit the entire affected repeat. Decide which repeat to omit from transport records before inspecting replies or grades. Drop every assignment in it, including successful calls on the other route. Preserve cutoffs and invalid replies in all other repeats.

Keep the original study next to the new one. The new plan's `interruption` names the source study, its plan hash and the original repeat to omit (one-based). Set `ruleId` to the original rule. Reduce `repeats` by one. Only the ID, retrospective label, source explanation and repeat bookkeeping may change. The registry checks the source status, digest and design. The scheduler consumes the skipped shuffle and renumbers the retained repeats without disturbing later jobs.

The [pnpm comparison](../interventions/stack-repairs/trials/pnpm-uninterrupted/plan.json) and [Ruff comparison](../interventions/ruff-write-mode/trials/ruff-uninterrupted/plan.json) both keep repeats 1 and 3. Host sleep interrupted repeat 2 on one route. Four calls in each original study lack a final receipt. The original results retain the maximum reserved cost for those calls separately. Rehearse delivery with each original plan, then inspect the smaller schedules with

```sh
node research/trials/paired.mjs schedule research/interventions/stack-repairs/trials/pnpm-uninterrupted/plan.json
node research/trials/paired.mjs schedule research/interventions/ruff-write-mode/trials/ruff-uninterrupted/plan.json
```

Only previously unissued assignments in retained repeats were eligible for dispatch. Existing submissions and receipts kept their original IDs. The registration hash and job order cannot prove that an operator followed this procedure. Confirm identity, payload and charge against the private ledger before scoring.

For spend across the two studies, add the incomplete study's `knownUsd` and the comparison's total charges, then subtract `retainedUsd` from the incomplete result once. Those submissions appear in both records. Report unknown charges separately. Never subtract omitted work from the original spending limit.
