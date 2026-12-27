# Eugster Pub/Sub Event-Contract Guard

## 1. What failure did you observe, and where is the evidence?

Every static post-edit and review cone currently shipped in `@pathguided/modulator` (`#507` export arity, `#524` `second-look` 1-hop caller cone, `#541` `return { ... }` object keys, `#550` `sync -> async` migration, `#581` 1-hop reverse-import test cone, and `#614` `throw/catch` exception contracts in `src/adapters/pi/pi-hooks.mjs:1596–1675`) traverses **direct or barrel-re-exported ESM `import` edges**.

In event-driven Node.js and TypeScript services (`node:events` `EventEmitter`, domain event buses `bus.publish` / `bus.subscribe`, dispatchers `dispatcher.dispatch` / `register`, and topic queues `queue.enqueue` / `handle`), **publishers (`src/services/*.mjs`) and decoupled listeners (`src/accounting/*`, `src/compliance/*`, `src/fraud/*`, `src/loadshed/*`) share zero direct `import` edges**—both sides import only the shared event mediator or topic map (`src/events/bus.mjs`, `src/events/topics.mjs`). When a feature ticket edits a publisher to nest or rename emitted payload fields (`grossCents -> breakdown: { subtotalCents, taxCents, feeCents }`) or split a lifecycle topic (`TOPICS.SUBSCRIPTION_CHANGED -> TOPICS.SUBSCRIPTION_UPGRADED / TOPICS.SUBSCRIPTION_CANCELED`):

1. **Green-Unit-Test Tunnel Vision:** Standalone publisher unit tests (`test/unit.test.mjs`) instantiate the service with an isolated event bus (without mounting app-level listeners in `src/app.mjs`) and exit `0` (`unit tests passed`) as soon as the publisher is updated.
2. **Silent Runtime Breakage:** `EventEmitter.emit(newTopic, payload)` silently returns `false` when listeners remain bound to a superseded topic (`0` exceptions thrown), and listeners destructuring dropped top-level payload keys silently read `undefined` or throw only when full `create*App()` wiring runs.

In our 90-episode prospective trial across 10 14-file zero-import-edge Node.js ESM repositories (`trials/multifile-pubsub-subscriber-contract-slice/`), `stock-edit-hook` scored only **`14/30` (`46.7%`)** (`3/10` on `deepseek/deepseek-v4.1-flash-1214`, `1/10` on `mistralai/mistral-5-nano`, `10/10` on `tencent/hy4.1-flash`), and **`100%` (`16/16`) of baseline failures** passed `test/unit.test.mjs` (`gradeStage: "integration"`) while leaving decoupled listeners broken.

## 2. Which concept might explain the failure?

- **Patrick Th. Eugster, Pascal A. Felber, Rachid Guerraoui, & Anne-Marie Kermarrec (2003), ["The Many Faces of Publish/Subscribe"](https://doi.org/10.1145/857076.857078), *ACM Computing Surveys* 35(2):114–131** — Publish/subscribe architectures intentionally sever *space coupling* (publishers hold no module reference to subscribers) and *flow coupling*, replacing module-import edges with an implicit **topic-mediated channel relation** $\text{Publisher} \xrightarrow{\tau} \text{Topic}(\tau) \xrightarrow{\tau} \text{Subscriber}$. Static dependency tools restricted to module `import` graphs have structural blind spots across topic-mediated channels unless they join publish sites and subscribe sites on canonicalized topic identifiers $\tau$.
- **Mark Weiser (1981), ["Program Slicing"](https://doi.org/10.1109/TSE.1984.5010248), *IEEE Transactions on Software Engineering* SE-10(4):352–357** — Resolving both symbolic topic constants (`TOPICS.INVOICE_SETTLED`) and raw string literals (`'billing.invoice.settled'`) to a canonical topic key $\tau$ allows a 1-hop topic-mediated boundary slicer to intersect dropped payload keys (`PreKeys(\tau) \ PostKeys(\tau)`) and superseded topics against every workspace listener handler body.
- *Analogy vs. evidence:* Eugster's space-decoupling taxonomy explains why import-graph guards stay silent; whether a `< 2ms` `$0-LLM` topic-mediated subscriber slice outperforms both stock post-edit hooks and a matched-trigger prose reminder (`matched-trigger-pubsub-prose`) is tested across 90 paired multi-turn repository builds below.

## 3. What exactly changes for the agent, at what moment, and what stays fixed?

- **What changes (`pubsub-guard.mjs` targeting `onToolResult` post-`edit`/`write` in `src/adapters/pi/pi-hooks.mjs:1596–1675`):**
  On every successful non-test JS/TS `edit_file` or `write_file` (`<= 4` deliveries/session, deduplicated by `pubsub:${relPath}:${topicKey}`):
  1. `stock-edit-hook` (`primary[0]`): Standard `Edited <path>.` acknowledgment (import-edge-only guards stay silent because `0` files import the edited publisher except `src/app.mjs` and `test/unit.test.mjs`).
  2. `matched-trigger-pubsub-prose` (`$0-LLM` matched-trigger active control): Fires on the **exact same `analyzePubSubContractDelta` trigger** and deduplication key, appending a 2-sentence `[modulator: pubsub-contract-reminder]` warning to search the repository for decoupled event listeners on affected topics and update their payload/topic bindings (no file/line slice).
  3. `eugster-pubsub-subscriber-slice` (`primary[1]`): `$0-LLM` (`< 2ms` in Node.js) `analyzePubSubContractDelta(filesOrCwd, relPath, prevContent, nextContent)`:
     - Scans workspace constant maps (`collectTopicConstants`: `TOPICS.X -> 'domain.topic.name'`) to unify symbolic constant references and raw string topic literals,
     - Extracts `.emit` / `.publish` / `.dispatch` / `.enqueue` call sites from `prevContent` and `nextContent` (including local `const evt = { ... }; bus.emit(topic, evt)` object literals and nested payload sub-objects),
     - Detects dropped top-level payload keys or dropped/split topics and scans untouched non-test workspace modules for `.on` / `.once` / `.subscribe` / `.register` / `.handle` listeners bound to those canonical topics that reference dropped keys, listen to superseded topics, or attach `async` handlers to synchronous `.emit()`,
     - Appends a compact 4–6-line `[modulator: pubsub-subscriber-contract]` slice naming only the affected decoupled `file:line` listeners (while ignoring unrelated listeners on other topics such as `src/ops/*`).
- **What stays fixed:** Identical 14-file Node.js ESM repositories, identical `BUILDER_SYSTEM` and `<task>` prompts (containing zero hints about downstream listeners), identical `maxTurns = 6` multi-turn JSON action loop (`list_files`, `read_file`, `grep_files`, `edit_file`, `write_file`, `run_tests`, `finish`), `reasoning.effort = "low"`, `temperature = 0.2`, `maxTokens = 32768`, and pinned OpenRouter endpoints (`allow_fallbacks: false`).

## 4. What improvement do you predict? Where could the same intervention cause harm?

- **Prediction:** `eugster-pubsub-subscriber-slice` eliminates green-unit-test tunnel vision (`gradeStage === "integration"`) and beats `matched-trigger-pubsub-prose` whenever a repository mixes symbolic topic constants (`TOPICS.X`) in one listener with raw string literals (`'billing.invoice.settled'`) in a second listener—where ad-hoc `grep_files` for `TOPICS.X` under the prose reminder misses the string-literal listener.
- **Nearby harm / reversal regime:**
  1. **Unrelated Listener Noise on High-Fanout Topics:** On an omnibus event topic with `20+` listeners where `18` listeners read untouched fields (`invoiceId`, `merchantId`) and only `2` read the dropped key (`grossCents`), listing all `20` listeners would bloat `tool_result`. Filtering payload-delta findings strictly to listeners whose handler body references `referencedDropped.length > 0` (verified in `check.mjs`: `0` false positives on `src/ops/*` listeners across all 10 repos) keeps the slice focused on genuinely broken subscribers.
  2. **Dynamically Interpolated Topic Strings:** Runtime template topics (``bus.emit(`tenant.${id}.updated`, ...)``) cannot be matched exactly without wildcard prefix normalization and currently stay silent rather than guessing.

---

## Mandatory Modulator `src/` Transfer Gates

1. **Exact Modulator Integration Point:**
   - `src/adapters/pi/pi-hooks.mjs`: Inside `onToolResult` post-`edit`/`write` (lines `1596–1675`, immediately alongside `buildUnreadCoherenceNote` at line `1599` and `buildExceptionContractNote` at line `1607`), invoke `buildPubSubSubscriberContractNote(sessionCwd, pathVal, tracked.prevEditContent, nextText)` with `pubsubDeliveries < 4` and `pubsubKeysSeen` session deduplication.
2. **100% Repo-Agnostic Observable Trigger:**
   - Fires strictly on successful non-test JS/TS `edit` / `write` `tool_result` events when `prevEditContent -> nextText` drops/restructures emitted payload keys or drops/splits an emitted topic that `>= 1` untouched workspace listener subscribes to.
3. **Multi-File / Multi-Turn Realism:**
   - Evaluated across `10` disjoint 14-file Node.js ESM repositories (`EventEmitter` `.emit/.on`, domain buses `.publish/.subscribe`, dispatchers `.dispatch/.register`, and topic queues `.enqueue/.handle`) where publishers (`src/services/*`) and `2` decoupled domain listeners share **zero direct `import` edges** (enforced by static assertion in `check.mjs`).
4. **3-Mutant Grader Audit (`check.mjs`):**
   - `check.mjs` verifies offline that all `10` initial checkouts fail (`0%`), all `10` publisher-only patches pass `test/unit.test.mjs` while failing app-level subscriber integration (`unitOk: true, ok: false`), `10/10` primary multi-file `referencePatches` pass (`100%`), `10/10` independent open-DOF `altValidPatches` pass (`100%`), test tampering fails (`0%`), and **`30/30` distinct partial/buggy multi-file `mutantPatches`** (`3` per task) fail (`0%`).

---

## Trial Results: `trials/multifile-pubsub-subscriber-contract-slice/`

The scorecards record the original prototype. Later guard fixes were verified with offline fixtures.

- **Pre-Registration & Disjoint Calibration:** Disjoint 2-task scratch calibration (`calib-bx1-museum-ticketing-turnstile`, `calib-bx1-podcast-ad-impression-beacon`; enforced disjoint by `FORBIDDEN_CALIB_RE` in `check.mjs`) scored `3/6` (`50.0%`, `0` cutoffs) on `stock-edit-hook` vs `5/6` (`83.3%`) on `eugster-pubsub-subscriber-slice`. Prospective `plan.json` was frozen prior to all 90 trial cells (`planHash = ff256ff038d0287165ce872c05b062ccf455c48fdccf22be0edef6e16b9458de`).
- **Total Prospective Spend:** **`$0.06278`** across 90 multi-turn episodes (`budgetUsd = $0.25`, `0` cutoffs, `0` invalid cells).

### Paired Per-Model Scorecard (`N = 10` 14-File Zero-Import-Edge Repositories per Model $\times$ `3` Arms = `90` Episodes)

| Pinned Model (`provider`) | Arm | Pass Rate | Net vs Stock | Tunnel-Vision Misses | Decoupled Subscriber Edits | Total USD | Cost / Pass | Mean Latency | Verdict |
| :--- | :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| `deepseek/deepseek-v4.1-flash-1214` (`pareto-inference/fp8`) | `stock-edit-hook` | `3/10` (`30.0%`) | — | `7/10` | `7 / 20` | `$0.003667` | `$0.00122` | `8.34s` | — |
| `deepseek/deepseek-v4.1-flash-1214` (`pareto-inference/fp8`) | `matched-trigger-pubsub-prose` | `8/10` (`80.0%`) | `+5 / -0` | `2/10` | `16 / 20` | `$0.004405` | `$0.00055` | `9.38s` | — |
| `deepseek/deepseek-v4.1-flash-1214` (`pareto-inference/fp8`) | **`eugster-pubsub-subscriber-slice`** | **`10/10` (`100.0%`)** | **`+7 / -0`** | **`0/10`** | **`20 / 20` (`100%`)** | **`$0.004405`** | **`$0.00044` (`0.36x` stock)** | **`9.11s`** | **`advance`** |
| `mistralai/mistral-5-nano` (`mistral/contributor`) | `stock-edit-hook` | `1/10` (`10.0%`) | — | `9/10` | `5 / 20` | `$0.004267` | `$0.00427` | `7.57s` | — |
| `mistralai/mistral-5-nano` (`mistral/contributor`) | `matched-trigger-pubsub-prose` | `6/10` (`60.0%`) | `+5 / -0` | `4/10` | `16 / 20` | `$0.006324` | `$0.00105` | `8.95s` | — |
| `mistralai/mistral-5-nano` (`mistral/contributor`) | **`eugster-pubsub-subscriber-slice`** | **`10/10` (`100.0%`)** | **`+9 / -0`** | **`0/10`** | **`20 / 20` (`100%`)** | **`$0.006319`** | **`$0.00063` (`0.15x` stock)** | **`10.09s`** | **`advance`** |
| `tencent/hy4.1-flash` (`tencent/fp8`) | `stock-edit-hook` | `10/10` (`100.0%`) | — | `0/10` | `20 / 20` | `$0.010430` | `$0.00104` | `39.23s` | — |
| `tencent/hy4.1-flash` (`tencent/fp8`) | `matched-trigger-pubsub-prose` | `10/10` (`100.0%`) | `+0 / -0` | `0/10` | `20 / 20` | `$0.012126` | `$0.00121` | `51.49s` | — |
| `tencent/hy4.1-flash` (`tencent/fp8`) | **`eugster-pubsub-subscriber-slice`** | **`10/10` (`100.0%`)** | **`+0 / -0`** | **`0/10`** | **`20 / 20` (`100%`)** | **`$0.010837`** | **`$0.00108` (`0.89x` ctrl)** | **`41.19s` (`-20.0%` ctrl)** | **`hold`** |
| **Pooled Cohort (`30` pairs / arm)** | `stock-edit-hook` | `14/30` (`46.7%`) | — | `16/30` | `32 / 60` | `$0.018364` | `$0.00131` | `18.38s` | — |
| **Pooled Cohort (`30` pairs / arm)** | `matched-trigger-pubsub-prose` | `24/30` (`80.0%`) | `+10 / -0` | `6/30` | `52 / 60` | `$0.022855` | `$0.00095` | `23.27s` | — |
| **Pooled Cohort (`30` pairs / arm)** | **`eugster-pubsub-subscriber-slice`** | **`30/30` (`100.0%`)** | **`+16 / -0`** | **`0/30`** | **`60 / 60` (`100%`)** | **`$0.021561`** | **`$0.00072` (`-45.2%` stock)** | **`20.13s` (`-13.5%` ctrl)** | **`2 advance, 1 hold`** |

### Per-Task Paired Marks (`stock / matched-prose / subscriber-slice`)

| 14-File Zero-Import-Edge Pub/Sub Task | `deepseek-v4.1-flash-1214` | `mistral-5-nano` | `hy4.1-flash` |
| :--- | :---: | :---: | :---: |
| `checkout-invoice-settlement-bus` | `P / P / P` | `F / P / P` | `P / P / P` |
| `saas-subscription-lifecycle-split` | `F / P / P` | `F / P / P` | `P / P / P` |
| `cargo-coldchain-telemetry-alert` | `F / F / P` | `F / P / P` | `P / P / P` |
| `hospital-er-bed-admission-bus` | `F / P / P` | `F / F / P` | `P / P / P` |
| `trading-margin-liquidation-feed` | `F / P / P` | `F / P / P` | `P / P / P` |
| `fleet-geofence-crossing-dispatcher` | `F / F / P` | `F / P / P` | `P / P / P` |
| `ci-artifact-attestation-pipeline` | `F / P / P` | `F / F / P` | `P / P / P` |
| `hotel-housekeeping-turnover-bus` | `P / P / P` | `F / F / P` | `P / P / P` |
| `telecom-sim-roaming-usage-bus` | `P / P / P` | `P / P / P` | `P / P / P` |
| `energy-microgrid-island-transition` | `F / P / P` | `F / F / P` | `P / P / P` |

### Key Scientific & Architectural Findings

1. **`30/30` (`100.0%`) Perfect Multi-File Completion Across All 3 Models (`+16 / -0` vs Stock, `+6 / -0` vs Matched-Trigger Prose, `0` Regressions):**
   - `mistralai/mistral-5-nano` jumped **`1/10 -> 10/10`** (`+9 / -0`, `10.0x` pass rate) at **`0.15x` (`-85.2%`) cost/pass** vs stock (`$0.00427 -> $0.00063`) and **`0.60x` (`-40.0%`) cost/pass** vs `matched-trigger-pubsub-prose` (`6/10`).
   - `deepseek/deepseek-v4.1-flash-1214` jumped **`3/10 -> 10/10`** (`+7 / -0`, `3.33x` pass rate) at **`0.36x` (`-63.9%`) cost/pass** vs stock (`$0.00122 -> $0.00044`) and **`-20.0%` cost/pass** vs `matched-trigger-pubsub-prose` (`8/10`) at identical total USD spend (`$0.004405`).
   - `tencent/hy4.1-flash` held at its `10/10` exploration ceiling while cutting total spend by **`-10.6%`** (`$0.01213 -> $0.01084`) and latency by **`-20.0%`** (`51.49s -> 41.19s`) relative to `matched-trigger-pubsub-prose`.
2. **Symbolic-vs-Literal Aliasing Explains Why Slicing Beats Matched-Trigger Prose (`30/30` vs `24/30`, Lower Total Spend `$0.02156` vs `$0.02286`):**
   Even when `matched-trigger-pubsub-prose` fired at the exact post-edit moment (`10/10` deliveries), `DeepSeek V4.1` and `Mistral 5 Nano` still missed `6` tasks (`52/60` vs `60/60` decoupled subscriber edits). When builders grepped for the publisher's symbolic constant (`TOPICS.PATIENT_ADMITTED`, `TOPICS.ARTIFACT_PUBLISHED`, `TOPICS.ROOM_UPDATED`), `grep_files` found the constant-bound subscriber and missed the sibling listener bound via the resolved string literal (`'hospital.er.admitted'`, `'ci.artifact.published'`, `'hotel.room.updated'`). Joining both representations through `collectTopicConstants` eliminated `100%` of those split-representation misses while spending less USD and `-13.5%` less wall-clock time than generic prose search.

## Limitations & Next Steps

- **Dynamic Topic Prefixes & Wildcard Routers:** Event routers using glob/MQTT wildcards (`bus.on('billing.invoice.*', ...)`) or template strings (`\`order.\${kind}\``) require prefix-trie matching in `resolveTopicExpr` rather than exact canonical string equality.
- **Cross-Process Broker Schemas (Kafka / RabbitMQ):** Extending `collectTopicConstants` to scan JSON Schema / Avro / Protobuf topic descriptors alongside JS/TS `TOPICS` maps generalizes topic-mediated slicing across multi-service monorepos.

## Offline Reproduction & Verification

```bash
node research/interventions/eugster-pubsub-event-contract-guard/check.mjs
node research/interventions/eugster-pubsub-event-contract-guard/analyze.mjs
node research/trials/registry.mjs
```
