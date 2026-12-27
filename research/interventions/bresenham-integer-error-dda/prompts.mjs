// Arm prompt builders for bresenham-integer-error-dda (Bresenham 1965; Amanatides & Woo 1987).

export const ARM_NAMES = [
  'direct',
  'drift-free-stepping-advice',
  'bresenham-integer-accumulator-dda',
];

const ADVICE_BLOCK = `### Numerical Stepping, Boundary & Grid-Traversal Guidance
Avoid cumulative floating-point drift, precision loss on large integers or ratios, off-by-one rounding errors on grazing thresholds, and missed or falsely merged corner crossings over hundreds of thousands of discrete steps so counts, coordinates, rational fractions, and grid intersections remain 100% exact and fast.`;

const BRESENHAM_BLOCK = `### Bresenham (1965) & Amanatides-Woo (1987) Exact BigInt Error-Accumulator DDA Architecture
Forbid IEEE-754 \`Number\` floating-point division, \`Math.sqrt\`, and float step accumulation (\`phase += P / Q\`, \`t += dt\`, \`H0 + t * dH\`) in all intermediate state and geometry checks:
1. **Exact \`BigInt\` Error-Accumulator Pacing & Multi-Axis Stepping**: Represent every rational rate \`P / Q\` (or compound product of ratios reduced by Euclidean \`BigInt\` \`gcd\`) with \`BigInt\` numerator \`P\`, denominator \`Q\`, and integer remainder \`0n <= acc < Q\` (initialized to \`0n\` for floor/accrual/sigma-delta pacing, or \`L / 2n\` for symmetric midpoint nearest-integer coordinate rounding \`floor((2*k*|d| + L) / (2*L))\`). For step-by-step emission: \`acc += P; while (acc >= Q) { acc -= Q; emit(); }\`. For \`O(1)\` bulk advance over \`N\` steps: \`tot = acc + BigInt(N) * P; emitted = tot / Q; acc = tot % Q\`. Scale continuous token/credit caps by \`Q\` (\`scaledCap = BigInt(cap) * Q\`) so additions, comparisons, and ceiling waits \`(need - cur + P - 1n) / P\` stay 100% integer.
2. **Cross-Multiplied Integer Amanatides-Woo Grid & Elevation DDA**: Never divide ray parameters into floats. Scale 2D/3D sub-cell ray times by common integer denominator \`den = absDx * absDy * absDz\` (or \`2n * absDr * absDc\` from cell centers) so next boundary times \`tMaxX, tMaxY, tMaxZ\` and increments \`dTx, dTy, dTz\` are exact \`BigInt\`s! At each crossing \`tCur = min(tMax...)\`, test exact equality \`tMaxAxis === tCur\` to step all simultaneously crossed axes together with zero epsilon fuzz, reduce \`tCur / den\` via \`BigInt\` \`gcd\` for irreducible entry fractions, and test elevation grazing inequalities by cross-multiplying \`(BigInt(hCell) - H0) * den > tNum * (H1 - H0)\`. For large-radius \`x^2 + y^2 <= R^2\` lattice bands, compute initial \`x\` via \`BigInt\` integer binary-search \`isqrt(R^2 - yStart^2)\` and decrement \`x\` monotonically as \`y\` increments.`;

export function buildBresenhamPrompt(task, arm) {
  const footer = `Return ONLY a single fenced \`\`\`js\`\`\` code block defining \`class ${task.className}\` (plus any private helper functions inside the block). Do not use external packages.`;
  if (arm === 'direct') {
    return `${task.spec}\n\n${footer}`;
  }
  if (arm === 'drift-free-stepping-advice') {
    return `${task.spec}\n\n${ADVICE_BLOCK}\n\n${footer}`;
  }
  if (arm === 'bresenham-integer-accumulator-dda') {
    return `${task.spec}\n\n${BRESENHAM_BLOCK}\n\n${footer}`;
  }
  throw new Error(`Unknown arm: ${arm}`);
}
