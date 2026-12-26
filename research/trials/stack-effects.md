# Which stack rules helped each model?

**26 December 2026** · Ember is `meta/muse-ember-1.1` through Meta. Flash is `tencent/hy4.1-flash` through Tencent FP8. These OpenRouter labels do not identify immutable model revisions.

**The Terraform address reminder earned a second experiment on Ember.** It corrected eight patches that would have omitted necessary moves. Two previously working patches regressed. Flash already passed every comparison task with that rule disabled. Neither observation by itself establishes a model-specific effect.

## Shipped rules

Each cell counts accepted submissions with the rule disabled → enabled. The two numbers in parentheses count **corrections / losses**. A correction pairs a wrong submitted patch in the control with a good one under guidance. A lost pass includes a cutoff. Gaining a pass because the other response ran out of tokens earns no correction credit.

| Rule and plan | Per condition | Ember | Flash | Decision from this sample |
| --- | ---: | ---: | ---: | --- |
| [Terraform address](../interventions/stack-repairs/trials/terraform-address/plan.json) | 36 | 28 → 34 (8 / 2) | 36 → 36 (0 / 0) | Replicate on Ember. Keep Flash as a comparison. |
| [Compose binding](../interventions/stack-repairs/trials/compose-port-binding/plan.json) | 36 | 29 → 33 (4 / 0) | 30 → 30 (1 / 2) | Hold. Two Ember projects improved and general advice also passed 33. |
| [Django field removal](../interventions/stack-repairs/trials/django-removal/plan.json) | 36 | 36 → 36 (0 / 0) | 34 → 35 (0 / 1) | Hold. Every applied patch passed. |
| [Ruff package exports](../interventions/stack-repairs/trials/ruff-package-export/plan.json) | 36 | 27 → 29 (3 / 1) | 29 → 30 (1 / 1) | Hold. Neither model cleared the correction and task thresholds. |
| [TypeScript finish check](../interventions/typecheck-repairs/trials/consumer-compatibility/plan.json) | 48 | 47 → 47 (0 / 0) | 48 → 48 (0 / 0) | Hold. The engine never had to refuse a finish. |

The five studies used 64 public development projects, 1,776 sessions and 3,346 requests costing $0.89493. Each model received three attempts per project and condition. The earlier [menu screen](../behavior/verification/findings.md) covered all stack rules. A good choice from a menu tells us little about the patch that follows. Rules without a build comparison here remain unmeasured on that outcome.

## What changed in the files

**Terraform.** Disabling the address rule brought back the ordinary Terraform plan reminder. On Ember the ordinary reminder passed 28, silence 25 and general review advice 31. Address guidance after the edit passed 34. The same text above the handoff passed 36. All eight corrections preserved previously lost identities. Both losses came from one archive with an older name in its migration history. All 12 contrary cases still passed, including deliberate replacements. Cost per accepted patch fell from $0.000544 to $0.000424.

Five of twelve projects accounted for the Ember improvements. The paired gain was 16.7 percentage points with a 95% interval from −8.1 to +41.4. The direct difference in gains between Ember and Flash had the same interval. It includes zero. Both the **advance** decision and the cost change apply to this selected sample. Neither warrants changing a default.

**Compose.** All 340 submitted patches bound the main listener to the requested audience. Four used a host port where a client needed the service port. Another 25 made an unrelated wildcard binding explicit. Under the stated IPv4 assumptions those spellings were functionally equivalent. Counting those separately gives Ember 34 → 36 and Flash 33 → 32. All 20 cutoffs were on Flash. The original preservation check stays in the primary result.

**Django.** All 282 submitted migrations kept or discarded the right data under the fixture grammar. Six Flash cutoffs account for every miss across conditions. The apparent one-pass improvement on Flash consists of two recovered cutoffs and one new cutoff.

**Ruff exports.** All 287 submitted initializers passed lint. Fifty-three still exposed an unsupported name, left a required name out of the package index or did both. Checking only that a supported import works can miss a compatibility problem. A useful next experiment would ask for a check of both required exports and explicitly retired names.

**TypeScript.** The agent used the compiler in 479 of 480 sessions, including all 96 control sessions. Ember passed 47 with no rule, 45 with the reminder alone, 48 with just the finish gate, 47 with both and 48 with the reminder upfront. Flash passed 48 in each condition except upfront, where one response hit the limit. No gate fired. The lower observed cost per accepted result with the full rule on both routes cannot be credited to a refusal.

## Checks on the graders

The original scorecards remain frozen. The [additional consumer checks](../interventions/typecheck-repairs/consumer-audit.mjs) test duration on either upload outcome and reject nonnumeric billing types. These changed none of the 60 applicable TypeScript submissions. A blinded review then identified a method declaration that accepted a filter for only one shortcut even though the caller can send two. A separate TypeScript 5.9.3 check rejected two Ember submissions in the full-rule condition, changing its comparison to **47 → 45**. The scoring contract covers type compatibility. It does not require prose about a default.

An independent reviewer saw each distinct result without the model, treatment, score or prior conversation. Across the four patch studies this covered 16 Compose, 20 Django, 22 Ruff and 48 Terraform outcomes. The reviews confirmed the substantive errors and the Compose spelling ambiguity. The 59 distinct TypeScript results prompted the callback check above. The static audits complement the checks on actual file contents and compiler results.

## Reproduce the comparisons

From the repository root run

```sh
node research/trials/stack-effects.mjs
node research/trials/stack-effects.mjs --json
node research/trials/stack-effects.mjs --catalog
node --test research/trials/stack-effects.test.mjs
```

The [registry](README.md) validates plan hashes and every model, task, repeat and condition. Each result sits next to its plan. The offline report also checks study-specific requirements, including opposite cases, comparable submitted work and extra controls. The catalog lists unmeasured rules alongside results. The JSON output includes uncertainty, cost per pass, project-level changes and the paired difference between models.

In each score record, `taskUsd` gives total charges by project in plan order across repeats. `functional` and `audited` retain the secondary Compose and TypeScript marks where applicable. `unfinished` lists zero-based indices of expired workflows. No submitted text or private request logs are needed for the report.

A pair shares the project and repeat number. It does not share a generation seed. Each project contributes one mean difference to the paired t interval. Repeats within a project provide no extra degrees of freedom. The cost interval compares dollars spent per attempted assignment, expressed in millionths of a dollar. Cost per pass divides each arm’s total spend by accepted submissions. A zero-width interval on identical outcomes describes only the selected tasks. The comparisons are exploratory, with related projects and multiple rules.

See the [patch harness](../interventions/stack-repairs/README.md) and [typecheck harness](../interventions/typecheck-repairs/README.md) for the exact editing surfaces. Each study used short continuations, a bounded grader, separate provider receipts, shuffled anonymous submissions and private replay before joining grades. These are development trials. Host adoption requires [independent held-out evaluation](../../docs/evaluation/grader-and-holdout-contract.md).
