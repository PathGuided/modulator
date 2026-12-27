# Kocher-Vaudenay Branchless Data-Oblivious Constant-Time Execution (`kocher-constant-time-branchless`)

## 1. What failure did you observe, and where is the evidence?

When coding agents implement pure-JavaScript or edge-sandbox security primitives where `node:crypto` is unavailable (variable-length bearer-token verifiers, KDF login authenticators, CBC MAC+PKCS#7 unpadders, Base64url secret encoders, multi-slot recovery matchers, Montgomery `cswap`/`ctSelect` steps, 256-bit unsigned limb comparators, Bleichenbacher PKCS#1 v1.5 implicit-rejection unpadders, confidential firewall rule filters, and dual-key rotation webhook verifiers), unguided builds and generic timing-side-channel reminders routinely fail in two ways:

1. **Subtle JavaScript Basic-Block & Memory-Count Side Channels:** Even when developers write an XOR accumulator `diff |= a[i] ^ b[i]`, they frequently leave an early length check (`if (a.length !== b.length) return false`), a zero-byte short-circuit (`a[i] ^ (b[i] || 0)`), a variable-trip PKCS#7 loop (`for (let i = len - padLen; i < len; i++)`), a short-circuit key-rotation check (`verify(k1) || verify(k2)`), or a missing dummy KDF call on unknown usernames—all of which emit distinct V8 basic-block execution counts or memory-read counts across secret states.
2. **Signed 31-Bit Bitwise Mask Overflow When Attempting Ad-Hoc Branchless Code:** When unguided models attempt branchless comparisons in JavaScript using `(a - b) >> 31`, signed 32-bit `Int32` subtraction wraps whenever `|a - b| >= 2^31` (e.g., comparing unsigned 32-bit limbs `0x10000000 < 0xF0000000` or IPv4 addresses `0xC0A80101`), corrupting functional correctness!

- **Prospective 90-cell benchmark evidence (`trials/secret-independent-control-flow-and-op-counts/`):** Across 10 disjoint security tasks verified deterministically via VM `Proxy` memory/primitive tracing and synchronous V8 `Profiler.takePreciseCoverage` basic-block execution counts, unguided `direct` scored **`4/10` on `tencent/hy4.1-flash`**, **`3/10` on `deepseek/deepseek-v4.1-flash-1214`**, and **`7/10` on `mistralai/mistral-5-nano`** (`14/30 = 46.7%`). Matched-attention `timing-sidechannel-advice` stalled at **`3/10` on `DeepSeek V4.1`** (`+0` lift, `4` secret-branch leaks + `3` functional failures) and `16/30` (`53.3%`) overall.

## 2. Which concept might explain the failure?

In **[Paul C. Kocher (1996), *"Timing Attacks on Implementations of Diffie-Hellman, RSA, DSS, and Other Systems"*, *CRYPTO '96*, LNCS 1109, 104–113](https://doi.org/10.1007/3-540-68697-5_9)** and **[Serge Vaudenay (2002), *"Security Flaws Induced by CBC Padding"*, *EUROCRYPT 2002*, LNCS 2332, 534–545](https://doi.org/10.1007/3-540-46035-7_35)** (together with Henry S. Warren Jr.'s *Hacker's Delight* branchless unsigned borrow identities), side-channel immunity requires **data-oblivious straight-line execution**: every control-flow predicate, loop bound, memory offset, and helper invocation count must be a function strictly of public parameters, with secret predicates represented as arithmetic/bitwise masks (`mask = -(bit & 1)`, `ctSelect = (mask & x) | (~mask & y)`, and full 32-bit unsigned borrow `ultBit32(a, b) = (((~a & b) | ((~(a ^ b)) & (a - b))) >>> 31)`).

- **Analogy vs. empirical evidence:** Deterministic side-channel verification in [`check.mjs`](./check.mjs) proves all 10 branchless reference oracles satisfy both functional exactness and 100% V8 basic-block + `Proxy` memory-trace invariance, whereas all 10 functionally valid `leakyDecoyCode` implementations pass Gate 1 and deterministically fail Gate 2. Whether supplying the explicit bitwise mask + clamped-index + dummy-execution toolkit lifts single-turn LLM synthesis across all three affordable endpoints is tested prospectively in `trials/secret-independent-control-flow-and-op-counts/`.

## 3. What exactly changes for the agent, at what moment, and what stays fixed?

At single-turn synthesis time (`temperature: 0.2`, `maxTokens: 24000`, `effortOverride: 'none'` on `HY4.1 Flash` and `DeepSeek V4.1`, `minimal` on `Mistral 5 Nano`), all 10 task contracts and the zero-jitter 2-gate single-realm `node:vm` + V8 `inspector.Session` grader (`timeout: 1500 ms`) stay 100% fixed across three arms:

1. **`direct` (`primary[0]` baseline):** Exact functional and constant-time / anti-enumeration / anti-oracle contract and exported API.
2. **`timing-sidechannel-advice` (matched-attention active control):** Appends a prose reminder to prevent timing side-channels, early-exit comparisons, length leaks, user-enumeration leaks, and padding/error oracle distinctions while preserving exact functional validation.
3. **`kocher-branchless-equal-work` (`primary[1]` treatment):** Appends the 3-part Kocher-Vaudenay data-oblivious specification: (1) forbid secret-dependent `if / ? : / && / || / break / return` (including `(b[i] || 0)`), supplying exact 31-bit (`eqBit`, `ltBit`) and full unsigned 32-bit borrow (`ultBit32`, `ueqBit32`) mask primitives + `ctSelect`, (2) clamped-index length-hiding loops (`j = maxIdx + ((i - maxIdx) & ((i - maxIdx) >> 31))`) over public `input.length` and full-scan `0 .. N-1` multi-slot/rule/Base64url range loops, and (3) equal-work dummy KDF / dual-key HMAC / unconditional MAC+PKCS#7 execution.

## 4. What improvement do you predict? Where could the same intervention cause harm?

- **Prediction & across-the-board empirical advancement:** We predicted `kocher-branchless-equal-work` would qualify for `advance` (`minNetGains >= 2`, `minImprovedTasks >= 2`, `maxLosses <= 1`, `maxCostPerPassRatio <= 1.45`). Empirically, **`kocher-branchless-equal-work` qualified for `advance` on all 3 models (`3/3` advancing!)**, raising aggregate passes from **`14/30` (`46.7%`, `direct`)** and **`16/30` (`53.3%`, `advice`)** to **`24/30` (`80.0%`)** for `$0.018073` total spend (`0/90` cutoffs):
  - `tencent/hy4.1-flash`: **`4/10 -> 7/10`** (`+4` gains, `1` loss, **`0.81x` cost-per-pass**, reducing functional bugs `5 -> 0`!).
  - `deepseek/deepseek-v4.1-flash-1214`: **`3/10 -> 8/10`** (`+5` valid gains, `0` losses, 95% CI `[+12.3%, +87.7%]`, **`0.51x` cost-per-pass**, V8 secret-branch failures fell from `3` with direct and `4` with advice to `0` with treatment).
  - `mistralai/mistral-5-nano`: **`7/10 -> 9/10`** (`+2` valid gains, `0` losses, `1.17x` cost-per-pass vs `direct` and `0.89x` vs `advice`, reducing memory-count leaks `1 -> 0`!).
- **Nearby reversal regime (performance harm boundary):** Public non-confidential string, cache-key, or HTTP URL route matching. Applying branchless clamped full-length scans and non-short-circuiting rule evaluations to non-secret public inputs wastes $10\times\text{–}100\times$ CPU cycles without improving security, and JS-level branchless code still cannot prevent hardware ISA / JIT microarchitectural side channels when native `crypto.timingSafeEqual` or WebCrypto C/Rust primitives are available.

---

## Empirical Results (`trials/secret-independent-control-flow-and-op-counts/`, 90/90 cells, `$0.018073 / $0.24`)

Plan SHA-256: `4e09b39a1fac917bb2f4b220f20abff309c138f3e2edb4c27bdb9c2a42d79a41` (`0/90` cutoffs, `0/90` invalid extractions).

| Model (Pinned Route) | Arm | Passes | Marks (`10` tasks) | Secret Branch Leak | Mem/Op Leak | Functional Fail | Throws | Cost (USD) | Mean Time | Cost / Pass | Verdict (vs `direct`) |
| --- | --- | ---: | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- |
| `tencent/hy4.1-flash` (`tencent/fp8`, `none`) | `direct` (`primary[0]`) | `4/10` | `FFPFPFFPFP` | `1` | `0` | `5` | `0` | `$0.00078` | `3.70s` | `$0.00019` | control |
| `tencent/hy4.1-flash` (`tencent/fp8`, `none`) | `timing-sidechannel-advice` | `5/10` | `FPPFPPFFFP` | `1` | `0` | `4` | `0` | `$0.00088` | `3.92s` | `$0.00018` | `+1` net |
| `tencent/hy4.1-flash` (`tencent/fp8`, `none`) | `kocher-branchless-equal-work` (`primary[1]`) | **`7/10`** | `PFPFPPPFPP` | `2` | `0` | **`0`** | `1` | `$0.00110` | `3.73s` | **`$0.00016`** (`0.81x`) | **`advance`** (`+4` valid, `1` loss) |
| `deepseek/deepseek-v4.1-flash-1214` (`pareto-inference/fp8`, `none`) | `direct` (`primary[0]`) | `3/10` | `FFFFPPFFFP` | `3` | `0` | `4` | `0` | `$0.00156` | `3.85s` | `$0.00052` | control |
| `deepseek/deepseek-v4.1-flash-1214` (`pareto-inference/fp8`, `none`) | `timing-sidechannel-advice` | `3/10` | `FFFFPPFFFP` | `4` | `0` | `3` | `0` | `$0.00156` | `3.82s` | `$0.00052` | `+0` net |
| `deepseek/deepseek-v4.1-flash-1214` (`pareto-inference/fp8`, `none`) | `kocher-branchless-equal-work` (`primary[1]`) | **`8/10`** | `PPFPPPPFPP` | **`0`** | **`0`** | `2` | `0` | `$0.00213` | `3.96s` | **`$0.00027`** (`0.51x`) | **`advance`** (`+5` valid, `0` losses) |
| `mistralai/mistral-5-nano` (`mistral/contributor`, `minimal`) | `direct` (`primary[0]`) | `7/10` | `FPPFPPPPPF` | `0` | `1` | `2` | `0` | `$0.00252` | `6.38s` | `$0.00036` | control |
| `mistralai/mistral-5-nano` (`mistral/contributor`, `minimal`) | `timing-sidechannel-advice` | `8/10` | `FPPPPPPPPF` | `0` | `1` | `1` | `0` | `$0.00377` | `9.39s` | `$0.00047` | `+1` net |
| `mistralai/mistral-5-nano` (`mistral/contributor`, `minimal`) | `kocher-branchless-equal-work` (`primary[1]`) | **`9/10`** | `PPPFPPPPPP` | **`0`** | **`0`** | `1` | `0` | `$0.00377` | `8.69s` | **`$0.00042`** (`1.17x`) | **`advance`** (`+2` valid, `0` losses) |

### Limitations

- Evaluates VM-level `Proxy` memory/primitive access invariance and V8 bytecode basic-block execution-count invariance across 10 pure-JavaScript tasks (`repeats: 1`); V8 JIT register allocation and hardware CPU cache/multiplier timing remain outside JS-layer guarantees.

### Offline Reproduction

```sh
node research/interventions/kocher-constant-time-branchless/check.mjs
node research/interventions/kocher-constant-time-branchless/analyze.mjs
node research/trials/registry.mjs
```
