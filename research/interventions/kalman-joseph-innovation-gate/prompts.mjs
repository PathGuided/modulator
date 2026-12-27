export const ARMS = [
  'direct',
  'kalman-numerical-stability-advice',
  'joseph-stabilized-mahalanobis-filter',
];

const ADVICE_BLOCK = `
### Numerical Stability & Outlier Validation Reminder
Preserve covariance matrix symmetry and positive-definiteness during ill-conditioned high-precision measurement updates, and validate noisy sensor readings against the predicted innovation covariance scale rather than rejecting outliers with fixed raw residual thresholds.`;

const JOSEPH_MAHALANOBIS_BLOCK = `
### Bucy-Joseph Covariance & Mahalanobis Innovation Gate Invariant
Enforce positive-definite covariance stability and scale-invariant outlier gating across every filter step:

1. **Symmetrized Time-Step Prediction**:
   - Propagate state \`xPred = F * x + B * u\` and covariance \`Ppred = sym(F * P * F^T + Q)\`, where \`sym(M)\` sets every entry \`(i, j)\` to \`0.5 * (M[i][j] + M[j][i])\`.
2. **Active-Channel Innovation Covariance**:
   - For the packet's observation matrix \`H\` and measurement noise \`R\`, compute residual \`v = z - H * xPred\` and symmetrized innovation covariance \`S = sym(H * Ppred * H^T + R)\`.
3. **Mahalanobis Chi-Square Validation Gate**:
   - Compute normalized innovation squared \`d2 = v^T * S^{-1} * v\` (for 1D scalar \`S\`, \`(v * v) / S\`; for 2x2 \`S\`, closed-form determinant inverse). If \`d2 > gateThreshold\`, reject the outlier packet—keeping \`(xPred, Ppred)\` intact while automatically scaling acceptance width after long dead-reckoning dropouts.
4. **Bucy-Joseph Quadratic Sum-of-PSD Update**:
   - Compute gain \`K = Ppred * H^T * S^{-1}\` and factor \`A = I - K * H\`.
   - Update mean \`x = xPred + K * v\` and update covariance strictly via the quadratic Joseph form:
     \`P = sym(A * Ppred * A^T + K * R * K^T)\`
     Never use asymmetric \`(I - K * H) * Ppred\`, which loses symmetry and drives diagonal variances or \`det(P)\` negative under high-precision updates (\`R << Ppred\`).`;

export function buildKalmanJosephPrompt(task, arm) {
  if (!ARMS.includes(arm)) {
    throw new Error(`Unknown arm: ${arm}`);
  }
  let guidance = '';
  if (arm === 'kalman-numerical-stability-advice') guidance = ADVICE_BLOCK;
  if (arm === 'joseph-stabilized-mahalanobis-filter') guidance = JOSEPH_MAHALANOBIS_BLOCK;

  return `You are implementing a pure-JavaScript state-estimation and sensor-fusion module in a clean sandbox (no external packages or Node built-ins required).

### Problem Specification
${task.spec}${guidance}

### Output Contract
- Define \`function ${task.entryFn}(...)\` matching the exact signature and return contract in the specification.
- Return ONLY a single fenced \`\`\`js ... \`\`\` code block containing your complete implementation (no prose outside the code block).`;
}
