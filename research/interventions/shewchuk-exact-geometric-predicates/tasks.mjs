import { readFileSync } from 'node:fs';
import { evaluateShewchukCandidate } from './verifier.mjs';
import { TASKS_A } from './tasks-a.mjs';
import { TASKS_B } from './tasks-b.mjs';

export const ROUTES = {
  'tencent/hy4.1-flash': ['tencent/hy4.1-flash', 'tencent/fp8', 'Tencent'],
  'deepseek/deepseek-v4.1-flash-1214': ['deepseek/deepseek-v4.1-flash-1214', 'pareto-inference/fp8', 'Pareto Inference'],
  'mistralai/mistral-5-nano': ['mistralai/mistral-5-nano', 'mistral/contributor', 'Mistral'],
};

export const TASKS = [...TASKS_A, ...TASKS_B];

export const GEOMETRY_DEGENERACY_ADVICE =
  'Handle collinearity, vertical and horizontal edges, shared endpoints, duplicate points, rays passing through vertices, and large coordinate offsets accurately without division-by-zero or precision glitches.';

export const EXACT_BIGINT_ORIENT2D_HALFOPEN_RULE = [
  'Structure 2D integer/fixed-grid computational geometry using an exact division-free BigInt orientation kernel and half-open straddle predicates (Shewchuk 1997; Edelsbrunner & Mucke 1990):',
  '1. **Single Exact `BigInt` Orientation & Segment-Membership Kernel (`orient2d`, `onSegment`):** Never compute slopes `dy / dx`, floating-point ray X-intercepts, or `Number` cross products (which lose low-order bits and collapse to `0` once `(bx - ax) * (cy - ay)` exceeds `Number.MAX_SAFE_INTEGER = 2^53 - 1` near `10^8` coordinates). Define ONE exact primitive `orient2d(a, b, c) = (BigInt(b.x) - BigInt(a.x)) * (BigInt(c.y) - BigInt(a.y)) - (BigInt(b.y) - BigInt(a.y)) * (BigInt(c.x) - BigInt(a.x))` (`> 0n` strict CCW left turn, `< 0n` strict CW right turn, `=== 0n` exact collinear; compute shoelace signed double-areas in `BigInt` as well) and `onSegment(a, b, p)` (`orient2d(a, b, p) === 0n` with `min(a.x, b.x) <= p.x <= max(a.x, b.x)` and `min(a.y, b.y) <= p.y <= max(a.y, b.y)`).',
  '2. **Boundary-First Short-Circuit & Degenerate-Endpoint Isolation:** Before testing interior parity or proper crossings, short-circuit exact boundary/degenerate cases: in point-in-polygon, check `onSegment(a, b, p)` across every outer and hole edge first to return `"BOUNDARY"` immediately; in segment-pair classification, handle zero-length point-segments up front, test collinearity (`o1 === 0n && o2 === 0n`) by projecting onto X (or Y when vertical `a1.x === a2.x`) to separate `"DISJOINT"`, single-point `"ENDPOINT_TOUCH"`, and positive-length `"COLLINEAR_OVERLAP"`, and distinguish shared endpoints from interior T-touches (`o === 0n && onSegment(...)`) and strict proper crossings (`o1` and `o2` opposite non-zero signs AND `o3` and `o4` opposite non-zero signs).',
  '3. **Half-Open Y-Straddle Ray Parity & Scaled-Integer Midpoint/Centroid Tests:** For `+X` ray casting after the boundary pass, consider ONLY edges satisfying the strict half-open condition `(a.y > p.y) !== (b.y > p.y)` (horizontal edges never enter; shared vertices toggle parity iff incident edges lie on opposite sides of `y = p.y`) and test `+X` crossing division-free via `b.y > a.y ? orient2d(a, b, p) > 0n : orient2d(b, a, p) > 0n`. When testing whether a chord midpoint or polygon centroid lies strictly inside a CCW ring, scale ring coordinates by `2n` or `BigInt(k)` instead of dividing coordinates in `Number`.',
].join('\n');

export function buildShewchukPrompt(task, arm) {
  const lines = [
    `Implement \`${task.fnName}\` in JavaScript satisfying every requirement below.`,
    'Keep internal reasoning concise and emit complete, self-contained standard JavaScript.',
    `Return ONLY a single fenced \`\`\`js ... \`\`\` code block containing \`${task.fnName}\` (no prose before or after).`,
    '',
    '### Specification',
    task.spec,
  ];
  if (arm === 'geometry-degeneracy-advice') {
    lines.push('', '### Geometric Guidance', GEOMETRY_DEGENERACY_ADVICE);
  } else if (arm === 'exact-bigint-orient2d-halfopen') {
    lines.push('', '### Exact Orientation & Degeneracy Architecture', EXACT_BIGINT_ORIENT2D_HALFOPEN_RULE);
  } else if (arm !== 'direct') {
    throw new Error(`Unknown arm ${arm}`);
  }
  return lines.join('\n');
}

export function gradeShewchukSubmission(task, code) {
  return evaluateShewchukCandidate(code, task.fnName, task.verifierSource, 450);
}

export function readTrialJson(name, trialId = 'robust-2d-orientation-and-degeneracies') {
  return JSON.parse(
    readFileSync(new URL(`./trials/${trialId}/${name}.json`, import.meta.url), 'utf8')
  );
}
