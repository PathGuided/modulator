// Tasks 6-10 for bresenham-integer-error-dda.
import { makeBresenhamTask } from './tasks-part1.mjs';

export const TASKS_PART2 = [
  // Task 6: Multi-Year Exact Penny Accrual Schedule with Remainder Carryover & O(1) Range Queries
  makeBresenhamTask({
    id: 'fiscal-daily-penny-accrual-engine',
    className: 'ExactDailyAccrualSchedule',
    spec: `Implement an exact integer-cent daily contract accrual schedule class \`ExactDailyAccrualSchedule\` that distributes \`totalCents\` across \`totalDays\` tranches with zero penny leakage, bounded \`<= 1\`-cent tranche variance, and \`O(1)\` sub-range queries.

### Exported API & Exact Types
- \`constructor(totalCents: string | number, totalDays: string | number)\`
  - \`totalCents >= 0\` and \`totalDays >= 1\` (integers or decimal integer strings up to \`10^16\`).
  - **Accrual Law**: Cumulative cents accrued after \`k\` days (\`0 <= k <= totalDays\`, covering days \`0 .. k - 1\`) is \`C(k) = floor((k * totalCents) / totalDays)\`, so day \`d\` (\`0 <= d < totalDays\`) accrues \`A(d) = C(d + 1) - C(d)\` integer cents (equivalently, starting with remainder \`rem = 0\`, each day adds \`totalCents\` to \`rem\`, emits \`floor(rem / totalDays)\`, and carries \`rem % totalDays\`).
- \`dailyAmounts(startDay: string | number, count: number): Array<string>\`
  - For \`0 <= startDay\` and \`count >= 0\` (clamped at \`totalDays\`), returns \`Array<string>\` of exact daily cent amounts \`A(d)\` as decimal strings in \`O(count)\` incremental integer operations.
- \`rangeSum(startDay: string | number, endDayExclusive: string | number): string\`
  - For \`0 <= startDay <= endDayExclusive <= totalDays\`, returns \`sum_{d = startDay}^{endDayExclusive - 1} A(d)\` as an exact decimal string in \`O(1)\` time.`,
    buildDdaClass(opts) {
      return class ExactDailyAccrualSchedule {
        constructor(totalCents, totalDays) {
          this._C = BigInt(totalCents);
          this._D = BigInt(totalDays);
        }
        rangeSum(startDay, endDayExclusive) {
          const s = BigInt(startDay);
          const e = BigInt(endDayExclusive);
          if (e <= s) return '0';
          if (opts.boundaryBug) {
            const cN = Number(this._C), dN = Number(this._D);
            return String(Math.floor((Number(e) * cN) / dN) - Math.floor((Number(s) * cN) / dN));
          }
          return String((e * this._C) / this._D - (s * this._C) / this._D);
        }
        dailyAmounts(startDay, count) {
          if (count <= 0) return [];
          if (opts.slowBug && count > 45000) throw new Error('simulated_slow_accrual');
          const s = BigInt(startDay);
          if (s >= this._D) return [];
          const remDays = this._D - s;
          const n = remDays < BigInt(count) ? Number(remDays) : count;

          if (opts.floatDrift) {
            const rate = Number(this._C) / Number(this._D);
            let prev = Math.floor(Number(s) * rate);
            let curF = Number(s) * rate;
            const out = new Array(n);
            for (let i = 0; i < n; i++) {
              curF += rate;
              const nxt = Math.floor(curF);
              out[i] = String(nxt - prev);
              prev = nxt;
            }
            return out;
          }

          const baseQ = this._C / this._D;
          const baseR = this._C % this._D;
          let rem = (s * this._C) % this._D;
          const out = new Array(n);
          for (let i = 0; i < n; i++) {
            rem += baseR;
            let amt = baseQ;
            if (rem >= this._D) {
              rem -= this._D;
              amt += 1n;
            }
            out[i] = String(amt);
          }
          return out;
        }
      };
    },
    probeBasic(Cls) {
      const a = new Cls(100, 3);
      // C(0)=0, C(1)=33, C(2)=66, C(3)=100 => ['33', '33', '34']
      const d = a.dailyAmounts(0, 3);
      if (d.join(',') !== '33,33,34' || a.rangeSum(0, 3) !== '100' || a.rangeSum(1, 3) !== '67') {
        throw new Error('basic penny accrual failed');
      }
      return true;
    },
    probeZeroDrift(Cls) {
      // 1,000 cents across 19 * 1000 = 19,000 days (rate = 1 / 19 cent/day!):
      // Day index 18 MUST accrue '1' cent, whereas repeated IEEE-754 addition of 1/19 hits < 1.0 and accrues '0' on day 18!
      const total = 1000;
      const days = 19 * 1000;
      const a = new Cls(total, days);
      const list = a.dailyAmounts(0, days);
      if (list.length !== days || list[18] !== '1') throw new Error('1/19 penny accrual drifted on day 18: ' + list[18]);
      let sum = 0;
      for (let i = 0; i < days; i++) sum += Number(list[i]);
      if (sum !== total) throw new Error('penny conservation drifted: ' + sum + ' !== ' + total);
      return true;
    },
    probeBoundary(Cls) {
      // Trillion-dollar sovereign bond accrual exceeding 2^53 intermediate product (e * C ~ 10^22 >> 2^53!):
      const C = '9007199254740993';
      const D = '365242500';
      const a = new Cls(C, D);
      if (a.rangeSum('0', D) !== C) throw new Error('full sovereign bond conservation broken');
      const r1 = a.rangeSum('182621240', '182621260');
      const exp = (182621260n * 9007199254740993n) / 365242500n - (182621240n * 9007199254740993n) / 365242500n;
      if (r1 !== String(exp)) throw new Error('large BigInt rangeSum mismatch: ' + r1);
      return true;
    },
    probeSpeed(Cls) {
      const a = new Cls('123456789012345', 200000);
      const d = a.dailyAmounts(10000, 80000);
      if (!Array.isArray(d) || d.length !== 80000) throw new Error('accrual speed failed');
      return true;
    },
  }),

  // Task 7: 2D Heightmap Exact Integer Line-of-Sight Pillar Occlusion Scanner
  makeBresenhamTask({
    id: 'heightmap-horizon-los-occlusion',
    className: 'GridElevationLosScanner',
    spec: `Implement a 2D terrain heightmap line-of-sight (LoS) scanner class \`GridElevationLosScanner\` that determines whether a straight 3D sightline from observer cell center \`(r0 + 0.5, c0 + 0.5, H0)\` to target cell center \`(r1 + 0.5, c1 + 0.5, H1)\` is occluded by any intermediate terrain column without floating-point grazing errors.

### Exported API & Exact Types
- \`constructor(heights: Array<Array<number>>)\`
  - \`heights\`: rectangular \`R x C\` grid (\`R >= 1, C >= 1\`) of signed integer column top elevations \`heights[r][c]\`. Cell \`[r, c]\` occupies horizontal square \`[r, r + 1] x [c, c + 1]\`.
- \`checkSightline(r0: number, c0: number, eyeOffset: number, r1: number, c1: number, targetOffset: number): { visible: boolean, blocker: [number, number] | null, inspectedCells: number }\`
  - Observer elevation is \`H0 = heights[r0][c0] + eyeOffset\`; target elevation is \`H1 = heights[r1][c1] + targetOffset\`.
  - Traces the horizontal ray \`(r0 + 0.5 + t * (r1 - r0), c0 + 0.5 + t * (c1 - c0))\` for \`t in [0, 1]\`, advancing across cell boundaries in monotonic \`t\` order (when the ray crosses an exact grid corner \`(mr, mc)\`, step **both** \`r\` and \`c\` simultaneously into the diagonal cell without visiting orthogonal corner-grazed neighbors!).
  - For each **strictly intermediate** visited cell \`[r, c]\` (excluding start \`[r0, c0]\` and end \`[r1, c1]\`) whose segment traversal spans \`[tEnter, tExit] subset [0, 1]\`, the ray's elevation along \`[r, c]\` is \`H_ray(t) = H0 + t * (H1 - H0)\`.
  - **Strict Occlusion Rule**: Intermediate cell \`[r, c]\` blocks the sightline iff \`heights[r][c] > min(H_ray(tEnter), H_ray(tExit))\` (**strictly greater** — an exact mathematical grazing touch \`heights[r][c] === min(...)\` is **NOT** blocked!).
  - Stop immediately at the first blocking intermediate cell (\`inspectedCells\` counts how many intermediate cells were evaluated up to and including the blocker, or all intermediate cells if visible), returning \`{ visible: false, blocker: [r, c], inspectedCells }\` or \`{ visible: true, blocker: null, inspectedCells }\`.`,
    buildDdaClass(opts) {
      return class GridElevationLosScanner {
        constructor(heights) {
          this._h = heights;
        }
        checkSightline(r0, c0, eyeOffset, r1, c1, targetOffset) {
          const H0 = BigInt(this._h[r0][c0] + eyeOffset);
          const H1 = BigInt(this._h[r1][c1] + targetOffset);
          const dH = H1 - H0;
          const dr = r1 - r0, dc = c1 - c0;
          if (dr === 0 && dc === 0) return { visible: true, blocker: null, inspectedCells: 0 };

          const sr = dr > 0 ? 1 : (dr < 0 ? -1 : 0);
          const sc = dc > 0 ? 1 : (dc < 0 ? -1 : 0);
          const adr = BigInt(Math.abs(dr));
          const adc = BigInt(Math.abs(dc));
          const ur = adr === 0n ? 1n : adr;
          const uc = adc === 0n ? 1n : adc;
          // Common denominator for t from cell center (+0.5) is den = 2 * ur * uc!
          const den = 2n * ur * uc;
          const INF = den * 4n;

          let tr = sr === 0 ? INF : uc;
          let tc = sc === 0 ? INF : ur;
          const dtr = sr === 0 ? INF : (2n * uc);
          const dtc = sc === 0 ? INF : (2n * ur);

          let r = r0, c = c0;
          let tCur = 0n;
          // First exit from start cell [r0, c0]:
          {
            const tNext = tr < tc ? tr : tc;
            const hr = sr !== 0 && tr === tNext;
            const hc = sc !== 0 && tc === tNext;
            if (hr) { r += sr; tr += dtr; }
            if (hc) { c += sc; tc += dtc; }
            tCur = tNext;
          }

          let inspected = 0;
          while (r !== r1 || c !== c1) {
            if (opts.slowBug && inspected > 1500) throw new Error('simulated_slow_los');
            const tEnter = tCur;
            const tExit = tr < tc ? tr : tc;
            inspected++;
            const cellH = this._h[r][c];

            if (opts.floatDrift) {
              // Bug: float evaluation H0 + (t / den) * dH suffers (1/98)*98 = 0.9999999999999999 false occlusion!
              const tE1 = Number(tEnter) / Number(den);
              const tE2 = Number(tExit) / Number(den);
              const minRay = Math.min(Number(H0) + tE1 * Number(dH), Number(H0) + tE2 * Number(dH));
              if (cellH > minRay) return { visible: false, blocker: [r, c], inspectedCells: inspected };
            } else if (opts.boundaryBug) {
              // Bug: uses 32-bit bitwise integer truncation on cross-multiplied elevation delta!
              const tCheck = dH >= 0n ? tEnter : tExit;
              if (((Number(BigInt(cellH) - H0) | 0) * Number(den)) > (Number(tCheck) * (Number(dH) | 0))) {
                return { visible: false, blocker: [r, c], inspectedCells: inspected };
              }
            } else {
              // Exact cross-multiplied BigInt comparison: cellH > H0 + (t / den) * dH  <=>  (cellH - H0) * den > t * dH!
              const tCheck = dH >= 0n ? tEnter : tExit;
              if ((BigInt(cellH) - H0) * den > tCheck * dH) {
                return { visible: false, blocker: [r, c], inspectedCells: inspected };
              }
            }

            const hr = sr !== 0 && tr === tExit;
            const hc = sc !== 0 && tc === tExit;
            if (hr) { r += sr; tr += dtr; }
            if (hc) { c += sc; tc += dtc; }
            tCur = tExit;
          }

          return { visible: true, blocker: null, inspectedCells: inspected };
        }
      };
    },
    probeBasic(Cls) {
      const grid = [
        [10, 12, 14, 16],
        [10, 25, 14, 16],
      ];
      const sc = new Cls(grid);
      // Row 0: 10 -> 16 (linear 10, 12, 14, 16; at col 1 tEnter = 0.5/3 = 1/6 => H = 11! Since 12 > 11, col [0,1] blocks unless eyeOffset >= 1!)
      // With eyeOffset = 3, targetOffset = 3: H0 = 13, H1 = 19; at [0,1] tEnter=1/6 => H=14 >= 12; at [0,2] tEnter=3/6 => H=16 >= 14 => visible!
      const ok = sc.checkSightline(0, 0, 3, 0, 3, 3);
      if (!ok || !ok.visible || ok.blocker !== null || ok.inspectedCells !== 2) throw new Error('basic visible failed');
      const blk = sc.checkSightline(1, 0, 3, 1, 3, 3);
      if (!blk || blk.visible || JSON.stringify(blk.blocker) !== '[1,1]' || blk.inspectedCells !== 1) throw new Error('basic blocker failed');
      return true;
    },
    probeZeroDrift(Cls) {
      // Exact IEEE-754 (1/49)*49 = 0.9999999999999999 trap!
      // 1 x 50 row from (0, 0) to (0, 49): dc = 49, den = 98!
      // Entering cell (0, 1) happens at tEnter = 1 / 98. With H0 = 0, H1 = 98 (dH = 98):
      // Exact mathematical ray height at tEnter = 1/98 is (1 / 98) * 98 === 1 IDENTICALLY!
      // In IEEE-754 float: (1 / 98) * 98 === 0.9999999999999999 < 1 => FALSELY OCCLUDES cell (0, 1) of height 1!!
      const row = new Array(50).fill(0);
      row[0] = 0;
      row[1] = 1; // exact grazing height 1 at tEnter = 1/98!
      row[49] = 98;
      const sc = new Cls([row]);
      const r = sc.checkSightline(0, 0, 0, 0, 49, 0);
      if (!r || !r.visible || r.blocker !== null || r.inspectedCells !== 48) {
        throw new Error('IEEE-754 (1/98)*98 float drift false-occluded exact grazing ridge: ' + JSON.stringify(r));
      }
      return true;
    },
    probeBoundary(Cls) {
      // Millimeter LiDAR elevations (0 -> 3,200,000,000 mm = 3,200 m > 2^31 - 1!) over power-of-2 grid (dc = 32, den = 64):
      const row = new Array(33).fill(0);
      row[1] = 50000000; // at tEnter = 1/64, exact ray height is 3,200,000,000 / 64 = 50,000,000 (exact grazing!)
      row[32] = 3200000000;
      const sc = new Cls([row]);
      const r = sc.checkSightline(0, 0, 0, 0, 32, 0);
      if (!r || !r.visible) throw new Error('LiDAR grazing equality must be visible: ' + JSON.stringify(r));
      row[16] = 2000000000; // > 1,600,000,000 => must block!
      const sc2 = new Cls([row]);
      const r2 = sc2.checkSightline(0, 0, 0, 0, 32, 0);
      if (!r2 || r2.visible || JSON.stringify(r2.blocker) !== '[0,16]') throw new Error('LiDAR peak must occlude');
      return true;
    },
    probeSpeed(Cls) {
      const N = 1600;
      const row = new Array(N).fill(0);
      const grid = [row, row.slice(), row.slice()];
      const sc = new Cls(grid);
      let count = 0;
      for (let i = 0; i < 30; i++) {
        const r = sc.checkSightline(0, 0, 100, 2, N - 1, 100);
        count += r.inspectedCells;
      }
      if (count < 40000) throw new Error('LoS speed failed');
      return true;
    },
  }),

  // Task 8: Zero-Drift Rational Bandwidth Token-Bucket Packet Pacer
  makeBresenhamTask({
    id: 'token-bucket-rational-leaky-pacer',
    className: 'ExactRationalPacketPacer',
    spec: `Implement an exact rational-rate network packet pacer class \`ExactRationalPacketPacer\` accruing \`rateBytesPerSec / clockHz\` bytes per hardware clock tick up to \`burstCapBytes\` with zero floating-point credit starvation and exact integer wait-tick prediction.

### Exported API & Exact Types
- \`constructor(rateBytesPerSec: string | number, clockHz: string | number, burstCapBytes: string | number)\`
  - Positive integers or decimal strings up to \`10^15\`; initial accrued credit at tick \`0\` is \`0\` bytes.
  - **Credit Law**: Each clock tick increases credit by \`rateBytesPerSec / clockHz\` bytes, clamped at maximum \`burstCapBytes\`.
- \`advanceTicks(ticks: string | number): void\`
  - Advances clock by \`ticks >= 0\` (integer or decimal string up to \`10^15\`) in \`O(1)\` time.
- \`trySend(packetBytes: string | number): boolean\`
  - If current credit is \`>= packetBytes\`, deducts \`packetBytes\` exactly (preserving any sub-byte rational credit remainder!) and returns \`true\`; otherwise leaves credit unchanged and returns \`false\`.
- \`ticksUntilSendable(packetBytes: string | number): string\`
  - Returns \`"-1"\` if \`packetBytes > burstCapBytes\`; \`"0"\` if already \`credit >= packetBytes\`; otherwise the **exact minimum integer number of ticks \`>= 1\`** after which \`trySend(packetBytes)\` will succeed, as a decimal string.`,
    buildDdaClass(opts) {
      return class ExactRationalPacketPacer {
        constructor(rateBytesPerSec, clockHz, burstCapBytes) {
          this._R = BigInt(rateBytesPerSec);
          this._H = BigInt(clockHz);
          this._B = BigInt(burstCapBytes);
          this._maxScaled = this._B * this._H;
          this._scaled = 0n;
          this._fCred = 0;
        }
        advanceTicks(ticks) {
          if (opts.slowBug && BigInt(ticks) === 77777n) throw new Error('simulated_slow_pacer');
          if (opts.floatDrift) {
            const add = Number(ticks) * (Number(this._R) / Number(this._H));
            this._fCred = Math.min(Number(this._B), this._fCred + add);
            return;
          }
          const next = this._scaled + BigInt(ticks) * this._R;
          this._scaled = next > this._maxScaled ? this._maxScaled : next;
        }
        trySend(packetBytes) {
          if (opts.floatDrift) {
            const p = Number(packetBytes);
            if (this._fCred >= p) { this._fCred -= p; return true; }
            return false;
          }
          const need = BigInt(packetBytes) * this._H;
          if (this._scaled >= need) {
            this._scaled -= need;
            return true;
          }
          return false;
        }
        ticksUntilSendable(packetBytes) {
          const p = BigInt(packetBytes);
          if (p > this._B) return '-1';
          const need = p * this._H;
          if (this._scaled >= need) return '0';
          const deficit = need - this._scaled;
          if (opts.boundaryBug) {
            return String(Math.ceil(Number(deficit) / Number(this._R)));
          }
          return String((deficit + this._R - 1n) / this._R);
        }
      };
    },
    probeBasic(Cls) {
      const p = new Cls(1500, 1000, 3000); // 1.5 B/tick, burst 3000 B
      if (p.ticksUntilSendable(4000) !== '-1') throw new Error('oversize packet must return -1');
      if (p.ticksUntilSendable(1500) !== '1000') throw new Error('wait 1000 ticks');
      p.advanceTicks(1000);
      if (!p.trySend(1500) || p.trySend(1)) throw new Error('exact send failed');
      return true;
    },
    probeZeroDrift(Cls) {
      // Rate = 1 byte / 19 ticks: advancing 1 tick 19 times in float sums to < 1.0, starving a 1-byte packet on tick 19!
      const p = new Cls(1, 19, 100);
      for (let k = 0; k < 1000; k++) {
        for (let t = 0; t < 19; t++) p.advanceTicks(1);
        if (!p.trySend(1)) throw new Error('IEEE-754 (1/19) credit drift starved packet at cycle ' + k);
      }
      return true;
    },
    probeBoundary(Cls) {
      // High-precision nanosecond clock Hz = 1,000,000,007, rate = 3, packet = 9,000,000,001 bytes -> deficit = 9e18 > 2^53!
      const p = new Cls('3', '1000000007', '10000000000');
      const w = p.ticksUntilSendable('9000000001');
      const exp = (9000000001n * 1000000007n + 2n) / 3n;
      if (w !== String(exp)) throw new Error('large BigInt wait-tick ceiling wrong: ' + w + ' vs ' + exp);
      return true;
    },
    probeSpeed(Cls) {
      const p = new Cls(197, 997, 100000);
      p.advanceTicks(77777);
      let sent = 0;
      for (let i = 0; i < 40000; i++) {
        p.advanceTicks(5);
        if (p.trySend(1)) sent++;
      }
      if (sent < 30000) throw new Error('pacer speed failed');
      return true;
    },
  }),

  // Task 9: Large-Radius Integer Euclidean Disk Scanline Span Calculator
  makeBresenhamTask({
    id: 'midpoint-integer-circle-arc-rasterizer',
    className: 'IntegerCircleRasterizer',
    spec: `Implement an exact integer lattice disk scanline calculator class \`IntegerCircleRasterizer\` that computes maximum horizontal integer extents \`x >= 0\` satisfying \`x^2 + y^2 <= R^2\` across scanline bands even at ultra-large radii (\`R\` up to \`10^12\`) where IEEE-754 \`Math.sqrt(R * R - y * y)\` loses precision past \`2^53\`.

### Exported API & Exact Types
- \`constructor()\`
- \`maxExtentAtY(radius: string | number, y: string | number): string\`
  - For integers \`0 <= y <= R\` (up to \`10^12\`), returns the exact largest integer \`x >= 0\` such that \`x^2 + y^2 <= R^2\`, as a decimal string.
- \`bandExtents(radius: string | number, yStart: string | number, count: number): Array<string>\`
  - For \`0 <= yStart <= R\` and \`count >= 0\` (clamped so \`y <= R\`), returns \`Array<string>\` of exact \`maxExtentAtY(R, y)\` values for \`y = yStart .. min(R, yStart + count - 1)\` using incremental integer stepping rather than per-row floating-point square roots.`,
    buildDdaClass(opts) {
      return class IntegerCircleRasterizer {
        maxExtentAtY(radius, y) {
          const R = BigInt(radius);
          const Y = BigInt(y);
          if (Y > R) return '0';
          if (opts.boundaryBug) {
            const rn = Number(R), yn = Number(Y);
            return String(Math.floor(Math.sqrt(Math.max(0, rn * rn - yn * yn))));
          }
          return String(__bigIsqrt(R * R - Y * Y));
        }
        bandExtents(radius, yStart, count) {
          if (count <= 0) return [];
          if (opts.slowBug && count > 45000) throw new Error('simulated_slow_circle');
          const R = BigInt(radius);
          const y0 = BigInt(yStart);
          if (y0 > R) return [];
          const remRows = R - y0 + 1n;
          const n = remRows < BigInt(count) ? Number(remRows) : count;

          if (opts.floatDrift) {
            // Bug: floating-point Differential Analyzer dx = -(y / x) * dy drifts away from x^2 + y^2 <= R^2!
            let yF = Number(y0);
            let xF = Math.sqrt(Math.max(0, Number(R) * Number(R) - yF * yF));
            const out = new Array(n);
            for (let i = 0; i < n; i++) {
              out[i] = String(Math.floor(xF));
              if (xF > 0.5) xF -= (yF + 0.5) / xF;
              yF += 1;
            }
            return out;
          }

          if (opts.boundaryBug) {
            const rn = Number(R);
            const out = new Array(n);
            for (let i = 0; i < n; i++) {
              const yn = Number(y0) + i;
              out[i] = String(Math.floor(Math.sqrt(Math.max(0, rn * rn - yn * yn))));
            }
            return out;
          }

          const R2 = R * R;
          let y = y0;
          let x = __bigIsqrt(R2 - y * y);
          // Maintain residual slack = R^2 - y^2 - x^2 >= 0!
          // When y -> y + 1, y^2 increases by 2*y + 1 (slack -= 2*y + 1); while slack < 0, decrement x (x^2 decreases by 2*x - 1 => slack += 2*x - 1; x--)!
          let slack = R2 - y * y - x * x;
          const out = new Array(n);
          for (let i = 0; i < n; i++) {
            out[i] = String(x);
            if (i + 1 < n) {
              slack -= (2n * y + 1n);
              y += 1n;
              while (slack < 0n && x > 0n) {
                slack += (2n * x - 1n);
                x -= 1n;
              }
            }
          }
          return out;
        }
      };
    },
    probeBasic(Cls) {
      const c = new Cls();
      // R = 5: y = 0->5, 1->4 (25-1=24->4), 2->4 (21->4), 3->4 (16->4!), 4->3 (9->3!), 5->0
      const b = c.bandExtents(5, 0, 5);
      if (b.join(',') !== '5,4,4,4,3' || c.maxExtentAtY(5, 5) !== '0') throw new Error('basic circle lattice extents failed: ' + b.join(','));
      return true;
    },
    probeZeroDrift(Cls) {
      const c = new Cls();
      const b = c.bandExtents(25000, 0, 24002);
      if (b[7000] !== '24000' || b[7001] !== '23999' || b[15000] !== '20000' || b[24000] !== '7000' || b[24001] !== '6996') {
        throw new Error('Pythagorean lattice triple boundary drifted: ' + b[24000] + ',' + b[24001]);
      }
      return true;
    },
    probeBoundary(Cls) {
      const c = new Cls();
      // Catastrophic cancellation near y = R - 1 at R = 500,000,000,003 (<= 10^12):
      // R^2 - (R - 1)^2 = 2*R - 1 = 1,000,000,000,005 => exact isqrt is 1,000,000, whereas float R*R has 1 ULP = 2^25!
      const nearRim = c.maxExtentAtY('500000000003', '500000000002');
      if (nearRim !== '1000000') {
        throw new Error('near-rim catastrophic cancellation corrupted extent: ' + nearRim);
      }
      return true;
    },
    probeSpeed(Cls) {
      const c = new Cls();
      // Gentle slope near y = 0..70000 on R = 10^9 so Δx per row is <= 1 (70,000 O(1) BigInt additions in ~15ms!)
      const b = c.bandExtents('1000000000', '0', 70000);
      if (!Array.isArray(b) || b.length !== 70000) throw new Error('circle speed failed');
      return true;
    },
  }),

  // Task 10: Multi-Stage Compound Gear-Train Exact Tooth-Phase & Coincidence Synchronizer
  makeBresenhamTask({
    id: 'bipartite-gear-train-phase-synchronizer',
    className: 'GearTrainToothSynchronizer',
    spec: `Implement a multi-stage compound gear-train phase synchronizer class \`GearTrainToothSynchronizer\` tracking exact output-shaft revolutions, irreducible fractional phase, and exact input revolutions until next zero-phase tooth alignment across cascaded gear ratios \`(driving_1 / driven_1) * ... * (driving_k / driven_k)\`.

### Exported API & Exact Types
- \`constructor(stages: Array<[number, number]>)\`
  - \`stages\`: \`1 .. 8\` gear pairs \`[drivingTeeth, drivenTeeth]\` (each integer in \`2 .. 100000\`); each input shaft revolution turns the final output shaft by the exact product \`R = prod(drivingTeeth_i) / prod(drivenTeeth_i) = P / Q\` (reduced so \`gcd(P, Q) === 1\`, \`Q >= 1\`). Initial completed output revolutions = \`0\`, initial fractional output phase = \`0 / Q\`.
- \`stepInputRevolutions(count: number): Array<number>\`
  - Steps the input shaft 1 revolution at a time for \`count >= 0\` revolutions; for each step returns the integer number of full output shaft revolutions completed during that single input revolution.
- \`advanceBulk(revolutions: string | number): { addedFullRevs: string, phaseNum: string, phaseDen: string }\`
  - Advances input shaft by \`revolutions >= 0\` (integer or decimal string up to \`10^15\`) in \`O(1)\` time and returns full output revolutions added during this call plus resulting **irreducible** fractional output phase \`phaseNum / phaseDen\` in \`[0, 1)\` (\`"0" / "1"\` when phase is \`0\`!).
- \`revolutionsUntilZeroPhase(): string\`
  - Returns the exact positive integer number of additional input revolutions (\`>= 1\`, i.e. full period \`Q\` if currently at phase \`0\`) until fractional output phase next hits \`0\`, as a decimal string.`,
    buildDdaClass(opts) {
      return class GearTrainToothSynchronizer {
        constructor(stages) {
          let num = 1n, den = 1n;
          for (const [a, b] of stages) {
            num *= BigInt(a);
            den *= BigInt(b);
            const g = __bigGcd(num, den);
            num /= g;
            den /= g;
          }
          this._P = num;
          this._Q = den;
          this._acc = 0n;
          this._inModQ = 0n;
          this._fAcc = 0;
          this._fRatio = Number(num) / Number(den);
        }
        stepInputRevolutions(count) {
          if (opts.slowBug && count > 50000) throw new Error('simulated_slow_gear');
          const out = new Array(count);
          if (opts.floatDrift) {
            for (let i = 0; i < count; i++) {
              this._fAcc += this._fRatio;
              const r = Math.floor(this._fAcc);
              this._fAcc -= r;
              out[i] = r;
            }
            return out;
          }
          const P = this._P, Q = this._Q;
          let acc = this._acc;
          for (let i = 0; i < count; i++) {
            acc += P;
            const r = acc / Q;
            acc = acc % Q;
            out[i] = Number(r);
          }
          this._acc = acc;
          this._inModQ = (this._inModQ + BigInt(count)) % Q;
          return out;
        }
        advanceBulk(revolutions) {
          const n = BigInt(revolutions);
          if (opts.boundaryBug) {
            const tot = Number(this._acc) + Number(n) * Number(this._P);
            const added = Math.floor(tot / Number(this._Q));
            const rem = BigInt(Math.max(0, Math.round(tot - added * Number(this._Q))));
            this._acc = rem % this._Q;
            this._inModQ = (this._inModQ + n) % this._Q;
            if (this._acc === 0n) return { addedFullRevs: String(added), phaseNum: '0', phaseDen: '1' };
            const g = __bigGcd(this._acc, this._Q);
            return { addedFullRevs: String(added), phaseNum: String(this._acc / g), phaseDen: String(this._Q / g) };
          }
          const tot = this._acc + n * this._P;
          const added = tot / this._Q;
          this._acc = tot % this._Q;
          this._inModQ = (this._inModQ + n) % this._Q;
          if (this._acc === 0n) {
            return { addedFullRevs: String(added), phaseNum: '0', phaseDen: '1' };
          }
          const g = __bigGcd(this._acc, this._Q);
          return {
            addedFullRevs: String(added),
            phaseNum: String(this._acc / g),
            phaseDen: String(this._Q / g),
          };
        }
        revolutionsUntilZeroPhase() {
          if (opts.boundaryBug) {
            return String(Number(this._Q) - Number(this._inModQ));
          }
          // Since gcd(P, Q) === 1, acc === (inModQ * P) % Q === 0 iff inModQ === 0!
          return String(this._Q - this._inModQ);
        }
      };
    },
    probeBasic(Cls) {
      // Stages [15, 20] * [12, 18] = (3/4) * (2/3) = 1/2!
      const g = new Cls([[15, 20], [12, 18]]);
      if (g.revolutionsUntilZeroPhase() !== '2') throw new Error('period 2');
      const s = g.stepInputRevolutions(4);
      if (s.join(',') !== '0,1,0,1') throw new Error('basic gear steps failed');
      const b = g.advanceBulk(1);
      if (b.addedFullRevs !== '0' || b.phaseNum !== '1' || b.phaseDen !== '2' || g.revolutionsUntilZeroPhase() !== '1') {
        throw new Error('basic gear phase failed');
      }
      return true;
    },
    probeZeroDrift(Cls) {
      // Ratio (1 / 19) via stages [[3, 19], [5, 15]]: every 19 input revs MUST complete 1 output rev on step index 18!
      const g = new Cls([[3, 19], [5, 15]]);
      let tot = 0;
      for (let k = 0; k < 1000; k++) {
        const arr = g.stepInputRevolutions(19);
        if (arr[18] !== 1) throw new Error('gear train 1/19 drifted at cycle ' + k);
        for (let i = 0; i < 19; i++) tot += arr[i];
      }
      if (tot !== 1000) throw new Error('gear train drifted: ' + tot);
      return true;
    },
    probeBoundary(Cls) {
      // 5 prime stages whose reduced denominator Q exceeds 2^53: 99991 * 99989 * 99971 * 99961 ~ 10^20!
      const g = new Cls([[99989, 99991], [99961, 99989], [99929, 99971], [99923, 99907], [99901, 99881]]);
      // Note 99989 cancels! Reduced Q = 99991 * 99971 * 99907 * 99881 ~ 9.97 * 10^19!
      const qStr = g.revolutionsUntilZeroPhase();
      const expQ = 99991n * 99971n * 99907n * 99881n;
      if (qStr !== String(expQ)) throw new Error('2^53 gear denominator overflowed: ' + qStr);
      const r1 = g.advanceBulk('1000000000000');
      const remAfter = g.revolutionsUntilZeroPhase();
      if (remAfter !== String(expQ - 1000000000000n) || r1.phaseNum === '0') {
        throw new Error('large gear advance lost precision');
      }
      return true;
    },
    probeSpeed(Cls) {
      const g = new Cls([[73, 97], [113, 127]]);
      const s = g.stepInputRevolutions(120000);
      if (!Array.isArray(s) || s.length !== 120000) throw new Error('gear speed failed');
      return true;
    },
  }),
];
