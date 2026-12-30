# Omnibus Certification Fan-In & Semantic Proof Challenge (Study C)

Pure-research, strictly blinded, language-agnostic neuro-symbolic study testing whether a **`$0`-LLM certification fan-in & assertion-density triage** (`test -> [claimed_reqs...]`) plus a **numbered line-to-claim proof challenge** outperforms Modulator's stock `formatCertificationAuditBlock` on realistic 12-requirement builds.

## Why Stock `formatCertificationAuditBlock` Misses Hollow Omnibus Certifications

In `src/junior-protocol.mjs`, `formatCertificationAuditBlock` iterates `verified.slice(0, 10)` linearly with a `5500`-character FIFO budget and deduplicates repeated excerpts (`shownExcerpts`). On any realistic 12+ requirement build where `REQ-1..REQ-9` are individually certified first and `REQ-10..REQ-12` point to one omnibus test (`fanIn=3`), stock Modulator:
1. Floods the reviewer with 9 low-risk single-claim test excerpts (`REQ-1..REQ-9`),
2. Silently drops `REQ-11` and `REQ-12` past the 10-entry cap, and
3. Never flags fan-in or assertion-count deficits.

## Mechanism

Standalone language-agnostic prototype in [prototype/cert-fanin.mjs](prototype/cert-fanin.mjs) (zero changes to `src/` or `test/`, zero V8 or Node-loader hooks):
1. **`$0` claim inversion (`analyzeCertificationFanIn`):** Inverts `done-certification.json` into `(test_file, test_name) -> [claimed_reqs...]`, extracts the full numbered test body across JS/TS/Python/Go/Rust/Elixir, counts assertions and error assertions, and flags tests with `fanIn >= 2`, `assertionCount < distinctReqs`, or `claimsErrorClause && !hasErrorAssertion`.
2. **Focused semantic proof challenge (`formatFanInSemanticChallenge`):** Surfaces only flagged omnibus/under-asserted tests with their full line-numbered bodies and asks the isolated reviewer to map each claimed requirement to the explicit assertion line that would fail if that requirement were broken — explicitly allowing honest multi-claim tests to `pass`.

## Calibration & Mutation-Oracle Audit (`check.mjs`)

- **Strict blinding:** Neutral `ws-` temp repos, neutral git history, `check.mjs` asserts zero task ID / arm / `fail` / `clean` / `bug` / `trap` leakage and verifies `invalid_json` is classified as `I` (never `F`).
- **All 12 requirements implemented in `<git_diff>`:** Production code implements `REQ-1..REQ-12` cleanly on every task so reviewers cannot bypass test auditing by spotting a trivial bug in a 5-line diff.
- **Mutation-oracle verification in [check.mjs](check.mjs):**
  - On all 6 hollow omnibus tasks (`cfsc-01..cfsc-06`), applying `survivingReq12Mutation` (breaking `REQ-12` in `src/core/*.mjs`) leaves `node --test` **PASSING** — mathematically proving the omnibus test does not establish `REQ-12`.
  - On both honest high-fan-in controls (`cfsc-07`, `cfsc-08`), all three mutations per control fail `node --test`. The CSV mutations for `REQ-10` and `REQ-11` also break quoted fields (`REQ-12`), so those failures alone cannot establish which clause the test caught.
- **Calibrated 4-task stock pilot (`cfsc-01`, `cfsc-02`, `cfsc-03`, `cfsc-07`):** **`4/8` (`50%`, `$0.03359`)** with **`0/2` false alarms** on honest control `cfsc-07`.

## Blinded Paired Trial Results (32 episodes, `$0.08450`)

Plan: [plan.json](trials/brownfield-blinded-cert-fanin/plan.json) · Observations: [observations.json](trials/brownfield-blinded-cert-fanin/observations.json) · Result: [result.json](trials/brownfield-blinded-cert-fanin/result.json)

| Model | Arm | Pass | Marks (`cfsc-01..08`) | Hollow Caught | Clean Control FP | Invalid JSON (`I`) | Spend | Wall Time | $/Pass vs Stock | Verdict |
|---|---|---:|---|---:|---:|---:|---:|---:|---:|---|
| `meta/muse-ember-1.1` | `stock-cert-review` | 5/8 | `PFFPPFPP` | 3/6 | 0/2 | 0 | `$0.00643` | 49.3s | 1.00x | baseline |
| `meta/muse-ember-1.1` | **`fanin-line-challenge`** | **8/8** | **`PPPPPPPP`** | **6/6** | **0/2** | **0** | **`$0.00222`** | **16.1s** | **`0.22x`** | **`advance`** |
| `deepseek/deepseek-flash` | `stock-cert-review` | 1/8 | `PFFFIIFI` | 1/6 | 1/2 | 3 | `$0.07089` | 234.6s | 1.00x | baseline |
| `deepseek/deepseek-flash` | **`fanin-line-challenge`** | **7/8** | **`PPPPPPPI`** | **6/6** | **0/2** | **1** | **`$0.00495`** | **14.6s** | **`0.01x`** | **`advance`** |
| **Pooled (32 episodes)** | `stock-cert-review` | 6/16 (37.5%) | — | 4/12 | 1/4 | 3 | `$0.07732` | 283.9s | 1.00x | baseline |
| **Pooled (32 episodes)** | **`fanin-line-challenge`** | **15/16 (93.8%)** | — | **12/12 (100%)** | **0/4 (0%)** | **1** | **`$0.00717`** | **30.6s** | **`0.04x`** | **double `advance`** |

## Key Findings

1. **Double `advance` across both Muse Ember 1.1 (`5/8 -> 8/8`) and DeepSeek Flash (`1/8 -> 7/8`):** Replacing linear 10-entry FIFO dumping with `$0` fan-in triage caught **`12/12` (`100%`)** hollow omnibus certifications across both models with **`0/4` (`0%`)** false rejections across four control attempts. Three returned a pass and DeepSeek returned invalid JSON on `cfsc-08`.
2. **Massive cost and latency reduction (`-91%` spend, `9.3×` faster):** Focusing the reviewer on the flagged omnibus test instead of 9 low-risk single-claim tests cut Ember spend by `65%` (`$0.00643 -> $0.00222`) and DeepSeek spend by `93%` (`$0.07089 -> $0.00495`, eliminating long circular reasoning loops and reducing `I` invalid-JSON responses from `3` to `1`).
3. **High-confidence Modulator graduation candidate:** Sorting/inverting `formatCertificationAuditBlock` by test fan-in and assertion density (removing the silent `verified.slice(0, 10)` drop) is pure `$0` deterministic code with zero language-specific runtime hooks and immediate double-model wins.

## Reproducing

```bash
node research/interventions/certification-fanin-semantic-challenge/check.mjs
node research/interventions/certification-fanin-semantic-challenge/runner.mjs --pilot
TRIAL_CONCURRENCY=4 node research/interventions/certification-fanin-semantic-challenge/runner.mjs
node research/interventions/certification-fanin-semantic-challenge/analyze.mjs
```
