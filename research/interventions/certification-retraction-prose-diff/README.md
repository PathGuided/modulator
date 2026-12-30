# Certification Retraction & Spec-Prose Diff for Isolated Reviewers (Study 3)

## Motivation

In Microbenchmark 002 (`run-2026-12-30`), two silent omission failure modes bypassed isolated reviewers:

1. **Django T18 / T79–84:** Ember's first certification draft (`T79`) listed 34 cases including concurrent ASGI isolation, which failed format/matrix checks. On retry (`T84`), Ember submitted 27 cases **silently dropping isolation** — and Modulator accepted the reduced certification, hiding isolation from four subsequent reviews.
2. **Linear `.slice(0, 8)` FIFO truncation (`src/junior-protocol.mjs:1101`):** `formatObligationEvidenceAuditBlock` caps reviewer audit output at the first 8 accepted claims linearly, systematically dropping later requirements (`R9..R16`) while filling the reviewer's window with low-risk 1-to-1 excerpts.

## Prototype ([`prototype/retraction-audit.mjs`](prototype/retraction-audit.mjs))

QuickJS-bundle safe, `$0`-LLM isolated-reviewer packet enrichment — **strictly `0` builder holds and `0` extra builder turns**:

1. **Persists rejected certification drafts (`rejectedDrafts[]`)** and computes `retractedClaims = union(rejectedDrafts.cases) \ acceptedCert.cases`, distinguishing substantive retractions (`RETRACTED_FROM_DRAFT`) from benign duplicate/alias cleanups (`BENIGN_DRAFT_PRUNE`).
2. **Scans raw `SPEC.md` prose (`computeUnenumeratedSpecSignals`)** for high-signal requirement clauses (`concurrent`, `ASGI`, `isolation`, `thread-safe`, `ContextVar`, `re-export`, `public API`, `rollback`, `savepoint`, `override`, `generated`) absent from `acceptedCert.cases`.
3. **Priority-ranked 8-slot audit block (`formatRetractionProseAuditBlock`):** Uses the exact same 8-item cap as `src/junior-protocol.mjs:1101`, placing substantive retracted claims (priority 1), unenumerated spec signals (priority 2), and high-fan-in shared-test claims ahead of routine 1-to-1 rows.

## Blinded Paired Trial (`brownfield-blinded-retraction-audit`)

- **Design:** 8 blinded 16-requirement multi-module repositories in neutral `ws-` temp directories (`6` silently retracted / unenumerated defect scenarios buried at `R9..R14` + `2` complete baseline implementations with benign duplicate-alias draft pruning verified by independent executable oracles in `check.mjs`), 2 arms (`stock-obligation-audit` vs `retraction-prose-audit`), 2 production endpoints (`openrouter-meta/meta/muse-ember-1.1` and direct `deepseek/deepseek-flash`), isolated read-only Pi reviewer subsessions (`read`/`grep`/`find`, 2-tool-call spot-check budget), 32 episodes (`$0.04611` total spend, `0` builder turns).
- **Stock Pilot Calibration:** 4-task stock pilot passed `3/8` (`38%`, `0` cutoffs, `0` invalid JSON).

### Results

| Model | Arm | Pass Rate | Defects Caught | Complete-Baseline False Alarms | Builder Extra Turns | Total Time | Spend | Decision |
| :--- | :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| `deepseek/deepseek-flash` | `stock-obligation-audit` | 2/8 (25.0%) | 0/6 | 0/2 | 0 | 64.7s | $0.02040 | baseline |
| `deepseek/deepseek-flash` | `retraction-prose-audit` | **7/8 (87.5%)** | **5/6** | **0/2** | **0** | **32.8s (-49.3%)** | **$0.01273 (-37.6%)** | **`advance` (+5 net)** |
| `meta/muse-ember-1.1` | `stock-obligation-audit` | 5/8 (62.5%) | 3/6 | 0/2 | 0 | 72.7s | $0.00848 | baseline |
| `meta/muse-ember-1.1` | `retraction-prose-audit` | **6/8 (75.0%)** | **4/6** | **0/2** | **0** | **38.8s (-46.7%)** | **$0.00451 (-46.8%)** | `hold` (+1 net) |

### Key Takeaways

1. **3× defect catch rate (`3/12 -> 9/12`) at `-40.3%` lower API spend and `-47.9%` faster review latency (`0` builder turns):** Putting retracted claims and unenumerated high-signal spec clauses at priority 1–2 lets the isolated reviewer jump straight to the suspect file instead of sampling blindly past the `.slice(0, 8)` FIFO cutoff.
2. **Zero false alarms (`0/4` across both models):** Benign duplicate-alias draft cleanups (`crpd-07`, `crpd-08`) were classified as `BENIGN_DRAFT_PRUNE` and approved `4/4` times.
3. **Production recommendation:** Graduate rejected-draft persistence and priority-ranked retraction + unenumerated-spec-signal sorting directly into `formatObligationEvidenceAuditBlock` (`src/junior-protocol.mjs:1101`) — strictly `0` builder holds/turns.

## Reproduction

```bash
node research/interventions/certification-retraction-prose-diff/check.mjs
node research/interventions/certification-retraction-prose-diff/runner.mjs --pilot
TRIAL_CONCURRENCY=4 node research/interventions/certification-retraction-prose-diff/runner.mjs
node research/interventions/certification-retraction-prose-diff/analyze.mjs
```
