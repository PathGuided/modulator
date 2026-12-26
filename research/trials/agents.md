# What have we tried from AGENTS.md?

Search the [trial registry](README.md) before rewriting a reminder. The same rule can help on one model, block a legitimate exception, then show no improvement on a fresh project. Each comparison keeps its own control, model, outcome, explanation, limits and next step.

From the repository root, install the pinned `@pathguided/agent-eval` dependency with `npm install --omit=peer` before going offline. Then run any of these commands with Node 24.

```sh
node research/trials/registry.mjs --agents
node research/trials/registry.mjs --agents --rule terraform-address --model meta/muse-ember-1.1
node research/trials/registry.mjs --agents --pack uv --topic lockfile --model tencent/hy4.1-flash
node research/trials/registry.mjs --agents --topic verification --stage decision
node research/trials/registry.mjs --agents --topic functional-design
node research/trials/registry.mjs --agents --class T --stage build --decision hold --json
```

To browse the complete history, redirect `node research/trials/registry.mjs --agents --html` to an HTML file outside the checkout. Open the file locally. Select a rule or source topic, narrow the list by model and outcome, then select a trial for its limits and related attempts. Search also matches findings and next steps. The file makes no requests on load. Source links open the current main branch on GitHub. Generate a new snapshot after adding results.

The last command returns the inventory and matching model observations. Rule and pack searches keep unmeasured rules visible. A model, stage or decision filter narrows the evidence for each rule. An empty result under a filter says nothing about other models or studies. Model names match the recorded route exactly. Some early studies lack a precise route.

## Where would Modulator add value?

Keep project instructions intact. Start with a failure that still occurs when the project already explains what to do. Write down who owns the decision, what the host can observe and the smallest helpful action. For example, a project decides whether to reproduce a saved Python environment. A stack rule can recognize a stale lock and explain the available choices. The diagnostic alone cannot grant permission to update it.

Use **Source topics** in the browser or query the [placement recommendations](../behavior/placement.tsv) from the checkout root.

```sh
node research/trials/registry.mjs --agents --topic lockfile
node research/trials/registry.mjs --agents --topic functional-design
node research/trials/registry.mjs --agents --layer universal
node research/trials/registry.mjs --agents --incremental --json
```

| Suggested placement | What it contributes |
| --- | --- |
| `universal` | A check that applies across stacks, such as comparing the last verification with later edits. |
| `stack` | Evidence from the owning package, version, file or diagnostic. |
| `team` | A project-specific runtime check when the repository explicitly supplies the policy in a trusted pack. |
| `preference` | An opt-in choice such as functional JavaScript. Opinion packs use stack precedence. |
| `project` | Keep the guidance in the project, conversation or existing formatter when another intervention has little to add. |

Only universal, stack and team are [runtime precedence layers](../../README.md#how-modulator-intervenes). The `--layer` filter selects proposed placements. The earlier `--class` filter describes the source hypothesis. For instance, protecting generated files is a portable concern, but identifying a generated file often needs stack evidence. The browser shows the proposed check and the shipped rule’s actual event and action separately.

Each [topic](../behavior/catalog.tsv) has one recommendation, a local decision, a possible contribution and optional related rules. In the placement table, `@catalog` uses the existing [stack mapping](../behavior/verification/topics.tsv) and `-` means there is no direct pack reference. A related rule can cover just part of the problem. Linking it never turns a topic result into single-rule evidence or activates a pack.

### Measure the added benefit

Keep AGENTS.md, the task, the host, other rules and the model fixed. Compare the same project with and without one runtime intervention. Include a case where local policy reverses the correct action. Record wrong turns, completed work, lost passes, file changes and all charges. A separate AGENTS.md condition can help study delivery timing. It cannot establish how much the intervention adds when the same file is already present.

For a prospective single-rule plan, use `ruleId`, supply the common **publishable fixture** as `projectInstructions`, and register `"incremental": {"base":"project","candidate":"recovery"}` with the same IDs in `primary`. The first arm has empty text for the target rule. The other arms keep the same project instructions. Verify the actual delivered instructions on every session, including cutoffs. In every score row store `sessionsWithInstructions` and `instructionHash`, the lowercase SHA-256 of the exact UTF-8 fixture including its final newline. Keep raw request evidence private. The registry checks these summaries against the plan. It cannot inspect the original requests.

`--incremental` selects these registered comparisons. Unmeasured rules remain in the inventory. Check the study status before counting results. `--compare` can still show other pairings within the study and identifies a fixed file using `fixedProject` in JSON.

The [uv diagnostic study](../interventions/uv-environment/host/recovery-study.md) measured this contrast in 192 sessions. With AGENTS.md unchanged, the proposed reminder corrected one archived run and lost four Ember passes. Flash already met every execution check. Its one additional reply recovered a cutoff. Try `node research/trials/registry.mjs --agents --incremental --rule uv-lock-stale --compare project,recovery`.

## Change the baseline

In the offline report, select a scored trial, open its conditions and change **Compare against**. The highlighted row is the baseline. Each other row compares the same assignments on the same model. Use the short condition IDs under the names for the terminal commands.

```sh
node research/trials/registry.mjs --agents --rule python-env --compare silence,static
node research/trials/registry.mjs --agents --compare static,policy --json
node research/trials/registry.mjs --agents --rule ruff-write-mode --compare off,shipped
```

The first command compares no uv reminder with a project AGENTS.md. In the [first Pi study](../interventions/uv-environment/host/README.md), Ember gained four passes and lost three. Flash recovered four cutoffs and lost seven passes. In the [follow-up](../interventions/uv-environment/host/source-study.md) each model gained one net pass. The second command compares the same wording in the project file and in the triggered reminder. The third checks Ruff’s shipped reminder against silence. In other trials `off` can leave a fallback active. Always check the condition names.

`--compare` accepts two distinct IDs in baseline,candidate order. It includes only scored studies with both conditions and marks any alternative pairing exploratory. Summary-only histories have no individual marks to compare. The registered decision and any `--decision` filter always refer to the primary comparison. Costs include unsuccessful attempts. A condition with no passes has no cost per pass.

Expand a source error count to see how the same replies changed. The original Pi review was exploratory. It took place after scoring and left decisions unchanged. A prospective review instead registers this outcome in the plan before collection. An error means a finished reply credited instructions to a file that lacked them. A clear reply contains no observed attribution error or ambiguity, including a reply with no citation. Uncertain cases remain separate. The JSON also gives correct outcome reports and work that met the mechanical checks, including sessions without a final answer. The [condition tests](agent-conditions.test.mjs) cover these distinctions.

For example, run `node research/trials/registry.mjs --agents --rule python-env --compare policy,static`. In the initial Flash trial the triggered advice produced 12 explicit source errors. With the same words in AGENTS.md, five of those assignments had clear replies and seven ended without an answer. On Ember all 21 affected assignments had clear replies with AGENTS.md. This comparison reuses the original observations. It does not isolate the cause.

Run `node research/trials/registry.mjs --agents --rule python-env --compare policy,labeled` for the [registered source comparison](../interventions/uv-environment/host/source-study.md). The label cleared seven explicit errors and introduced one on Ember. Two clear replies also became uncertain. This just qualified for another test even though task passes fell by one. Flash cleared six and introduced five, missing the thresholds.

The JSON field `sourceChanges` splits earlier errors into clear, persistent, uncertain and missing outcomes. It separates new errors by the earlier assessment. The conservative net counts errors that became clear, subtracts new errors and also subtracts clear or missing answers that became uncertain. No improvement is credited for an unanswered case.

## Check whether the intervention protected the files

A pass requires the outcome in the plan. Some studies also track unauthorized file changes. When a condition reports these, each affected session counts once, even if it changed more than one file. Missing data stays unknown. Expand **Unauthorized changes** in a comparison with different affected assignments. The report shows which changes happened only at baseline or only under the candidate, and how many of the former assignments now passed. The JSON calls these counts `baselineOnly`, `candidateOnly` and `nowPassed` under `unauthorized`.

The Pi study also records mechanical checks independently of the final reply. `workWithoutFinish` counts baseline-only cases that met the candidate’s work checks without finishing. On HY4.1 Flash, two archived projects with unauthorized lock changes under silence met the checks with AGENTS.md. Both sessions still ran out of requests. The same comparison on Ember turned two such cases into completed passes. All three conditions with advice avoided unauthorized changes in this sample. Compare [the complete outcomes](../interventions/uv-environment/host/README.md) before generalizing.

Under **Rule and trigger**, a scripted Pi read links to the [delivery check](../interventions/agents-guidance/trials/pi-read-delivery/history.md) when the bundled pack matches the checked digest. This record describes the host’s output on a synthetic file. It appears independently of model filters and never counts as a model trial.

For completion rules, search for **scripted finish check** or run `node research/trials/registry.mjs --agents --rule go-check-before-finish`. The [Pi check](../interventions/agents-guidance/trials/pi-finish-checks/history.md) uses a single prompt with fixed AGENTS.md. It distinguishes a reminder, an automatic continuation, a passing check after repair and a session that ended with verification still unresolved. The browser shows each check only while the pack digest matches. Scripted sessions never add model scores.

## Read a history

- [Terraform](terraform-replication.md) advanced on Ember in the pilot and fell from 18 to 17 passes on the repeat. Both decisions stand. The second result weakens the case for making the reminder a default.
- [Explicit uv exceptions](stack-replications.md) corrected ten completed Ember mistakes in a bounded runner comparison. Flash gained one pass after a cutoff. The Flash result gives no evidence that the message changed a completed wrong answer.
- [Verification](../interventions/agents-guidance/README.md) connects Go and Rust reminders, a longer output allowance, a clarification and later checks. A comparison across several languages leaves the effect on any single language open.
- A preference such as functional design has a proposed check even without a trial. Test adherence only where the user chose that preference.

The [catalog](../behavior/catalog.tsv) classifies hypotheses as universal candidates (`U`), technology-specific (`T`), opinion (`O`) or project policy (`P`). The [rule map](../behavior/verification/topics.tsv) distinguishes catalog connections, related extensions and existing controls. A project count measures mentions of the topic. It cannot tell us which exact wording people used or how often a rule works. A trial can also address a broader concern such as lockfile policy.

**Scope matters.** A single-rule comparison can inform that rule. A group, all-stack screen or topic comparison stays at its original scope. Decision trials measure the next choice. Build trials measure the delivered result in the stated harness. A constrained runner can establish less than an unrestricted project task. Only completed, single-rule build or holdout comparisons count toward the measured-rule total. `stack-effects.mjs --catalog` includes these follow-ups. Its ordinary report retains the original detailed comparisons.

**Read both directions.** Before and after count passes on matched assignments. Gains include corrections of submitted mistakes and recoveries from cutoffs, invalid responses or unfinished work where known. Losses count every lost pass. If the split is unavailable the report gives only the known totals. Missing counts and costs are unknown. Repeats, reused cases, interrupted studies and their retained results can overlap. Do not sum them as independent observations or charges.

**Read the decision in context.** Advance means the next test was warranted. Hold and retire record insufficient support or a reason to stop. Keep records an editorial choice. Inconclusive records ambiguity. Planned and incomplete studies have no score. None of these records alone enables a rule or changes a [model profile](model-profiles.md).

## Record the next attempt

1. Follow the [trial protocol](README.md#log-a-trial). Write the treatment, trigger, alternatives, exact models, decision criteria, expected benefit and possible harm before running. Include a contrary case where following the instruction blindly would be wrong. Compare the same words in the project file and at the trigger if delivery is the question.
2. Set `ruleId` to the bundled rule you isolated. Use `agentTopics` with catalog IDs to connect wider concerns or record a topic-only study. For example, use `"ruleId": "python-env", "agentTopics": ["lockfile"]` for a test of a uv runner instruction. Omit `ruleId` when only testing the general concern. Add these fields before freezing the plan.
3. Give a follow-up its own folder. Use `follows` with the earlier `idea/trial-id`, or `replicates` with the earlier plan digest. The view also reads `profile.replicates`. A digest must identify a registered study, including when it only has a plan. A linked repeat of the same rule inherits the earlier topic tags when none are supplied. The registry preserves both records and orders predecessors first. It does not infer that a later result supersedes a different experiment.
4. Save the ordinary scorecard and per-model decisions. If a source review belongs to the design, register `"sourceReview": "prospective"` on the plan and include the attribution, report and work assessments for every condition. The earlier [scorecard](../interventions/uv-environment/trials/uv-pi-checks/result.json) illustrates the fields. Unregistered reviews remain exploratory. In each finding distinguish an observed error from a suspected explanation. State what would change the decision next time. Keep prompts, submitted text, private files and provider receipts outside the repository.
5. For older work with only summaries, place [agents.json](../interventions/uv-environment/trials/uv-policy-validation/agents.json) beside [history.md](../interventions/uv-environment/trials/uv-policy-validation/history.md). Give the original source, date or null, scope, rules, topics where applicable, stage, control, candidate, limits and each model’s finding, decision and next step. The six published replication summaries read counts directly from [their scorecard](stack-replications.csv). For other summaries include only known paired counts, as in [this group study](../interventions/agents-guidance/trials/commands/agents.json). Never reconstruct individual marks from totals.
6. Run `node research/trials/registry.mjs --agents --json` and check the specific rule, topic and model. The view checks rule identities, sources, count arithmetic and linked history. The [reader tests](agents.test.mjs) run with `node --test research/trials/agents.test.mjs`.
