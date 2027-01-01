# Study 38 · Post-Panic Operator-Replacement Sibling Sweep (`post-panic-operator-sibling-sweep`)

## Motivation
When a runtime panic or `TypeError` occurs during pre-review implementation (for example, Go `comparing uncomparable type`, Python `unhashable type: 'dict'/'list'`, or JS `Do not know how to serialize a BigInt` / `Converting circular structure to JSON`), builders frequently replace the failing operator or serializer in the failing test or newly written helper (`a.Type() != b.Type()` → `!a.Type().Equals(b.Type())`, `seen.add(x)` → `seen.add(canonical_key(x))`, `JSON.stringify(x)` → `safeJson(x)`), see the test suite turn green, and leave an identical earlier line in another modified production file untouched.

## Mechanism (`$0`-LLM, Reactive, Zero Blanket Bans)
`prototype/panic-operator-sweep.mjs` watches failed shell commands for runtime comparison, hashing, or serialization panics. Strictly within a bounded turn window after an observed panic, if a subsequent edit swaps a panicking operator/call form to a semantic replacement (`.Equals`/`.Equal`/`reflect.DeepEqual`, canonical key wrapper, or safe JSON serializer), it scans all session-modified production files for remaining occurrences of the old expression and appends one concise note naming those lines while explicitly warning the builder to leave genuinely comparable reflection/scalar comparisons intact.

## Prospective Paired Results (128 Episodes Across 2 Trials, `$0.22456`)

### Trial 1 (`brownfield-post-panic-operator-sweep`, 64 episodes, `$0.10938`) — `hold`
- `deepseek/deepseek-flash`: `6/16 → 10/16` (`+6/-2`, `ctrl=4/4`, `delivered=5`)
- `meta/muse-ember-1.1`: `8/16 → 11/16` (`+5/-2`, `ctrl=4/4`, `delivered=4`)
- Diagnosis: Every episode where the sweep fired passed (`9/9`), but Node 24 test-runner serialization diagnostics (without adjacent `TypeError:` prefix) and Go `reflect.DeepEqual` replacements were missed by v1's regexes.

### Trial 2 (`brownfield-post-panic-operator-sweep-v2`, 64 episodes, `$0.11518`) — **Double `advance`**
- **`deepseek/deepseek-flash`: `advance`** — `6/16 → 14/16` (`targets 2/12 → 10/12`, `checks 72/96 → 91/96`, `+8` valid gains, `5` improved tasks, `0` losses, `4/4` safety controls preserved, `0.57x` cost/pass).
- **`meta/muse-ember-1.1`: `advance`** — `6/16 → 15/16` (`targets 2/12 → 11/12`, `checks 71/96 → 94/96`, `+9` valid gains, `6` improved tasks, `0` losses, `4/4` safety controls preserved, `0.62x` cost/pass).

## Promotion Decision
**Eligible for runtime promotion on both DeepSeek and Ember profiles** (`src/adapters/pi/panic-operator-sweep.mjs`, wired into `pi-hooks.mjs` as a zero-hold reactive post-edit note with `audit_decision` telemetry).
