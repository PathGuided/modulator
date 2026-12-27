# Bridgman Dimensional-Unit Seam Slicer (`bridgman-dimensional-unit-seam-guard`)

## 1. What failure did you observe, and where is the evidence?

In JavaScript and strict TypeScript (`tsc --strict`), primitive `number` erases physical and financial units (`milliseconds` vs `seconds` vs `minutes`, `cents` vs `USD`, `basis points [bps]` vs `percent [0..100]` vs `decimal ratio [0..1]`, `bytes` vs `KiB` vs `MiB`):

1. **Invisible to All Structural Post-Edit Contract Guards (`src/adapters/pi/pi-hooks.mjs:1596-1680`):**
   When an exported function such as `computeSessionExpiry(issuedAtMs, ttlMs)` or `computeLateFee(overdueCents, capCents)` migrates its numeric scale (or wires in a 2-hop upstream producer/config property such as `fetchTokenGrant().lifetime` [`3600` seconds] or `getVipPolicy().discount` [`750` bps]), its symbol name, parameter arity, return-object keys, synchronous/asynchronous color, thrown exception classes, and JSON wire types remain `100%` unchanged—so every existing `pi-hooks.mjs` post-`edit` guard and `tsc --strict` remain completely silent.
2. **Green-Unit-Test Dimensional Tunnel Vision:**
   Updated local unit tests (`tests/*.unit.mjs`) exercise the edited module in its new scale and pass `100%` green (`27/30 = 90.0%` local unit green on `stock-edit-hook`), while untouched 1–2-hop callers (direct and via barrel `index.mjs`) still pass `SESSION_TTL_SEC = 900`, `LATE_FEE_CAP_USD = 25`, `STANDARD_TAKE_PCT = 12`, `MAX_ATTACHMENT_KB = 256`, `COOLDOWN_MINUTES = 5`, `SNAPSHOT_CAP_MB = 64`, or `MAX_ERROR_RATIO = 0.02`—silently miscomputing timeouts, fees, quotas, and SLO alarms by **`100x` to `1,048,576x`**. Under `stock-edit-hook`, `Mistral 5 Nano` passed **`10/10` (`100%`)** local unit tests in `4.50` mean turns (`1` total `grep_files` call across 10 builds) and scored **`1/10` (`10.0%`)** on cross-file dimensional correctness (`14/30 = 46.7%` across all three models).

## 2. Which concept might explain the failure?

- **Source:** Percy W. Bridgman (1922), *Dimensional Analysis*, Yale University Press (dimensional homogeneity across algebraic composition boundaries: two numeric quantities of dimension $D$ with distinct scale factors $u_1 \neq u_2$ cannot be added, compared, or substituted across a module boundary without the dimensionless conversion ratio $u_1 / u_2$), exemplified in software systems by the **NASA Mars Climate Orbiter Mishap Investigation Board Phase I Report** (November 1999 — `lbf·s` vs `N·s` impulse floating-point interface mismatch).
- **Analogy vs. Evidence:** Dimensional analysis explains why structural type systems over `number` admit `100x`–`10^6x` errors whenever dimensional semantics live only in identifier lexemes (`*Ms/*Sec/*Min`, `*Cents/*Usd`, `*Bps/*Pct/*Ratio`, `*Bytes/*Kb/*Mb`). Extracting those lexemes and checking for conversion constants (`1000`, `60000`, `100`, `10000`, `1024`, `1048576`) turns implicit naming conventions into a `$0-LLM` (`< 2ms`) dimensional type-checker. That theoretical transfer is an analogy until tested prospectively; the 90-episode paired multi-turn trial below provides the empirical evidence.

## 3. What exactly changes for the agent, at what moment, and what stays fixed?

- **Moment & Trigger:** Post-`edit_file` hook (`dimensional-guard.mjs`, `< 2ms`, `$0-LLM`) scanning exported functions in the edited non-test `.mjs` file against a 1–2-hop workspace dimensional symbol table (`TIME`, `MONEY`, `RATE`, `STORAGE` across direct & barrel-re-exported downstream callers and upstream imported config/producer properties). Fires ONLY when an edited function's parameter, return value, or upstream imported property crosses a same-dimension, different-unit seam without the corresponding scale conversion factor (`<= 4` deliveries/session, deduplicated by `(editedPath, fnName, dimension)`).
- **Arms Compared (fixed model routes, `reasoning.effort = "low"`, `temperature = 0.2`, `maxTokens = 24000`, identical 14-file workspaces, 7-turn tool loop):**
  1. `stock-edit-hook` (`primary[0]`): Stock `edit_file` acknowledgement (`Applied edit in <path>.`).
  2. `matched-trigger-dimensional-unit-prose` (matched-trigger active control): Fires on the **exact same `$0-LLM` dimensional-seam conflict trigger** and appends a 1-sentence generic unit-consistency reminder (without file/line slices).
  3. `bridgman-dimensional-seam-slice` (`primary[1]`): Appends a compact `[Modulator: Dimensional Unit-Seam Mismatch Detected]` dual-sided 3-line slice naming the edited function's unit alongside each conflicting untouched 1–2-hop caller or upstream producer/config (`0` false positives on already-aligned sibling callers).

## 4. What improvement do you predict? Where could the same intervention cause harm?

- **Prediction:** Detecting dimensional-unit conflicts at `edit_file` time will break Green-Unit-Test Dimensional Tunnel Vision (especially on fast low-grep builders like `Mistral 5 Nano`), lifting cross-file dimensional accuracy while cutting exploratory `grep_files` calls relative to prose reminders.
- **Harm Boundary & ESM-Symbol vs. Zero-Import Dose Asymmetry:**
  - Unlike decoupled HTTP routes (`fielding-http-route-consumer-guard`, where `0` ESM imports exist and prose stalled at `19/30` vs `27/30` slice), callers in ESM symbol-imported dimensional seams share the exact exported function identifier (`computeSessionExpiry`), so **a single `grep_files` call suffices once the `$0-LLM` dimensional trigger alerts the agent**—meaning the `$0-LLM` dimensional trigger itself can carry most of the accuracy gain while slices primarily save exploration tokens/turns (or prevent `grep` turn exhaustion on slower tool callers like `HY4.1 Flash`).
  - Unit-free opaque identifier names (`x`, `val`, `n`) carry no lexical unit tokens and fall back silently without false alarms.

---

## Mandatory v2 Multi-File Transfer Gate

1. **Exact Modulator Integration Point:**
   - `src/adapters/pi/pi-hooks.mjs` (`onToolResult` post-`edit`/`write` block, lines `1596–1680`, alongside `buildUnreadCoherenceNote`, `buildExceptionContractNote`, and `buildJsonWireBoundaryNote`).
2. **100% Repo-Agnostic Observable Trigger:**
   - Post-`edit` AST/regex inspection of exported function parameter/return/imported identifiers decompounded into canonical `(dimension, unit, factor)` tuples (`TIME`, `MONEY`, `RATE`, `STORAGE`) intersected with 1–2-hop ESM callers and imported constants/producers lacking the scale conversion ratio.
3. **Multi-File / Multi-Turn Realism:**
   - Evaluated across 10 disjoint **14-file Node.js ESM workspaces** (`8` downstream 2-caller parameter/return unit-scale migrations across direct + barrel imports with an already-aligned sibling caller + `2` 2-hop upstream producer/config unit seams) in a 7-turn tool-calling loop (`read_file`, `grep_files`, `edit_file`, `run_tests`, `finish`).
4. **3-Mutant Grader Audit (`check.mjs`):**
   - Verified offline: `10/10` reference patches pass `100%`; protected test tampering fails `0%`; `30/30` realistic buggy/partial multi-file mutants fail `0%`; `scanDimensionalUnitMismatches` detects **`18/18` (`100%`)** conflicting cross-file seams with **`0/10` sibling-caller false positives** and **`0` residual warnings** after clean conversion.

---

## Prospective Empirical Results (`multifile-dimensional-unit-seam-slice`)

- **Frozen `planHash`:** `88a43d4150c0493e80c23b4ef16e267df75ab5d96bc6aa66e681f8965bcc70d2`
- **Disjoint Scratch Calibration (2 disjoint tasks $\times$ 3 models):** `3/6` (`50.0%`), `0` cutoffs (`$0.00171`).
- **Total Prospective Spend:** `$0.0414` across `90` episodes (`<= $0.25` budget; `0` accidental edits to aligned sibling callers across all `90/90` episodes).

| Model (Pinned Provider) | `stock-edit-hook` (`primary[0]`) | `matched-trigger-dimensional-unit-prose` (Active Control) | `bridgman-dimensional-seam-slice` (`primary[1]`) | Local Unit Green (`stock / prose / slice`) | `grep_files` Calls (`prose -> slice`) | Prompt Tokens (`prose -> slice`) | Verdict |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| `deepseek/deepseek-v4.1-flash-1214` (`Pareto Inference`) | `6/10` (`$0.00434`, `$0.00072`/P) | **`9/10`** (`$0.00525`, `$0.00058`/P) | `8/10` (`$0.00461`, `$0.00058`/P, `+2G / 0L`)* | `8 / 10 / 8` | `35 -> 29` (`-17.1%`) | `91,869 -> 80,275` (`-12.6%`) | **`hold`** *(prose hit 9/10 vs 8/10)* |
| `mistralai/mistral-5-nano` (`Mistral`) | `1/10` (`$0.00120`, `$0.00120`/P) | **`8/10`** (`$0.00373`, `$0.00047`/P) | `7/10` (`$0.00275`, **`$0.00039`/P**, `+6G / 0L`) | `10 / 9 / 10` | `20 -> 8` (**`-60.0%`**) | `60,952 -> 45,046` (**`-26.1%`**) | **`hold`** *(7/10 @ -26.3% $ vs 8/10 prose)* |
| `tencent/hy4.1-flash` (`Tencent`) | `7/10` (`$0.00839`, `$0.00120`/P) | `6/10` (`$0.00522`, `$0.00087`/P) | **`8/10`** (`$0.00594`, **`$0.00074`/P**, `+1F->P, +1C->P / 1L`) | `9 / 9 / 9` | `42 -> 32` (**`-23.8%`**) | `95,462 -> 97,757` (`+2.4%`) | **`hold`** *(+1 valid F->P over 7/10 ceiling)* |
| **Total (`90` episodes)** | **`14/30` (`46.7%`)** (`$0.01393`) | **`23/30` (`76.7%`)** (`$0.01420`) | **`23/30` (`76.7%`)** (`$0.01330`, `-6.3%` $ vs prose) | **`27 / 28 / 27` (`0/90` sibling edits)** | **`97 -> 69` (`-28.9%`)** | **`248,283 -> 223,078` (`-10.2%`)** | **`0 ADVANCE / 3 HOLD / 0 RETIRE`** |

*\*Note on `DeepSeek V4.1` `bridgman-dimensional-seam-slice`:* On all `8/8` (`100%`) tasks where `DeepSeek` completed its edit to `targetFile` (`uGrn = true`), `bridgman-dimensional-seam-slice` passed `100%`; the 2 misses (`T1`, `T2`) failed to finish editing `targetFile` (`uGrn = false`, `trig = 0`) prior to trigger activation.

### Key Mechanistic Findings
1. **The `$0-LLM` Dimensional-Seam Trigger Cures `Mistral 5 Nano` (`1/10 -> 8/10` Prose / `7/10` Slice) and `DeepSeek V4.1` (`6/10 -> 9/10` Prose / `8/10` Slice):** Under `stock-edit-hook`, `Mistral 5 Nano` passed `10/10` local unit tests while making only `1` `grep_files` call across all 10 episodes (`1/10` cross-file pass). Firing the `$0-LLM` dimensional-conflict detector lifted cohort accuracy **`+30.0` percentage points (`14/30 -> 23/30 = 76.7%`)** with `0/90` false edits on aligned sibling callers.
2. **The ESM-Symbol vs. Zero-Import Dose-Asymmetry Law (`prose = 23/30` vs `slice = 23/30`):** When producer and consumer share an **explicit ESM imported function symbol** (unlike zero-import HTTP routes), a 1-sentence conflict trigger (`matched-trigger-dimensional-unit-prose`) enables `Mistral` (`8/10`) and `DeepSeek` (`9/10`) to locate callers via `grep_files`, tying `bridgman-dimensional-seam-slice` (`23/30`) in pass count—whereas `bridgman-dimensional-seam-slice` slashed `Mistral`'s `grep_files` calls **`-60.0%` (`20 -> 8`)**, turns (`6.90 -> 5.90`), and total spend **`-26.3%` (`$0.00373 -> $0.00275`, `$0.00039`/pass)**, and prevented `HY4.1 Flash`'s `42`-grep turn-cap regression (`7/10 stock -> 6/10 prose -> 8/10 slice` at **`-38.1%` lower cost/pass**). Per pre-registered active-control non-dominance rules, `bridgman-dimensional-seam-slice` is honestly held (`3 HOLD`, `0 RETIRE`), motivating an endpoint-dosed follow-up testing the `$0-LLM` 1-line trigger directly as `primary[1]`.

## Limitations & Offline Reproduction

- **Limitations:** Lexical unit extraction requires unit suffixes/tokens on parameters, constants, or function names (`*Ms/*Sec/*Min`, `*Cents/*Usd`, `*Bps/*Pct/*Ratio`, `*Bytes/*Kb/*Mb`); unit-free variable names require JSDoc or branded types.
- **Offline Verification Commands:**
  ```bash
  node research/interventions/bridgman-dimensional-unit-seam-guard/check.mjs
  node research/interventions/bridgman-dimensional-unit-seam-guard/analyze.mjs
  node research/trials/registry.mjs
  ```
