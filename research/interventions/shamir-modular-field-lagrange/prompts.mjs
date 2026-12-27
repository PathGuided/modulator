export const ARMS = [
  'direct',
  'modular-arithmetic-precision-advice',
  'bigint-field-lagrange-crt-ring',
];

const ADVICE_BLOCK = `
### Modular Arithmetic Precision Reminder
Avoid 53-bit IEEE-754 multiplication truncation, negative JavaScript remainders, and floating-point division by performing every modular product, inverse, remainder reduction, and polynomial interpolation step with exact arbitrary-precision integer arithmetic.`;

const BIGINT_LAGRANGE_CRT_BLOCK = `
### Exact BigInt Modular Ring, Lagrange Interpolation & Garner CRT Invariant
Enforce exact modular ring arithmetic and algebraic security checks across every operation:

1. **Ingress \`BigInt\` Lifting & Non-Negative Remainder**:
   - Lift every modulus and integer operand to \`BigInt\` at entry and normalize every sum, difference, and product via \`mod(a, m) = ((a % m) + m) % m\` (never \`Number\` \`(a * b) % m\`, which truncates products \`> 2^53 - 1\`; never \`Math.imul\`; never raw negative \`%\`). Convert back to the requested return type (\`Number\` or string) only at return.
2. **Universal Extended-Euclidean Modular Inverse**:
   - Compute \`modInv(a, m)\` via iterative Extended GCD (\`extGcd(mod(a, m), m)\`), which works across prime fields \`GF(p)\` and composite CRT moduli alike, rejecting non-invertible elements whenever \`gcd !== 1n\`.
3. **Shamir / Lagrange Interpolation & Overdetermined Verification**:
   - Require every share coordinate \`xm = mod(x, p)\` to be strictly non-zero (\`xm !== 0n\`, preventing \`f(0)\` plaintext leaks even when \`x\` is a multiple of \`p\`) and pairwise distinct modulo \`p\`.
   - Accumulate basis numerator \`num = mod(num * (xTarget - x_m), p)\` and denominator \`den = mod(den * (x_j - x_m), p)\` separately and multiply by \`modInv(den, p)\`.
   - Whenever \`m > k\` shares are supplied, evaluate the unique degree-\`< k\` polynomial from the first \`k\` shares across all remaining shares \`k .. m - 1\` to reject tampered share sets.
4. **Pairwise-Coprime CRT Reconstruction**:
   - Check \`gcd(m_i, m_j) === 1n\` for all modulus pairs and accumulate \`X = X + M * mod((r_i - (X % m_i)) * modInv(M % m_i, m_i), m_i)\`, \`M = M * m_i\` in \`BigInt\`.`;

export function buildShamirLagrangePrompt(task, arm) {
  if (!ARMS.includes(arm)) {
    throw new Error(`Unknown arm: ${arm}`);
  }
  let guidance = '';
  if (arm === 'modular-arithmetic-precision-advice') guidance = ADVICE_BLOCK;
  if (arm === 'bigint-field-lagrange-crt-ring') guidance = BIGINT_LAGRANGE_CRT_BLOCK;

  return `You are implementing a pure-JavaScript cryptographic and modular-algebra module in a clean sandbox (no external packages or Node built-ins required).

### Problem Specification
${task.spec}${guidance}

### Output Contract
- Define \`function ${task.entryFn}(...)\` matching the exact signature and return contract in the specification.
- Return ONLY a single fenced \`\`\`js ... \`\`\` code block containing your complete implementation (no prose outside the code block).`;
}
