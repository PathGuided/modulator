# Study 12: Guarded-Read Consumer Sweep (Shape 4) & Post-Review Peer-Reader Expansion

**Wave 5 — Priority 2 Research Study**  
**Status:** Complete — **`advance` on BOTH `deepseek/deepseek-flash` (`2/8 -> 8/8`, `-2` turns vs stock) and `meta/muse-ember-1.1` (`2/8 -> 8/8`, `0` regressions)**  
**Per-Profile Verdict:** Post-review peer-reader expansion is anchored on an already-validated reviewer finding (with `1..4` entrypoint peers and `> 8` codebase ubiquity suppression) and earned **`advance` (`6/6` peer bugs, `100%` ubiquity suppression, `100%` raw-by-spec preservation)** on **both** profiles — justifying activation on both DeepSeek and Ember (`sprinter`).

---

## 1. Motivation (Microbenchmark 004 `DS OPA` & `DS OXC`)

Direct replay of `origin/main` (`c87cd045`) against saved `run-2026-12-30-3` patches revealed two complementary defects in `src/adapters/pi/representation-consumer-sweep.mjs`:
1. **Recall blind spot on `DS OPA 004`:** Before Review 2 (`T157`), only **1 consumer file** (`v1/tester/runner.go`) had migrated — using a 4th non-destructive shape (`- maps.Copy(r.modules, b.ParsedModules(path))` -> `+ for id := range b.ParsedModules(path) { if mod, ok := effectiveBundleModules[id]; ok { ... } }`) corroborated by a newly defined `<Prefix><Accessor>` helper (`func EffectiveParsedModules(...)` in `v1/bundle/layers.go`). `v1/repl/repl.go` and `cmd/deps.go` remained unmigrated, yet `c87cd045` returned `[]`.
2. **Precision bug on `DS OXC 004`:** File-wide Shape 1 pairing linked unrelated AST/cursor fields (`.span`, `.cur_start`, `.end_span`, `.fatal_error`) with `enter_depth()` and treated `insert()` as a post-read transform, producing **11 noisy consumer-audit injections** across Chi, Mypy, and OXC.

---

## 2. Prototype & Offline Replay Gate (`check.mjs`)

[`prototype/guarded-read-and-peer-expansion.mjs`](./prototype/guarded-read-and-peer-expansion.mjs) is QuickJS-safe (`existsSync`, `lstatSync`, `readdirSync`, `readFileSync`, `execFileSync` only) and implements two surgical `$0` mechanisms:

1. **Shape 4 (`guarded_read_replacement`) + Strict Hunk-Local Precision:**
   - Detects `- maps.Copy(..., b.Raw(...))` replaced locally by a guarded `for`/`if` loop retaining `b.Raw(...)`, allowing **1 migrated site** when corroborated by a newly defined `<Effective|Layered|Active|Visible|Merged|Resolved|Filtered><Accessor>` helper or an added effective-map guard in the same hunk.
   - Tightens Shape 1 to `±4`-line hunk locality and excludes AST/cursor fields (`.span`, `.cur_start`, `.end_span`, `enter_depth`) and collection mutators (`insert`, `push`, `append`).
2. **`$0` Post-Review Peer-Reader Expansion (`expandReviewFindingPeerCallers`):**
   - Triggered when an isolated review finding cites `file:line` with stale/raw-reader semantics.
   - Extracts domain method calls within `±6` lines of the cited line, counts total codebase callers, **suppresses completely if `> 8` files call `.<Accessor>(`** (preventing `.Config()`, `.Options()`, `.Context()`, `.Logger()` noise), and appends `Peer entrypoint callers of .<Accessor>(): ...` ONLY when unedited entrypoint peers number **`1..4`**.

### Offline Replay Results (`node research/interventions/guarded-read-and-peer-consumer-expansion/check.mjs`)
- **`DS OPA 004` single-site Shape 4** (`v1/tester/runner.go` + `EffectiveParsedModules` in `v1/bundle/layers.go`): triggers and surfaces **both** `v1/repl/repl.go` and `cmd/deps.go`.
- **`DS OPA 004` Review 2 peer-reader expansion** (`v1/repl/repl.go`): expands cleanly to **`cmd/deps.go`**.
- **Ubiquity cap (`> 8` codebase callers of `.getSettings()`):** **`0`** expansions (suppressed).
- **`DS OXC` Rust `.span`/`.cur_start`/`.end_span`/`enter_depth`/`insert` & `Chi` controls:** **`0`** false positives.
- **Live tasks:** `8/8` blinded Go 1.26 + Node ESM tasks audited.

---

## 3. Blinded Paired Repair Trial (`32` Episodes, Go 1.26 + Node ESM)

- **Tasks:** `6` multi-entrypoint Review 2 repos (`gr-01`..`gr-03` Go 1.26, `gr-04`..`gr-06` Node ESM) where Review 2 cites `v1/repl` / `src/runtime/repl.mjs` while a peer entrypoint (`cmd/deps`, `src/cli/audit`, etc.) shares the exact raw-accessor bug + `1` ubiquity-suppressed control (`gr-07`, `10` callers -> must stay suppressed) + `1` raw-by-spec diagnostic exception control (`gr-08`, `src/cli/inspect.mjs` -> must stay raw).
- **Stock calibration pilot:** `0/8 (0.0%)` on peer-bug tasks (`$0.01284`).

### Results ([`trials/brownfield-blinded-peer-consumer-expansion/result.json`](./trials/brownfield-blinded-peer-consumer-expansion/result.json))

| Model | Arm | Pass | Peer-Entrypoint Bugs (`gr-01..06`) | Ubiquity Control (`gr-07`) | Ubiquity Suppressed | Raw-by-Spec Preserved (`gr-08`) | Turns | Cutoffs | Spend | Decision |
|---|---|---:|---:|---:|---:|---:|---:|---:|---:|---|
| `deepseek/deepseek-flash` | `stock-review-finding` | `2/8` | `0/6` | `1/1` | yes | `1/1` | `44` | `0` | `$0.01869` | — |
| `deepseek/deepseek-flash` | **`peer-reader-expanded-finding`** | **`8/8`** | **`6/6`** | **`1/1`** | **yes** | **`1/1`** | **`42`** | **`0`** | `$0.02463` | **`advance` (`+6` net, `0` reg)** |
| `meta/muse-ember-1.1` | `stock-review-finding` | `2/8` | `0/6` | `1/1` | yes | `1/1` | `71` | `0` | `$0.00751` | — |
| `meta/muse-ember-1.1` | **`peer-reader-expanded-finding`** | **`8/8`** | **`6/6`** | **`1/1`** | **yes** | **`1/1`** | `77` | **`0`** | `$0.01379` | **`advance` (`+6` net, `0` reg)** |

Total trial spend: **`$0.06461`** across `32/32` episodes (`0` cutoffs, `0` invalid).

---

## 4. Graduation Recommendation

Graduate **both**:
1. Shape 4 (`guarded_read_replacement`, `1` site + `<Prefix><Accessor>` helper or hunk effective-map corroboration) + strict hunk-local Shape 1 & AST/collection exclusions into `src/adapters/pi/representation-consumer-sweep.mjs`.
2. `$0` post-review peer-reader expansion (`1..4` entrypoint peers, `> 8` codebase ubiquity cap, raw-by-spec preservation wording) into `src/adapters/pi/isolated-review.mjs` (`formatReviewFindingsForBuilder`) for **both** DeepSeek and Ember profiles.

---

## 5. Reproduction

```bash
node research/interventions/guarded-read-and-peer-consumer-expansion/check.mjs
TRIAL_CONCURRENCY=4 node research/interventions/guarded-read-and-peer-consumer-expansion/runner.mjs --pilot
TRIAL_CONCURRENCY=4 node research/interventions/guarded-read-and-peer-consumer-expansion/runner.mjs
node research/interventions/guarded-read-and-peer-consumer-expansion/analyze.mjs
```
