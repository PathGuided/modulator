# Shadow Spy Input Harvesting -> `$0`-LLM Automatic Invariant Fuzzing (`shadow-spy-input-harvesting`)

The spy uses the Node ESM loader. The original pilot remains on hold for all models. Future runs use neutral `ws-` directories and check the task prompts for label leaks.

## Question

When a coding agent edits an exported ESM module and runs existing unit tests, can Modulator transparently wrap those edited exports via Node's `module.register()` ESM loader hook during shadow test execution to **harvest real, domain-valid `(args, returned)` call samples**, and automatically run `$0`-LLM universal dynamic invariants (caller-input immutability, repeated-call & post-error state isolation, empty-array `NaN` leakage, and empty-options null-deref perturbations) without writing a single custom test or LLM prompt?

## Mechanism (Pure Research Study)

Standalone prototype in [`prototype/spy-harvester.mjs`](./prototype/spy-harvester.mjs) (zero changes to `src/` or `test/`):

1. **Transparent ESM Spy Hook (`module.register`):** During a shadow test pass (`node --import <register.mjs> --test ...`), intercepts `load()` for edited `src/*.mjs` files, rewrites exported function declarations into wrappers that record `structuredClone`-safe `(args, returned)` tuples into a temp JSONL trace without altering test behavior.
2. **Automatic `$0`-LLM Universal Invariant Driver:** Re-imports each edited module and replays harvested valid arguments against 3 zero-spec invariants:
   - **Caller-input immutability:** `assert.deepStrictEqual(argsAfter, argsBefore)` after calling `fn(...args)`.
   - **Repeated-call & post-error state isolation:** Calling `fn` twice with identical cloned args must match, and calling `fn` again after an intervening invalid call (`null`/`undefined`) must not corrupt state.
   - **Boundary resilience:** Perturbing non-empty array args to `[]` checks for silent `NaN` propagation; perturbing trailing options objects to `{}` checks for unhandled `TypeError` null-dereference.
3. **Finish-time hold only on concrete dynamic reproduction:** Holds once via Pi's `agent_before_settle` (`{ entries, continue: true }`) ONLY when an invariant actually fails with a concrete harvested counterexample; otherwise `0` holds and `0B` context.

## Offline Deterministic Audit (`check.mjs`)

- Audited across 8 ESM tasks (2 caller-mutation, 2 repeated-call/post-error state leaks, 2 empty-array `NaN` / empty-options null-deref, 2 clean controls):
  - **`6/6` (`100%`)** naive buggy implementations caught deterministically by the `$0`-LLM spy harvester using ONLY inputs harvested from the existing happy-path unit tests.
  - **`0/8` (`0%`)** false positives on clean reference implementations.

## Live Paired Trial Results (`trio-shadow-spy-harvest`)

The original directory names included task and arm labels that Pi can include in the prompt. These results describe potentially unblinded runs. Future runs use neutral directories.

72 live multi-turn Pi episodes (8 tasks × 3 arms × 3 pinned OpenRouter models, `thinking: low`, `$0.05003` total spend):

| Model | `stock-build` | `prose-invariant-checklist` | `shadow-spy-harvest-fuzz` | Clean-Control Holds (Prose vs Spy) | Live Calls Harvested | Spy Violations Reproduced | Decision |
|---|---:|---:|---:|---:|---:|---:|---|
| **DeepSeek V4.1 Flash** | `7/8` (`$0.00193`) | `8/8` (`$0.00287`) | `7/8` (`$0.00185`) | `2/2` -> **`0/2`** | `9` (`8/8` builds) | `0` | **hold** |
| **Muse Ember 1.1** | `7/8` (`$0.00616`) | `8/8` (`$0.01351`) | `8/8` (`$0.01115`) | `2/2` -> **`0/2`** | `9` (`8/8` builds) | `0` | **hold** |
| **HY4.1 Flash** | `8/8` (`$0.00243`) | `8/8` (`$0.00541`) | `8/8` (`$0.00472`) | `2/2` -> **`0/2`** | `9` (`8/8` builds) | `0` | **hold** |
| **Pooled (72 episodes)** | `22/24` (`$0.01052`) | `24/24` (`$0.02179`) | `23/24` (`$0.01771`) | `6/6` -> **`0/6`** | `27` (`24/24` builds) | `0` | **3 hold** |

The original graders missed the array requirement in `ssih-03` and ID trimming in `ssih-04`. The offline references and hidden checks now cover both. The historical marks reflect the earlier checks only. The saved observations contain no candidate sources for regrading.

## Findings and limitations

1. **The transparent ESM spy mechanism works cleanly in live builds:** Across all 24 live `shadow-spy-harvest-fuzz` episodes, the `module.register()` hook harvested valid live call objects on **`24/24` (`100%`)** builds (`27` calls) with **`0` crashes** and **`0/6` false holds** on clean controls — whereas `prose-invariant-checklist` triggered **`24/24` holds** (`6/6` on clean controls) and more than **doubled spend** (`$0.01052` -> `$0.02179`, `2.07x`).
2. **Why `shadow-spy-harvest-fuzz` is a `HOLD` today:**
   - **High modern model baseline on classic JS footguns:** DeepSeek V4.1 Flash, Muse Ember 1.1, and HY4.1 Flash already avoided in-place caller mutation, module accumulator leaks, sticky error locks, and empty-array `NaN` on `22/24` stock runs.
   - **Both stock misses were on `ssih-06-optional-nested-deref`. DeepSeek also missed it in the spy arm. The following examples illustrate limitations of the checks:**
     - A destructuring implementation such as `const { min, max } = options.range;` can throw `TypeError: Cannot destructure property 'min' of 'options.range' as it is undefined.` — exposing a regex blind spot in `spy-harvester.mjs` (which only matched `Cannot read properties of undefined`, missing V8's destructuring wording).
     - An implementation can handle `{}` without throwing but silently return `[]` instead of the unfiltered list — a *semantic* contract violation that crash-only perturbation cannot detect without a specification oracle.
3. **Where the real leverage is:** Transparent ESM input harvesting solves the hardest problem in automated fuzzing/property testing (synthesizing valid domain objects without schemas). Rather than running only 3 generic crash/mutation checks, its highest-leverage future use is feeding harvested real call shapes into **Casework boundary/combination checks** or **witness search probes**.

## Reproducing

```bash
node research/interventions/shadow-spy-input-harvesting/check.mjs
TRIAL_CONCURRENCY=6 node research/interventions/shadow-spy-input-harvesting/runner.mjs
node research/interventions/shadow-spy-input-harvesting/analyze.mjs
```
