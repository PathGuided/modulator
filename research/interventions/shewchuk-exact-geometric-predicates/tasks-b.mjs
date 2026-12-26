// Tasks 6-10 for shewchuk-exact-geometric-predicates (strictly disjoint from Maritime EEZ Coastal Polygon & Wafer-Stepper Laser Beam Segment Clash calibration domains).
import { REFERENCE_GEOM_KERNEL } from './tasks-a.mjs';

export const TASKS_B = [
  // ---------------------------------------------------------------------------
  // Task 6: Architectural Wall Line-of-Sight Occlusion Classifier (`obstacle-line-of-sight-occlusion`)
  // ---------------------------------------------------------------------------
  {
    id: 'obstacle-line-of-sight-occlusion',
    fnName: 'evaluateLineOfSightQueries',
    spec: [
      'Implement `evaluateLineOfSightQueries(wallSegments, sightQueries)` in JavaScript to classify line-of-sight visibility across 2D closed wall segments on integer millimeter coordinates up to `±3 * 10^8`.',
      '- `wallSegments`: array of `{ a: { x: number, y: number }, b: { x: number, y: number } }` non-degenerate closed wall segments (`a.x !== b.x || a.y !== b.y`).',
      '- `sightQueries`: array of `{ observer: { x: number, y: number }, target: { x: number, y: number } }` (`observer` and `target` are distinct points).',
      '- Classification Priority for each query `[observer, target]` across all `wall` in `wallSegments`:',
      '  1. `"BLOCKED"` if ANY `wall` satisfies at least one of:',
      '     * `wall` and `[observer, target]` properly cross at an interior point of both segments;',
      '     * `wall` and `[observer, target]` are collinear and overlap on a sub-segment of positive length (`> 0`);',
      '     * `observer` or `target` lies strictly in the **open** interior of `wall` (i.e. on `wall` and not equal to `wall.a` or `wall.b`);',
      '     * two walls share a common endpoint `V` that lies strictly in the **open** interior of `[observer, target]`, AND the two walls\' other endpoints lie on **strictly opposite sides** of the directed line `observer -> target` (forming a continuous wall seam across the sight ray!).',
      '  2. Else `"GRAZED_CORNER"` if at least one `wall` endpoint `V` lies strictly in the **open** interior of `[observer, target]` (e.g., grazing an external pillar corner where incident walls do not cross to the opposite side of the ray; note that a wall touching ONLY at `observer` or `target` itself with zero positive-length collinear overlap is neither blocked nor grazed!).',
      '  3. Else `"UNOBSTRUCTED"`.',
      '- Return an array of `"BLOCKED" | "GRAZED_CORNER" | "UNOBSTRUCTED"` strings matching `sightQueries` order.',
    ].join('\n'),
    oracleCode: `${REFERENCE_GEOM_KERNEL}
function evaluateLineOfSightQueries(wallSegments, sightQueries) {
  return sightQueries.map(({ observer, target }) => {
    let grazed = false;
    // Track interior vertices V on open (observer, target) -> sides seen (-1 for <0n, +1 for >0n)
    const interiorVertSides = new Map();

    for (const w of wallSegments) {
      const rel = classifySegPairExact(observer, target, w.a, w.b);
      if (rel === 'PROPER_CROSS' || rel === 'COLLINEAR_OVERLAP') return 'BLOCKED';
      if (rel === 'DISJOINT') continue;

      // Check if observer or target lies in open interior of w:
      if (onSegmentBig(w.a, w.b, observer) && !samePt(observer, w.a) && !samePt(observer, w.b)) {
        return 'BLOCKED';
      }
      if (onSegmentBig(w.a, w.b, target) && !samePt(target, w.a) && !samePt(target, w.b)) {
        return 'BLOCKED';
      }

      // Check if w.a or w.b lies strictly in open interior of [observer, target]:
      for (const [endPt, otherPt] of [[w.a, w.b], [w.b, w.a]]) {
        if (onSegmentBig(observer, target, endPt) && !samePt(endPt, observer) && !samePt(endPt, target)) {
          grazed = true;
          const sideBig = orient2dBig(observer, target, otherPt);
          const key = endPt.x + ',' + endPt.y;
          let mask = interiorVertSides.get(key) ?? 0;
          if (sideBig > 0n) mask |= 1;
          else if (sideBig < 0n) mask |= 2;
          if (mask === 3) return 'BLOCKED';
          interiorVertSides.set(key, mask);
        }
      }
    }
    return grazed ? 'GRAZED_CORNER' : 'UNOBSTRUCTED';
  });
}`,
    naiveCode: `function evaluateLineOfSightQueries(walls, queries) {
  return queries.map(() => 'UNOBSTRUCTED');
}`,
    verifierSource: `((evaluateLineOfSightQueries) => {
      const W = (x1, y1, x2, y2) => ({ a: { x: x1, y: y1 }, b: { x: x2, y: y2 } });
      const Q = (x1, y1, x2, y2) => ({ observer: { x: x1, y: y1 }, target: { x: x2, y: y2 } });
      const walls = [
        W(10, 0, 10, 5),   // lower half of split vertical wall meeting at seam (10, 5)
        W(10, 5, 10, 10),  // upper half of split vertical wall meeting at seam (10, 5) -> opposite sides of y=5!
        W(20, 0, 20, 5),   // L-corner pillar whose two walls stay <= 5 (same side of y=5!)
        W(20, 5, 25, 0),
        W(30, 5, 35, 5),   // horizontal wall along y=5
      ];
      const qs = [
        Q(0, 5, 15, 5),    // passes through wall seam (10,5) with halves on y<5 and y>5 => BLOCKED!
        Q(15, 5, 28, 5),   // grazes L-corner (20,5) where both walls stay y<5 => GRAZED_CORNER!
        Q(28, 5, 40, 5),   // collinear overlap with W(30,5,35,5) => BLOCKED!
        Q(10, 5, 15, 8),   // starts right AT vertex (10,5) looking away cleanly => UNOBSTRUCTED!
        Q(10, 3, 15, 8),   // observer (10,3) lies in open interior of W(10,0,10,5) => BLOCKED!
      ];
      const got1 = evaluateLineOfSightQueries(walls, qs);
      const exp1 = ['BLOCKED', 'GRAZED_CORNER', 'BLOCKED', 'UNOBSTRUCTED', 'BLOCKED'];
      if (JSON.stringify(got1) !== JSON.stringify(exp1)) {
        throw new Error('[RayOrBoundaryDegeneracy] LOS mismatch: got ' + JSON.stringify(got1) + ' exp ' + JSON.stringify(exp1));
      }

      // 10^8 near-grazing ray missing pillar tip by 1 millimeter (> 2^53!):
      const b = 40000000;
      const got2 = evaluateLineOfSightQueries(
        [W(b + 94906267, b + 94906268, b + 94906267, b + 94906300)],
        [Q(b, b, b + 94906268, b + 94906269)]
      );
      if (got2[0] !== 'UNOBSTRUCTED') {
        throw new Error('[LargeCoordCancellation] 1e8 LOS false graze/block: got ' + got2[0]);
      }
      return true;
    })`,
  },

  // ---------------------------------------------------------------------------
  // Task 7: Ear-Clipping Non-Convex Simple Polygon Triangulator (`ear-clipping-simple-triangulator`)
  // ---------------------------------------------------------------------------
  {
    id: 'ear-clipping-simple-triangulator',
    fnName: 'triangulateSimplePolygon',
    spec: [
      'Implement `triangulateSimplePolygon(vertices)` in JavaScript to decompose a non-convex simple polygon into `n - 2` positive-area triangles using vertex indices (`0 .. n - 1`).',
      '- `vertices`: array of `n` (`3 <= n <= 60`) integer `{ x: number, y: number }` vertices (coordinates up to `±3 * 10^8`) tracing a strictly simple polygon with no `180°` collinear consecutive edges, given in **either clockwise (CW) or counterclockwise (CCW)** ring order.',
      '- Return an array of `n - 2` index triples `[i, j, k]` (`0 <= i, j, k < n`) such that:',
      '  1. Every triple `[i, j, k]` is oriented **strictly counterclockwise (CCW)** (`orient2d(vertices[i], vertices[j], vertices[k]) > 0`).',
      '  2. Every triangle lies completely within the closed polygon without crossing any boundary edge or overlapping any other returned triangle\'s interior.',
      '  3. The sum of areas of the `n - 2` triangles equals the exact area of `vertices`.',
    ].join('\n'),
    oracleCode: `${REFERENCE_GEOM_KERNEL}
function triangulateSimplePolygon(vertices) {
  const n = vertices.length;
  let area2 = 0n;
  for (let i = 0; i < n; i++) {
    const a = vertices[i], b = vertices[(i + 1) % n];
    area2 += BigInt(a.x) * BigInt(b.y) - BigInt(b.x) * BigInt(a.y);
  }
  const idxList = [];
  if (area2 > 0n) {
    for (let i = 0; i < n; i++) idxList.push(i);
  } else {
    for (let i = n - 1; i >= 0; i--) idxList.push(i);
  }

  function ptInClosedTri(a, b, c, p) {
    // a, b, c is strictly CCW
    return orient2dBig(a, b, p) >= 0n && orient2dBig(b, c, p) >= 0n && orient2dBig(c, a, p) >= 0n;
  }

  const tris = [];
  while (idxList.length > 3) {
    const m = idxList.length;
    let clipped = false;
    for (let k = 0; k < m; k++) {
      const iPrev = idxList[(k + m - 1) % m];
      const iCurr = idxList[k];
      const iNext = idxList[(k + 1) % m];
      const a = vertices[iPrev], b = vertices[iCurr], c = vertices[iNext];
      if (orient2dBig(a, b, c) <= 0n) continue; // reflex or collinear
      let hasInside = false;
      for (let t = 0; t < m; t++) {
        const idx = idxList[t];
        if (idx === iPrev || idx === iCurr || idx === iNext) continue;
        if (ptInClosedTri(a, b, c, vertices[idx])) {
          hasInside = true;
          break;
        }
      }
      if (!hasInside) {
        tris.push([iPrev, iCurr, iNext]);
        idxList.splice(k, 1);
        clipped = true;
        break;
      }
    }
    if (!clipped) throw new Error('Failed to find ear');
  }
  tris.push([idxList[0], idxList[1], idxList[2]]);
  return tris;
}`,
    naiveCode: `function triangulateSimplePolygon(vertices) {
  const tris = [];
  for (let i = 1; i + 1 < vertices.length; i++) tris.push([0, i, i + 1]);
  return tris;
}`,
    verifierSource: `((triangulateSimplePolygon) => {
      ${REFERENCE_GEOM_KERNEL}
      function verifyTriangulation(verts, tris, errTag) {
        const n = verts.length;
        if (!Array.isArray(tris) || tris.length !== n - 2) {
          throw new Error(errTag + ' Wrong triangle count: ' + (tris && tris.length));
        }
        let polyArea2 = 0n;
        for (let i = 0; i < n; i++) {
          const a = verts[i], b = verts[(i + 1) % n];
          polyArea2 += BigInt(a.x) * BigInt(b.y) - BigInt(b.x) * BigInt(a.y);
        }
        if (polyArea2 < 0n) polyArea2 = -polyArea2;

        let sumTriArea2 = 0n;
        for (let t = 0; t < tris.length; t++) {
          const [i, j, k] = tris[t];
          if (![i, j, k].every(v => Number.isInteger(v) && v >= 0 && v < n) || i === j || j === k || i === k) {
            throw new Error(errTag + ' Invalid indices');
          }
          const a = verts[i], b = verts[j], c = verts[k];
          const o = orient2dBig(a, b, c);
          if (o <= 0n) throw new Error(errTag + ' Non-CCW or zero-area triangle ' + JSON.stringify(tris[t]));
          sumTriArea2 += o;

          // Centroid (a+b+c)/3 scaled by 3n must lie strictly inside polygon!
          const verts3 = verts.map(v => ({ x: v.x * 3, y: v.y * 3 }));
          const cent3 = { x: a.x + b.x + c.x, y: a.y + b.y + c.y };
          if (pointInRingExact(verts3, cent3) !== 'INSIDE') {
            throw new Error(errTag + ' Triangle centroid outside polygon!');
          }
          // No triangle edge may properly cross any polygon edge or another triangle edge:
          for (const [p1, p2] of [[a, b], [b, c], [c, a]]) {
            for (let e = 0; e < n; e++) {
              const rel = classifySegPairExact(p1, p2, verts[e], verts[(e + 1) % n]);
              if (rel === 'PROPER_CROSS') throw new Error(errTag + ' Diagonal crosses polygon boundary');
            }
          }
        }
        if (sumTriArea2 !== polyArea2) {
          throw new Error(errTag + ' Area sum mismatch: ' + sumTriArea2 + ' vs ' + polyArea2);
        }
      }

      // 1. CW non-convex comb/U-polygon where fan from v0 crosses exterior void!
      const combCW = [
        { x: 0, y: 0 }, { x: 0, y: 20 }, { x: 20, y: 20 }, { x: 20, y: 5 },
        { x: 15, y: 5 }, { x: 15, y: 15 }, { x: 5, y: 15 }, { x: 5, y: 0 },
      ];
      verifyTriangulation(combCW, triangulateSimplePolygon(combCW), '[HullOrTopology]');

      // 2. 10^8 near-collinear reflex dent where Float64 orient2d === 0 clips an exterior ear!
      const b = 15000000;
      const dentCCW = [
        { x: b, y: b },
        { x: b + 94906268, y: b },
        { x: b + 94906268, y: b + 94906269 },
        { x: b + 94906266, y: b + 94906267 }, // reflex dent 1 unit below diagonal (b,b)->(b+94906268, b+94906269)? Wait: orient2d((b,b), (b+94906268,b+94906269), (b+94906266,b+94906267)) = 94906268*94906267 - 94906269*94906266 = (x+2)(x+1) - (x+3)x = x^2+3x+2 - (x^2+3x) = +2n > 0n (left of diagonal = reflex inward dent when going back to (b,b)!)
      ];
      verifyTriangulation(dentCCW, triangulateSimplePolygon(dentCCW), '[LargeCoordCancellation]');
      return true;
    })`,
  },

  // ---------------------------------------------------------------------------
  // Task 8: Survey Polyline Turn-Direction & Exact Hit Classifier (`polyline-turn-and-corridor-snap`)
  // ---------------------------------------------------------------------------
  {
    id: 'polyline-turn-and-corridor-snap',
    fnName: 'analyzePolylineTurnsAndHits',
    spec: [
      'Implement `analyzePolylineTurnsAndHits(waypoints, queryPoints)` in JavaScript for 2D integer-coordinate route polylines (coordinates up to `±3 * 10^8`).',
      '- `waypoints`: array of `m >= 2` integer `{ x: number, y: number }` points where consecutive points are distinct (`waypoints[k]` !== `waypoints[k + 1]`).',
      '- `queryPoints`: array of `{ x: number, y: number }` integer query points.',
      '- Compute two outputs:',
      '  1. `jointTurns`: array of length `m - 2` classifying each interior joint `k` (`1 <= k <= m - 2`) between incoming vector `u = waypoints[k] - waypoints[k - 1]` and outgoing vector `v = waypoints[k + 1] - waypoints[k]`:',
      '     * `"LEFT_TURN"` if `v` turns strictly counterclockwise (`> 0°` and `< 180°`) from `u`;',
      '     * `"RIGHT_TURN"` if `v` turns strictly clockwise from `u`;',
      '     * `"STRAIGHT_AHEAD"` if `u` and `v` are exact positive scalar multiples (`0°` deflection, `u · v > 0`);',
      '     * `"UTURN_180"` if `u` and `v` are exact negative scalar multiples (`180°` reversal, `u · v < 0`).',
      '  2. `hitSegments`: array of length `queryPoints.length` giving, for each query point `q`, the **smallest** segment index `s` (`0 <= s <= m - 2`) such that `q` lies on the closed segment `[waypoints[s], waypoints[s + 1]]`, or `-1` if `q` lies on no segment.',
      '- Return `{ jointTurns: string[], hitSegments: number[] }`.',
    ].join('\n'),
    oracleCode: `${REFERENCE_GEOM_KERNEL}
function analyzePolylineTurnsAndHits(waypoints, queryPoints) {
  const m = waypoints.length;
  const jointTurns = [];
  for (let k = 1; k <= m - 2; k++) {
    const a = waypoints[k - 1], b = waypoints[k], c = waypoints[k + 1];
    const cr = orient2dBig(a, b, c);
    if (cr > 0n) jointTurns.push('LEFT_TURN');
    else if (cr < 0n) jointTurns.push('RIGHT_TURN');
    else {
      const ux = BigInt(b.x) - BigInt(a.x), uy = BigInt(b.y) - BigInt(a.y);
      const vx = BigInt(c.x) - BigInt(b.x), vy = BigInt(c.y) - BigInt(b.y);
      const dot = ux * vx + uy * vy;
      jointTurns.push(dot > 0n ? 'STRAIGHT_AHEAD' : 'UTURN_180');
    }
  }
  const hitSegments = queryPoints.map(q => {
    for (let s = 0; s <= m - 2; s++) {
      if (onSegmentBig(waypoints[s], waypoints[s + 1], q)) return s;
    }
    return -1;
  });
  return { jointTurns, hitSegments };
}`,
    naiveCode: `function analyzePolylineTurnsAndHits(waypoints, queryPoints) {
  return { jointTurns: waypoints.slice(2).map(() => 'STRAIGHT_AHEAD'), hitSegments: queryPoints.map(() => -1) };
}`,
    verifierSource: `((analyzePolylineTurnsAndHits) => {
      const b = 25000000;
      const wps = [
        { x: 0, y: 0 },
        { x: 0, y: 10 },                                // vertical north
        { x: 0, y: 20 },                                // k=1: STRAIGHT_AHEAD vertical
        { x: 0, y: 15 },                                // k=2: UTURN_180 vertical
        { x: 10, y: 15 },                               // k=3: going south then east -> LEFT_TURN!
        { x: b, y: b },                                 // k=4
        { x: b + 94906267, y: b + 94906268 },           // k=5
        { x: b + 94906268, y: b + 94906269 },           // orient2d(wp4, wp5, wp6) = -1n -> RIGHT_TURN! (Float64 gives 0 => STRAIGHT_AHEAD!)
      ];
      const qs = [
        { x: 0, y: 12 },                                // on seg 1 (0,10)->(0,20) AND seg 2 -> earliest is 1!
        { x: b + 94906266, y: b + 94906267 },           // 1 unit off seg 5 -> -1! (Float64 orient2d===0 falsely hits seg 5!)
        { x: b + 94906267, y: b + 94906268 },           // exact vertex wp[6] -> earliest seg 5!
      ];
      const got = analyzePolylineTurnsAndHits(wps, qs);
      const expTurns = ['STRAIGHT_AHEAD', 'UTURN_180', 'LEFT_TURN', 'LEFT_TURN', 'LEFT_TURN', 'RIGHT_TURN'];
      if (JSON.stringify(got.jointTurns) !== JSON.stringify(expTurns)) {
        throw new Error('[LargeCoordCancellation] Turns mismatch: got ' + JSON.stringify(got.jointTurns) + ' exp ' + JSON.stringify(expTurns));
      }
      if (JSON.stringify(got.hitSegments) !== JSON.stringify([1, -1, 5])) {
        throw new Error('[LargeCoordCancellation] Hit segments mismatch: got ' + JSON.stringify(got.hitSegments));
      }
      return true;
    })`,
  },

  // ---------------------------------------------------------------------------
  // Task 9: Arbitrary Convex Quadrilateral Overlap Classifier (`rotated-box-collision-classifier`)
  // ---------------------------------------------------------------------------
  {
    id: 'rotated-box-collision-classifier',
    fnName: 'classifyQuadPairOverlap',
    spec: [
      'Implement `classifyQuadPairOverlap(quadA, quadB)` in JavaScript to classify the exact 2D overlap of two closed strictly convex quadrilaterals (such as arbitrarily rotated bounding boxes) on integer coordinates up to `±3 * 10^8`.',
      '- `quadA`, `quadB`: each is an array of `4` `{ x: number, y: number }` integer vertices supplied in either CW or CCW perimeter order, forming a positive-area strictly convex quadrilateral.',
      '- Return one of:',
      '  * `"DISJOINT"`: the two closed quadrilaterals share **zero** points.',
      '  * `"BOUNDARY_TOUCH"`: the two closed quadrilaterals share at least one boundary point (e.g. touching at a single corner vertex, a corner touching an edge, or sharing a collinear boundary edge externally), AND their open interiors are completely disjoint (2D intersection area is `0`).',
      '  * `"AREA_OVERLAP"`: the intersection of the two closed quadrilaterals has **strictly positive 2D area** (`> 0`).',
    ].join('\n'),
    oracleCode: `${REFERENCE_GEOM_KERNEL}
function classifyQuadPairOverlap(quadA, quadB) {
  function toCCW(q) {
    let a2 = 0n;
    for (let i = 0; i < 4; i++) {
      const p = q[i], r = q[(i + 1) % 4];
      a2 += BigInt(p.x) * BigInt(r.y) - BigInt(r.x) * BigInt(p.y);
    }
    return a2 > 0n ? q : q.slice().reverse();
  }
  const A = toCCW(quadA);
  const B = toCCW(quadB);

  function pointScaledInCCW(Q, px, py, scale) {
    let onB = false;
    for (let i = 0; i < 4; i++) {
      const ax = BigInt(Q[i].x) * scale, ay = BigInt(Q[i].y) * scale;
      const bx = BigInt(Q[(i + 1) % 4].x) * scale, by = BigInt(Q[(i + 1) % 4].y) * scale;
      const cr = (bx - ax) * (py - ay) - (by - ay) * (px - ax);
      if (cr < 0n) return 'OUTSIDE';
      if (cr === 0n) {
        const minX = ax < bx ? ax : bx, maxX = ax > bx ? ax : bx;
        const minY = ay < by ? ay : by, maxY = ay > by ? ay : by;
        if (px >= minX && px <= maxX && py >= minY && py <= maxY) onB = true;
        else return 'OUTSIDE';
      }
    }
    return onB ? 'BOUNDARY' : 'INSIDE';
  }

  let anyBoundary = false;
  // 1. Vertex of A in B or vertex of B in A:
  for (const p of A) {
    const s = pointScaledInCCW(B, BigInt(p.x), BigInt(p.y), 1n);
    if (s === 'INSIDE') return 'AREA_OVERLAP';
    if (s === 'BOUNDARY') anyBoundary = true;
  }
  for (const p of B) {
    const s = pointScaledInCCW(A, BigInt(p.x), BigInt(p.y), 1n);
    if (s === 'INSIDE') return 'AREA_OVERLAP';
    if (s === 'BOUNDARY') anyBoundary = true;
  }

  // 2. Edge-edge interactions:
  for (let i = 0; i < 4; i++) {
    const a1 = A[i], a2 = A[(i + 1) % 4];
    for (let j = 0; j < 4; j++) {
      const b1 = B[j], b2 = B[(j + 1) % 4];
      const rel = classifySegPairExact(a1, a2, b1, b2);
      if (rel === 'PROPER_CROSS') return 'AREA_OVERLAP';
      if (rel !== 'DISJOINT') anyBoundary = true;
    }
  }

  // 3. Inscribed / identical quad check via 4x-scaled centroids (zero float division!):
  const cxA = BigInt(A[0].x) + BigInt(A[1].x) + BigInt(A[2].x) + BigInt(A[3].x);
  const cyA = BigInt(A[0].y) + BigInt(A[1].y) + BigInt(A[2].y) + BigInt(A[3].y);
  if (pointScaledInCCW(B, cxA, cyA, 4n) === 'INSIDE') return 'AREA_OVERLAP';

  const cxB = BigInt(B[0].x) + BigInt(B[1].x) + BigInt(B[2].x) + BigInt(B[3].x);
  const cyB = BigInt(B[0].y) + BigInt(B[1].y) + BigInt(B[2].y) + BigInt(B[3].y);
  if (pointScaledInCCW(A, cxB, cyB, 4n) === 'INSIDE') return 'AREA_OVERLAP';

  return anyBoundary ? 'BOUNDARY_TOUCH' : 'DISJOINT';
}`,
    naiveCode: `function classifyQuadPairOverlap() {
  return 'DISJOINT';
}`,
    verifierSource: `((classifyQuadPairOverlap) => {
      const sq = [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }, { x: 0, y: 10 }];
      // 1. Inscribed diamond touching all 4 midpoints of sq (all 4 diamond vertices on boundary, 0 proper edge crossings, yet POSITIVE area!):
      const diamondCW = [{ x: 5, y: 0 }, { x: 0, y: 5 }, { x: 5, y: 10 }, { x: 10, y: 5 }];
      if (classifyQuadPairOverlap(sq, diamondCW) !== 'AREA_OVERLAP') {
        throw new Error('[HullOrTopology] Inscribed diamond missed AREA_OVERLAP');
      }
      // 2. Plus-sign '+' crossing boxes (all 8 vertices strictly outside the other box!):
      const tall = [{ x: 3, y: -5 }, { x: 7, y: -5 }, { x: 7, y: 15 }, { x: 3, y: 15 }];
      if (classifyQuadPairOverlap(sq, tall) !== 'AREA_OVERLAP') {
        throw new Error('[HullOrTopology] Plus-sign overlap missed');
      }
      // 3. Adjacent squares sharing edge x=10 externally (0 area overlap!):
      const adj = [{ x: 10, y: 2 }, { x: 20, y: 2 }, { x: 20, y: 8 }, { x: 10, y: 8 }];
      if (classifyQuadPairOverlap(sq, adj) !== 'BOUNDARY_TOUCH') {
        throw new Error('[RayOrBoundaryDegeneracy] Shared edge expected BOUNDARY_TOUCH');
      }
      // 4. Single corner touch at (10, 10):
      const corner = [{ x: 10, y: 10 }, { x: 15, y: 8 }, { x: 18, y: 14 }, { x: 12, y: 16 }];
      if (classifyQuadPairOverlap(sq, corner) !== 'BOUNDARY_TOUCH') {
        throw new Error('[RayOrBoundaryDegeneracy] Corner touch expected BOUNDARY_TOUCH');
      }
      // 5. 10^8 near-touching quads separated by 1 unit (> 2^53!):
      const b = 10000000;
      const q1 = [
        { x: b, y: b },
        { x: b + 94906267, y: b },
        { x: b + 94906267, y: b + 94906268 },
        { x: b, y: b + 10 },
      ];
      const q2 = [
        { x: b, y: b + 20 },
        { x: b + 94906266, y: b + 94906267 }, // 1 unit ABOVE diagonal (b,b)->(b+94906267, b+94906268)! Wait: orient2d((b,b), (b+94906267, b+94906268), (b+94906266, b+94906267)) = +1n (strictly left/above upper edge (b+94906267, b+94906268)->(b, b+10)? Check!)
        { x: b + 50000000, y: b + 99000000 },
        { x: b, y: b + 99000000 },
      ];
      // Let's make q1's top-left edge be (b, b) -> (b + 94906267, b + 94906268), and q2 strictly above that line:
      const q1Clean = [
        { x: b, y: b },
        { x: b + 94906267, y: b },
        { x: b + 94906268, y: b + 94906268 },
        { x: b + 94906267, y: b + 94906268 },
      ]; // CCW quad whose left edge is (b,b) -> (b+94906267, b+94906268)!
      const q2Above = [
        { x: b + 94906266, y: b + 94906267 }, // orient2d((b,b), (b+94906267,b+94906268), this) = +1n => strictly OUTSIDE left of q1Clean!
        { x: b + 100, y: b + 94906268 },
        { x: b, y: b + 94906268 },
        { x: b, y: b + 100 },
      ];
      const g5 = classifyQuadPairOverlap(q1Clean, q2Above);
      if (g5 !== 'DISJOINT') {
        throw new Error('[LargeCoordCancellation] 1e8 separated quads reported ' + g5);
      }
      return true;
    })`,
  },

  // ---------------------------------------------------------------------------
  // Task 10: Planar GIS Zoning Mesh Point Locator (`planar-point-location-slab-mesh`)
  // ---------------------------------------------------------------------------
  {
    id: 'planar-point-location-slab-mesh',
    fnName: 'locatePointsInPlanarMesh',
    spec: [
      'Implement `locatePointsInPlanarMesh(zones, queries)` in JavaScript to locate integer survey coordinates across a planar partition of non-overlapping simple zoning polygons (coordinates up to `±3 * 10^8`).',
      '- `zones`: array of `{ id: string, ring: Array<{ x: number, y: number }> }` where each `ring` (`>= 3` integer vertices, CW or CCW) is a simple polygon and distinct zones have pairwise disjoint open interiors (they may share boundary edges or vertices).',
      '- `queries`: array of `{ x: number, y: number }` integer query points.',
      '- For each query point `q`, return:',
      '  * `{ kind: "SHARED_BORDER", zoneIds: string[] }` if `q` lies on the boundary (vertex or closed edge) of **one or more** zones in `zones`, with `zoneIds` sorted lexicographically ascending (`a < b`).',
      '  * `{ kind: "INTERIOR", zoneIds: [id] }` if `q` lies strictly inside a zone `id` (and on no zone\'s boundary).',
      '  * `{ kind: "UNZONED", zoneIds: [] }` if `q` lies outside all zones.',
    ].join('\n'),
    oracleCode: `${REFERENCE_GEOM_KERNEL}
function locatePointsInPlanarMesh(zones, queries) {
  return queries.map(q => {
    const borderIds = [];
    let interiorId = null;
    for (const z of zones) {
      const s = pointInRingExact(z.ring, q);
      if (s === 'BOUNDARY') borderIds.push(z.id);
      else if (s === 'INSIDE') interiorId = z.id;
    }
    if (borderIds.length > 0) {
      borderIds.sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
      return { kind: 'SHARED_BORDER', zoneIds: borderIds };
    }
    if (interiorId !== null) {
      return { kind: 'INTERIOR', zoneIds: [interiorId] };
    }
    return { kind: 'UNZONED', zoneIds: [] };
  });
}`,
    naiveCode: `function locatePointsInPlanarMesh(zones, queries) {
  return queries.map(() => ({ kind: 'UNZONED', zoneIds: [] }));
}`,
    verifierSource: `((locatePointsInPlanarMesh) => {
      const b = 60000000;
      // Three zones meeting at a triple junction + 10^8 shared diagonal + reflex notch!
      const zones = [
        {
          id: 'Z_WEST',
          ring: [{ x: b, y: b }, { x: b + 20, y: b + 10 }, { x: b, y: b + 20 }],
        },
        {
          id: 'Z_NORTH',
          ring: [{ x: b, y: b + 20 }, { x: b + 20, y: b + 10 }, { x: b + 40, y: b + 20 }], // CW order!
        },
        {
          id: 'Z_EAST',
          ring: [
            { x: b, y: b },
            { x: b + 94906267, y: b + 94906268 },
            { x: b + 40, y: b + 20 },
            { x: b + 20, y: b + 10 },
          ],
        },
      ];
      const qs = [
        { x: b + 20, y: b + 10 },               // triple junction of all 3 zones!
        { x: b + 10, y: b + 15 },               // midpoint of Z_WEST & Z_NORTH shared edge!
        { x: b + 5,  y: b + 10 },               // ray hits triple vertex (b+20, b+10): inside Z_WEST only!
        { x: b + 94906268, y: b + 94906269 },   // 1 unit outside Z_EAST's 1e8 edge => UNZONED!
      ];
      const got = locatePointsInPlanarMesh(zones, qs);
      const exp = [
        { kind: 'SHARED_BORDER', zoneIds: ['Z_EAST', 'Z_NORTH', 'Z_WEST'] },
        { kind: 'SHARED_BORDER', zoneIds: ['Z_NORTH', 'Z_WEST'] },
        { kind: 'INTERIOR', zoneIds: ['Z_WEST'] },
        { kind: 'UNZONED', zoneIds: [] },
      ];
      if (JSON.stringify(got) !== JSON.stringify(exp)) {
        throw new Error('[RayOrBoundaryDegeneracy] Planar mesh mismatch: got ' + JSON.stringify(got) + ' exp ' + JSON.stringify(exp));
      }
      return true;
    })`,
  },
];
