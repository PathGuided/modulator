// Prompt builders for the 3 single-call synthesis arms of goldberg-exact-integer-basis:
// 1. `direct`: unguided baseline
// 2. `floating-point-caution` (primary[0]): standard numerical-hygiene advice control
// 3. `goldberg-bigint-hamilton-basis` (primary[1]): Goldberg 1991 + Fourier 1822 + Hamilton 1792 exact BigInt rational basis

const FOOTER = `Return ONLY one standalone JavaScript code block (\`\`\`js ... \`\`\`) defining top-level \`function solve(input)\` and all helper functions it calls.`;

export function buildGoldbergPrompt(task, arm) {
  if (arm === 'direct') {
    return `${task.spec}\n\n${FOOTER}`;
  }

  if (arm === 'floating-point-caution') {
    return `${task.spec}\n\nNumerical hygiene reminder: Avoid floating-point rounding bugs, convert units consistently, respect the specified rounding modes, and ensure multi-party splits sum to the exact total.\n\n${FOOTER}`;
  }

  if (arm === 'goldberg-bigint-hamilton-basis') {
    return `${task.spec}\n\nEnforce the Goldberg-Fourier-Hamilton Exact Rational BigInt Basis invariant:
1. **Forbid IEEE-754 Float Arithmetic**: Never add, subtract, multiply, or divide JSON \`Number\`s in floating-point (never write \`Math.round(x * 100)\`, since \`2.675 * 100 === 267.49999999999994\`, \`19.99 * 100 === 1998.9999999999998\`, and multi-factor products exceed \`2^53 - 1\`). Parse EVERY incoming \`Number\` or numeric string \`x\` via \`String(x)\` string-splitting (supporting optional sign and scientific exponent) into a normalized \`BigInt\` rational \`makeRat(n, d)\` with \`d > 0n\` reduced immediately by Euclidean \`gcd(|n|, |d|)\` (\`while (b > 0n) { const t = a % b; a = b; b = t; }\`). Never mix \`BigInt\` and \`Number\` operands in JS operators.
2. **Unrounded Rational Accrual & Single Terminal Euclidean Rounding**: Perform all intermediate sums, products, unit conversions, and divisions on normalized \`{ n, d }\` rationals. At each specified rounding boundary to \`k\` decimal places (\`scale = 10n ** BigInt(k)\`), compute \`num = r.n * scale\`, \`den = r.d\`, \`mag = num < 0n ? -num : num\`, \`q = mag / den\`, \`rem = mag % den\`:
   - round-half-away-from-zero: \`if (2n * rem >= den) q += 1n;\`
   - round-half-to-even: \`if (2n * rem > den || (2n * rem === den && (q & 1n) === 1n)) q += 1n;\`
   Restore the sign of \`num\` (when converting a settled 2-decimal cent count back into a rational dollar value for downstream fees/taxes, wrap \`makeRat(settledCents, 100n)\`).
3. **Exact Hamilton Largest-Remainder Apportionment**: To split integer cents \`pool\` (\`magPool = pool < 0n ? -pool : pool\`) across items with rational weights \`w_i\`, compute \`sumW = sum(w_i)\` and each item's exact rational quota \`q_i = ratDiv(ratMul({ n: magPool, d: 1n }, w_i), sumW)\`: floor share is \`base_i = q_i.n / q_i.d\` and exact remainder is \`rem_i = { n: q_i.n % q_i.d, d: q_i.d }\`. Sort candidates in **descending** remainder order via exact cross-multiplication: \`const lhs = a.rem.n * b.rem.d, rhs = b.rem.n * a.rem.d; if (lhs !== rhs) return lhs > rhs ? -1 : 1;\` (never \`Number(lhs - rhs)\`!), breaking ties as specified, award \`+1n\` to the top \`Number(magPool - sum(base_i))\` items, restore \`pool\`'s sign, and format all returned fields as plain \`String\`/\`Number\` values so no raw \`BigInt\` leaks.\n\n${FOOTER}`;
  }

  throw new Error(`Unknown arm: ${arm}`);
}
