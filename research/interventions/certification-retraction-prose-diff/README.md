# Certification Retraction & Spec-Prose Diff for Isolated Reviewers (Study 3)

## Motivation

In Microbenchmark 002, a rejected draft listed concurrent ASGI isolation. The accepted retry omitted it. Can a reviewer with two inspection calls catch missing requirements when shown the difference between drafts?

The baseline models the eight certification excerpts in `formatObligationEvidenceAuditBlock` in `src/junior-protocol.mjs`. The production packet also lists immutable initial obligations and can include fan-out checks. The study compares two synthetic excerpts. All six targets are absent from the accepted certification even before truncation, so the comparison cannot isolate the effect of the cap.

## Prototype ([`prototype/retraction-audit.mjs`](prototype/retraction-audit.mjs))

QuickJS-bundle safe, `$0`-LLM isolated-reviewer packet enrichment — **strictly `0` builder holds and `0` extra builder turns**:

1. **Reads supplied draft snapshots (`rejectedDrafts[]`)** and computes `retractedClaims = union(rejectedDrafts.cases) \ acceptedCert.cases`, distinguishing substantive retractions (`RETRACTED_FROM_DRAFT`) from benign duplicate/alias cleanups (`BENIGN_DRAFT_PRUNE`).
2. **Scans raw `SPEC.md` prose (`computeUnenumeratedSpecSignals`)** for high-signal requirement clauses (`concurrent`, `ASGI`, `isolation`, `thread-safe`, `ContextVar`, `re-export`, `public API`, `rollback`, `savepoint`, `override`, `generated`) absent from `acceptedCert.cases`.
3. **Priority-ranked 8-slot audit block (`formatRetractionProseAuditBlock`):** Uses eight slots, placing substantive retracted claims (priority 1), unenumerated spec signals (priority 2), and high-fan-in shared-test claims ahead of routine 1-to-1 rows.

## Blinded Paired Trial (`brownfield-blinded-retraction-audit`)

- **Design:** 8 blinded 16-requirement multi-module repositories in neutral `ws-` temp directories (`6` silently retracted / unenumerated defect scenarios buried at `R9..R14` + `2` complete baseline implementations with benign duplicate-alias draft pruning verified by independent executable oracles in `check.mjs`), 2 arms (`stock-obligation-audit` vs `retraction-prose-audit`), 2 production endpoints (`openrouter-meta/meta/muse-ember-1.1` and direct `deepseek/deepseek-flash`), isolated read-only Pi reviewer subsessions (`read`/`grep`/`find`, 2-tool-call spot-check budget), 32 episodes (`$0.04611` total spend, `0` builder turns).
- **Stock Pilot Calibration:** 4-task stock pilot passed `3/8` (`38%`, `0` cutoffs, `0` invalid JSON).

The frozen plan describes 12 requirements and targets R10–R12. The executed fixtures have 16 requirements and target R9–R14. The reviewer scores measure whether the verdict names the expected ID. Draft persistence and end-to-end production reviews were outside this trial.

### Results

| Model | Arm | Pass Rate | Defects Caught | Complete-Baseline False Alarms | Builder Extra Turns | Total Time | Spend | Decision |
| :--- | :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| `deepseek/deepseek-flash` | `stock-obligation-audit` | 2/8 (25.0%) | 0/6 | 0/2 | 0 | 64.7s | $0.02040 | baseline |
| `deepseek/deepseek-flash` | `retraction-prose-audit` | **7/8 (87.5%)** | **5/6** | **0/2** | **0** | **32.8s (-49.3%)** | **$0.01273 (-37.6%)** | **`advance` (+5 net)** |
| `meta/muse-ember-1.1` | `stock-obligation-audit` | 5/8 (62.5%) | 3/6 | 0/2 | 0 | 72.7s | $0.00848 | baseline |
| `meta/muse-ember-1.1` | `retraction-prose-audit` | **6/8 (75.0%)** | **4/6** | **0/2** | **0** | **38.8s (-46.7%)** | **$0.00451 (-46.8%)** | `hold` (+1 net) |

### Interpretation

Reviewers identified 9 of 12 omissions with the extra evidence and 3 of 12 with the baseline. Both arms approved all four complete cases. DeepSeek cleared the advancement threshold. Ember gained two cases and lost one. Validate the comparison with real draft history and the complete review packet before considering production use.

## Reproduction

```bash
node research/interventions/certification-retraction-prose-diff/check.mjs
node research/interventions/certification-retraction-prose-diff/runner.mjs --pilot
TRIAL_CONCURRENCY=4 node research/interventions/certification-retraction-prose-diff/runner.mjs
node research/interventions/certification-retraction-prose-diff/analyze.mjs
```
