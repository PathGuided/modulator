# Can Hamming-pooled verification localize faults in O(log N) test runs instead of O(N)?

**Retrospective hold.** Both methods located all eight injected faults. With one fault, pooling used five logical runs instead of eight, a 37.5% reduction.

The [original plan](https://github.com/PathGuided/modulator/blob/f1d43f4c77b85827fbdf59944f700ff3136c9a1b/research/interventions/hamming-syndrome/trials/pooled-verification/plan.json) specified three bit pools and one confirmation. It required retirement below 50% savings. The implementation added an all-functions pool to distinguish a clean module from a fault at index zero. Five runs miss the original target. The hold applies to this modified protocol alone.

## Concept

**Coding theory transfer**: Hamming codes and non-adaptive group testing (Dorfman 1943) applied to host-side fault localization in multi-function modules.

Assign each of N independently testable functions a unique binary index. Create ceil(log2(N)) bit-pools (pool k contains functions whose k-th bit is set) plus one parity pool (all functions). Run each pool as a single test. The pass/fail pattern across bit-pools directly encodes the faulty function's binary index. The parity pool detects function 0 (binary 000, member of no bit-pool).

## Mechanism

For N=8 functions (3 bit-pools + 1 parity = 4 pools):

| Function | Binary | In Pools | Failure Pattern |
|----------|--------|----------|-----------------|
| 0 | 000 | parity only | PPP**F** → decode 000 = 0 |
| 1 | 001 | bit0, parity | **F**PP**F** → decode 001 = 1 |
| 2 | 010 | bit1, parity | P**F**P**F** → decode 010 = 2 |
| 3 | 011 | bit0,bit1,parity | **FF**P**F** → decode 011 = 3 |
| 4 | 100 | bit2, parity | PP**F****F** → decode 100 = 4 |
| 5 | 101 | bit0,bit2,parity | **F**P**F****F** → decode 101 = 5 |
| 6 | 110 | bit1,bit2,parity | P**FF****F** → decode 110 = 6 |
| 7 | 111 | all pools | **FFF****F** → decode 111 = 7 |

After decoding, one confirmation test on the identified function verifies the localization. Total: 4 pool runs + 1 confirm = **5 runs** vs 8 for individual testing.

## Validation Results (`trials/pooled-verification`)

Offline deterministic validation. No model calls. Synthetic faults injected at each of 8 positions in an 8-function string utility module.

| Metric | Individual | Hamming Pooled |
|--------|-----------|----------------|
| Test runs (all pass) | 8 | 4 |
| Test runs (1 fault) | 8 | 5 (4 pools + 1 confirm) |
| Localization accuracy | 8/8 (100%) | 8/8 (100%) |
| Reduction | — | **37.5%** |

A logical run returns one pass or fail. A pool checks its members until one fails. On a clean module the four pools make 20 function calls versus eight individually. The trial did not measure time or compute savings.

### Projected single-fault run counts for ceil(log2(N)) + 2

| N (functions) | Individual Runs | Hamming Runs | Reduction |
|---------------|----------------|--------------|-----------|
| 8 | 8 | 5 | 37.5% |
| 16 | 16 | 6 | 62.5% |
| 32 | 32 | 7 | 78.1% |
| 64 | 64 | 8 | 87.5% |
| 128 | 128 | 9 | 93.0% |

## Assumptions and Limitations

1. **Single-fault assumption**: Exactly one function is buggy. Matches prior Finding 13 ("most failures are one stated requirement implemented wrongly"). Multiple simultaneous faults require more complex pool designs (superimposed codes, disjunct matrices).
2. **Independent testability**: Each function must be testable in isolation and in groups. Functions with shared state or ordering dependencies may not pool cleanly.
3. **Offline validation only**: Test executions are VM function calls (near-zero cost). Whether shared setup costs outweigh repeated function calls remains open.
4. **No live model component**: This validates the host-side mechanism. A follow-up live trial would have models generate multi-function modules and measure real-world verification cost savings.

## Next Steps

1. Live trial: models generate multi-function modules, host verifies with both approaches, measure real compute savings
2. Extend to multiple simultaneous faults using superimposed codes
3. Apply to real repository test suites where per-test cost is significant

## Offline reproduction

```sh
node research/interventions/hamming-syndrome/check.mjs
```
