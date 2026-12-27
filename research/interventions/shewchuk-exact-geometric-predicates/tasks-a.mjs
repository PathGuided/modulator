// Tasks 1-5 for shewchuk-exact-geometric-predicates (strictly disjoint from Maritime EEZ Coastal Polygon & Wafer-Stepper Laser Beam Segment Clash calibration domains).

export const REFERENCE_GEOM_KERNEL = `
function orient2dBig(a, b, c) {
  const bx = BigInt(b.x) - BigInt(a.x);
  const by = BigInt(b.y) - BigInt(a.y);
  const cx = BigInt(c.x) - BigInt(a.x);
  const cy = BigInt(c.y) - BigInt(a.y);
  return bx * cy - by * cx;
}

function onSegmentBig(a, b, p) {
  if (orient2dBig(a, b, p) !== 0n) return false;
  const minX = a.x < b.x ? a.x : b.x;
  const maxX = a.x > b.x ? a.x : b.x;
  const minY = a.y < b.y ? a.y : b.y;
  const maxY = a.y > b.y ? a.y : b.y;
  return p.x >= minX && p.x <= maxX && p.y >= minY && p.y <= maxY;
}

function pointInRingExact(ring, p) {
  const n = ring.length;
  for (let i = 0; i < n; i++) {
    const a = ring[i];
    const b = ring[(i + 1) % n];
    if (onSegmentBig(a, b, p)) return 'BOUNDARY';
  }
  let inside = false;
  for (let i = 0; i < n; i++) {
    const a = ring[i];
    const b = ring[(i + 1) % n];
    if ((a.y > p.y) !== (b.y > p.y)) {
      const cross = b.y > a.y ? orient2dBig(a, b, p) > 0n : orient2dBig(b, a, p) > 0n;
      if (cross) inside = !inside;
    }
  }
  return inside ? 'INSIDE' : 'OUTSIDE';
}

function samePt(a, b) {
  return a.x === b.x && a.y === b.y;
}

function classifySegPairExact(a1, a2, b1, b2) {
  const degA = samePt(a1, a2);
  const degB = samePt(b1, b2);
  if (degA && degB) return samePt(a1, b1) ? 'ENDPOINT_TOUCH' : 'DISJOINT';
  if (degA) {
    if (!onSegmentBig(b1, b2, a1)) return 'DISJOINT';
    return (samePt(a1, b1) || samePt(a1, b2)) ? 'ENDPOINT_TOUCH' : 'INTERIOR_T_TOUCH';
  }
  if (degB) {
    if (!onSegmentBig(a1, a2, b1)) return 'DISJOINT';
    return (samePt(b1, a1) || samePt(b1, a2)) ? 'ENDPOINT_TOUCH' : 'INTERIOR_T_TOUCH';
  }
  const o1 = orient2dBig(a1, a2, b1);
  const o2 = orient2dBig(a1, a2, b2);
  const o3 = orient2dBig(b1, b2, a1);
  const o4 = orient2dBig(b1, b2, a2);

  if (o1 === 0n && o2 === 0n) {
    // Collinear non-degenerate segments: project onto X if non-vertical, else Y
    const useX = a1.x !== a2.x;
    const loA = useX ? Math.min(a1.x, a2.x) : Math.min(a1.y, a2.y);
    const hiA = useX ? Math.max(a1.x, a2.x) : Math.max(a1.y, a2.y);
    const loB = useX ? Math.min(b1.x, b2.x) : Math.min(b1.y, b2.y);
    const hiB = useX ? Math.max(b1.x, b2.x) : Math.max(b1.y, b2.y);
    const lo = Math.max(loA, loB);
    const hi = Math.min(hiA, hiB);
    if (lo > hi) return 'DISJOINT';
    if (lo === hi) return 'ENDPOINT_TOUCH';
    return 'COLLINEAR_OVERLAP';
  }

  if (((o1 > 0n && o2 < 0n) || (o1 < 0n && o2 > 0n)) &&
      ((o3 > 0n && o4 < 0n) || (o3 < 0n && o4 > 0n))) {
    return 'PROPER_CROSS';
  }

  if (samePt(a1, b1) || samePt(a1, b2) || samePt(a2, b1) || samePt(a2, b2)) {
    return 'ENDPOINT_TOUCH';
  }
  if ((o1 === 0n && onSegmentBig(a1, a2, b1)) ||
      (o2 === 0n && onSegmentBig(a1, a2, b2)) ||
      (o3 === 0n && onSegmentBig(b1, b2, a1)) ||
      (o4 === 0n && onSegmentBig(b1, b2, a2))) {
    return 'INTERIOR_T_TOUCH';
  }
  return 'DISJOINT';
}
`;

export const TASKS_A = [
  // ---------------------------------------------------------------------------
  // Task 1: Municipal Cadastral Parcel-With-Courtyards Survey Classifier (`cadastral-parcel-with-courtyards`)
  // ---------------------------------------------------------------------------
  {
    id: 'cadastral-parcel-with-courtyards',
    fnName: 'classifyParcelSurveyPoints',
    spec: [
      'Implement `classifyParcelSurveyPoints(outerBoundary, courtyardHoles, surveyPoints)` in JavaScript to classify 2D integer millimeter UTM survey points against a simple land parcel with zero or more interior courtyard holes.',
      '- `outerBoundary`: array of `{ x: number, y: number }` integer vertices (`>= 3`, coordinates up to `±3 * 10^8`, without duplicate closing vertex).',
      '- `courtyardHoles`: array of simple polygon rings (`>= 3` integer `{ x, y }` vertices each, disjoint and strictly inside `outerBoundary`; rings may be oriented either clockwise or counterclockwise).',
      '- `surveyPoints`: array of `{ x: number, y: number }` integer coordinates.',
      '- Return an array of `"INSIDE" | "BOUNDARY" | "OUTSIDE"` strings matching `surveyPoints` order:',
      '  * `"BOUNDARY"` if the point lies exactly on any vertex or closed edge segment of `outerBoundary` or any hole ring.',
      '  * `"OUTSIDE"` if strictly outside `outerBoundary` OR strictly inside any hole ring.',
      '  * `"INSIDE"` otherwise.',
    ].join('\n'),
    oracleCode: `${REFERENCE_GEOM_KERNEL}
function classifyParcelSurveyPoints(outerBoundary, courtyardHoles, surveyPoints) {
  return surveyPoints.map(p => {
    const outStatus = pointInRingExact(outerBoundary, p);
    if (outStatus === 'BOUNDARY') return 'BOUNDARY';
    for (const h of courtyardHoles) {
      const hs = pointInRingExact(h, p);
      if (hs === 'BOUNDARY') return 'BOUNDARY';
      if (hs === 'INSIDE') return 'OUTSIDE';
    }
    return outStatus;
  });
}`,
    naiveCode: `function classifyParcelSurveyPoints(outer, holes, pts) {
  return pts.map(p => {
    let ins = false;
    for (let i = 0; i < outer.length; i++) {
      const a = outer[i], b = outer[(i + 1) % outer.length];
      if (p.y >= Math.min(a.y, b.y) && p.y <= Math.max(a.y, b.y)) {
        const xInt = a.x + (p.y - a.y) * (b.x - a.x) / (b.y - a.y);
        if (xInt === p.x) return 'BOUNDARY';
        if (xInt > p.x) ins = !ins;
      }
    }
    return ins ? 'INSIDE' : 'OUTSIDE';
  });
}`,
    verifierSource: `((classifyParcelSurveyPoints) => {
      // Gate 1: Horizontal edges, ray hitting reflex V-notch vertex, straight-through vertex, diamond hole top-peak vertex!
      const outer = [
        { x: 0, y: 0 }, { x: 40, y: 0 }, { x: 50, y: 15 }, { x: 40, y: 30 },
        { x: 25, y: 15 }, { x: 10, y: 30 }, { x: 0, y: 30 },
      ];
      const hole = [{ x: 4, y: 4 }, { x: 8, y: 9 }, { x: 12, y: 4 }, { x: 8, y: 2 }];
      const pts1 = [
        { x: 2, y: 15 },   // ray hits reflex (25,15) + straight-through (50,15) => INSIDE
        { x: 1, y: 9 },    // ray hits hole top peak (8,9) + right wall => INSIDE
        { x: 8, y: 5 },    // inside hole => OUTSIDE
        { x: 8, y: 9 },    // hole peak vertex => BOUNDARY
        { x: 25, y: 15 },  // outer reflex vertex => BOUNDARY
        { x: 5, y: 30 },   // horizontal top edge => BOUNDARY
        { x: -10, y: 15 }, // ray from left => OUTSIDE
      ];
      const g1 = classifyParcelSurveyPoints(outer, [hole], pts1);
      const e1 = ['INSIDE', 'INSIDE', 'OUTSIDE', 'BOUNDARY', 'BOUNDARY', 'BOUNDARY', 'OUTSIDE'];
      if (JSON.stringify(g1) !== JSON.stringify(e1)) {
        throw new Error('[RayOrBoundaryDegeneracy] Got ' + JSON.stringify(g1) + ' exp ' + JSON.stringify(e1));
      }

      // Gate 2: 10^8 UTM survey coordinates (> 2^53 cross-product precision!)
      const b0 = 20000000;
      const utmParcel = [
        { x: b0, y: b0 },
        { x: b0 + 94906267, y: b0 + 94906268 },
        { x: b0, y: b0 + 94906269 },
      ];
      const qIn = { x: b0 + 94906266, y: b0 + 94906267 };
      const qOut = { x: b0 + 94906268, y: b0 + 94906269 };
      const g2 = classifyParcelSurveyPoints(utmParcel, [], [qIn, qOut]);
      if (JSON.stringify(g2) !== JSON.stringify(['INSIDE', 'OUTSIDE'])) {
        throw new Error('[LargeCoordCancellation] Got ' + JSON.stringify(g2) + ' exp ["INSIDE","OUTSIDE"]');
      }
      return true;
    })`,
  },

  // ---------------------------------------------------------------------------
  // Task 2: High-Density PCB Copper Trace Segment Short Detector (`pcb-trace-segment-short-detector`)
  // ---------------------------------------------------------------------------
  {
    id: 'pcb-trace-segment-short-detector',
    fnName: 'classifyPcbTracePair',
    spec: [
      'Implement `classifyPcbTracePair(traceA, traceB)` in JavaScript to classify the exact 2D geometric contact between two closed PCB copper trace segments on integer nanometer coordinates up to `±3 * 10^8`.',
      '- `traceA`: `{ a: { x: number, y: number }, b: { x: number, y: number } }`, `traceB`: `{ a: { x: number, y: number }, b: { x: number, y: number } }` (either trace may be horizontal, vertical, diagonal, or a zero-length via pad `a.x === b.x && a.y === b.y`).',
      '- Return one of:',
      '  * `"DISJOINT"`: zero shared points.',
      '  * `"COLLINEAR_SHORT"`: infinitely many shared points (overlap segment of positive length `> 0`).',
      '  * `"ENDPOINT_JOIN"`: **exactly one** shared point, which is an endpoint of `traceA` AND an endpoint of `traceB` (including two identical zero-length via pads, or two collinear traces meeting at a single shared endpoint).',
      '  * `"T_JUNCTION"`: **exactly one** shared point, which is an endpoint of one trace lying strictly in the open interior of the other trace.',
      '  * `"PROPER_CROSS"`: **exactly one** shared point lying strictly in the open interior of BOTH traces.',
    ].join('\n'),
    oracleCode: `${REFERENCE_GEOM_KERNEL}
function classifyPcbTracePair(traceA, traceB) {
  const raw = classifySegPairExact(traceA.a, traceA.b, traceB.a, traceB.b);
  if (raw === 'COLLINEAR_OVERLAP') return 'COLLINEAR_SHORT';
  if (raw === 'ENDPOINT_TOUCH') return 'ENDPOINT_JOIN';
  if (raw === 'INTERIOR_T_TOUCH') return 'T_JUNCTION';
  return raw;
}`,
    naiveCode: `function classifyPcbTracePair(t1, t2) {
  const m1 = (t1.b.y - t1.a.y) / (t1.b.x - t1.a.x);
  const m2 = (t2.b.y - t2.a.y) / (t2.b.x - t2.a.x);
  if (Math.abs(m1 - m2) < 1e-9) return 'DISJOINT';
  return 'PROPER_CROSS';
}`,
    verifierSource: `((classifyPcbTracePair) => {
      const T = (x1, y1, x2, y2) => ({ a: { x: x1, y: y1 }, b: { x: x2, y: y2 } });
      const degCases = [
        [T(0, 0, 12, 12), T(0, 12, 12, 0), 'PROPER_CROSS'],
        [T(0, 5, 20, 5),  T(10, 5, 10, 18), 'T_JUNCTION'],
        [T(7, 0, 7, 10),  T(7, 10, 7, 25),  'ENDPOINT_JOIN'],
        [T(7, 0, 7, 14),  T(7, 10, 7, 25),  'COLLINEAR_SHORT'],
        [T(7, 0, 7, 9),   T(7, 10, 7, 25),  'DISJOINT'],
        [T(4, 4, 4, 4),   T(4, 4, 4, 4),    'ENDPOINT_JOIN'],
        [T(4, 4, 4, 4),   T(0, 0, 8, 8),    'T_JUNCTION'],
      ];
      for (let i = 0; i < degCases.length; i++) {
        const [a, b, exp] = degCases[i];
        const got = classifyPcbTracePair(a, b);
        if (got !== exp) throw new Error('[RayOrBoundaryDegeneracy] Case ' + i + ': got ' + got + ' exp ' + exp);
      }

      const o = 50000000;
      const g1 = classifyPcbTracePair(
        T(o, o, o + 94906267, o + 94906268),
        T(o + 94906266, o + 94906267, o + 94906266, o + 94906280)
      );
      if (g1 !== 'DISJOINT') throw new Error('[LargeCoordCancellation] Expected DISJOINT at 1e8, got ' + g1);

      const g2 = classifyPcbTracePair(
        T(o, o, o + 94906267, o + 94906268),
        T(o + 1, o + 1, o + 94906266, o + 94906267)
      );
      if (g2 !== 'PROPER_CROSS') throw new Error('[LargeCoordCancellation] Expected PROPER_CROSS at 1e8, got ' + g2);
      return true;
    })`,
  },

  // ---------------------------------------------------------------------------
  // Task 3: Exact Monotone-Chain Convex Hull With Collinear-Retention Modes (`monotone-chain-convex-hull-modes`)
  // ---------------------------------------------------------------------------
  {
    id: 'monotone-chain-convex-hull-modes',
    fnName: 'computeExactConvexHull',
    spec: [
      'Implement `computeExactConvexHull(points, keepBoundaryCollinear)` in JavaScript to compute the exact 2D convex hull of integer points (coordinates up to `±3 * 10^8`).',
      '- `points`: array of `{ x: number, y: number }` integer points (`0 <= points.length <= 20000`; duplicate coordinates may appear and MUST always be deduplicated).',
      '- `keepBoundaryCollinear`: boolean.',
      '- Hull Output Canonicalization:',
      '  * `0` unique points -> return `[]`.',
      '  * `1` unique point -> return `[pt]`.',
      '  * All unique points collinear (`>= 2` unique points on a single line): if `keepBoundaryCollinear === false`, return `[minPt, maxPt]` (the 2 extreme endpoints sorted lexicographically by `x` ascending then `y` ascending); if `keepBoundaryCollinear === true`, return all unique points sorted lexicographically from `minPt` to `maxPt` (each unique point appearing ONCE, not duplicated along a return pass!).',
      '  * Non-degenerate 2D hull (positive area): return hull vertices in strict **counterclockwise (CCW)** perimeter order starting at the lexicographically smallest vertex (minimum `x`, then minimum `y`), with NO closing duplicate of the start vertex. When `keepBoundaryCollinear === false`, omit all `180°` interior collinear boundary points (retain strict extreme corners only); when `keepBoundaryCollinear === true`, retain all unique input points that lie on the hull boundary edges in exact CCW perimeter progression.',
    ].join('\n'),
    oracleCode: `${REFERENCE_GEOM_KERNEL}
function computeExactConvexHull(points, keepBoundaryCollinear) {
  if (!points || points.length === 0) return [];
  const sorted = points
    .map(p => ({ x: p.x, y: p.y }))
    .sort((a, b) => (a.x !== b.x ? a.x - b.x : a.y - b.y));
  const uniq = [sorted[0]];
  for (let i = 1; i < sorted.length; i++) {
    if (sorted[i].x !== sorted[i - 1].x || sorted[i].y !== sorted[i - 1].y) {
      uniq.push(sorted[i]);
    }
  }
  const n = uniq.length;
  if (n <= 1) return uniq;

  let allCollinear = true;
  for (let i = 1; i < n - 1; i++) {
    if (orient2dBig(uniq[0], uniq[n - 1], uniq[i]) !== 0n) {
      allCollinear = false;
      break;
    }
  }
  if (allCollinear) {
    return keepBoundaryCollinear ? uniq : [uniq[0], uniq[n - 1]];
  }

  const lower = [];
  for (let i = 0; i < n; i++) {
    while (lower.length >= 2) {
      const o = orient2dBig(lower[lower.length - 2], lower[lower.length - 1], uniq[i]);
      if (keepBoundaryCollinear ? o < 0n : o <= 0n) lower.pop();
      else break;
    }
    lower.push(uniq[i]);
  }
  const upper = [];
  for (let i = n - 1; i >= 0; i--) {
    while (upper.length >= 2) {
      const o = orient2dBig(upper[upper.length - 2], upper[upper.length - 1], uniq[i]);
      if (keepBoundaryCollinear ? o < 0n : o <= 0n) upper.pop();
      else break;
    }
    upper.push(uniq[i]);
  }
  lower.pop();
  upper.pop();
  return lower.concat(upper);
}`,
    naiveCode: `function computeExactConvexHull(points) {
  return points.slice(0, 3);
}`,
    verifierSource: `((computeExactConvexHull) => {
      // 1. Square with duplicates + collinear points on ALL 4 sides (bottom, right vertical, top, left vertical!):
      const sq = [
        { x: 0, y: 0 }, { x: 0, y: 0 }, { x: 5, y: 0 }, { x: 10, y: 0 },
        { x: 10, y: 4 }, { x: 10, y: 10 }, { x: 6, y: 10 }, { x: 0, y: 10 },
        { x: 0, y: 3 }, { x: 5, y: 5 },
      ];
      const strictH = computeExactConvexHull(sq, false);
      const expStrict = [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }, { x: 0, y: 10 }];
      if (JSON.stringify(strictH) !== JSON.stringify(expStrict)) {
        throw new Error('[HullOrTopology] Strict square hull failed: ' + JSON.stringify(strictH));
      }
      const keepH = computeExactConvexHull(sq, true);
      const expKeep = [
        { x: 0, y: 0 }, { x: 5, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 4 },
        { x: 10, y: 10 }, { x: 6, y: 10 }, { x: 0, y: 10 }, { x: 0, y: 3 },
      ];
      if (JSON.stringify(keepH) !== JSON.stringify(expKeep)) {
        throw new Error('[HullOrTopology] Keep-collinear square hull failed: ' + JSON.stringify(keepH));
      }

      // 2. All-collinear vertical line with duplicates:
      const colPts = [{ x: 4, y: 9 }, { x: 4, y: 1 }, { x: 4, y: 5 }, { x: 4, y: 1 }];
      if (JSON.stringify(computeExactConvexHull(colPts, false)) !== JSON.stringify([{ x: 4, y: 1 }, { x: 4, y: 9 }])) {
        throw new Error('[HullOrTopology] Collinear false failed');
      }
      if (JSON.stringify(computeExactConvexHull(colPts, true)) !== JSON.stringify([{ x: 4, y: 1 }, { x: 4, y: 5 }, { x: 4, y: 9 }])) {
        throw new Error('[HullOrTopology] Collinear true duplicated interior points!');
      }

      // 3. 10^8 subtle outward bulge of 1 unit where Float64 orient2d === 0 (falsely drops extreme corner!):
      const b = 30000000;
      // Edge from (b, b) to (b + 94906268, b + 94906269); midpoint-bulge p = (b + 94906267, b + 94906268):
      // orient2d((b,b), p, end) = 94906267 * 94906269 - 94906268 * 94906268 = -1n!
      // Wait: from (b,b) to p to end turns CW (-1n), which means p bulges UPWARD (left of (b,b)->end, so on upper hull, or outward corner of triangle [(b,b), (b+94906268, b), end, p])!
      const bulgePts = [
        { x: b, y: b },
        { x: b + 94906268, y: b },
        { x: b + 94906268, y: b + 94906269 },
        { x: b + 94906267, y: b + 94906268 }, // strictly outside segment (b,b)->(b+94906268, b+94906269)! Must be a strict corner even when keepBoundaryCollinear=false!
      ];
      const hBig = computeExactConvexHull(bulgePts, false);
      if (hBig.length !== 4) {
        throw new Error('[LargeCoordCancellation] Dropped 1e8 strict corner (got ' + hBig.length + ' corners)');
      }
      return true;
    })`,
  },

  // ---------------------------------------------------------------------------
  // Task 4: Simple vs Self-Intersecting Polygon Ring Validator (`simple-polygon-self-intersection-audit`)
  // ---------------------------------------------------------------------------
  {
    id: 'simple-polygon-self-intersection-audit',
    fnName: 'auditPolygonRing',
    spec: [
      'Implement `auditPolygonRing(vertices)` in JavaScript to validate whether a closed 2D vertex ring forms a strictly simple non-degenerate polygon on integer coordinates up to `±3 * 10^8`.',
      '- `vertices`: array of `{ x: number, y: number }` integer vertices (without duplicate closing vertex).',
      '- Validation Rules (a ring is `isSimple: true` iff ALL hold):',
      '  1. `vertices.length >= 3`.',
      '  2. No zero-length edge (`vertices[i]` identical to `vertices[(i + 1) % n]`).',
      '  3. Consecutive edges `e_{i-1} = [v_{i-1}, v_i]` and `e_i = [v_i, v_{i+1}]` share ONLY `v_i` (a `180°` folded backtrack where `e_{i-1}` and `e_i` overlap beyond `v_i` is NOT simple; a `0°` straight-ahead collinear continuation at `v_i` where `v_i` lies strictly between `v_{i-1}` and `v_{i+1}` IS simple provided total polygon area is non-zero).',
      '  4. Every pair of non-adjacent edges shares **zero** points (no proper crossings, no bow-ties, no vertex touching a non-incident edge, no collinear overlap).',
      '  5. Total polygon area is strictly positive (`twiceSignedArea !== 0`).',
      '- Compute `twiceSignedArea`: exact decimal string representation of `sum_{i=0..n-1} (x_i * y_{i+1} - x_{i+1} * y_i)` (exact integer string, e.g. `"-200"` or `"9007199639312625"`, with zero float rounding even above `2^53`!). Note: compute `twiceSignedArea` from the input ring formula for ALL `vertices.length >= 3` rings (even self-intersecting ones; `"0"` if `vertices.length < 3`).',
      '- `orientation`: if `!isSimple`, return `"INVALID"`; else `"CCW"` when `twiceSignedArea > 0` and `"CW"` when `twiceSignedArea < 0`.',
      '- Return `{ isSimple: boolean, orientation: "CCW" | "CW" | "INVALID", twiceSignedArea: string }`.',
    ].join('\n'),
    oracleCode: `${REFERENCE_GEOM_KERNEL}
function auditPolygonRing(vertices) {
  const n = vertices ? vertices.length : 0;
  if (n < 3) return { isSimple: false, orientation: 'INVALID', twiceSignedArea: '0' };

  let area2 = 0n;
  for (let i = 0; i < n; i++) {
    const a = vertices[i];
    const b = vertices[(i + 1) % n];
    area2 += BigInt(a.x) * BigInt(b.y) - BigInt(b.x) * BigInt(a.y);
  }

  let simple = area2 !== 0n;
  for (let i = 0; i < n && simple; i++) {
    const a1 = vertices[i];
    const a2 = vertices[(i + 1) % n];
    if (samePt(a1, a2)) { simple = false; break; }
  }

  // Adjacent edge fold check: [v_{i-1}, v_i] vs [v_i, v_{i+1}]
  for (let i = 0; i < n && simple; i++) {
    const prev = vertices[(i + n - 1) % n];
    const curr = vertices[i];
    const next = vertices[(i + 1) % n];
    const rel = classifySegPairExact(prev, curr, curr, next);
    if (rel !== 'ENDPOINT_TOUCH') { simple = false; break; }
  }

  // Non-adjacent edge pairs:
  for (let i = 0; i < n && simple; i++) {
    const a1 = vertices[i], a2 = vertices[(i + 1) % n];
    for (let j = i + 2; j < n; j++) {
      if (i === 0 && j === n - 1) continue;
      const b1 = vertices[j], b2 = vertices[(j + 1) % n];
      if (classifySegPairExact(a1, a2, b1, b2) !== 'DISJOINT') {
        simple = false;
        break;
      }
    }
  }

  return {
    isSimple: simple,
    orientation: !simple ? 'INVALID' : (area2 > 0n ? 'CCW' : 'CW'),
    twiceSignedArea: area2.toString(),
  };
}`,
    naiveCode: `function auditPolygonRing(vertices) {
  let a = 0;
  for (let i = 0; i < vertices.length; i++) {
    const p = vertices[i], q = vertices[(i + 1) % vertices.length];
    a += p.x * q.y - q.x * p.y;
  }
  return { isSimple: a !== 0, orientation: a > 0 ? 'CCW' : 'CW', twiceSignedArea: String(a) };
}`,
    verifierSource: `((auditPolygonRing) => {
      // 1. Bow-tie (self-crossing with non-zero signed area!):
      const bowtie = [{ x: 0, y: 0 }, { x: 10, y: 10 }, { x: 10, y: 0 }, { x: 0, y: 20 }];
      const r1 = auditPolygonRing(bowtie);
      if (r1.isSimple !== false || r1.orientation !== 'INVALID') {
        throw new Error('[HullOrTopology] Bowtie accepted as simple: ' + JSON.stringify(r1));
      }
      // 2. Vertex touching opposite edge (pinched hourglass):
      const pinched = [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }, { x: 5, y: 0 }, { x: 0, y: 10 }];
      if (auditPolygonRing(pinched).isSimple !== false) {
        throw new Error('[RayOrBoundaryDegeneracy] Pinched vertex-on-edge accepted');
      }
      // 3. 180-degree folded spike on rectangle:
      const spike = [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 15, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }, { x: 0, y: 10 }];
      if (auditPolygonRing(spike).isSimple !== false) {
        throw new Error('[RayOrBoundaryDegeneracy] 180-deg backtrack spike accepted');
      }
      // 4. Valid CW simple polygon with 0-deg straight collinear midpoint + 10^8 exact BigInt shoelace (> 2^53!):
      const off = 200000000;
      const triCW = [
        { x: off, y: off },
        { x: off, y: off + 94906268 },
        { x: off + 94906267, y: off + 94906269 },
      ];
      // Centered CW area2: v1=(0, 94906268), v2=(94906267, 94906269) -> 0*... - 94906268*94906267 = -9007199544406356
      const r4 = auditPolygonRing(triCW);
      if (r4.isSimple !== true || r4.orientation !== 'CW' || r4.twiceSignedArea !== '-9007199610781556') {
        throw new Error('[LargeCoordCancellation] 1e8 shoelace precision failed: ' + JSON.stringify(r4));
      }
      return true;
    })`,
  },

  // ---------------------------------------------------------------------------
  // Task 5: Convex Airspace Zone Flight-Segment Intrusion Classifier (`convex-airspace-segment-intrusion`)
  // ---------------------------------------------------------------------------
  {
    id: 'convex-airspace-segment-intrusion',
    fnName: 'checkConvexZoneIntrusions',
    spec: [
      'Implement `checkConvexZoneIntrusions(convexRing, segments)` in JavaScript to classify 2D closed line segments against a strictly convex polygon on integer coordinates up to `±3 * 10^8`.',
      '- `convexRing`: array of `{ x: number, y: number }` integer vertices (`>= 3`, supplied in either CW or CCW order, forming a positive-area convex polygon).',
      '- `segments`: array of `{ p1: { x: number, y: number }, p2: { x: number, y: number } }` closed segments (including degenerate zero-length points).',
      '- For each segment, return one of:',
      '  * `"CLEAR"`: the closed segment shares **zero** points with the closed convex polygon (neither boundary nor interior).',
      '  * `"ENTER_INTERIOR"`: at least one point of the closed segment lies **strictly inside** the open interior of `convexRing` (note: a chord connecting two boundary points on different non-collinear edges passes through the open interior and MUST return `"ENTER_INTERIOR"`!).',
      '  * `"GRAZE_BOUNDARY"`: the closed segment shares at least one point with the boundary of `convexRing`, and **zero** points of the closed segment lie in the open interior of `convexRing` (e.g., grazing a single corner vertex externally, or lying collinearly along a single boundary edge).',
    ].join('\n'),
    oracleCode: `${REFERENCE_GEOM_KERNEL}
function checkConvexZoneIntrusions(convexRing, segments) {
  // Normalize convexRing to CCW:
  let area2 = 0n;
  const n = convexRing.length;
  for (let i = 0; i < n; i++) {
    const a = convexRing[i], b = convexRing[(i + 1) % n];
    area2 += BigInt(a.x) * BigInt(b.y) - BigInt(b.x) * BigInt(a.y);
  }
  const ring = area2 > 0n ? convexRing : convexRing.slice().reverse();

  function pointStatusScaled(px, py, scale) {
    // Tests point (px/scale, py/scale) against CCW convex ring in pure BigInt:
    let onBound = false;
    for (let i = 0; i < n; i++) {
      const ax = BigInt(ring[i].x) * scale, ay = BigInt(ring[i].y) * scale;
      const bx = BigInt(ring[(i + 1) % n].x) * scale, by = BigInt(ring[(i + 1) % n].y) * scale;
      const cross = (bx - ax) * (py - ay) - (by - ay) * (px - ax);
      if (cross < 0n) return 'OUTSIDE';
      if (cross === 0n) {
        const minX = ax < bx ? ax : bx, maxX = ax > bx ? ax : bx;
        const minY = ay < by ? ay : by, maxY = ay > by ? ay : by;
        if (px >= minX && px <= maxX && py >= minY && py <= maxY) onBound = true;
        else return 'OUTSIDE';
      }
    }
    return onBound ? 'BOUNDARY' : 'INSIDE';
  }

  return segments.map(seg => {
    const p1 = seg.p1, p2 = seg.p2;
    const s1 = pointStatusScaled(BigInt(p1.x), BigInt(p1.y), 1n);
    const s2 = pointStatusScaled(BigInt(p2.x), BigInt(p2.y), 1n);
    if (s1 === 'INSIDE' || s2 === 'INSIDE') return 'ENTER_INTERIOR';

    // Collect all boundary contact points of seg with edges of ring:
    let hitsBoundary = (s1 === 'BOUNDARY' || s2 === 'BOUNDARY');
    // Check if any edge of ring properly crosses seg (which enters interior if non-corner!):
    const contacts = [];
    if (s1 === 'BOUNDARY') contacts.push({ nx: BigInt(p1.x), ny: BigInt(p1.y), d: 1n });
    if (s2 === 'BOUNDARY' && !samePt(p1, p2)) contacts.push({ nx: BigInt(p2.x), ny: BigInt(p2.y), d: 1n });

    for (let i = 0; i < n; i++) {
      const a = ring[i], b = ring[(i + 1) % n];
      const rel = classifySegPairExact(p1, p2, a, b);
      if (rel !== 'DISJOINT') hitsBoundary = true;
      if (rel === 'PROPER_CROSS' || rel === 'INTERIOR_T_TOUCH') {
        // Compute exact rational intersection point between line(p1,p2) and line(a,b):
        // p(t) = p1 + t*(p2 - p1), where t = orient2d(a, b, p1) / (orient2d(a, b, p1) - orient2d(a, b, p2))
        const u1 = orient2dBig(a, b, p1);
        const u2 = orient2dBig(a, b, p2);
        const den = u1 - u2;
        if (den !== 0n) {
          const sign = den < 0n ? -1n : 1n;
          const dPos = den * sign;
          const numT = u1 * sign;
          const nx = BigInt(p1.x) * dPos + numT * (BigInt(p2.x) - BigInt(p1.x));
          const ny = BigInt(p1.y) * dPos + numT * (BigInt(p2.y) - BigInt(p1.y));
          contacts.push({ nx, ny, d: dPos });
        }
      }
    }
    if (!hitsBoundary) return 'CLEAR';

    // If two distinct boundary contact points exist on seg, their midpoint lies on seg:
    // by convexity, that midpoint is INSIDE iff the chord cuts through the open interior!
    for (let i = 0; i < contacts.length; i++) {
      for (let j = i + 1; j < contacts.length; j++) {
        const c1 = contacts[i], c2 = contacts[j];
        // Midpoint = (c1.nx/c1.d + c2.nx/c2.d) / 2 = (c1.nx*c2.d + c2.nx*c1.d) / (2 * c1.d * c2.d)
        if (c1.nx * c2.d !== c2.nx * c1.d || c1.ny * c2.d !== c2.ny * c1.d) {
          const scale = 2n * c1.d * c2.d;
          const mx = c1.nx * c2.d + c2.nx * c1.d;
          const my = c1.ny * c2.d + c2.ny * c1.d;
          if (pointStatusScaled(mx, my, scale) === 'INSIDE') return 'ENTER_INTERIOR';
        }
      }
    }
    return 'GRAZE_BOUNDARY';
  });
}`,
    naiveCode: `function checkConvexZoneIntrusions(ring, segs) {
  return segs.map(() => 'CLEAR');
}`,
    verifierSource: `((checkConvexZoneIntrusions) => {
      // CW square [0,10]x[0,10]:
      const sqCW = [{ x: 0, y: 0 }, { x: 0, y: 10 }, { x: 10, y: 10 }, { x: 10, y: 0 }];
      const S = (x1, y1, x2, y2) => ({ p1: { x: x1, y: y1 }, p2: { x: x2, y: y2 } });
      const segs = [
        S(-5, 5, 15, 5),   // cuts straight across middle => ENTER_INTERIOR
        S(0, 5, 10, 5),    // chord between two boundary points => ENTER_INTERIOR!
        S(0, 0, 10, 10),   // diagonal corner-to-corner chord => ENTER_INTERIOR!
        S(-5, 10, 15, 10), // collinear overhang along top edge => GRAZE_BOUNDARY!
        S(-5, 15, 5, 5),   // enters interior -> ENTER_INTERIOR
        S(-5, 5, 5, 15),   // touches ONLY corner (0, 10) externally! => GRAZE_BOUNDARY!
        S(-5, 6, 5, 16),   // misses corner by 1 unit => CLEAR!
      ];
      const got = checkConvexZoneIntrusions(sqCW, segs);
      const exp = ['ENTER_INTERIOR', 'ENTER_INTERIOR', 'ENTER_INTERIOR', 'GRAZE_BOUNDARY', 'ENTER_INTERIOR', 'GRAZE_BOUNDARY', 'CLEAR'];
      if (JSON.stringify(got) !== JSON.stringify(exp)) {
        throw new Error('[RayOrBoundaryDegeneracy] Convex intrusion mismatch: got ' + JSON.stringify(got) + ' exp ' + JSON.stringify(exp));
      }
      return true;
    })`,
  },
];
