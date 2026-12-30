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

## Interpretation and limits

The recorded runs compare two bundles. The control approximates the earlier runtime. It selects up to five unverified Python tests alphabetically, omits the JavaScript selector hold, and shares the reviewer ledger with treatment. The original checklist call used an unsupported option. Both arms could receive falsification guidance from matrix rows, and the treatment checklist missed cues found only in the specification.

The corrected runner reserves that guidance for treatment and supplies the specification. The plans, observations, and scorecards describe the original runs. They cannot isolate the effect of a single prompt or establish the performance of the corrected runner.

## Runtime choices

The two models had different outcomes across eight paired tasks each. Earlier studies (#945 and #950) also informed which guards to enable.

- **Shared mechanisms**
  - Select tests across downstream subsystems and distinguish file constraints, existing suites, generated artifacts, and runtime behavior.
  - In the recorded Ember runs, selector holds fell from 4 to 2 and obligation refusals fell from 6 to 2. DeepSeek cutoffs fell from 2 to 0.
- **Prompt, review, and finish guards**
  - DeepSeek gained one final pass. Ember lost four, including two cases that passed before review and failed afterward (`fsrf-01` and `fsrf-04`).
  - The runtime excludes sprinters from the three new guards and limits single-polarity warnings to concurrent or multi-request isolation tasks.

## Verification

```bash
node research/interventions/f0-selection-retraction-and-falsification/check.mjs
node research/interventions/f0-selection-retraction-and-falsification/analyze.mjs --write
```

Live model execution in `runner.mjs` executes model-generated code and requires an externally isolated disposable sandbox (`MODULATOR_STUDY_SANDBOX=1`).
