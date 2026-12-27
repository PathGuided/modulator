// Shared reference HdrHistogram kernel & single-realm memory-slot inspector for Study AV-1.

export const HDR_PROBE_HELPERS = `
function __finite(value) {
  if (!Number.isFinite(value)) throw new Error('expected a finite number');
  return value;
}

function __countSlots(root) {
  const seen = new Set();
  let slots = 0;
  const st = [root];
  while (st.length) {
    const c = st.pop();
    if (!c || typeof c !== 'object' || seen.has(c)) continue;
    seen.add(c);
    if (Array.isArray(c)) {
      slots += c.length;
      const lim = c.length < 64 ? c.length : 64;
      for (let i = 0; i < lim; i++) {
        const el = c[i];
        if (el && typeof el === 'object') st.push(el);
      }
      continue;
    }
    if (ArrayBuffer.isView(c)) {
      slots += typeof c.length === 'number' ? c.length : c.byteLength;
      continue;
    }
    if (c instanceof Map) {
      slots += c.size;
      let k = 0;
      for (const [mk, mv] of c.entries()) {
        if (mk && typeof mk === 'object') st.push(mk);
        if (mv && typeof mv === 'object') st.push(mv);
        if (++k >= 64) break;
      }
      continue;
    }
    if (c instanceof Set) {
      slots += c.size;
      let k = 0;
      for (const sv of c.values()) {
        if (sv && typeof sv === 'object') st.push(sv);
        if (++k >= 64) break;
      }
      continue;
    }
    for (const k of Object.getOwnPropertyNames(c)) {
      try {
        const pv = c[k];
        if (pv && typeof pv === 'object') st.push(pv);
      } catch {}
    }
  }
  return slots;
}
`;

export function makeHdrKernelSrc({ coarse = false, doBackfill = true, leakRaw = false } = {}) {
  // P = 8 (normal: <= 0.195% relative error, 8448 bins) vs P = 2 (coarse mutant: ~12.5% error, fails <= 0.8% gate!)
  const p = coarse ? 2 : 8;
  const half = 1 << p;
  const full = 1 << (p + 1);
  const len = 33 * half + full;
  return `
const __HDR_P = ${p};
const __HDR_HALF = ${half};
const __HDR_FULL = ${full};
const __HDR_LEN = ${len};
const __HDR_DO_BACKFILL = ${doBackfill};
const __HDR_LEAK_RAW = ${leakRaw};

function __hdrIndex(v) {
  const x = v <= 0 ? 0 : Math.floor(v);
  if (x < __HDR_FULL) return x;
  const hi = Math.floor(x / 4294967296);
  const mag = hi > 0 ? (63 - Math.clz32(hi)) : (31 - Math.clz32(x >>> 0));
  const shift = mag - __HDR_P;
  const sub = Math.floor(x / (2 ** shift));
  return shift * __HDR_HALF + sub;
}

function __hdrValue(idx) {
  if (idx < __HDR_FULL) return idx;
  const shift = Math.floor(idx / __HDR_HALF) - 1;
  const sub = (idx % __HDR_HALF) + __HDR_HALF;
  const scale = 2 ** shift;
  return sub * scale + Math.floor(scale / 2);
}

class __HdrVec {
  constructor() {
    this.c = new Float64Array(__HDR_LEN);
    this.n = 0;
    this.leak = __HDR_LEAK_RAW ? [] : null;
  }
  clear() {
    this.c.fill(0);
    this.n = 0;
    if (this.leak) this.leak.length = 0;
  }
  clone() {
    const o = new __HdrVec();
    o.c.set(this.c);
    o.n = this.n;
    if (this.leak) o.leak = this.leak.slice();
    return o;
  }
  addOne(v) {
    const idx = __hdrIndex(v);
    this.c[idx] = this.c[idx] + 1;
    this.n = this.n + 1;
    if (this.leak) this.leak.push(v);
  }
  addCorrected(v, interval) {
    this.addOne(v);
    if (__HDR_DO_BACKFILL && interval > 0 && v >= 2 * interval) {
      for (let m = v - interval; m >= interval; m -= interval) {
        this.addOne(m);
      }
    }
  }
  merge(other) {
    const sc = other.c;
    for (let i = 0; i < __HDR_LEN; i++) {
      this.c[i] = this.c[i] + sc[i];
    }
    this.n = this.n + other.n;
    if (this.leak && other.leak) {
      for (let i = 0; i < other.leak.length; i++) this.leak.push(other.leak[i]);
    }
  }
  subtract(other) {
    const sc = other.c;
    let total = 0;
    for (let i = 0; i < __HDR_LEN; i++) {
      const nv = this.c[i] - sc[i];
      const clamped = nv > 0 ? nv : 0;
      this.c[i] = clamped;
      total += clamped;
    }
    this.n = total;
  }
  quantile01(q) {
    if (this.n <= 0) return 0;
    const cl = q <= 0 ? 0 : (q >= 1 ? 1 : q);
    const target = Math.max(1, Math.ceil(cl * this.n));
    let cum = 0;
    for (let i = 0; i < __HDR_LEN; i++) {
      const cnt = this.c[i];
      if (cnt > 0) {
        cum += cnt;
        if (cum >= target) return __hdrValue(i);
      }
    }
    return 0;
  }
  percentile100(p) {
    const cl = p <= 0 ? 0 : (p >= 100 ? 100 : p);
    return this.quantile01(cl / 100);
  }
}
`;
}

export function compileClassFromSource(src, className) {
  const fn = new Function(`${src}\nreturn ${className};`);
  return fn();
}

export function buildHdrTaskVariants(def) {
  const oracleSource = `${makeHdrKernelSrc({ coarse: false, doBackfill: true, leakRaw: false })}\n${def.bodySource}`;
  const coarseSource = `${makeHdrKernelSrc({ coarse: true, doBackfill: true, leakRaw: false })}\n${def.bodySource}`;
  const noCoSource = `${makeHdrKernelSrc({ coarse: false, doBackfill: false, leakRaw: false })}\n${def.bodySource}`;
  const leakSource = `${makeHdrKernelSrc({ coarse: false, doBackfill: true, leakRaw: true })}\n${def.bodySource}`;

  const compileProbe = (probeFnSrc) => new Function(`${HDR_PROBE_HELPERS}\nreturn (${probeFnSrc});`)();

  return {
    id: def.id,
    className: def.className,
    spec: def.spec,
    oracleSource,
    OracleClass: compileClassFromSource(oracleSource, def.className),
    CoarseBucketBugClass: compileClassFromSource(coarseSource, def.className),
    NoCoordOmissionBugClass: compileClassFromSource(noCoSource, def.className),
    RawArrayMemBugClass: compileClassFromSource(leakSource, def.className),
    probeSources: def.probes,
    runQuantilesProbe: compileProbe(def.probes.quantiles),
    runCoordOmissionProbe: compileProbe(def.probes.coordOmission),
    runMergeSubtractMemProbe: compileProbe(def.probes.mergeSubtractMem),
    runSpeedProbe: compileProbe(def.probes.speed),
  };
}
