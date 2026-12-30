# F0 Selection Diversity, Obligation Dispatch, Retraction Audit & Falsification Contracts

Integrated end-to-end build + isolated-review paired evaluation combining the four post-Microbenchmark 002 runtime upgrades across 8 multi-package Python 3 and Node.js v24 ESM brownfield repositories (`40` independent `REQ-*` oracle clauses, `24` offline mutants rejected in `check.mjs`):

1. **Downstream Selector Provenance & Subsystem Diversity (`src/adapters/pi/rothermel-verify.mjs`):** Scans `[...seeds, ...prioritizedSources, ...fastUnitTests, ...otherSources, ...slowTests]` (`2,200` cap) so large test suites never starve intermediate consumer sources (`conan/tools/cmake/*`), extends fast unit-test discovery to 3 hops with `Mock`/diff-symbol tie-breaking, and selects round-robin across consumer subsystem directories.
2. **4-Way Obligation Evidence Dispatch & Wrapper Equivalence (`src/junior-protocol.mjs`):** Dispatches `immutability_invariant` (*"never modify `go.mod` / `pyproject.toml`"*) silently via `git diff` (`0` builder turns when clean), requires `HEAD`-tracked provenance for `existing_suite_obligation` (*"existing relevant test subsets pass"*), merges `git status --porcelain` shell-written tests into obligation coverage, and normalizes benign `timeout`/`time`/`nice`/`env` wrappers in `last_run_command`.
3. **Zero-Turn Certification Retraction & Spec-Signal Audit (`src/junior-protocol.mjs`, `extensions/modulator.ts`):** Preserves rejected certification drafts (`parsedDraft`) and surfaces silently dropped claims (`rejectedDrafts \ acceptedCertification`) and unenumerated high-risk spec signals in isolated review with risk-ranked excerpt prioritization.
4. **Discriminating Falsification & Public Package-Root Contract Audit / Gate (`src/adapters/pi/falsification-contract-audit.mjs`):** Detects missing public package/crate root re-exports (`src/lib.rs`, `__init__.py`, `package.json` `exports` / `src/index.*`) and single-polarity blanket-rejection concurrency tests.

## Live Paired Multi-Turn Build + Isolated-Review Trials (`32` Episodes)

| Trial | Model | `main-post-pr946` (Control) | `f0-selection-retraction-and-falsification` (Treatment) | Primary Delta | Decision |
|---|---|---:|---:|---:|---|
| `deepseek-f0-selection-retraction-and-falsification` | `deepseek/deepseek-flash` (`deepseek/official`) | **4/8** (`F0 4/8`, clauses `28/40`, cutoffs `2`, baselineOK `6/8`, `$0.2393`/pass) | **5/8** (`F0 5/8`, clauses **`37/40`**, cutoffs **`0`**, baselineOK **`8/8`**, `$0.2314`/pass) | **`+1 / -0`** (`+9` F0 & final clauses, `2 -> 0` cutoffs) | **`advance`** |
| `ember-f0-selection-retraction-and-falsification` | `meta/muse-ember-1.1` (`meta` pin) | **7/8** (`F0 7/8`, clauses `39/40`, cutoffs `0`, obligation refusals `6`, rothermel holds `4`) | **3/8** (`F0 5/8`, clauses `31/40`, cutoffs `1`, review spoils `2`, obligation refusals `2`, rothermel holds `2`) | `+0 / -4` (`-2` F0 clauses, `-8` final clauses from `2` post-F0 review spoils) | **`retire`** (trait-exclude sprinters) |

## Synthesis & Runtime Trait Graduation

Cross-referencing this 32-episode full build+review study with the single-mechanism Wave 1 (`#945`, 64 episodes) and Wave 2 (`#950`, 80 episodes) studies isolates a sharp behavioral split between `marathoner` DeepSeek Flash and `sprinter` (`deferential`) Muse Ember 1.1:

- **Universal zero-noise `$0` plumbing (shipped across all models):**
  - Subsystem-diverse 2,200-cap downstream test selection (`5/8 -> 8/8` `advance` on DeepSeek and `8/8` non-regressing on Ember in `#945`; reduced Ember `rothermelHoldsFired` `4 -> 2` here).
  - 4-way obligation evidence dispatch, silent `git diff` immutability, `HEAD` existing-suite provenance, `git status` test discovery, and `timeout` wrapper equivalence (`4/8 -> 8/8`, `-33.6%` turns, `0` cutoffs on Ember in `#945`; reduced Ember `obligationGateRefusals` `6 -> 2` and eliminated both DeepSeek cutoffs `2 -> 0` here).
- **Marathoner-scoped prompt/review/hold guards (`excludeTraits: { buildTempo: ['sprinter'] }`):**
  - On marathoner DeepSeek Flash, `certification-retraction-audit`, `falsification-contract-audit`, and `falsification-contract-gate` advanced cleanly (`+1/-0`, F0 clauses `28/40 -> 37/40`, `0` review spoils).
  - On deferential sprinter Ember 1.1, extra matrix checklists and reviewer audit warnings triggered phantom `needs-fix` review rounds that spoiled two `5/5` F0 builds (`fsrf-01` and `fsrf-04`), and synchronous `budget` `assert.throws` tests produced `singlePolarityTests` noise (`fsrf-03`, `fsrf-05`).
  - Accordingly, `src/config/builtin-guards.mjs` sets `excludeTraits: { buildTempo: ['sprinter'] }` on `certification-retraction-audit`, `falsification-contract-audit`, and `falsification-contract-gate`, and `falsification-contract-audit.mjs` scopes single-polarity checks strictly to concurrent/multi-request isolation tasks while delivering a 1-shot `0`-hold note on the first green test run (`#950` Study 4 Arm A).

## Verification

```bash
node research/interventions/f0-selection-retraction-and-falsification/check.mjs
node research/interventions/f0-selection-retraction-and-falsification/analyze.mjs --write
```

Live model execution in `runner.mjs` executes model-generated code and requires an externally isolated disposable sandbox (`MODULATOR_STUDY_SANDBOX=1`).
