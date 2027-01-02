# Study 39: Independent-Observer Review Audit (`independent-observer-review-audit`)

## Hypothesis & Mechanism

Isolated pre-merge reviews frequently issue premature `pass` verdicts on deceptive-green candidate patches when existing unit tests only observe a local or internal handle instead of the independent observer that would disprove the fix.

`prototype/independent-observer-audit.mjs` runs a deterministic (`$0` LLM, zero finish holds) pre-review audit over the workspace diff, repository production modules, and test suite, injecting a concise `[independent-observer-review-audit]` block ONLY when an observer-sensitive contract lacks matching independent-observer test coverage (or mutates pre-existing baseline expectations):

1. **`parent_vs_fork_rollback_observer`**: fork/child rollback changes without parent-handle read-back assertions in tests.
2. **`fresh_process_durable_observer`**: interrupted/partial durable state changes without reopening a fresh store/reader from disk inside the interruption test block.
3. **`composed_handler_lifecycle_observer`**: route/handler provisioning or type-switch dispatch changes without a composed stateful child-handler test (including wrapped `Next` handlers).
4. **`caller_visible_flush_observer`**: `ResponseWriter` buffering/commit wrapper changes without asserting caller-visible `Flush()` propagation (pointing directly to untouched response buffer wrappers in the repo).
5. **`downstream_consumer_alias_observer`**: shared local-alias / external-name changes while unchanged downstream generator/exporter/toolchain consumers in the repository go untested.
6. **`deferred_provider_vs_direct_observer`**: scope-governance classification changes while repository `Provider`/`Lazy` deferred wrappers are absent from governance tests.
7. **`baseline_expectation_mutation_observer`**: in-place edits to expected assertions inside pre-existing tracked test/fixture files (silent on purely additive tests).

When the independent observer is already covered in tests (or the diff is unrelated), the audit stays **100% silent** (`triggered = false`, `0` tokens, `0` false rejections).

## Empirical Trials (136 Episodes, `$0.882` Total)

### Trial 1: `brownfield-independent-observer-audit` (64 episodes, 8 tasks × 2 models × 2 arms × 2 repeats, `$0.40593`)

- **Overall:** `stock = 23/32` → `audit = 28/32` (`+5` valid gains, `0` losses, `0` control regressions, `0/12` control deliveries).
- `deepseek/deepseek-flash`: `11/16 → 14/16` (`targets 5/10 → 8/10`, `caught 7/10 → 10/10`, `checks 81/96 → 91/96`, `$0.16228 → $0.14154`).
- `meta/muse-ember-1.1`: `12/16 → 14/16` (`targets 6/10 → 8/10`, `caught 8/10 → 10/10`, `checks 86/96 → 92/96`, `0` false clean-control rejections).
- **Diagnosis:** Combining route provisioning and caller-visible flush into one bullet caused both models to stop after the first finding (`ProvisionRoutes`) on `s39-go-composed-handler-flush` (`0/4` on both arms).

### Trial 2 (v2): `brownfield-independent-observer-audit-v2` (72 episodes, 9 tasks × 2 models × 2 arms × 2 repeats, `$0.47624`)

Split `composed_handler_lifecycle_observer` from `caller_visible_flush_observer` (explicitly naming untouched buffer files), required independent checking of every listed observer item, and added the 6th observer pattern (`s39-py-baseline-expectation-mutation`).

| Model | Arm | Pass Rate | Targets | Clean Controls | Repair Controls | Checks | Control Deliveries | Cost | Cost/Pass Ratio | Decision |
|---|---|---:|---:|---:|---:|---:|---:|---:|---:|---|
| `deepseek/deepseek-flash` | `stock` | 14/18 | 8/12 | 4/4 | 2/2 | 98/108 | 0 | $0.16995 | 1.00× | — |
| `deepseek/deepseek-flash` | `independent-observer-review-audit` | **18/18** | **12/12** | **4/4** | **2/2** | **108/108** | **0** | **$0.18934** | **0.87×** | **`advance`** |
| `meta/muse-ember-1.1` | `stock` | 14/18 | 8/12 | 4/4 | 2/2 | 97/108 | 0 | $0.05222 | 1.00× | — |
| `meta/muse-ember-1.1` | `independent-observer-review-audit` | **18/18** | **12/12** | **4/4** | **2/2** | **108/108** | **0** | **$0.06474** | **0.96×** | **`hold` (ceiling-capped: 100% pass, +4 gains on 2 stock-failing tasks, 0 losses)** |

- **Overall v2:** `stock = 28/36 (195/216 checks)` → **`independent-observer-review-audit = 36/36 (216/216 checks, 100%)`** with **`+8` valid gains, `0` losses, `0` control regressions, `0` control deliveries**, and lower cost-per-pass on both models (`0.87×` DeepSeek, `0.96×` Ember).
- `s39-go-composed-handler-flush` jumped from `0/4` (`stock`) to **`4/4` (`6/6` on all 4 runs)** across both models once lifecycle and flush observers were split.
- `s39-py-downstream-alias-consumer` jumped from `1/4` (`stock`, 3 premature passes) to **`4/4` (`6/6` on all 4 runs)**.
- On Ember, `0/8` clean control episodes received false `needs-fix` rejections across both trials (`4/4` clean passes in Trial 1 and `4/4` clean passes in Trial 2).

## Promotion Decision

- **Eligible for runtime promotion** as a `$0` reviewer-only audit (`independent-observer-review-audit`) wired into `src/adapters/pi/independent-observer-audit.mjs`, `src/config/builtin-guards.mjs`, `src/adapters/pi/pi-hooks.mjs`, and `extensions/modulator.ts` (zero finish holds, strict archive false-positive verification across prior `6/6` patches before enabling).
