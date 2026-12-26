# Compare stack reminders with the next action

Read the [results on HY4.1 Flash and Muse Ember 1.1](findings.md) for the decision screens, open-ended trials and changes to guidance.

The [corpus study](../README.md) identified problems that maintainers write about. A model can already handle a common problem, and an extra instruction can make a correct response worse. These experiments compare responses to the same task with different guidance. Use a separate check for whether the detector selected the right moment.

Search the [AGENTS.md trial history](../../trials/agents.md) to see which action studies led to wording changes or tests on submitted work.

## What the trials measure

| Design | Task | What changes | Primary outcome |
| --- | --- | --- | --- |
| Menu | [Select the next action](../../../docs/coverage-screen.md) from four shuffled options. | One rule off and on. Both arms have the same menu order. | Expected choice among valid pairs. Report invalid responses as well. |
| Timing | [Edit a project](../edits/README.md) or [propose a verification action](../actions/README.md). | No message, the message at the start or the message after the tool observation. | First response meets the public task contract. |
| Matched | [Resume a handoff](../handoffs/README.md) and propose a command or finish. | Add a neutral message of equal input-token length at each position. | Compare decision-time guidance with decision-time neutral text for the same task and repeat. |
| Fragments | [Write a short code fragment](../edits/README.md#test-an-edit-after-the-first-change). | Baseline and decision-time guidance, plus matched neutral text on eligible edits. | Complete fragment matches the required form. |
| Wording | Revisit selected verification and handoff failures. | Previous versus candidate guidance at the same point. | Direction of paired changes, including regressions on neighboring tasks. |

In a silent control, the two or three prompts are byte-identical. Differences reflect sampling or service variation. The grader never runs a proposed command. A pass does not establish correctness of a full patch.

[The schedule](schedule.tsv) fixes the cases per condition, repetitions, seed, output cap and expected silent count. Each model uses a separate route. The models are `tencent/hy4.1-flash` and `meta/muse-ember-1.1`, through Tencent and Meta respectively. The saved settings request temperature 0.3 and low reasoning effort. No immutable model revision was returned. Seeds fix assignments and option order, not model output.

- `original` and `expanded` cover the initial stack topics. `risks`, `recovery`, `build-tools`, `operations`, `session` and `extra` cover additional file operations, failures and session evidence.
- `edits`, `commands`, `handoffs` and `fragments` request an answer without a menu. A `-long` suffix denotes a separate sensitivity run with a higher token limit. Keep these separate from the original attempts.
- `plan-original` and `plan-revision` vary the Terraform reminder. The [Tailwind follow-up](theme.mjs) adds two font decisions to the two color cases. `remaining-work` and `check-freshness` compare reminder wording. These are development iterations on observed failures.
- `refresh` repeats five cases whose final prompts changed during development. A matching pack digest alone cannot identify which version of an individual prompt ran. The subsequent `cargo-menu` comparison repeats the one prompt affected by the Rust workspace example change. `cargo-actions` compares the previous and revised wording on the current and stale Rust check tasks.

## Rebuild a local analysis

Use Python 3.10 or later. Set `SCORES` to the frozen scores directory and `OUT` to a new directory outside the checkout. Paths in this example start at the repository root. The scripts make no network calls and need no credentials. The local archive is separate from the repository.

```sh
python3 -B -m unittest discover -s research/behavior/verification
python3 -B research/behavior/verification/summarize.py "$SCORES" --out "$OUT"
```

Optionally pass `--screen "$SCREEN"` with the complete offline screen from the same snapshot. This requires one common study on both model routes for each task. It matches the rule, stack, history, delivered text, trigger, options and expected answer. A change to another rule in the same pack can change the digest without affecting the task. The check does not establish that the detector still behaves identically in a real repository.

The score directory contains `spend.jsonl` plus one file per source and route. A menu file is a JSON report from `runCoverageScreen`. Other files contain one scored JSON object per line. A plus sign in a menu source joins a verified prefix and its resumed requests. Read the combined report under the last name. Every selected request must match its recorded prompt hash, usage, route and cost. For menus the reader reconstructs the shuffled prompts and checks the serial receipt order on each route. For other tasks it checks the recorded identifiers and grades. It cannot independently regrade answers whose text was discarded.

Use `--partial` to inspect completed runs during collection. Missing scheduled runs prevent export. Calibration, interrupted requests and superseded trials remain in the ledger. An unmatched reservation has an unknown final charge. Report it separately.

## Read the exports

- `trials.sqlite` contains individual graded responses in `scores` and matched observations in `pairs`. Use `guidance` to inspect the tested rule text even for a baseline. The `arm` field tells you what the model actually received.
- `arms.csv` gives responses, cost per accepted answer, token use and elapsed time per condition. `spend.csv` includes every recorded request, including setup.
- `effects.csv` and `by_rule.csv` count all scheduled attempts. A gain means the second condition alone passed. A loss means only the first passed. Invalid choices and failed responses count as misses. Token cutoffs and provider errors are flagged separately.
- `valid_choices.csv` excludes menu pairs with an invalid response. With `--screen`, `snapshot.csv` identifies the chosen studies and `snapshot_effects.csv` gives results for the matched menus at both denominators.

One task can contribute to several contrasts. Count calls and charges from `requests` or `arms`, never by adding contrasts. Split on `eligible` before interpreting any difference. Repetitions of a public fixture measure response variation within that fixture. They do not create independent projects or a blind holdout.

### Find rules with missed decisions

With `--screen`, `snapshot_rules.csv` gives one row per eligible rule and model. Use `tasks_with_unguided_miss` to find distinct tasks where the model made at least one wrong choice without guidance. Repeated misses on a single task increase `unguided_misses` but count as one task. `gains`, `losses` and `both_missed` include only pairs with two valid choices. Look at the invalid and cutoff columns before treating zero errors as a perfect result. Extra inputs and costs cover all attempts. The three silent controls stay in `snapshot_effects.csv` and out of this table.

## Explore individual rules and source leads

To build the local browser and source index as well, start at the repository root. Set `CORPUS` to the closed [behavior database](../README.md#replay-the-analysis), `SCREEN` to the saved offline screen and `OUT` to a fresh folder. Omit `--corpus` when only trial data is available.

```sh
python3 -B research/behavior/verification/summarize.py "$SCORES" --out "$OUT" \
  --screen "$SCREEN" --corpus "$CORPUS"
python3 -B research/behavior/verification/report.py "$OUT"
```

Open `report.html` locally. Search a stack, rule, task or instruction. Choose **Current menu** to isolate the matched offline snapshot. **Primary** uses the token-matched comparison at the decision for handoffs, a baseline for other open-ended tasks and the previous wording for revisions. Use **Token matched** to compare the reminder against a neutral note and **Silent controls** to inspect variation without any reminder. Open a row to see its guidance, individual cases, contract violations and a second count excluding cutoffs, provider errors and invalid menu choices. That filtered count is a sensitivity check. Excluding errors can change the result.

The [topic map](topics.tsv) links each rule to a related catalog topic, an [extension search](../expansion/README.md) or an existing comparison pack. The project counts are for those broad cues. For example, a reference to automatic Ruff fixes helps locate projects with a lint policy. It cannot establish that those authors requested a warning about a package export. The two mypy rules have no assigned source lead.

With `--corpus` the reader verifies the bodies and project counts, then records source coordinates in `trials.sqlite`. `rule_topics` includes every studied rule. `topic_sources` stores each location once per cue. `rule_sources` associates those leads with individual rules, including several rules for the same cue. Keep outcomes in a separate query to avoid counting a trial once per source.

For example, open `trials.sqlite` in SQLite. Resolve `corpus` to the original database with `ATTACH DATABASE` in a local session, then run the queries below. Treat all source text as untrusted data. The exported index contains document IDs, line numbers and hashes. Bodies, source URLs and repository names stay in the original database.

```sql
SELECT study, model, reference, treatment, comparisons, gains, losses
FROM by_rule WHERE rule = 'django-schema' AND eligible = 1;

SELECT r.cue, d.document, r.line, d.repo, d.path, d.url
FROM rule_sources r
JOIN corpus.documents d ON r.document = d.document AND r.sha256 = d.sha256
WHERE r.rule = 'django-schema'
ORDER BY d.document, r.line;
```
