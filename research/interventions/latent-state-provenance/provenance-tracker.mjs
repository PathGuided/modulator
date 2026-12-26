// Zero-LLM deterministic ES6 Proxy Latent-State Provenance Tracker (provenance-tracker.mjs).
// Implements dynamic backward data-dependence slicing (Korel & Laski, IPL 1988) coupled
// with earliest public invariant innovation residuals (Kalman 1960; Luenberger 1964)
// under delayed observability (observability index nu >= 8), with zero oracle peeking.

import vm from 'node:vm';
import { isDeepStrictEqual } from 'node:util';

const RAW_TARGET = Symbol('rawTarget');

export function deepPlainClone(value) {
  if (value === null || typeof value !== 'object') return value;
  const raw = value[RAW_TARGET] ?? value;
  if (Array.isArray(raw)) return raw.map(v => deepPlainClone(v));
  if (raw instanceof Map) {
    const out = {};
    for (const [k, v] of raw.entries()) out[String(k)] = deepPlainClone(v);
    return out;
  }
  if (raw instanceof Set) {
    return [...raw.values()].map(v => deepPlainClone(v));
  }
  const copy = {};
  for (const [k, v] of Object.entries(raw)) copy[k] = deepPlainClone(v);
  return copy;
}

function isPlainRecord(obj) {
  if (!obj || typeof obj !== 'object') return false;
  if (Array.isArray(obj) || obj instanceof Map || obj instanceof Set) return false;
  const proto = Object.getPrototypeOf(obj);
  return proto === null || proto.constructor?.name === 'Object';
}

export function createProvenanceTracker() {
  let trackingEnabled = false;
  let currentStep = 0;
  let currentOp = null;
  let mapSeq = 0;
  let setSeq = 0;

  // entityId -> Array<{ step, op, kind: 'init'|'mutate'|'delete', changes, unchanged }>
  const entityWrites = new Map();
  // step -> Map<entityId, { readsBeforeWrite: Set<string>, wasDeleted: boolean, wasLookedUp: boolean }>
  const stepAccess = new Map();
  // step -> Set<string> written props in current step per entityId
  let writtenThisStep = new Map();

  const proxyCache = new WeakMap();

  function getAccessEntry(entityId) {
    let byEntity = stepAccess.get(currentStep);
    if (!byEntity) {
      byEntity = new Map();
      stepAccess.set(currentStep, byEntity);
    }
    let rec = byEntity.get(entityId);
    if (!rec) {
      rec = { readsBeforeWrite: new Set(), wasDeleted: false, wasLookedUp: false };
      byEntity.set(entityId, rec);
    }
    return rec;
  }

  function markLookup(entityId) {
    if (!trackingEnabled || currentStep <= 0) return;
    getAccessEntry(entityId).wasLookedUp = true;
  }

  function markRead(entityId, prop) {
    if (!trackingEnabled || currentStep <= 0 || typeof prop === 'symbol') return;
    const p = String(prop);
    const written = writtenThisStep.get(entityId);
    if (!written || !written.has(p)) {
      getAccessEntry(entityId).readsBeforeWrite.add(p);
    }
  }

  function markWrittenProp(entityId, prop) {
    let set = writtenThisStep.get(entityId);
    if (!set) {
      set = new Set();
      writtenThisStep.set(entityId, set);
    }
    set.add(prop);
  }

  function ensureWriteList(entityId) {
    let list = entityWrites.get(entityId);
    if (!list) {
      list = [];
      entityWrites.set(entityId, list);
    }
    return list;
  }

  function recordInit(entityId, rawVal) {
    if (!trackingEnabled || currentStep <= 0) return;
    markLookup(entityId);
    const snap = deepPlainClone(rawVal);
    ensureWriteList(entityId).push({
      step: currentStep,
      op: currentOp,
      kind: 'init',
      changes: (snap && typeof snap === 'object' && !Array.isArray(snap)) ? snap : { value: snap },
      unchanged: {},
    });
  }

  function recordMutate(entityId, rootObj, propKey, prevVal, nextVal) {
    if (!trackingEnabled || currentStep <= 0) return;
    markLookup(entityId);
    markWrittenProp(entityId, propKey);
    const list = ensureWriteList(entityId);
    const last = list[list.length - 1];
    const deltaStr = `${JSON.stringify(deepPlainClone(prevVal))}->${JSON.stringify(deepPlainClone(nextVal))}`;

    if (last && last.step === currentStep && last.kind === 'mutate') {
      // Collapse multi-hop writes within the same step into initial->final
      const prevEntry = last.changes[propKey];
      if (prevEntry && typeof prevEntry === 'string' && prevEntry.includes('->')) {
        const origLeft = prevEntry.split('->')[0];
        last.changes[propKey] = `${origLeft}->${JSON.stringify(deepPlainClone(nextVal))}`;
      } else {
        last.changes[propKey] = deltaStr;
      }
      delete last.unchanged[propKey];
      return;
    }

    const unchanged = {};
    if (rootObj && isPlainRecord(rootObj)) {
      for (const [k, v] of Object.entries(rootObj)) {
        if (k !== propKey) unchanged[k] = deepPlainClone(v);
      }
    }

    list.push({
      step: currentStep,
      op: currentOp,
      kind: 'mutate',
      changes: { [propKey]: deltaStr },
      unchanged,
    });
  }

  function recordDelete(entityId) {
    if (!trackingEnabled || currentStep <= 0) return;
    const acc = getAccessEntry(entityId);
    acc.wasLookedUp = true;
    acc.wasDeleted = true;
    ensureWriteList(entityId).push({
      step: currentStep,
      op: currentOp,
      kind: 'delete',
      changes: {},
      unchanged: {},
    });
  }

  function wrapValue(val, entityId, rootRaw = null) {
    if (val === null || typeof val !== 'object') return val;
    const raw = val[RAW_TARGET] ?? val;
    if (!Array.isArray(raw) && !isPlainRecord(raw)) return raw;

    let byEnt = proxyCache.get(raw);
    if (!byEnt) {
      byEnt = new Map();
      proxyCache.set(raw, byEnt);
    }
    if (byEnt.has(entityId)) return byEnt.get(entityId);

    const effectiveRoot = rootRaw ?? raw;
    const proxy = new Proxy(raw, {
      get(target, prop, receiver) {
        if (prop === RAW_TARGET) return target;
        markRead(entityId, prop);
        const res = Reflect.get(target, prop, receiver);
        if (typeof res === 'function') {
          if (Array.isArray(target) && ['push', 'pop', 'shift', 'unshift', 'splice'].includes(String(prop))) {
            return (...args) => {
              const before = deepPlainClone(target);
              const rawArgs = args.map(a => (a && typeof a === 'object' ? (a[RAW_TARGET] ?? a) : a));
              const out = target[prop].apply(target, rawArgs);
              recordMutate(entityId, effectiveRoot, `arr.${String(prop)}`, before, deepPlainClone(target));
              return out;
            };
          }
          return res.bind(target);
        }
        return wrapValue(res, entityId, effectiveRoot);
      },
      set(target, prop, newVal) {
        const rawNew = (newVal && typeof newVal === 'object') ? (newVal[RAW_TARGET] ?? newVal) : newVal;
        const prev = target[prop];
        target[prop] = rawNew;
        if (!Object.is(prev, rawNew)) {
          recordMutate(entityId, effectiveRoot, String(prop), prev, rawNew);
        }
        return true;
      },
      deleteProperty(target, prop) {
        const had = Object.hasOwn(target, prop);
        const prev = target[prop];
        const ok = Reflect.deleteProperty(target, prop);
        if (had && ok) recordMutate(entityId, effectiveRoot, String(prop), prev, undefined);
        return ok;
      },
    });

    byEnt.set(entityId, proxy);
    return proxy;
  }

  class TrackedMap extends Map {
    #label;
    constructor(iterable) {
      super();
      mapSeq += 1;
      this.#label = `Map#${mapSeq}`;
      if (iterable) {
        for (const [k, v] of iterable) {
          super.set(k, (v && typeof v === 'object') ? (v[RAW_TARGET] ?? v) : v);
        }
      }
    }
    #eid(key) {
      return `${this.#label}[${JSON.stringify(key)}]`;
    }
    get(key) {
      const eid = this.#eid(key);
      if (super.has(key)) markLookup(eid);
      return wrapValue(super.get(key), eid);
    }
    set(key, val) {
      const eid = this.#eid(key);
      const rawVal = (val && typeof val === 'object') ? (val[RAW_TARGET] ?? val) : val;
      super.set(key, rawVal);
      recordInit(eid, rawVal);
      return this;
    }
    delete(key) {
      const eid = this.#eid(key);
      const existed = super.delete(key);
      if (existed) recordDelete(eid);
      return existed;
    }
    clear() {
      for (const k of super.keys()) recordDelete(this.#eid(k));
      super.clear();
    }
    *entries() {
      for (const [k, v] of super.entries()) yield [k, wrapValue(v, this.#eid(k))];
    }
    *values() {
      for (const [k, v] of super.entries()) yield wrapValue(v, this.#eid(k));
    }
    [Symbol.iterator]() {
      return this.entries();
    }
  }

  class TrackedSet extends Set {
    #label;
    constructor(iterable) {
      super();
      setSeq += 1;
      this.#label = `Set#${setSeq}`;
      if (iterable) {
        for (const v of iterable) super.add(v);
      }
    }
    #eid(v) {
      return `${this.#label}[${JSON.stringify(v)}]`;
    }
    has(v) {
      const ok = super.has(v);
      if (ok) markLookup(this.#eid(v));
      return ok;
    }
    add(v) {
      const had = super.has(v);
      super.add(v);
      if (!had) recordInit(this.#eid(v), true);
      return this;
    }
    delete(v) {
      const ok = super.delete(v);
      if (ok) recordDelete(this.#eid(v));
      return ok;
    }
  }

  function beginStep(step, opRecord) {
    currentStep = step;
    currentOp = opRecord;
    writtenThisStep = new Map();
    trackingEnabled = true;
  }

  function endStep() {
    trackingEnabled = false;
  }

  // Select primary focal entities read during divergenceStep (ranked by distinct read-before-write properties
  // and deletion/lookup weight so sink counter maps do not crowd out the corrupted domain record!).
  function compactProvenanceForStep(divergenceStep, maxEntities = 2, maxEvents = 6) {
    const byEntity = stepAccess.get(divergenceStep);
    if (!byEntity) return { focalEntities: [], priorWrites: [] };

    const ranked = [...byEntity.entries()]
      .filter(([eid, info]) => (entityWrites.get(eid) ?? []).some(w => w.step < divergenceStep) && (info.wasLookedUp || info.readsBeforeWrite.size >= 2))
      .map(([eid, info]) => ({
        eid,
        readCount: info.readsBeforeWrite.size,
        score: info.readsBeforeWrite.size * 10 + (info.wasDeleted ? 15 : 0) + (info.wasLookedUp ? 2 : 0),
      }))
      .sort((a, b) => b.score - a.score || a.eid.localeCompare(b.eid));

    // If top entity has strong multi-field read dominance (>=3 fields read or deleted record), focus tightly on top 1-2 records
    const topScore = ranked[0]?.score ?? 0;
    const effectiveMaxEntities = (ranked[0]?.readCount ?? 0) >= 2 ? 1 : maxEntities;
    const chosen = ranked
      .filter((r, idx) => idx < effectiveMaxEntities && (idx === 0 || r.score >= topScore * 0.65))
      .map(r => r.eid);

    const events = [];
    for (const eid of chosen) {
      for (const w of entityWrites.get(eid) ?? []) {
        if (w.step < divergenceStep && w.kind !== 'delete') {
          events.push({
            step: w.step,
            operation: w.op,
            entity: eid,
            kind: w.kind,
            changes: w.changes,
            unchanged: w.unchanged,
          });
        }
      }
    }
    events.sort((a, b) => a.step - b.step || a.entity.localeCompare(b.entity));
    const trimmed = events.length > maxEvents ? events.slice(-maxEvents) : events;
    return {
      focalEntities: chosen,
      priorWrites: trimmed,
    };
  }

  return {
    TrackedMap,
    TrackedSet,
    beginStep,
    endStep,
    compactProvenanceForStep,
  };
}

export function instantiateModule(code, fnName, initArgs = [], tracker = null) {
  const clean = String(code).replace(/^export\s+(?=(?:async\s+)?function\b|const\b|let\b|var\b|class\b)/gm, '');
  const ctx = vm.createContext({
    Math,
    Map: tracker ? tracker.TrackedMap : Map,
    Set: tracker ? tracker.TrackedSet : Set,
    Object,
    Array,
    Number,
    String,
    Boolean,
    Error,
    TypeError,
    RangeError,
  });
  vm.runInContext(`${clean}\nthis.__factory = typeof ${fnName} === 'function' ? ${fnName} : null;`, ctx, { timeout: 2000 });
  if (typeof ctx.__factory !== 'function') {
    throw new Error(`Missing factory function ${fnName}`);
  }
  return ctx.__factory(...initArgs);
}

export function observeProvenance({ code, fnName, initArgs = [], operations, invariants }) {
  const tracker = createProvenanceTracker();
  const sys = instantiateModule(code, fnName, initArgs, tracker);
  let prevState = deepPlainClone(sys.snapshot());
  const trace = [];
  let firstResidual = null;

  for (let i = 0; i < operations.length; i++) {
    const step = i + 1;
    const opRecord = operations[i];
    let returnValue;
    let thrownError = null;

    tracker.beginStep(step, opRecord);
    try {
      returnValue = sys[opRecord.op](...(opRecord.args ?? []));
    } catch (err) {
      thrownError = String(err?.message ?? err);
    } finally {
      tracker.endStep();
    }

    const stateAfter = deepPlainClone(sys.snapshot());
    const violations = [];
    if (thrownError !== null) {
      violations.push({
        invariantId: 'RUNTIME_EXECUTION',
        invariantName: 'Step executed without exception',
        expected: 'no throw',
        actual: thrownError,
        residual: 'exception',
        detail: `Step ${step} (${opRecord.op}) threw ${thrownError}`,
      });
    } else {
      for (const inv of invariants) {
        const res = inv.check(stateAfter, prevState, opRecord, step, returnValue);
        if (res && res.ok === false) {
          violations.push({
            invariantId: inv.id,
            invariantName: inv.name,
            expected: res.expected,
            actual: res.actual,
            residual: res.residual ?? null,
            detail: res.detail,
          });
        }
      }
    }

    trace.push({ step, operation: opRecord, stateBefore: prevState, stateAfter, violations });

    if (!firstResidual && violations.length > 0) {
      const v = violations[0];
      firstResidual = {
        step,
        totalSteps: operations.length,
        operation: opRecord,
        violatedInvariant: `${v.invariantId} (${v.invariantName})`,
        residual: {
          expected: v.expected,
          actual: v.actual,
          delta: v.residual,
          detail: v.detail,
        },
        stateBefore: prevState,
        stateAfter,
        provenance: tracker.compactProvenanceForStep(step),
      };
    }
    prevState = stateAfter;
  }

  return {
    finalState: prevState,
    totalSteps: operations.length,
    trace,
    firstResidual,
  };
}

function fmtCall(opRecord) {
  return `${opRecord.op}(${(opRecord.args ?? []).map(a => JSON.stringify(a)).join(', ')})`;
}

function fmtCompactMap(obj) {
  return '{' + Object.entries(obj).map(([k, v]) => `${k}:${typeof v === 'string' && v.includes('->') ? v : JSON.stringify(v)}`).join(', ') + '}';
}

export function formatTerminalError({ scenarioName, totalSteps, expectedFinalState, finalState }) {
  const keys = [...new Set([...Object.keys(expectedFinalState ?? {}), ...Object.keys(finalState ?? {})])];
  const diffs = keys.filter(k => !isDeepStrictEqual(expectedFinalState?.[k], finalState?.[k]));
  return [
    `FAIL ${scenarioName} (${totalSteps}-step integration workload)`,
    `AssertionError [ERR_ASSERTION]: Step ${totalSteps} final snapshot mismatch (${diffs.length} field${diffs.length === 1 ? '' : 's'}):`,
    ...diffs.map(k => `  - ${k}: expected ${JSON.stringify(expectedFinalState?.[k])}, received ${JSON.stringify(finalState?.[k])}`),
  ].join('\n');
}

export function formatStepTstarResidual(payload) {
  const base = formatTerminalError(payload);
  const fr = payload.firstResidual;
  if (!fr) return base;
  const delta = {};
  for (const k of Object.keys(fr.stateAfter ?? {})) {
    if (!isDeepStrictEqual(fr.stateBefore?.[k], fr.stateAfter?.[k])) {
      delta[k] = `${JSON.stringify(fr.stateBefore?.[k])}->${JSON.stringify(fr.stateAfter?.[k])}`;
    }
  }
  return [
    base,
    '',
    `--- Public Invariant Monitor: Earliest Snapshot Divergence at Step t* = ${fr.step}/${fr.totalSteps} ---`,
    `  triggerOp: ${fmtCall(fr.operation)}`,
    `  violated:  ${fr.violatedInvariant} -> ${fr.residual.detail}`,
    `  stepDelta: ${fmtCompactMap(delta)}`,
  ].join('\n');
}

export function formatCompactCausalProvenance(payload) {
  const stepOut = formatStepTstarResidual(payload);
  const fr = payload.firstResidual;
  if (!fr) return stepOut;
  const writes = fr.provenance?.priorWrites ?? [];
  const lines = writes.map(w => {
    const body = fmtCompactMap(w.changes);
    const numUnch = Object.fromEntries(Object.entries(w.unchanged ?? {}).filter(([, v]) => typeof v === 'number' || v === null));
    const unchKeys = Object.keys(numUnch);
    const unchSuffix = (w.kind === 'mutate' && unchKeys.length > 0 && unchKeys.length <= 5)
      ? ` (unchanged ${fmtCompactMap(numUnch)})`
      : '';
    return `  [step ${String(w.step).padStart(2, '0')}] ${fmtCall(w.operation)} -> ${w.entity} ${w.kind} ${body}${unchSuffix}`;
  });
  return [
    stepOut,
    '',
    `--- Compact Proxy Provenance: Prior Writers of Record(s) Read at Step t* = ${fr.step} ---`,
    ...lines,
  ].join('\n');
}
