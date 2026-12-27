# Async-Infection Caller Guard (Nystrom Function-Color & Effect-Polymorphism Slice)

## 1. What failure did you observe, and where is the evidence?

When a coding agent migrates a synchronous repository helper `f: A -> B` to an asynchronous helper `f: A -> Promise<B>` (for example, switching an in-memory cache/config/policy check to an `async` remote store, ledger, or KMS provider), neither the exported function's arity nor its resolved return-object schema changes. Existing structural diff guards that inspect export headers ([`caller-impact-radar`](../caller-impact-radar/README.md)) or returned object-literal keys ([`liskov-return-shape-consumer-guard`](../liskov-return-shape-consumer-guard/README.md)) remain completely silent when `export function checkCreditStanding(id)` becomes `export async function checkCreditStanding(id)`.

In JavaScript, any untouched caller that continues calling `f(x)` without `await` receives a truthy `Promise` instance rather than throwing a runtime `TypeError`, causing four silent production defect classes while updated producer unit tests (`await f(x)`) pass `100%` green:

1. **Truthy-Promise Security / Policy Guard Bypass (`[TRUTHY-PROMISE-GUARD]`):** `Boolean(Promise.resolve(false)) === true`, so `if (!checkCreditStanding(tenantId))` never rejects over-limit, suspended, or unauthorized requests, and `if (isInMaintenanceWindow(svc))` always halts healthy deployments.
2. **Array `.filter(asyncPred)` Vacuous Pass-Through (`[FILTER-PROMISE]`):** `Array.prototype.filter` coerces the returned `Promise` synchronously to `true`, keeping `100%` of sanctioned counterparties or recalled inventory lots.
3. **`Promise.prototype` `undefined` Destructuring (`[DESTRUCTURE-PROMISE]`):** `const { exempt, rateBps } = resolveTaxCertificate(id)` silently reads `undefined` from `Promise.prototype` instead of the resolved record.
4. **String Interpolation Corruption (`[INTERP-PROMISE]`):** `` `Bearer ${signHmacToken(payload)}` `` silently emits `"Bearer [object Promise]"`.

Even when an agent runs `grep_files` for the original producer symbol name, **aliased barrel re-exports** (`export { checkCreditStanding as verifyTenantCredit } from './credit-gate.mjs'`) and **2-hop synchronous intermediate wrappers** (`routeHandler -> syncAuthorizeWrapper -> asyncProducer`) obscure downstream call sites. In our 90-episode multi-turn trial (`trials/multifile-nystrom-async-color-propagation/`) across 10 13-file aliased-barrel ESM repositories (`<= 6` turns):
- With `stock-edit-hook`, Mistral 5 Nano passed all ten producer unit tests and failed all ten tasks. Eight failures had no edits to the three affected callers.
- With `matched-trigger-async-prose-reminder`, the same model made 28 grep calls, edited 19 of 30 affected callers and passed one task. Eight failures were classified as partial propagation.

## 2. Which concept might explain the failure?

- **Bob Nystrom (2015), *What Color is Your Function?* (`journal.stuffwithstuff.com/2015/02/01/what-color-is-your-function/`):** Asynchronous functions carry an infectious computational color: calling a "red" (`async`) function from a "blue" (`sync`) caller either produces an un-awaited future value or forces the caller itself to change color to `async`, propagating transitively up the call graph.
- **John M. Lucassen & David K. Gifford (1988), *Polymorphic Effect Systems* (*POPL '88*, pp. 47–57):** Value types (`A -> B`) are orthogonal to latent computational effects (`A -!e-> B`). An edit that leaves the value signature `B` intact while widening the latent effect from `Pure` to `Async<Promise>` invalidates every pure call context along the transitive static call graph.

The effect analogy motivates tracing callers. The trial compares the complete note policies, including when each one stays silent.

## 3. What exactly changes for the agent, at what moment, and what stays fixed?

### Mandatory v2 Multi-File Transfer Gate

1. **Exact Modulator Integration Point:**
   - [`src/adapters/pi/pi-hooks.mjs`](../../../src/adapters/pi/pi-hooks.mjs) inside `onToolResult` (`lines 1422–1445` and `lines 1506–1534`), appending a `$0-LLM` (`< 2ms`) `[async-color-guard]` note to `allNotes` / `finalContent` immediately after a successful `edit` or `write` tool execution.
   - [`src/detectors/universal-build.mjs`](../../../src/detectors/universal-build.mjs) alongside `edit_applied` (`lines 271–279`), tracking `sync -> async` exported effect-color transitions in session state.
2. **100% Repo-Agnostic Observable Trigger (`$0-LLM`, `< 2ms`):**
   - Fires on a successful `edit`/`write` `tool_result` **only** when an exported function or arrow symbol transitions from synchronous (`!pre.isAsync`) to asynchronous (`post.isAsync`: `export async function f`, `export const f = async (...) => ...`, or newly returning `new Promise(` / `.then(`) **and** `>= 1` untouched direct, barrel-aliased (`export { f as g } from '...'`), or wildcard-re-exported (`export * from '...'`) workspace caller invokes that symbol without `await`, `.then(`, `Promise.all/allSettled/race`, or direct `return f(...)` inside an already-`async` wrapper.
   - Because the check runs on *every* `edit`/`write` `tool_result`, migrating a 1-hop synchronous wrapper (`export function wrap(...)` -> `export async function wrap(...)`) automatically triggers a **2nd-hop propagation slice** naming any un-awaited 2-hop callers of `wrap(...)`.
   - The slice stays silent in the fixtures when the producer is already async or all callers have migrated.
3. **Multi-File / Multi-Turn Realism:**
   - Evaluated in a multi-turn tool-calling loop (`read_file`, `grep_files`, `edit_file`, `run_tests`, `finish`, `<= 6` turns, up to 4 batched actions/turn) across **10 synthetic 13-file JS ESM workspaces** (`async-color-guard.mjs`, `tasks-part1.mjs`, `tasks-part2.mjs`). Every workspace places an aliased barrel re-export (`export { producer as aliasedName }`), a 1-hop synchronous intermediate wrapper + 2-hop route/service caller, and an untouched batch/audit consumer across separate submodules while `run_tests` runs the producer module's unit suite.
4. **Grader checks**
   - [`check.mjs`](./check.mjs) accepts all ten reference patches and rejects protected test changes, 30 partial migrations and ten patches that empty the already-awaited caller module.

### Arms Evaluated

- **`stock-edit-hook` (`primary[0]`):** Stock post-edit `Applied edit in <path>.` confirmation with zero async-color notes.
- `matched-trigger-async-prose-reminder` advises a caller audit whenever an exported function changes from synchronous to asynchronous.
- `async-color-propagation-slice` also requires an outstanding hazard. It lists the location, hazard and suggested change for each detected site. Once the callers are safe, the same producer edit can still generate prose while the slice stays silent.

What stays fixed across all three arms: identical 13-file workspaces, prompts, tool schemas, turn cap (`6`), `temperature: 0.2`, `effort: "low"`, and pinned OpenRouter provider routing (`allow_fallbacks: false`).

## 4. What improvement do you predict? Where could the same intervention cause harm?

- **Predicted improvement:** Eliminating Green-Producer-Test Tunnel Vision (`unawaited_promise_hazard_tunnel_vision`) and resolving aliased barrel + 2-hop transitive wrapper infection without burning 3–4 sequential grep/read discovery turns.
- **Nearby reversal / failure regimes:**
  1. **Intentional Fire-and-Forget / Background Task Producers:** If a synchronous telemetry emitter is refactored to return a background `Promise` that callers intentionally invoke without `await` (fire-and-forget), flagging un-awaited call sites could push an agent to add unwanted blocking `await`s on hot request paths unless fire-and-forget `void f(...)` sites are excluded.
  2. **Pre-Edit Exploration Exhaustion under Tight Turn Caps:** Because a post-edit hook only fires *after* the agent edits the producer module, models that spend 5–6 single-action turns exploring before making their first edit (`trig = 0` or Turn-6 edit) exhaust the episode turn budget before any post-edit caller slice can act.
  3. **Dynamic / Dependency-Injected Callbacks:** Callers receiving `f` via dynamic registry lookup or constructor injection rather than static ESM imports/barrels will not appear in the static import-resolved slice.

---

## Empirical Results (`trials/multifile-nystrom-async-color-propagation/`)

Pre-registered `planHash`: `6b28e4f345de7f5c11fec3be5a5a0987cd06bedc6e064d276f5c13db9d61f6df` (`90` multi-turn episodes = `3` arms $\times$ `10` 13-file tasks $\times$ `3` pinned low-cost endpoints at `effort: "low"`, total trial spend **`$0.027883`** vs `$0.30` budget).

**Scope of the scores.** The original grader exercised the already-awaited caller only on the first two tasks. An empty caller module could pass on tasks 3–10. The observations record 516 calls and the episode grades but omit the final workspaces, so the impact on the original scores is unknown. `analyze.mjs` reproduces those marks and decisions. The current grader calls the safe sibling on all ten tasks. Replicate the screen with this check before considering integration.

### Paired Pass Rates, Cost, and Valid Transition Matrix

| Model (Pinned Provider) | `stock-edit-hook` | `matched-trigger-async-prose-reminder` | `async-color-propagation-slice` | Valid `F->P` / `P->F` vs Stock | Valid `F->P` / `P->F` vs Prose | Extra USD / Attempt vs Stock | Decision |
| --- | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| `deepseek/deepseek-v4.1-flash-1214` (`pareto-inference/fp8`) | `0/10` (`$0.00281`) | `0/10` (`$0.00339`) | `0/10` (`$0.00312`) | `+0 / -0` | `+0 / -0` | `+$0.00003` | **`hold`** |
| `mistralai/mistral-5-nano` (`mistral/contributor`) | `0/10` (`$0.00184`) | `1/10` (`$0.00312`, `$0.00312/pass`) | **`9/10`** (`$0.00340`, **`$0.00038/pass`**) | **`+9 / -0`** | **`+8 / -0`** | `+$0.00016` | **`advance`** |
| `tencent/hy4.1-flash` (`tencent/fp8`) | `2/10` (`$0.00410`, `$0.00205/pass`) | `2/10` (`$0.00200`, `$0.00100/pass`) | `4/10` (`$0.00410`, `$0.00102/pass`, `0.50x`) | `+2 / -2` (`4` all-gains) | `+2 / -0` | `-$0.00000` | **`retire`** |
| **3-Model Cohort Total** | **`2/30` (`6.7%`)** | **`3/30` (`10.0%`)** | **`13/30` (`43.3%`)** | **`+11 / -2`** | **`+10 / -0`** | **`+$0.00006`** | **`1 advance, 1 hold, 1 retire`** |

### Mechanism & Conditional-on-Trigger Telemetry

| Model | Arm | Triggers Fired | Episodes Triggered (`trig > 0`) | Pass Rate When Triggered (`P \| trig > 0`) | Callers Migrated (`/ 30`) | Un-Awaited Promise Tunnel Visions | Partial Color Propagations | Producer Edit Unfinished |
| --- | --- | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| `deepseek-v4.1-flash-1214` | `stock-edit-hook` | `0` | `0/10` | — | `4/30` | `1` | `2` | `5` (`+2 I`) |
| `deepseek-v4.1-flash-1214` | `matched-trigger-async-prose-reminder` | `11` | `6/10` | `0/6` (`0.0%`) | `10/30` | `1` | `5` | `4` |
| `deepseek-v4.1-flash-1214` | `async-color-propagation-slice` | `6` | `4/10` | `0/4` (`0.0%`) | `4/30` | `2` | `2` | `5` (`+1 I`) |
| `mistral-5-nano` | `stock-edit-hook` | `0` | `0/10` | — | `4/30` | **`8`** | `2` | `0` |
| `mistral-5-nano` | `matched-trigger-async-prose-reminder` | `19` | `10/10` | `1/10` (`10.0%`) | `19/30` | `1` | **`8`** | `0` |
| `mistral-5-nano` | `async-color-propagation-slice` | **`20`** | **`10/10`** | **`9/10` (`90.0%`)** | **`29/30` (`96.7%`)** | **`0`** | **`1`** | `0` |
| `hy4.1-flash` | `stock-edit-hook` | `0` | `0/10` | — | `6/30` | `0` | `0` | `5` (`+1 C, +2 I`) |
| `hy4.1-flash` | `matched-trigger-async-prose-reminder` | `8` | `4/10` | `2/4` (`50.0%`) | `10/30` | `0` | `2` | `6` |
| `hy4.1-flash` | `async-color-propagation-slice` | `8` | `4/10` | **`4/4` (`100.0%`)** | `12/30` | `0` | **`0`** | `5` (`+1 C`) |

### Interpreting the results

Mistral 5 Nano passed 9/10 tasks with the slice and 1/10 with prose, at about 12% of the prose cost per pass. The two policies emitted 20 and 19 notes respectively. Their different firing conditions limit attribution to the note content alone.

Across models, the slice earned 13 passes in 18 episodes with a note. Prose earned three in 20. These subsets can contain different tasks. The registered comparison includes every assignment, including two HY4.1 Flash losses where the slice arm recorded zero edits. Those losses exceeded the limit of one despite four passes in four triggered episodes.

## Limitations

- The six-turn cap may have limited the effect of post-edit notes. Both DeepSeek V4.1 Flash and HY4.1 Flash recorded zero edits in six of ten slice episodes. The logs contain aggregate action counts and cannot establish the turn of the first edit. Some HY4.1 Flash episodes recorded more edits and greps combined than turns.
- Static regex/import resolution covers ESM named, aliased-barrel (`export { a as b }`), and wildcard (`export *`) re-exports, but does not trace dynamic dependency-injection containers or `void f(...)` intentional fire-and-forget calls (production integration should suppress warnings when a call expression is explicitly prefixed with `void `).

## Offline Reproduction Commands

```bash
node research/interventions/async-infection-caller-guard/check.mjs
node research/interventions/async-infection-caller-guard/analyze.mjs
node research/trials/registry.mjs
```
