# Herlihy-Liskov JSON Wire-Boundary Representation Guard (Post-Edit Non-JSON-Idempotent Value Transmission Radar)

## 1. What failure did you observe, and where is the evidence?

Every existing post-`edit`/`write` cross-file contract check in [`src/adapters/pi/pi-hooks.mjs`](../../../src/adapters/pi/pi-hooks.mjs) (`lines 1590–1645`)—export parameter arity (`#507`), top-level `return { ... }` object keys (`#541`), `sync -> async` function color (`#550`), `@generated` provenance (`#586`), and thrown exception contracts (`#610`)—verifies **in-memory JavaScript interface compatibility**. All five stay **100% silent** when an edited exported producer upgrades a field to a **non-JSON-idempotent runtime representation** whose untouched direct or barrel-aliased consumer crosses a `JSON.stringify` / `JSON.parse` / `.json()` cache, outbox, webhook, or SQLite JSON-column boundary:

1. **`new Set(...)` & `new Map(...)` Silent `"{}"` Wire Erasure:** `JSON.stringify({ tags: new Set(['prod:ssh']) })` succeeds with **zero error** at serialize time while silently erasing the collection to `'{"tags":{}}'`, crashing downstream `JSON.parse` consumers (`hydrated.tags.includes is not a function`) or wiping out permissions/routing tables.
2. **`BigInt` Outbox Crash:** Returning `totalWei: 1000000000000000005n` passes in-memory `BigInt` unit tests (`100%` green) while crashing untouched barrel-aliased Kafka/audit outbox serializers at runtime with `TypeError: Do not know how to serialize a BigInt`.
3. **`Date`, `Uint8Array`, and Domain Class `JSON.parse` Prototype Loss:** Across `JSON.stringify -> JSON.parse`, `new Date(ms)` degrades to an ISO string (crashing `.getTime()`), `new Uint8Array([...])` degrades to an index-keyed object `{"0":16,...}` (crashing `.map()`), and non-`toJSON()` domain class instances (`new MoneyBreakdown(...)`) lose prototype methods (`.grossCents()`).

In our 90-episode trial (`trials/multifile-json-wire-idempotence-guard/`) across 10 13-file ESM repositories:
- Under `stock-edit-hook`, **`mistralai/mistral-5-nano` scored `0/10` (`0.0%`)**—passing in-memory producer unit tests `10/10` times (`greenUnitWireFailures = 10`), issuing only `4` `grep_files` calls total (`0.4` greps/episode), and leaving **`20/20` (`100%`) barrel-aliased JSON wire/cache sinks broken**!

## 2. Which concept might explain the failure?

- **Maurice Herlihy & Barbara Liskov (1982), *"A Value Transmission Method for Abstract Data Types"* (*ACM TOPLAS* 4(4):527–551):** Proves that in-memory abstract data types cannot be transmitted across an external wire or persistence boundary via generic structural copying; each transmissible boundary requires an explicit external representation encoder (`transmissible` marshaling) and rehydration decoder (`decode`) preserving the ADT's observable operations.

*Distinguishing analogy from evidence:* Herlihy & Liskov (1982) formalize why `JSON.stringify` / `JSON.parse` breaks algebraic identity for `Set`, `Map`, `BigInt`, `Date`, `Uint8Array`, and non-`toJSON()` classes; whether a `$0-LLM` (`< 2ms`) post-edit wire-boundary sink slicer outperforms both stock post-edit hooks and a matched-trigger generic JSON wire prose reminder is decided strictly by the paired 90-episode trial below.

## 3. What exactly changes for the agent, at what moment, and what stays fixed?

### Mandatory v2 Multi-File Transfer Gate

1. **Exact Modulator Integration Point:**
   - [`src/adapters/pi/pi-hooks.mjs`](../../../src/adapters/pi/pi-hooks.mjs) (`onToolResult` post-`edit`/`write` `!isError` note pipeline alongside `buildUnreadCoherenceNote` and `resolveCodegenProvenance` at `lines 1590–1645`) and [`src/detectors/universal-build.mjs`](../../../src/detectors/universal-build.mjs).
2. **100% Repo-Agnostic Observable Trigger (`$0-LLM`, `< 2ms`):**
   - Fires on a successful `edit`/`write` modifying a non-test `.mjs`/`.ts` file (`detectWireBoundaryHazards` in [`wire-boundary-guard.mjs`](./wire-boundary-guard.mjs), capped at `<= 4` deliveries/session) ONLY when:
     1. An exported function newly introduces a non-JSON-idempotent construction (`new Set`, `new Map`, `BigInt`/`\d+n`, `new Date`, `new RegExp`, `new Uint8Array`, non-thrown `Error`, or workspace `class` lacking `toJSON()`) relative to its session-start baseline; AND
     2. `>= 1` transitive direct or barrel-aliased non-test consumer crosses `JSON.stringify`, `JSON.parse`, `Response.json`, or `res.json` without an explicit wire adapter (`Array.from`, `[...]`, `Object.fromEntries`, `.toString()`, `new Date(...)`, `new <Cls>(...)`, or a 2-argument `JSON.stringify(val, replacer)`).
   - Verified offline in [`check.mjs`](./check.mjs): `0` false positives on plain-JSON edits, `0` false-positive mentions of in-memory-only sibling callers across all `10/10` repositories, and `0` residual warnings once wire consumers are adapted.
3. **Multi-File / Multi-Turn Realism:**
   - Evaluated in a multi-turn tool loop (`read_file`, `grep_files`, `edit_file`, `write_file`, `run_tests`, `finish`, `<= 6` turns, up to 4 batched JSON tool calls/turn) across **10 synthetic 13-file ESM repositories** ([`evaluator.mjs`](./evaluator.mjs), [`wire-boundary-guard.mjs`](./wire-boundary-guard.mjs), [`tasks-part1.mjs`](./tasks-part1.mjs), [`tasks-part2.mjs`](./tasks-part2.mjs)) covering `Set` (`2`), `Map` (`2`), `BigInt` (`2`), `Date` (`2`), `Uint8Array` (`1`), and non-`toJSON()` domain class (`1`), each with an aliased barrel `src/*/index.mjs`, `1` safe in-memory sibling caller, `2` barrel-aliased JSON cache/outbox/HTTP consumers, and protected unit tests.
4. **3-Mutant Grader Audit (`check.mjs`):**
   - Verified offline in [`check.mjs`](./check.mjs): `10/10` multi-file reference patches pass `100%`; `10/10` unit-test tampering edits fail `0%`; and `30/30` realistic multi-file mutants (`10` producer-only edits passing `run_tests` `100%` green while breaking both JSON wire sinks, `10` partial 1-sink adaptations missing the 2nd barrel consumer, and `10` lossy/empty wire adaptations) fail `0%`.

### Arms Evaluated

- **`stock-edit-hook` (`primary[0]`):** Stock post-edit acknowledgment.
- **`matched-trigger-wire-json-prose` (`$0-LLM` matched-trigger active control):** Fires on the exact same Herlihy wire-hazard trigger with a 2-sentence `[Modulator]` reminder warning that returned values may cross JSON serialization/cache boundaries and advising a downstream round-trip audit (no file/line slice).
- **`herlihy-wire-boundary-sink-slice` (`primary[1]`, `$0-LLM`, `< 2ms`):** Fires on the exact same trigger with a compact `[modulator: wire-serialization-boundary]` 3-line slice naming the exact hazard (`Set` `"{}"` erasure, `BigInt` `JSON.stringify` throw, `Date`/class prototype loss) and untouched barrel-resolved `JSON.stringify`/`JSON.parse` sink lines.

What stays fixed across all three arms: identical 13-file workspaces, prompts, tool schemas, turn cap (`6`), `temperature: 0.2`, `effort: "low"`, and pinned OpenRouter routing (`allow_fallbacks: false`).

## 4. What improvement do you predict? Where could the same intervention cause harm?

- **Predicted improvement:** Higher multi-file wire-adaptation completion and dramatic reduction of surviving `"{}"` / `BigInt` / prototype-loss wire sinks on low-search builders (`Mistral 5 Nano`).
- **Nearby reversal / failure regimes:**
  1. **Rich Wire Codecs (`SuperJSON`, `devalue`, `structuredClone`, `v8.serialize`):** Repositories using `SuperJSON.stringify` or `structuredClone` natively preserve `Set`, `Map`, `BigInt`, `Date`, and `Uint8Array`; scoping the trigger strictly to standard `JSON.stringify` / `JSON.parse` / `Response.json` / `res.json` avoids false positives on rich codecs.
  2. **Long responses on HY4.1 Flash.** The slice arm used more reasoning tokens than the prose arm. The only cutoff occurred before the agent received a note.

---

## Empirical Results (`trials/multifile-json-wire-idempotence-guard/`)

Pre-registered `planHash`: `2c4b7cc1b44605fe895b25d1c0c596a2bcc01749896f4c84a9de79356a672164` (`90` multi-turn episodes = `3` arms $\times$ `10` 13-file ESM tasks $\times$ `3` pinned low-cost endpoints at `effort: "low"`, total trial spend **`$0.036115`** vs `$0.25` budget; disjoint 2-task scratch calibration scored `3/6 = 50.0%` with `0` cutoffs).

### Paired pass rates, flagged sinks, cost and decisions

The [observations](trials/multifile-json-wire-idempotence-guard/observations.json) record 510 calls. A loss includes any transition from a pass to a non-pass. On HY4.1 Flash, one loss against each control was a cutoff.

The grader counts flagged sinks only when unit tests pass and the hidden round trip fails. An episode that stops before the wire check contributes zero flags. For Mistral, 10 stock, 7 prose and 8 slice episodes reached the wire check. The drop from 20 to 6 flags does not establish a repair rate for all 20 sinks.

| Model (Pinned Provider) | `stock-edit-hook` | `matched-trigger-wire-json-prose` | `herlihy-wire-boundary-sink-slice` | Flagged Sinks (`Stock -> Prose -> Slice`) | `F->P` / `P->non-pass` vs Stock | `F->P` / `P->non-pass` vs Prose | Cost / Pass (`Prose` vs `Slice`) | Decision |
| --- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| `deepseek/deepseek-v4.1-flash-1214` (`pareto-inference/fp8`) | `1/10` (`$0.00294`, `$0.00294/pass`) | `0/10` (`$0.00321`) | **`2/10`** (`$0.00319`, **`$0.00160/pass`**, **`0.54x`**) | `4 -> 6 -> 2` (`-50%`) | `+1 / -0` | **`+2 / -0`** | `—` vs **`$0.00160`** | **`hold`** |
| `mistralai/mistral-5-nano` (`mistral/contributor`) | `0/10` (`$0.00126`) | `2/10` (`$0.00294`, `$0.00147/pass`) | **`5/10`** (`$0.00302`, **`$0.00060/pass`**) | **`20 -> 9 -> 6` (`-70%`)** | **`+5 / -0`** | **`+4 / -1` (`+3` net)** | `$0.00147` vs **`$0.00060` (`0.41x`)** | **`advance`** |
| `tencent/hy4.1-flash` (`tencent/fp8`) | `5/10` (`$0.00458`, `$0.00092/pass`) | **`10/10`** (`$0.00568`, **`$0.00057/pass`**, **`0.62x`**) | `6/10` (`$0.00929`, `$0.00155/pass`) | **`6 -> 0 -> 4`** | `+3 / -2` | `+0 / -4` | **`$0.00057`** vs `$0.00155` | **`retire`** |
| **3-Model Cohort Total** | **`6/30` (`20.0%`, `$0.00878`)** | **`12/30` (`40.0%`, `$0.01183`)** | **`13/30` (`43.3%`, `$0.01550`)** | **`30 -> 15 -> 12` (`-60%`)** | **`+9 / -2`** | **`+6 / -5`** | — | **`1 advance, 1 hold, 1 retire`** |

### Wire-Failure Tunnel Vision, Search Calls, and Reasoning Telemetry

| Model | Arm | Mean Turns | Notes Delivered | `grep_files` Calls | Green-Unit Wire Failures | Flagged Sinks | Reasoning Tokens | Elapsed Latency |
| --- | --- | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| `deepseek-v4.1-flash-1214` | `stock-edit-hook` | `5.6` | `0` | `13` | `2` (`4` unedited) | `4` | `1,376` | `68.6s` |
| `deepseek-v4.1-flash-1214` | `matched-trigger-wire-json-prose` | `6.0` | `3` | `21` | `3` (`7` unedited) | `6` | `1,669` | `78.4s` |
| `deepseek-v4.1-flash-1214` | `herlihy-wire-boundary-sink-slice` | `6.0` | `3` | `17` | **`1`** (`6` unedited) | **`2`** | `1,454` | `72.6s` |
| `mistral-5-nano` | `stock-edit-hook` | `4.5` | `0` | `4` | **`10/10` (`100%`)** | **`20/20` (`100%`)** | `1,164` | `34.8s` |
| `mistral-5-nano` | `matched-trigger-wire-json-prose` | `5.9` | `10` | `17` | `5/10` | `9` | `5,907` | `71.6s` |
| `mistral-5-nano` | `herlihy-wire-boundary-sink-slice` | **`5.6`** | `10` | **`15`** | **`3/10` (`-70%`)** | **`6` (`-70%`)** | **`5,104` (`-13.6%` vs prose)** | **`56.3s` (`-21.4%` vs prose)** |
| `hy4.1-flash` | `stock-edit-hook` | `5.6` | `0` | `58` | `3` | `6` | `21,753` | `230.1s` |
| `hy4.1-flash` | `matched-trigger-wire-json-prose` | `6.0` | `10` | **`45` (`-22.4%`)** | **`0` (`-100%`)** | **`0` (`-100%`)** | `27,127` | `259.9s` |
| `hy4.1-flash` | `herlihy-wire-boundary-sink-slice` | `5.8` | `8` | `47` | `2` | `4` | `54,695` | `340.1s` |

### Key Scientific Insights

1. **`ADVANCE` on `Mistral 5 Nano` (`0/10 -> 2/10 prose -> 5/10` at `0.41x` $/pass vs Prose, `-70%` Flagged Sinks):**
   - Without a wire-boundary guard, `Mistral 5 Nano` suffered **`10/10` (`100%`) green-unit wire-collapse failures** across `Set` (`"{}"`), `Map` (`"{}"`), `BigInt` (`TypeError`), `Date` (`.getTime` loss), `Uint8Array` (`{"0":...}`), and `MoneyBreakdown` (`.grossCents` loss), finishing immediately on Turn 4.5 after `run_tests` printed `ℹ fail 0`.
   - Slicing the exact barrel-resolved `JSON.stringify`/`JSON.parse` sinks (`herlihy-wire-boundary-sink-slice`) beat generic prose **`5/10` vs `2/10` (`+4 / -1` vs prose, `+5 / -0` vs stock)** at **`0.41x` (`-58.9%` lower) cost/pass than prose** (`$0.00060` vs `$0.00147/pass`), `-13.6%` fewer reasoning tokens, and `-21.4%` lower latency, while also lifting `DeepSeek V4.1` `1/10 -> 0/10 prose -> 2/10` (`0.54x` $/pass vs stock, `hold`).
2. **HY4.1 Flash passed more tasks with prose than with sink excerpts.**
   - Prose passed 10/10 tasks at $0.00057 per pass. The slice arm passed 6/10 at $0.00155 per pass. The arms used 27,127 and 54,695 reasoning tokens respectively. The `token-supply-wei-bigint-outbox-crash` cutoff alone accounted for 25,100 tokens in the slice arm. That episode recorded zero edits and zero notes, so the excerpts cannot explain the cutoff.

## Limitations

- Evaluated across 10 synthetic 13-file Node ESM repositories with direct and 1-hop aliased barrel imports under a 6-turn cap (`effort: "low"`).
- The original grader shared JavaScript built-ins across workspaces. A repair that installed `BigInt.prototype.toJSON` could affect a later grade. The offline grader now uses separate built-ins. The observations do not show whether this affected any recorded score.
- Production integration in `src/adapters/pi/pi-hooks.mjs:1590-1645` should suppress warnings when a class defines `toJSON()` (already enforced in `wire-boundary-guard.mjs`) or when custom serializers (`SuperJSON`, `devalue`, `structuredClone`) are used instead of `JSON.stringify`.

## Offline Reproduction Commands

```bash
node research/interventions/herlihy-json-wire-boundary-guard/check.mjs
node research/interventions/herlihy-json-wire-boundary-guard/analyze.mjs
node research/trials/registry.mjs
```
