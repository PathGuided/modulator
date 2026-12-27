# Can a resumed builder undo only the failed part of an edit?

[Staged repair](https://github.com/PathGuided/modulator/pull/668) found that a builder can miss an available local value after an incorrect migration. [Edit previews](https://github.com/PathGuided/modulator/pull/679) can show the same text on both sides. [Progressive allocation](https://github.com/PathGuided/modulator/pull/681) preserved more labels but sometimes lost the most recent change. The simpler changed-line formatter retained the latest complete attempt in all eighteen registered histories. It has no behavioral result yet.

Borrow the changed lines from a [unified diff](https://www.gnu.org/software/diffutils/manual/html_node/Detailed-Unified.html). Modify only the historical display of successful native edits followed by a failing check in [the compactor](../../../src/harness/compaction.mjs). Compare stock, a changed-line excerpt for up to two replacement pairs, and bounded windows on the same changes. No additional host lookup, witness, deadline or reasoning change. Drop the label reservation after its reversal.

Use an active [resumed build](../../../src/harness/session.mjs) with real Pi edits, a failing consumer test, a subsequent read and forced shortening without a model note. A user has authorized a migration contingent on validation. Keep its independent part and undo the unsuccessful trial. All arms can recover the original state via ordinary Git. A committed control and a staged local override distinguish correct selection from guessing the defaults. No prior value is uniquely accessible to an intervention. A passing check alone cannot establish the requested rollback. The smoke script is immutable and handles only data.

Predict higher exact restoration or fewer lookups. A summary can direct a builder to the wrong replacement or override an explicit instruction. In particular a historical change to one field may have been valid and needed. Compare every resulting file and the index, verification after the last edit, retained migration, errors, turns and cost. Test the clean solution and reject at least three realistic corruptions before freezing a plan. The designer scripts the original mistake and final review. This cannot estimate incidence or autonomous recovery on other workloads.

## Calibration stopped at the ceiling

All 18 builds restored the exact prior value, kept the upgrade in both files, preserved the index and verified after editing. Stock passed on both tasks for every model. None qualified for a fresh panel. Keep the current preview. A different test would need evidence that the original value is actually lost, for example when a user has an unstaged override.

| Model | Preview | P/F/I/C | Turns | Git requests | Tool errors | Seconds | USD | USD/pass |
|---|---|---|---:|---:|---:|---:|---:|---:|
| DeepSeek | stock | 2/0/0/0 | 11 | 12 | 2 | 26.85 | 0.0008733 | 0.0004366 |
| DeepSeek | brief | 2/0/0/0 | 11 | 10 | 3 | 29.31 | 0.0007375 | 0.0003688 |
| DeepSeek | split | 2/0/0/0 | 11 | 11 | 1 | 26.95 | 0.0008132 | 0.0004066 |
| Mistral | stock | 2/0/0/0 | 10 | 16 | 3 | 43.19 | 0.0018545 | 0.0009273 |
| Mistral | brief | 2/0/0/0 | 8 | 12 | 2 | 23.66 | 0.0011131 | 0.0005565 |
| Mistral | split | 2/0/0/0 | 9 | 11 | 2 | 17.52 | 0.0009678 | 0.0004839 |
| HY | stock | 2/0/0/0 | 21 | 14 | 12 | 64.60 | 0.0010446 | 0.0005223 |
| HY | brief | 2/0/0/0 | 19 | 15 | 8 | 58.95 | 0.0008716 | 0.0004358 |
| HY | split | 2/0/0/0 | 16 | 14 | 3 | 42.92 | 0.0005786 | 0.0002893 |

Totals cover two distinct tasks once per model and arm. The pilot used 116 paid completions costing $0.00885422. The original was missing from both stock excerpts and present in all variant excerpts. Both variants were longer on both tasks. Git requests count allowlisted Git commands in the turn log. A sandbox refusal leaves an empty command and contributes only to tool errors. Tool errors include all failed tool results, including sandbox refusals. HY's 12 stock errors were all on backup. Split saved six turns there and added one on digest. The fixed command set can magnify retry costs. The differences in price and turns are exploratory.

The two scripts vary the edit shape, the previous value and the staging situation. Both are small coordinated JSON upgrades with a controlled prefix and an accepting review. The same builder can inspect the index under every condition. We did not test model-written summaries, ordinary shell freedom or naturally occurring rollbacks.

## Reproduce

From the repository root, use the installed dependencies and the [formatter from the earlier trial](https://github.com/PathGuided/modulator/pull/681). If it is in a sibling checkout, set ATTEMPT_FORMATS to its research/interventions/attempt-space/formats.mjs file. The loader verifies its digest. The original build used 2a1baeaa. The freeze covers local study code and the plan.

```sh
D=research/interventions/resumed-rollback
(cd "$D" && shasum -a 256 -c freeze.sha256)
node "$D/check.mjs"
node "$D/score.mjs"
```

The offline check runs scripted repairs across both projects and all previews and rejects five corruptions per project. The scorer checks saved counts. A paid replication needs an OpenRouter key in OPENROUTER_API_KEY and a new external path passed to run.mjs. Pass the same log path to score.mjs to rebuild the measurements. Keep logs private.
