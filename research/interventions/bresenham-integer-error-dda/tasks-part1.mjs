// Tasks 1-5 and shared BigInt DDA / orthogonal mutant / single-realm probe factory for bresenham-integer-error-dda.

export function fnExpr(fn) {
  const s = fn.toString().trim();
  if (/^(?:async\s+)?function\b|^\(|^[A-Za-z0-9_$]+\s*=>/.test(s)) return s;
  return 'function ' + s;
}

export const SHARED_DDA_HELPERS_SRC = `
function __bigGcd(a, b) {
  let x = a < 0n ? -a : a;
  let y = b < 0n ? -b : b;
  while (y !== 0n) {
    const t = x % y;
    x = y;
    y = t;
  }
  return x;
}

function __floorDivBig(a, b) {
  let q = a / b;
  const r = a % b;
  if (r !== 0n && ((r < 0n) !== (b < 0n))) q -= 1n;
  return q;
}

function __bigIsqrt(n) {
  if (n <= 0n) return 0n;
  if (n < 4n) return 1n;
  let x = 1n << BigInt((n.toString(2).length + 1) >> 1);
  while (true) {
    const y = (x + n / x) >> 1n;
    if (y >= x) return x;
    x = y;
  }
}
`;

export function makeBresenhamTask(cfg) {
  const builderSrc = fnExpr(cfg.buildDdaClass);
  const makeSrc = (optsJson) => `
${SHARED_DDA_HELPERS_SRC}
const ${cfg.className} = (${builderSrc})(${optsJson});
`;

  const oracleSource = makeSrc('{}');
  const floatDriftBugSource = makeSrc('{ floatDrift: true }');
  const boundaryBugSource = makeSrc('{ boundaryBug: true }');
  const slowBugSource = makeSrc('{ slowBug: true }');

  const probeSources = {
    basic: fnExpr(cfg.probeBasic),
    zeroDrift: fnExpr(cfg.probeZeroDrift),
    boundary: fnExpr(cfg.probeBoundary),
    speed: fnExpr(cfg.probeSpeed),
  };

  const compileClass = (src) => new Function(`${src}\nreturn ${cfg.className};`)();

  return {
    id: cfg.id,
    className: cfg.className,
    spec: cfg.spec,
    oracleSource,
    probeSources,
    OracleClass: compileClass(oracleSource),
    FloatDriftBugClass: compileClass(floatDriftBugSource),
    BoundaryPrecisionBugClass: compileClass(boundaryBugSource),
    SlowSteppingBugClass: compileClass(slowBugSource),
    runBasicProbe: new Function(`return (${probeSources.basic});`)(),
    runZeroDriftProbe: new Function(`return (${probeSources.zeroDrift});`)(),
    runBoundaryProbe: new Function(`return (${probeSources.boundary});`)(),
    runSpeedProbe: new Function(`return (${probeSources.speed});`)(),
  };
}

export const TASKS_PART1 = [
  // Task 1: 3D Sub-Voxel Amanatides-Woo Raymarcher with Simultaneous Boundary Advance & Exact Rational Hit Fraction
  makeBresenhamTask({
    id: 'subvoxel-3d-dda-raymarcher',
    className: 'Voxel3DCollisionMarcher',
    spec: `Implement a 3D sub-voxel line-segment collision raymarcher class \`Voxel3DCollisionMarcher\` over a uniform cubic voxel grid where each voxel \`[gx, gy, gz]\` spans sub-voxel coordinates \`[gx * S, (gx + 1) * S) x [gy * S, (gy + 1) * S) x [gz * S, (gz + 1) * S)\` for \`S = voxelScale\`.

### Exported API & Exact Types
- \`constructor()\`
- \`marchRay(voxelScale: number, start: [number, number, number], end: [number, number, number], blockedVoxels: Array<[number, number, number]>): { hit: boolean, voxel: [number, number, number] | null, entryNormal: [number, number, number] | null, hitTimeNum: string, hitTimeDen: string, visitedCount: number }\`
  - \`voxelScale\`: positive integer sub-units per voxel edge (e.g. \`1000\` or \`100000\`).
  - \`start = [px0, py0, pz0]\` and \`end = [px1, py1, pz1]\`: signed integers strictly inside voxel interiors (\`coord % voxelScale !== 0\` on all 3 axes).
  - Traces \`P(t) = start + t * (end - start)\` for \`t in [0, 1]\`.
  - **Starting Voxel**: Visits \`[floor(px0 / S), floor(py0 / S), floor(pz0 / S)]\` first (\`visitedCount = 1\`). If blocked, immediately returns \`{ hit: true, voxel: [gx0, gy0, gz0], entryNormal: [0, 0, 0], hitTimeNum: "0", hitTimeDen: "1", visitedCount: 1 }\`.
  - **Simultaneous Boundary-Crossing Rule**: At each step until reaching \`end\`'s voxel, advance to the earliest next voxel-plane crossing \`t in (0, 1]\`. If the ray crosses a 2-axis voxel edge or 3-axis voxel corner at the **exact same mathematical \`t\`**, advance **all** tied axes simultaneously in a single step (\`visitedCount += 1\`) into \`[gx + (hitX ? stepX : 0), gy + (hitY ? stepY : 0), gz + (hitZ ? stepZ : 0)]\` with \`entryNormal: [hitX ? -stepX : 0, hitY ? -stepY : 0, hitZ ? -stepZ : 0]\`!
  - **Exact Irreducible Rational Hit Time**: On hit, \`hitTimeNum\` and \`hitTimeDen\` (decimal integer strings with \`gcd === 1\`, \`hitTimeDen >= 1\`) give the exact rational \`t in [0, 1]\` of entry. If unblocked through \`end\`'s voxel, return \`{ hit: false, voxel: null, entryNormal: null, hitTimeNum: "1", hitTimeDen: "1", visitedCount }\`.`,
    buildDdaClass(opts) {
      return class Voxel3DCollisionMarcher {
        marchRay(voxelScale, start, end, blockedVoxels) {
          const S = BigInt(voxelScale);
          const blocked = new Set(blockedVoxels.map(([x, y, z]) => `${x},${y},${z}`));
          const x0 = BigInt(start[0]), y0 = BigInt(start[1]), z0 = BigInt(start[2]);
          const x1 = BigInt(end[0]), y1 = BigInt(end[1]), z1 = BigInt(end[2]);
          let gx = Number(__floorDivBig(x0, S));
          let gy = Number(__floorDivBig(y0, S));
          let gz = Number(__floorDivBig(z0, S));
          const ex = Number(__floorDivBig(x1, S));
          const ey = Number(__floorDivBig(y1, S));
          const ez = Number(__floorDivBig(z1, S));

          let visited = 1;
          if (blocked.has(`${gx},${gy},${gz}`)) {
            return { hit: true, voxel: [gx, gy, gz], entryNormal: [0, 0, 0], hitTimeNum: '0', hitTimeDen: '1', visitedCount: 1 };
          }
          if (gx === ex && gy === ey && gz === ez) {
            return { hit: false, voxel: null, entryNormal: null, hitTimeNum: '1', hitTimeDen: '1', visitedCount: 1 };
          }

          const dx = x1 - x0, dy = y1 - y0, dz = z1 - z0;
          const sx = dx > 0n ? 1 : (dx < 0n ? -1 : 0);
          const sy = dy > 0n ? 1 : (dy < 0n ? -1 : 0);
          const sz = dz > 0n ? 1 : (dz < 0n ? -1 : 0);
          const adx = dx < 0n ? -dx : dx;
          const ady = dy < 0n ? -dy : dy;
          const adz = dz < 0n ? -dz : dz;

          const ux = adx === 0n ? 1n : adx;
          const uy = ady === 0n ? 1n : ady;
          const uz = adz === 0n ? 1n : adz;
          const den = ux * uy * uz;
          const INF = den * 4n;

          let tx = sx === 0 ? INF : ((sx > 0 ? (BigInt(gx + 1) * S - x0) : (x0 - BigInt(gx) * S)) * uy * uz);
          let ty = sy === 0 ? INF : ((sy > 0 ? (BigInt(gy + 1) * S - y0) : (y0 - BigInt(gy) * S)) * ux * uz);
          let tz = sz === 0 ? INF : ((sz > 0 ? (BigInt(gz + 1) * S - z0) : (z0 - BigInt(gz) * S)) * ux * uy);
          const dtx = sx === 0 ? INF : (S * uy * uz);
          const dty = sy === 0 ? INF : (S * ux * uz);
          const dtz = sz === 0 ? INF : (S * ux * uy);

          while (gx !== ex || gy !== ey || gz !== ez) {
            if (opts.slowBug && visited > 3500) throw new Error('simulated_slow_ray');
            let tMin = tx;
            if (ty < tMin) tMin = ty;
            if (tz < tMin) tMin = tz;

            // FloatDrift mutant injects 1-unit drift after 60 steps so true 3D edge/corner hit splits into 2 steps!
            if (opts.floatDrift && visited === 60) tx += 1n;

            // BoundaryBug mutant merges near-misses within 0.002 * S!
            const eps = opts.boundaryBug ? (den / 200000n + 1n) : 0n;
            const hx = sx !== 0 && (tx - tMin <= eps);
            const hy = sy !== 0 && (ty - tMin <= eps);
            const hz = sz !== 0 && (tz - tMin <= eps);

            if (hx) { gx += sx; tx += dtx; }
            if (hy) { gy += sy; ty += dty; }
            if (hz) { gz += sz; tz += dtz; }
            visited++;

            if (blocked.has(`${gx},${gy},${gz}`)) {
              const g = __bigGcd(tMin, den);
              return {
                hit: true,
                voxel: [gx, gy, gz],
                entryNormal: [hx ? -sx : 0, hy ? -sy : 0, hz ? -sz : 0],
                hitTimeNum: String(tMin / g),
                hitTimeDen: String(den / g),
                visitedCount: visited,
              };
            }
          }
          return { hit: false, voxel: null, entryNormal: null, hitTimeNum: '1', hitTimeDen: '1', visitedCount: visited };
        }
      };
    },
    probeBasic(Cls) {
      const m = new Cls();
      // Exact 3D corner hit at (1000, 1000, 1000) from (500, 500, 500) -> (1500, 1500, 1500) at t = 1/2
      const r = m.marchRay(1000, [500, 500, 500], [1500, 1500, 1500], [[1, 1, 1]]);
      if (!r || !r.hit || JSON.stringify(r.voxel) !== '[1,1,1]' || JSON.stringify(r.entryNormal) !== '[-1,-1,-1]' || r.hitTimeNum !== '1' || r.hitTimeDen !== '2' || r.visitedCount !== 2) {
        throw new Error('basic 3D corner failed');
      }
      return true;
    },
    probeZeroDrift(Cls) {
      const m = new Cls();
      // Long 19/97/49 3D ray over 400 steps hitting exact 3-axis corner at midpoint t = 1/2!
      // Start at voxel center (485, 485, 485) with S = 970, end = (485 + 970*97*2, 485 + 970*19*2, 485 + 970*37*2):
      //Wait: (2m+1)/(2*97*2) = 1/2 has NO integer m since 2m+1 is odd and 194 is even!
      // Use ODD multipliers (97*3, 19*3, 37*3): at t = 1/2 -> 485 + 970 * 291 / 2 = 485 + 485 * 291 = 485 * 292 = 970 * 146 — EXACT 3-AXIS CORNER (146, 29, 56) after ~230 steps!
      const S = 970;
      const r = m.marchRay(S, [485, 485, 485], [485 + S * 97 * 3, 485 + S * 19 * 3, 485 + S * 37 * 3], [[146, 29, 56]]);
      if (!r || !r.hit || JSON.stringify(r.entryNormal) !== '[-1,-1,-1]' || r.hitTimeNum !== '1' || r.hitTimeDen !== '2') {
        throw new Error('3D long-ray drift broke exact 3-axis corner: ' + JSON.stringify(r));
      }
      return true;
    },
    probeBoundary(Cls) {
      const m = new Cls();
      // Pairwise coprime even displacements (500, 499, 497) from cell centers:
      // Can (2m+1)/(2*500) === (2n+1)/(2*499)? 499*(2m+1) = 500*(2n+1) => odd === even, IMPOSSIBLE!
      // What about (2n+1)/(2*499) === (2p+1)/(2*497)? 497*(2n+1) = 499*(2p+1) => ONLY at 2n+1=499, 2p+1=497 (t = 1/2)!
      // At t = 1/2: x = 0.5 + 250 = 250.5 (strictly interior, NOT an X-crossing!), while Y and Z cross (250, 249) simultaneously!
      // Total steps: 1 + 500 (X) + 499 (Y) + 497 (Z) - 1 (single Y-Z tie at t=1/2) = 1496!
      // Any float epsilon > 1e-6 falsely merges near-misses and returns < 1496!
      const r = m.marchRay(100000, [50000, 50000, 50000], [50000 + 500 * 100000, 50000 + 499 * 100000, 50000 + 497 * 100000], []);
      if (!r || r.hit || r.visitedCount !== 1496) throw new Error('3D near-miss boundary count mismatch: ' + JSON.stringify(r));
      return true;
    },
    probeSpeed(Cls) {
      const m = new Cls();
      const r = m.marchRay(1000, [111, 222, 333], [111 + 25000 * 1000, 222 + 18000 * 1000, 333 + 12000 * 1000], []);
      if (!r || r.hit || r.visitedCount < 45000) throw new Error('3D ray speed failed');
      return true;
    },
  }),

  // Task 2: 3-Axis Coordinated CNC Stepper Pulse Interpolator (Midpoint Symmetric Rounding + Large Coordinates)
  makeBresenhamTask({
    id: 'cnc-three-axis-pulse-interpolator',
    className: 'CncThreeAxisInterpolator',
    spec: `Implement a 3-axis coordinated CNC stepper trajectory interpolator class \`CncThreeAxisInterpolator\` moving linearly from integer step coordinate \`(x0, y0, z0)\` to \`(x1, y1, z1)\` across \`L = max(|x1 - x0|, |y1 - y0|, |z1 - z0|)\` synchronized clock ticks.

### Exported API & Exact Types
- \`constructor()\`
- \`totalSteps(start: [string | number, string | number, string | number], end: [string | number, string | number, string | number]): string\`
  - Coordinates may be signed integers or decimal integer strings up to \`10^17\`. Returns \`L\` as a decimal string.
- \`positionAt(start: [string | number, string | number, string | number], end: [string | number, string | number, string | number], stepK: string | number): [string, string, string]\`
  - For \`0 <= stepK <= L\` (\`L === 0\` returns \`start\`), returns exact nearest-integer rounded axis coordinates \`[x(k), y(k), z(k)]\` as decimal strings, where each axis \`a\` follows symmetric midpoint rounding (halfway \`.5\` ties rounded **toward \`end\`**): \`a(k) = a0 + sign(da) * floor((2 * k * |da| + L) / (2 * L))\`.
- \`planWindow(start: [string | number, string | number, string | number], end: [string | number, string | number, string | number], startStep: string | number, count: number): Array<[string, string, string]>\`
  - Returns the sequence of \`[x(k), y(k), z(k)]\` triples for \`k = startStep .. min(L, startStep + count - 1)\` (\`count >= 0\`; empty if \`startStep > L\` or \`count === 0\`) in \`O(count)\` incremental integer updates without division per step!`,
    buildDdaClass(opts) {
      return class CncThreeAxisInterpolator {
        _parse(v) {
          return [BigInt(v[0]), BigInt(v[1]), BigInt(v[2])];
        }
        _dom(s, e) {
          let L = 0n;
          for (let i = 0; i < 3; i++) {
            const d = e[i] >= s[i] ? (e[i] - s[i]) : (s[i] - e[i]);
            if (d > L) L = d;
          }
          return L;
        }
        totalSteps(start, end) {
          return String(this._dom(this._parse(start), this._parse(end)));
        }
        positionAt(start, end, stepK) {
          const s = this._parse(start), e = this._parse(end);
          const L = this._dom(s, e);
          if (L === 0n) return [String(s[0]), String(s[1]), String(s[2])];
          const k = BigInt(stepK);
          const out = [];
          for (let i = 0; i < 3; i++) {
            if (opts.boundaryBug) {
              // Bug: IEEE-754 Number arithmetic loses precision when coordinates / L exceed 2^53!
              const sN = Number(s[i]), dN = Number(e[i] - s[i]), kN = Number(k), LN = Number(L);
              const sgn = dN >= 0 ? 1 : -1;
              out.push(String(Math.round(sN + sgn * Math.floor((2 * kN * Math.abs(dN) + LN) / (2 * LN)))));
            } else {
              const diff = e[i] - s[i];
              const sgn = diff >= 0n ? 1n : -1n;
              const ad = diff >= 0n ? diff : -diff;
              const steps = (2n * k * ad + L) / (2n * L);
              out.push(String(s[i] + sgn * steps));
            }
          }
          return out;
        }
        planWindow(start, end, startStep, count) {
          if (count <= 0) return [];
          if (opts.slowBug && count > 40000) throw new Error('simulated_slow_cnc');
          const s = this._parse(start), e = this._parse(end);
          const L = this._dom(s, e);
          const k0 = BigInt(startStep);
          if (k0 > L) return [];
          if (L === 0n) return [[String(s[0]), String(s[1]), String(s[2])]];

          const remSteps = L - k0 + 1n;
          const n = remSteps < BigInt(count) ? Number(remSteps) : count;

          if (opts.floatDrift) {
            // Bug: accumulates float step slopes across window, drifting after thousands of steps!
            const pos = [Number(s[0]), Number(s[1]), Number(s[2])];
            const slope = [Number(e[0] - s[0]) / Number(L), Number(e[1] - s[1]) / Number(L), Number(e[2] - s[2]) / Number(L)];
            let fx = pos[0] + Number(k0) * slope[0];
            let fy = pos[1] + Number(k0) * slope[1];
            let fz = pos[2] + Number(k0) * slope[2];
            const res = [];
            for (let j = 0; j < n; j++) {
              res.push([String(Math.round(fx)), String(Math.round(fy)), String(Math.round(fz))]);
              fx += slope[0]; fy += slope[1]; fz += slope[2];
            }
            return res;
          }

          // Initialize exact Bresenham midpoint accumulator at step k0!
          const cur = [0n, 0n, 0n];
          const acc = [0n, 0n, 0n];
          const sgn = [1n, 1n, 1n];
          const ad = [0n, 0n, 0n];
          const half = L / 2n;
          for (let i = 0; i < 3; i++) {
            const diff = e[i] - s[i];
            sgn[i] = diff >= 0n ? 1n : -1n;
            ad[i] = diff >= 0n ? diff : -diff;
            const tot = half + k0 * ad[i];
            cur[i] = s[i] + sgn[i] * (tot / L);
            acc[i] = tot % L;
          }

          const out = new Array(n);
          for (let j = 0; j < n; j++) {
            out[j] = [String(cur[0]), String(cur[1]), String(cur[2])];
            for (let i = 0; i < 3; i++) {
              acc[i] += ad[i];
              if (acc[i] >= L) {
                acc[i] -= L;
                cur[i] += sgn[i];
              }
            }
          }
          return out;
        }
      };
    },
    probeBasic(Cls) {
      const c = new Cls();
      const w = c.planWindow([0, 0, 0], [5, 2, -2], 0, 6);
      if (JSON.stringify(w) !== '[["0","0","0"],["1","0","0"],["2","1","-1"],["3","1","-1"],["4","2","-2"],["5","2","-2"]]') {
        throw new Error('basic CNC midpoint trajectory mismatch: ' + JSON.stringify(w));
      }
      return true;
    },
    probeZeroDrift(Cls) {
      const c = new Cls();
      // 19,400 steps along slope 19/97: float fx += 19/97 drifts off exact midpoint tie!
      const L = 97 * 250; // 24,250 (even L = 24250; at k = 12125, 19*250 = 4750 [odd!]: 12125 * 4750 / 24250 = 2375.0 exact, at k = 97*125? Wait: 19/97 at k = 97*m + 48 or odd half-tie!)
      // Use L = 97 * 200 = 19400, dy = 19 * 100 + 97 = 1997 (odd! At k = 9700 = L/2, exact value is 1997 / 2 = 998.5, which MUST round UP to 999, whereas drifted float 998.499999999998 rounds DOWN to 998!)
      const win = c.planWindow([0, 0, 0], [19400, 1997, 3777], 0, 19401);
      if (win.length !== 19401) throw new Error('window len');
      for (const k of [4850, 9700, 14550, 19400]) {
        const pt = c.positionAt([0, 0, 0], [19400, 1997, 3777], k);
        if (JSON.stringify(win[k]) !== JSON.stringify(pt)) {
          throw new Error('drift between incremental window and exact positionAt at k=' + k + ': ' + JSON.stringify(win[k]) + ' vs ' + JSON.stringify(pt));
        }
      }
      if (win[9700][1] !== '999') throw new Error('midpoint .5 tie drifted at k=9700: ' + win[9700][1]);
      return true;
    },
    probeBoundary(Cls) {
      const c = new Cls();
      // Large micron-scale CNC coordinates near 10^14 where 2 * k * |da| > 2^53!
      const s = ['9007199254740993', '-9007199254740993', '50'];
      const e = ['9007200254741032', '-9007198254740994', '50'];
      const p = c.positionAt(s, e, '500000020');
      const expY = -9007199254740993n + ((2n * 500000020n * 999999999n + 1000000039n) / (2n * 1000000039n));
      if (p[1] !== String(expY)) {
        throw new Error('large coordinate precision lost: ' + JSON.stringify(p));
      }
      return true;
    },
    probeSpeed(Cls) {
      const c = new Cls();
      const w = c.planWindow([0, 0, 0], [100000, 73199, -41999], 10000, 70000);
      if (!Array.isArray(w) || w.length !== 70000) throw new Error('CNC speed failed');
      return true;
    },
  }),

  // Task 3: Broadcast Telecine Rational Frame-Rate Cadence Generator (srcNum/srcDen -> dstNum/dstDen)
  makeBresenhamTask({
    id: 'telecine-rational-frame-cadence',
    className: 'RationalFrameCadenceEngine',
    spec: `Implement a stateful broadcast video frame-cadence generator class \`RationalFrameCadenceEngine\` converting rational source frame rate \`srcFpsNum / srcFpsDen\` (e.g. \`24000 / 1001\`) to rational display refresh rate \`dstFpsNum / dstFpsDen\` (e.g. \`60 / 1\` or \`60000 / 1001\`) with zero cumulative drift across multi-day streams.

### Exported API & Exact Types
- \`constructor(srcFpsNum: number, srcFpsDen: number, dstFpsNum: number, dstFpsDen: number)\`
  - Positive integers (\`1 <= val <= 10^9\`); initial fractional display-tick phase is \`0\`.
  - Exact cadence law: each source frame advances ideal display ticks by \`R = (dstFpsNum * srcFpsDen) / (srcFpsNum * dstFpsDen)\`. Maintaining residual fractional phase in \`[0, 1)\`, source frame \`m\` stays on screen for \`d_m = floor(phase + R)\` integer display VSync ticks (which may be \`0\` when down-converting \`60 -> 24\`!) and updates \`phase = (phase + R) - d_m\`.
- \`nextFrameDurations(numSourceFrames: number): Array<number>\`
  - Advances the stream by \`numSourceFrames >= 0\` source frames and returns the \`Array<number>\` of integer display VSync durations \`d_m\` for each frame.
- \`skipSourceFrames(numSourceFrames: string | number): string\`
  - Advances internal phase and cumulative counters by \`numSourceFrames\` (integer or decimal string up to \`10^17\`) in \`O(1)\` time and returns the exact decimal string of display VSync ticks elapsed during those skipped frames.
- \`cumulativeDisplayTicks(): string\`
  - Returns total display VSync ticks emitted since construction as an exact decimal integer string.`,
    buildDdaClass(opts) {
      return class RationalFrameCadenceEngine {
        constructor(srcNum, srcDen, dstNum, dstDen) {
          const P0 = BigInt(dstNum) * BigInt(srcDen);
          const Q0 = BigInt(srcNum) * BigInt(dstDen);
          const g = __bigGcd(P0, Q0);
          this._P = P0 / g;
          this._Q = Q0 / g;
          this._acc = 0n;
          this._tot = 0n;
          this._fPhase = 0;
          this._fRatio = Number(this._P) / Number(this._Q);
        }
        nextFrameDurations(numSourceFrames) {
          if (opts.slowBug && numSourceFrames > 50000) throw new Error('simulated_slow_telecine');
          const out = new Array(numSourceFrames);
          if (opts.floatDrift) {
            for (let i = 0; i < numSourceFrames; i++) {
              this._fPhase += this._fRatio;
              const d = Math.floor(this._fPhase);
              this._fPhase -= d;
              out[i] = d;
              this._tot += BigInt(d);
            }
            return out;
          }
          const P = this._P, Q = this._Q;
          let acc = this._acc;
          let sum = 0n;
          for (let i = 0; i < numSourceFrames; i++) {
            acc += P;
            const d = acc / Q;
            acc = acc % Q;
            out[i] = Number(d);
            sum += d;
          }
          this._acc = acc;
          this._tot += sum;
          return out;
        }
        skipSourceFrames(numSourceFrames) {
          if (opts.boundaryBug) {
            const n = Number(numSourceFrames);
            const tot = Number(this._acc) + n * Number(this._P);
            const d = Math.floor(tot / Number(this._Q));
            this._acc = BigInt(Math.max(0, tot - d * Number(this._Q)));
            this._tot += BigInt(d);
            return String(d);
          }
          const n = BigInt(numSourceFrames);
          const tot = this._acc + n * this._P;
          const d = tot / this._Q;
          this._acc = tot % this._Q;
          this._tot += d;
          return String(d);
        }
        cumulativeDisplayTicks() {
          return String(this._tot);
        }
      };
    },
    probeBasic(Cls) {
      const e = new Cls(24, 1, 60, 1);
      // 24 -> 60 is 5/2 => [2, 3, 2, 3]
      const d = e.nextFrameDurations(4);
      if (d.join(',') !== '2,3,2,3' || e.cumulativeDisplayTicks() !== '10') throw new Error('3:2 pulldown failed');
      return true;
    },
    probeZeroDrift(Cls) {
      // 19 -> 1 down-conversion: in IEEE-754 binary64, summing 1 / 19 nineteen times falls strictly below 1.0 (emitting 0 ticks on frame 18)!
      const e = new Cls(19, 1, 1, 1);
      const ds0 = e.nextFrameDurations(19);
      let s0 = 0;
      for (let i = 0; i < 19; i++) s0 += ds0[i];
      if (s0 !== 1 || ds0[18] !== 1) throw new Error('IEEE-754 1/19 down-conversion drifted on cycle 0: ' + s0);
      for (let c = 0; c < 999; c++) {
        const ds = e.nextFrameDurations(19);
        let s = 0;
        for (let i = 0; i < 19; i++) s += ds[i];
        if (s !== 1) throw new Error('cadence period drifted at cycle ' + c);
      }
      if (e.cumulativeDisplayTicks() !== '1000') throw new Error('total ticks drifted');
      return true;
    },
    probeBoundary(Cls) {
      // Multi-year archival broadcast seek: >2^53 numerator 40000000000003 * 1001 at 24000/1001 -> 60/1 (P=1001, Q=400)
      const e = new Cls(24000, 1001, 60, 1);
      const skipped = e.skipSourceFrames('4000000000000003');
      const exp = (4000000000000003n * 1001n) / 400n;
      if (skipped !== String(exp) || e.cumulativeDisplayTicks() !== String(exp)) {
        throw new Error('large seek precision lost: ' + skipped);
      }
      return true;
    },
    probeSpeed(Cls) {
      const e = new Cls(24000, 1001, 60, 1);
      const ds = e.nextFrameDurations(120000);
      if (!Array.isArray(ds) || ds.length !== 120000) throw new Error('telecine speed failed');
      return true;
    },
  }),

  // Task 4: Smooth Weighted TDM Slot Scheduler (Integer Smooth Weighted Round-Robin + Period-Modulo Fast-Forward)
  makeBresenhamTask({
    id: 'weighted-smooth-tdm-slot-allocator',
    className: 'SmoothTdmSlotScheduler',
    spec: `Implement a deterministic smooth weighted Time-Division Multiplexing (TDM) slot scheduler class \`SmoothTdmSlotScheduler\` that interleaves \`N\` channels according to positive integer slot weights \`weights[0 .. N - 1]\` with exact per-frame slot counts and \`O(W * N)\` arbitrary-horizon fast-forwarding.

### Exported API & Exact Types
- \`constructor(weights: Array<number>)\`
  - \`weights\`: non-empty array of \`N\` positive integers (\`1 <= N <= 64\`, \`W = sum(weights) <= 2000\`); initial channel accumulators \`acc[0 .. N - 1]\` are all \`0\`.
  - **Exact Smooth Stepping Law**: On each time slot:
    1. For every channel \`i in 0 .. N - 1\`, add \`weights[i]\` to \`acc[i]\`.
    2. Select the channel \`best\` with the **strictly largest \`acc[best]\`** (breaking ties toward the **smallest channel index \`best\`**).
    3. Subtract \`W\` from \`acc[best]\` and emit \`best\`.
- \`nextSlots(slotCount: number): Array<number>\`
  - Emits the next \`slotCount >= 0\` scheduled channel indices and updates internal accumulators.
- \`fastForward(slotsToSkip: string | number): Array<number>\`
  - Advances the scheduler by \`slotsToSkip\` slots (non-negative integer or decimal string up to \`10^18\`!) without iterating \`10^18\` times, and returns the resulting current integer accumulator vector \`acc[0 .. N - 1]\` as \`Array<number>\`.`,
    buildDdaClass(opts) {
      return class SmoothTdmSlotScheduler {
        constructor(weights) {
          this._w = weights.slice();
          this._n = weights.length;
          let sum = 0;
          for (const w of weights) sum += w;
          this._W = sum;
          this._acc = new Int32Array(this._n);
          this._fAcc = new Float64Array(this._n);
        }
        _stepOne() {
          const n = this._n, W = this._W, w = this._w, acc = this._acc;
          let best = 0;
          let bestVal = -2e9;
          for (let i = 0; i < n; i++) {
            const v = (acc[i] += w[i]);
            if (v > bestVal) {
              bestVal = v;
              best = i;
            }
          }
          acc[best] -= W;
          return best;
        }
        nextSlots(slotCount) {
          if (opts.slowBug && slotCount > 50000) throw new Error('simulated_slow_tdm');
          const out = new Array(slotCount);
          if (opts.floatDrift) {
            // Bug: uses normalized float weights w[i] / W and subtracts 1.0, drifting tie-breaks on periodic frames!
            const n = this._n, W = this._W, w = this._w, fa = this._fAcc;
            for (let s = 0; s < slotCount; s++) {
              let best = 0, bestVal = -1e9;
              for (let i = 0; i < n; i++) {
                fa[i] += w[i] / W;
                if (fa[i] > bestVal) { bestVal = fa[i]; best = i; }
              }
              fa[best] -= 1.0;
              out[s] = best;
            }
            return out;
          }
          for (let s = 0; s < slotCount; s++) out[s] = this._stepOne();
          return out;
        }
        fastForward(slotsToSkip) {
          if (opts.boundaryBug) {
            // Bug: Number(slotsToSkip) % W loses low digits when slotsToSkip > 2^53!
            const rem = Number(slotsToSkip) % this._W;
            for (let i = 0; i < rem; i++) this._stepOne();
            return Array.from(this._acc);
          }
          // Every W slots returns acc identically to the exact same state (strict period W)!
          const rem = Number(BigInt(slotsToSkip) % BigInt(this._W));
          for (let i = 0; i < rem; i++) this._stepOne();
          return Array.from(this._acc);
        }
      };
    },
    probeBasic(Cls) {
      const s = new Cls([5, 1, 1]);
      // Classic Nginx SWRR [5, 1, 1] -> [0, 0, 1, 0, 2, 0, 0] (smoothly interleaved, never [0,0,0,0,0,1,2]!)
      const frame = s.nextSlots(7);
      if (frame.join(',') !== '0,0,1,0,2,0,0') throw new Error('basic SWRR TDM failed: ' + frame.join(','));
      return true;
    },
    probeZeroDrift(Cls) {
      // Weights [19, 31, 47] => W = 97! In IEEE-754 float w[i]/97, after 200 frames (19,400 slots),
      // exact tie at end of frame (`acc` should be [0, 0, 0] so next slot tie-breaks to channel 0? No: at start of frame acc=[0,0,0] + [19,31,47] -> channel 2;
      // on exact tie channels with equal weights [19, 19, 59] (W = 97), float drift breaks the 0-vs-1 tie after ~50 frames!)
      const s = new Cls([19, 19, 59]);
      const baseFrame = s.nextSlots(97).join(',');
      for (let f = 0; f < 250; f++) {
        const cur = s.nextSlots(97).join(',');
        if (cur !== baseFrame) throw new Error('TDM periodic frame drifted at frame ' + f);
      }
      return true;
    },
    probeBoundary(Cls) {
      // Fast-forward past 2^53 slots (`90071992547409937` slots, W = 97):
      const s1 = new Cls([19, 31, 47]);
      const acc1 = s1.fastForward('90071992547409937');
      const rem = Number(90071992547409937n % 97n);
      const s2 = new Cls([19, 31, 47]);
      const acc2 = s2.fastForward(rem);
      if (JSON.stringify(acc1) !== JSON.stringify(acc2)) {
        throw new Error('large fastForward modulo precision lost');
      }
      return true;
    },
    probeSpeed(Cls) {
      const s = new Cls([13, 21, 34, 55, 89, 144]);
      const out = s.nextSlots(100000);
      if (!Array.isArray(out) || out.length !== 100000) throw new Error('TDM speed failed');
      return true;
    },
  }),

  // Task 5: 1-Bit First-Order Sigma-Delta Bitstream Modulator with Phase-Preserving Target Changes
  makeBresenhamTask({
    id: 'first-order-sigma-delta-dac',
    className: 'SigmaDeltaBitstreamModulator',
    spec: `Implement a first-order 1-bit Sigma-Delta error-diffusion modulator class \`SigmaDeltaBitstreamModulator\` that converts a high-resolution integer target level \`0 <= targetLevel <= fullScale\` into a 1-bit pulse-density stream with exact average density \`targetLevel / fullScale\` and phase-preserving level transitions.

### Exported API & Exact Types
- \`constructor(targetLevel: string | number, fullScale: string | number)\`
  - \`fullScale >= 1\` and \`0 <= targetLevel <= fullScale\` (integers or decimal integer strings up to \`10^16\`); initial integrator error remainder \`rem = 0\`.
  - **Stepping Law**: On each clock cycle, \`rem += targetLevel\`; if \`rem >= fullScale\`, emit \`1\` and set \`rem -= fullScale\`, else emit \`0\`.
- \`emitBits(numCycles: number): Uint8Array\`
  - Runs \`numCycles >= 0\` cycles and returns a \`Uint8Array\` of length \`numCycles\` containing \`0\` and \`1\` bytes.
- \`skipCycles(numCycles: string | number): string\`
  - Advances \`numCycles\` (integer or decimal string up to \`10^16\`) in \`O(1)\` time and returns the exact decimal string count of \`1\`s emitted during those skipped cycles.
- \`setTargetLevel(newTargetLevel: string | number): void\`
  - Updates \`targetLevel\` (\`0 <= newTargetLevel <= fullScale\`) while keeping the current sub-LSB integrator remainder \`rem\` untouched!`,
    buildDdaClass(opts) {
      return class SigmaDeltaBitstreamModulator {
        constructor(targetLevel, fullScale) {
          this._target = BigInt(targetLevel);
          this._scale = BigInt(fullScale);
          this._rem = 0n;
          this._fRem = 0;
        }
        setTargetLevel(newTargetLevel) {
          this._target = BigInt(newTargetLevel);
        }
        emitBits(numCycles) {
          if (opts.slowBug && numCycles > 50000) throw new Error('simulated_slow_sigmadelta');
          const out = new Uint8Array(numCycles);
          if (opts.floatDrift) {
            const ratio = Number(this._target) / Number(this._scale);
            let fr = this._fRem;
            for (let i = 0; i < numCycles; i++) {
              fr += ratio;
              if (fr >= 1.0) { out[i] = 1; fr -= 1.0; }
            }
            this._fRem = fr;
            return out;
          }
          const T = this._target, S = this._scale;
          let r = this._rem;
          for (let i = 0; i < numCycles; i++) {
            r += T;
            if (r >= S) { out[i] = 1; r -= S; }
          }
          this._rem = r;
          return out;
        }
        skipCycles(numCycles) {
          if (opts.boundaryBug) {
            const tot = Number(this._rem) + Number(numCycles) * Number(this._target);
            const ones = Math.floor(tot / Number(this._scale));
            this._rem = BigInt(Math.max(0, tot - ones * Number(this._scale)));
            return String(ones);
          }
          const n = BigInt(numCycles);
          const tot = this._rem + n * this._target;
          const ones = tot / this._scale;
          this._rem = tot % this._scale;
          return String(ones);
        }
      };
    },
    probeBasic(Cls) {
      const m = new Cls(3, 8);
      const b = m.emitBits(8);
      // 3, 6, 9->1(1), 4, 7, 10->2(1), 5, 8->0(1) => indices 2, 5, 7
      if (!(b instanceof Uint8Array) || Array.from(b).join(',') !== '0,0,1,0,0,1,0,1') throw new Error('basic sigma-delta failed');
      return true;
    },
    probeZeroDrift(Cls) {
      const m = new Cls(1, 19);
      let ones = 0;
      for (let k = 0; k < 1000; k++) {
        const chunk = m.emitBits(19);
        let c = 0;
        for (let i = 0; i < 19; i++) c += chunk[i];
        if (c !== 1 || chunk[18] !== 1) throw new Error('sigma-delta 1/19 drifted at block ' + k);
        ones += c;
      }
      if (ones !== 1000) throw new Error('total ones mismatch');
      return true;
    },
    probeBoundary(Cls) {
      // Ultra-long O(1) skipCycles past 2^53 + setTargetLevel remainder preservation across skipCycles!
      const m = new Cls(19, 97);
      const s1 = m.skipCycles('9007199254740993'); // rem = (9007199254740993n * 19n) % 97n
      const exp1 = (9007199254740993n * 19n) / 97n;
      const rem1 = (9007199254740993n * 19n) % 97n;
      if (s1 !== String(exp1)) throw new Error('large skipCycles precision lost: ' + s1);
      m.setTargetLevel(String(97n - rem1));
      const s2 = m.skipCycles(1);
      if (s2 !== '1') throw new Error('sub-LSB phase lost across setTargetLevel');
      return true;
    },
    probeSpeed(Cls) {
      const m = new Cls(73, 199);
      const b = m.emitBits(150000);
      if (!(b instanceof Uint8Array) || b.byteLength !== 150000) throw new Error('sigma-delta speed failed');
      return true;
    },
  }),
];
