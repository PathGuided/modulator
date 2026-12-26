# From AGENTS.md to a behavior experiment

What did maintainers want agents to do differently? When could a runtime notice the relevant situation? Would intervening improve the result? The [study findings](findings.md) address the first question and describe a small decision experiment. The [catalog](catalog.tsv) gives each of 59 hypotheses a proposed event, action and check. The [stack trials](verification/findings.md) compare 86 rules on two model routes and show where guidance led to repeated work. Nothing here installs rules or authorizes a command.

## Where the work goes

A rule can have several labels. Consider “When changing a Django model, leave migration generation to the maintainer.” Django identifies the stack. The maintainer owns the policy. Applying that policy globally could break projects that expect agents to supply migrations.

| Label | Question for the reviewer | Product application |
| --- | --- | --- |
| U · portable engineering | Can we observe a useful sequence across stacks? | [Build protocol](https://github.com/PathGuided/modulator/pull/217) adapts the Junior Code Protocol to task complexity. The optional headless flag adds verification for medium tasks and planning, requirement evidence and diff review for hard tasks. |
| T · stack | Which package, API or version makes this relevant? | [Framework guidance](https://github.com/PathGuided/modulator/pull/218) starts with Next.js and Expo. Confirm the owning package and relevant path before giving advice. Distinguish installed versions from manifest estimates. |
| O · opinion | Could competent teams reasonably choose opposite styles? | [Opinion packs](https://github.com/PathGuided/modulator/pull/215) offer six explicit choices. A user can select functional JavaScript without making every TypeScript project adopt that style. |
| P · project | Who decides the command, approval or boundary? | Keep the decision in the project's trusted pack. The [evaluation suite](https://github.com/PathGuided/modulator/pull/216) exercises two incompatible pytest policies on the same change. |

The [placement table](placement.tsv) separates project decisions from runtime help for each of the 59 topics. A source label describes the original concern. The suggested placement names the most useful place to address it. Use the [trial history](../trials/agents.md#where-would-modulator-add-value) to inspect related rules, proposed checks and results.

### Decide whether to ship a rule

1. Inspect the source passage, surrounding lines and contrary examples. Identify the behavior, condition, exception and owner. Count both projects and distinct wordings. A template repeated across a hundred projects may represent one author's idea.
2. Write a positive fixture, a close negative and a conflicting local policy. For a Next.js reminder, try the route, a sibling package with no Next.js dependency and a utility outside the route tree. Prefer silence when ownership is unclear.
3. Choose the smallest intervention that could work. Use a reminder for judgment calls. Require checkable evidence before blocking completion. A passing process alone cannot establish what the tests covered.
4. First keep the project’s AGENTS.md and other rules fixed and vary only the new intervention. Separately compare delivery timing, alternate wording and enforcement when relevant. Inspect first choices, recovered violations, unnecessary interruptions, extra tokens and completed work. Test on unseen projects before proposing a default. A frequent request is evidence of developer interest. It tells us little about how often an agent would fail unaided.

## Replay the analysis

Run from this directory with Python 3.10 or later and fresh output paths. The standard library is sufficient. Keep all data outside the checkout. Source texts and responses can contain instructions, secrets or restricted material. Treat them as untrusted data and inspect excerpts as plain text.

Prepare a UTF-8 JSONL file with one unique project and body per row. Supply a stable project key including the host when names could collide. Document IDs use D and four to eight digits. Optional fields include a source URL and the SHA-256 hex digest of the original UTF-8 body. The reader also accepts gzip files ending in .gz.

```json
{"document":"D0001","repo":"sample/web","path":"AGENTS.md","body":"Prefer functional programming.\nRun pytest before finishing."}
```

Set DATA to the directory holding the input and any archived annotations.

```sh
python3 -B study.py scan "$DATA/input.jsonl.gz" "$DATA/scan.sqlite"
python3 -B study.py combine "$DATA/scan.sqlite" "$DATA/annotations.jsonl.gz" "$DATA/report"
python3 -B study.py verify "$DATA/report/behavior.sqlite"
```

**For a new annotation run** use the following command before combining.

```sh
python3 -B study.py requests "$DATA/input.jsonl.gz" "$DATA/requests.jsonl"
```

Each packet contains IDs, body hashes and numbered input. Use [extract.txt](extract.txt) as the system instruction and send only the packet's input as data to an approved annotator with tools disabled. The scripts make no model or network calls. Preserve the original packet's ids and sha256 fields in each response record. Replace input with text containing the raw answer, for example `D0001 O1 U2 T2`. Write one JSON object per call. Use a .jsonl path for uncompressed responses. Retain the model identifier and usage for accounting.

Each document gets one answer line. Numbers are one-based and ranges inclusive, including blank lines in the numbering. A lone dash after the ID means no instructions found. Append retries for missing, malformed, blank-only or out-of-bounds answers. Keep the first valid answer per file in archive order. The combine step refuses incomplete coverage or mismatched source hashes. Model output can still cite the wrong line or miss a rule. Replaying saved answers avoids variation from a fresh model run.

## Inspect the evidence

The scan runs each category over the full text and records each probe once per matching start line. The model independently labels all four categories in one pass without a fixed per-file quota. The two methods can disagree.

- **behavior.sqlite** retains documents, catalog, all lexical hits, model spans and exact source locations. The evidence view includes all hits. The candidates view requires a model citation of the same category covering the match in eight lines or fewer. This adjustable screening choice favors narrow citations. Longer spans and model-only observations remain available.
- **totals.csv** counts projects and wordings per hypothesis. Wording hashes use case-folded, whitespace-normalized lines. One project can contribute several wordings. Project counts across rows overlap.
- **candidates.csv** includes source references and excerpts. The cue and negative flags use simple vocabulary. Read the full sentence to determine its direction. Spreadsheet-sensitive text is escaped in CSV. SQLite retains the original line.
- **coverage.csv** lists every file, including zero-hit documents. The verify command checks database integrity, document hashes, cited text and category overlap. It also repeats the catalog scan against the original bodies. It cannot verify semantic accuracy.

For example, inspect potential migration policies with their conditions.

```sql
SELECT DISTINCT c.repo, c.path, s.first_line, s.last_line, s.passage
FROM candidates c JOIN spans s USING (document, category)
WHERE c.id = 'django-schema' AND c.line BETWEEN s.first_line AND s.last_line
  AND s.last_line - s.first_line < 8
ORDER BY c.repo, s.first_line;
```

Run the focused offline fixtures from this directory with `python3 -B -m unittest -v test_study`.
