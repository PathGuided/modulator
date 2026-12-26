# Reasoning effort by model and task

**Use the model, provider pin, workload and requested response cap together.** Mistral 5 Nano gained three passes on declaration edits at 1,536 tokens with minimal reasoning. At 3,072 tokens both settings passed every edit and minimal cost more. For contract review, minimal lost a pass even at the smaller cap.

## Look up evidence

Run from the repository root with the trial dependencies installed. All commands work offline.

```sh
node research/trials/effort.mjs
node research/trials/effort.mjs --model mistralai/mistral-5-nano --pin mistral/contributor --workload typescript-union-full
node research/trials/effort.mjs --model meta/muse-ember-1.1 --task caption-source --max-tokens 1536 --temperature 0.3 --json
```

Use `effortReport()` and `lookup(rows, {model, pin, workload, maxTokens, temperature, task})` from [effort.mjs](effort.mjs) for the same data. Each supplied filter matches exactly. An empty list means no matching evidence. Multiple trials stay separate. Check the original plan and date for changes to routing or instructions. A pin does not guarantee an immutable model revision.

Each pair lists the control and reduced marks in that order. The two `usage` records follow the same order, including USD and reported input, output and reasoning tokens. Unknown reasoning counts are null. A correction changes a completed failure (F) into a pass (P). Recoveries start from a cutoff (C) or invalid submission (I). Any lost pass counts against the change. Cost per pass includes failed calls and is undefined with zero passes.

Use `--task` to inspect individual observations. A task ID cannot earn a recommendation. Use a workload observable before dispatch for planning. Never use answer keys, whether a draft was healthy or post-response grades to select an effort. The report leaves [runtime profiles](model-profiles.md) and defaults unchanged.

## When additional reasoning earns its cost

The [combined review study](../interventions/reasoning-exit/README.md#can-a-shorter-prompt-pay-for-more-reasoning) tests the opposite direction. It spends more on reasoning while shortening the prompt. The [combined budget](model-profiles.md#budget-for-the-complete-combination) applies to that primary decision. To isolate effort in the lookup, declare `effort.contrasts` in place of `effort.workload` as in the [plan](../interventions/reasoning-exit/trials/combined/plan.json). Each entry names one workload and its two arms in higher-to-lower order. Cover every arm exactly once. Each pair holds the prompt format fixed and reports measured latency where available. Secondary comparisons carry no decision about the combination.

## What qualified for replication

These [three prospective comparisons](../interventions/reasoning-exit/README.md) used 240 new calls costing $0.04186 in total. All rows start at low reasoning. Each row compares both settings on the same 12 inputs within one provider pin and one requested cap. USD changes are per accepted response.

| Workload | Cap | Model | Reduced effort | Passes | Cutoffs recovered | Passes lost | USD/pass change | Follow-up |
| --- | ---: | --- | --- | ---: | ---: | ---: | ---: | --- |
| Declaration edit | 1,536 | Ember 1.1 | minimal | 3 → 12 | 9 | 0 | −89% | Replicate |
| Declaration edit | 1,536 | HY4.1 Flash | none | 0 → 8 | 8 | 0 | Undefined | Hold |
| Declaration edit | 1,536 | DeepSeek V4.1 Flash 1214 | none | 9 → 9 | 2 | 2 | −90% | Hold |
| Declaration edit | 1,536 | Mistral 5 Nano | minimal | 9 → 12 | 3 | 0 | −49% | Replicate |
| Contract review | 1,536 | Ember 1.1 | minimal | 12 → 12 | 0 | 0 | −47% | Replicate |
| Contract review | 1,536 | HY4.1 Flash | none | 11 → 5 | 0 | 6 | −90% | Hold |
| Contract review | 1,536 | DeepSeek V4.1 Flash 1214 | none | 12 → 1 | 0 | 11 | +32% | Hold |
| Contract review | 1,536 | Mistral 5 Nano | minimal | 10 → 9 | 0 | 1 | +22% | Hold |
| Declaration edit | 3,072 | Ember 1.1 | minimal | 10 → 12 | 2 | 0 | −68% | Replicate |
| Declaration edit | 3,072 | Mistral 5 Nano | minimal | 12 → 12 | 0 | 0 | +14% | Hold |

Every one of the 24 newly gained passes recovered a cutoff. There were 20 lost passes. Only two low responses were completed wrong answers, so these trials tell us very little about whether reducing effort can correct a reasoning error.

The declaration workload (`typescript-union-full`) requires the entire public module. Five drafts already satisfy the external checks. With reasoning off, HY preserved just two. The review workload (`contract-residual`) asks for a single witness digit after removing matching guesses. Six implementations are clean. DeepSeek falsely flagged all six with reasoning off.

The [decision rule](../interventions/reasoning-exit/trials/declarations/plan.json) required at least ten passes, every clean case correct, no lost pass and a defined cost ratio. Reduced effort also needed two additional passes at no higher cost per pass or at least 25% savings. An advance nominates an independent replication on unseen tasks. These public fixtures had one draw per setting. The two caps ran in separate blocks on selected models. Host compute and latency are excluded.

The cap is the requested `max_tokens`. Ember reported higher completion counts on ten low calls at 1,536 and two at 3,072. Eleven ended by length. One completed and passed. The scorer uses the finish reason and retains actual charges. Provider formatting can also change input counts despite identical user messages.

The report includes [two earlier studies](../interventions/reasoning-exit/README.md#earlier-studies-on-routes-supporting-reasoning-off) using frozen plan and observation hashes. The earlier mixed API edits use `typescript-api-full`. For the factorial trial, compare full output and optional KEEP (`typescript-union-keep`) separately. Neither contrast inherits the joint decision. Separate batches that changed the prompt, cap or schedule between effort levels are excluded.

## Add a comparison

1. Follow the [paired protocol](README.md). Copy the [contracts plan](../interventions/reasoning-exit/trials/contracts/plan.json). Set `effort.workload` to a stable description of the task and response format. Record `maxTokens`, `temperature` and the provider, pin and arm levels under each exact model ID. Put the higher level first in `primary`. Use only [supported routes and levels](../../docs/current-pinned-providers.md). Predeclare clean controls, cost accounting and per-model criteria.
2. Use two independent calls per pair. Change only the requested reasoning level. Freeze prompts, grading and provider routing with fallbacks disabled. The [request builder](../interventions/reasoning-exit/workloads.mjs) illustrates the contract. Check the request fingerprints in a study-specific replay.
3. Save the paired log as `observations.json` beside the plan. Include a normalized `call` per outcome with `model`, `provider`, `pin`, `effort`, `usd`, `input`, `output` and, when available, `reasoningTokens`. Keep private replies out of the repository. Add `observationsHash: digest(log)` from [registry.mjs](registry.mjs) to the scored result to bind individual costs to assignments. Hashes detect accidental changes and do not authenticate a provider.
4. Record each model's decision and run the study's replay, the registry and `node research/trials/effort.mjs --json`. Completed studies with an `effort` block appear automatically. The report verifies the assignment set, costs, marks, routes and log digest. The study replay owns prompt and grader checks.
