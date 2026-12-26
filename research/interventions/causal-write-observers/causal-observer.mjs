// Zero-LLM deterministic Causal-Write State Observer (causal-observer.mjs).
// Combines Control-Theoretic Innovation Residuals (Kalman 1960; Luenberger 1964)
// under delayed observability (observability index nu >= 2) with Dynamic Backward
// Program Slicing over state write histories (Korel & Laski 1988).
// Pure ESM, zero external dependencies, zero oracle answer peeking.

import vm from 'node:vm';
import { isDeepStrictEqual } from 'node:util';

const RAW_TARGET = Symbol('rawTarget');

export function deepPlainClone(value) {
  if (value === null || typeof value !== 'object') return value;
  const raw = value[RAW_TARGET] ?? value;
  if (Array.isArray(raw)) {
    return raw.map(item => deepPlainClone(item));
  }
  if (raw instanceof Map) {
    const out = {};
    for (const [k, v] of raw.entries()) out[String(k)] = deepPlainClone(v);
    return out;
  }
  if (raw instanceof Set) {
    return [...raw.values()].map(v => deepPlainClone(v));
  }
  const copy = {};
  for (const [k, v] of Object.entries(raw)) {
    copy[k] = deepPlainClone(v);
  }
  return copy;
}

export function createCausalTracker() {
  let trackingEnabled = false;
  let currentStep = 0;
  let currentOp = null;
  let mapSeq = 0;
  let setSeq = 0;

  // entityId (e.g. 'Map#1["D1"]') -> Array<{ step, op, kind, changedFields, untouchedFields }>
  const entityHistory = new Map();
  // step -> Set<entityId> of focal entities (looked up by key, mutated, deleted, or >=2 props read)
  const focalEntitiesByStep = new Map();
  // step -> Map<entityId, Set<propName>>
  const propReadsByStep = new Map();
  // entityId -> current raw object reference
  const latestEntityObject = new Map();

  const proxyCache = new WeakMap();

  function recordFocal(entityId) {
    if (!trackingEnabled || currentStep <= 0) return;
    let set = focalEntitiesByStep.get(currentStep);
    if (!set) {
      set = new Set();
      focalEntitiesByStep.set(currentStep, set);
    }
    set.add(entityId);
  }

  function recordPropRead(entityId, prop) {
    if (!trackingEnabled || currentStep <= 0 || typeof prop === 'symbol') return;
    let byEnt = propReadsByStep.get(currentStep);
    if (!byEnt) {
      byEnt = new Map();
      propReadsByStep.set(currentStep, byEnt);
    }
    let props = byEnt.get(entityId);
    if (!props) {
      props = new Set();
      byEnt.set(entityId, props);
    }
    props.add(String(prop));
    if (props.size >= 2) {
      recordFocal(entityId);
    }
  }

  function ensureHistoryList(entityId) {
    let list = entityHistory.get(entityId);
    if (!list) {
      list = [];
      entityHistory.set(entityId, list);
    }
    return list;
  }

  function recordEntityInitOrReplace(entityId, rawVal, kind = 'set') {
    if (!trackingEnabled || currentStep <= 0) return;
    recordFocal(entityId);
    const list = ensureHistoryList(entityId);
    const snap = deepPlainClone(rawVal);
    if (snap && typeof snap === 'object' && !Array.isArray(snap)) {
      latestEntityObject.set(entityId, rawVal);
      list.push({
        step: currentStep,
        op: currentOp,
        kind,
        fieldsWritten: snap,
        untouchedFields: {},
      });
    } else {
      list.push({
        step: currentStep,
        op: currentOp,
        kind,
        fieldsWritten: { value: snap },
        untouchedFields: {},
      });
    }
  }

  function recordPropertyMutation(entityId, rootRawObj, propKey, prevVal, nextVal) {
    if (!trackingEnabled || currentStep <= 0) return;
    recordFocal(entityId);
    const list = ensureHistoryList(entityId);
    const last = list[list.length - 1];
    const changeDesc = `${JSON.stringify(deepPlainClone(prevVal))} -> ${JSON.stringify(deepPlainClone(nextVal))}`;

    if (last && last.step === currentStep && last.kind === 'mutate') {
      last.fieldsWritten[propKey] = changeDesc;
      delete last.untouchedFields[propKey];
      return;
    }

    const untouched = {};
    if (rootRawObj && typeof rootRawObj === 'object' && !Array.isArray(rootRawObj)) {
      for (const [k, v] of Object.entries(rootRawObj)) {
        if (k !== propKey) untouched[k] = deepPlainClone(v);
      }
    }

    list.push({
      step: currentStep,
      op: currentOp,
      kind: 'mutate',
      fieldsWritten: { [propKey]: changeDesc },
      untouchedFields: untouched,
    });
  }

  function recordEntityDelete(entityId, priorVal) {
    if (!trackingEnabled || currentStep <= 0) return;
    recordFocal(entityId);
    const list = ensureHistoryList(entityId);
    list.push({
      step: currentStep,
      op: currentOp,
      kind: 'delete',
      fieldsWritten: { __deleted__: deepPlainClone(priorVal) },
      untouchedFields: {},
    });
  }

  function isPlainRecord(obj) {
    if (!obj || typeof obj !== 'object') return false;
    if (Array.isArray(obj)) return false;
    if (obj instanceof Map || obj instanceof Set) return false;
    const proto = Object.getPrototypeOf(obj);
    return proto === null || proto.constructor?.name === 'Object';
  }

  function wrapEntityValue(val, entityId, rootRawObj = null) {
    if (val === null || typeof val !== 'object') return val;
    const raw = val[RAW_TARGET] ?? val;
    if (!Array.isArray(raw) && !isPlainRecord(raw)) return raw;

    let byEntity = proxyCache.get(raw);
    if (!byEntity) {
      byEntity = new Map();
      proxyCache.set(raw, byEntity);
    }
    if (byEntity.has(entityId)) return byEntity.get(entityId);

    const effectiveRoot = rootRawObj ?? raw;
    const proxy = new Proxy(raw, {
      get(target, prop, receiver) {
        if (prop === RAW_TARGET) return target;
        recordPropRead(entityId, prop);
        const res = Reflect.get(target, prop, receiver);
        if (typeof res === 'function') {
          if (Array.isArray(target) && ['push', 'pop', 'shift', 'unshift', 'splice', 'sort', 'reverse'].includes(String(prop))) {
            return (...args) => {
              const beforeSnap = deepPlainClone(target);
              const unwrappedArgs = args.map(a => (a && typeof a === 'object' ? (a[RAW_TARGET] ?? a) : a));
              const out = target[prop].apply(target, unwrappedArgs);
              recordPropertyMutation(entityId, effectiveRoot, `array(${prop})`, beforeSnap, deepPlainClone(target));
              return out;
            };
          }
          return res.bind(target);
        }
        return wrapEntityValue(res, entityId, effectiveRoot);
      },
      set(target, prop, newVal) {
        const unwrapped = (newVal && typeof newVal === 'object') ? (newVal[RAW_TARGET] ?? newVal) : newVal;
        const prevVal = target[prop];
        target[prop] = unwrapped;
        if (!Object.is(prevVal, unwrapped)) {
          recordPropertyMutation(entityId, effectiveRoot, String(prop), prevVal, unwrapped);
        }
        return true;
      },
      deleteProperty(target, prop) {
        const had = Object.hasOwn(target, prop);
        const prevVal = target[prop];
        const ok = Reflect.deleteProperty(target, prop);
        if (had && ok) {
          recordPropertyMutation(entityId, effectiveRoot, String(prop), prevVal, undefined);
        }
        return ok;
      },
    });

    byEntity.set(entityId, proxy);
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
          const rawV = (v && typeof v === 'object') ? (v[RAW_TARGET] ?? v) : v;
          super.set(k, rawV);
        }
      }
    }
    #eid(key) {
      return `${this.#label}[${JSON.stringify(key)}]`;
    }
    get(key) {
      const eid = this.#eid(key);
      if (super.has(key)) recordFocal(eid);
      return wrapEntityValue(super.get(key), eid);
    }
    has(key) {
      return super.has(key);
    }
    set(key, val) {
      const eid = this.#eid(key);
      const rawVal = (val && typeof val === 'object') ? (val[RAW_TARGET] ?? val) : val;
      super.set(key, rawVal);
      recordEntityInitOrReplace(eid, rawVal, 'set');
      return this;
    }
    delete(key) {
      const eid = this.#eid(key);
      const prior = super.get(key);
      const existed = super.delete(key);
      if (existed) recordEntityDelete(eid, prior);
      return existed;
    }
    clear() {
      for (const [k, v] of super.entries()) {
        recordEntityDelete(this.#eid(k), v);
      }
      super.clear();
    }
    *entries() {
      for (const [k, v] of super.entries()) {
        yield [k, wrapEntityValue(v, this.#eid(k))];
      }
    }
    *values() {
      for (const [k, v] of super.entries()) {
        yield wrapEntityValue(v, this.#eid(k));
      }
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
    #eid(val) {
      return `${this.#label}[${JSON.stringify(val)}]`;
    }
    has(val) {
      const ok = super.has(val);
      if (ok) recordFocal(this.#eid(val));
      return ok;
    }
    add(val) {
      const had = super.has(val);
      super.add(val);
      if (!had) recordEntityInitOrReplace(this.#eid(val), true, 'set_add');
      return this;
    }
    delete(val) {
      const ok = super.delete(val);
      if (ok) recordEntityDelete(this.#eid(val), true);
      return ok;
    }
  }

  function beginStep(step, opRecord) {
    currentStep = step;
    currentOp = opRecord;
    trackingEnabled = true;
  }

  function endStep() {
    trackingEnabled = false;
  }

  function backwardCausalWritesForStep(divergenceStep) {
    const focal = focalEntitiesByStep.get(divergenceStep) ?? new Set();
    const events = [];
    for (const entityId of focal) {
      const history = entityHistory.get(entityId) ?? [];
      for (const h of history) {
        if (h.step < divergenceStep) {
          events.push({
            step: h.step,
            operation: h.op,
            entity: entityId,
            action: h.kind,
            fieldsWritten: h.fieldsWritten,
            ...(Object.keys(h.untouchedFields).length > 0 ? { untouchedFieldsOnRecord: h.untouchedFields } : {}),
          });
        }
      }
    }
    events.sort((a, b) => a.step - b.step || a.entity.localeCompare(b.entity));
    return {
      focalEntitiesAtDivergence: [...focal],
      priorWrites: events,
    };
  }

  return {
    TrackedMap,
    TrackedSet,
    beginStep,
    endStep,
    backwardCausalWritesForStep,
  };
}

export function instantiateTrackedFactory(code, fnName, initArgs = [], tracker = null) {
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

export function observeCausalTransitions({ code, fnName, initArgs = [], operations, invariants }) {
  const tracker = createCausalTracker();
  const sys = instantiateTrackedFactory(code, fnName, initArgs, tracker);
  const initialState = deepPlainClone(sys.snapshot());
  let prevState = initialState;
  const trace = [];
  let firstResidual = null;

  for (let idx = 0; idx < operations.length; idx++) {
    const step = idx + 1;
    const opRecord = operations[idx];
    const { op, args = [] } = opRecord;
    let returnValue;
    let thrownError = null;

    tracker.beginStep(step, opRecord);
    try {
      returnValue = sys[op](...args);
    } catch (err) {
      thrownError = String(err?.message ?? err);
    } finally {
      tracker.endStep();
    }

    const stateAfter = deepPlainClone(sys.snapshot());
    const violations = [];

    if (thrownError !== null) {
      violations.push({
        invariantId: 'RUNTIME_STEP_EXECUTION',
        invariantName: 'Transition completed without unexpected exception',
        expected: 'no exception',
        actual: thrownError,
        residual: 'exception',
        detail: `Step ${step} (${op}) threw: ${thrownError}`,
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

    trace.push({
      step,
      operation: opRecord,
      returnValue: returnValue === undefined ? null : deepPlainClone(returnValue),
      stateBefore: prevState,
      stateAfter,
      violations,
    });

    if (!firstResidual && violations.length > 0) {
      const v = violations[0];
      const causalSlice = tracker.backwardCausalWritesForStep(step);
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
        omittedLaterSteps: operations.length - step,
        causalBackwardSlice: causalSlice,
      };
    }

    prevState = stateAfter;
  }

  return {
    initialState,
    finalState: prevState,
    totalSteps: operations.length,
    trace,
    firstResidual,
  };
}

export function diffSnapshotFields(expected, actual) {
  const keys = [...new Set([...Object.keys(expected ?? {}), ...Object.keys(actual ?? {})])];
  const diffs = [];
  for (const k of keys) {
    if (!isDeepStrictEqual(expected?.[k], actual?.[k])) {
      diffs.push({ field: k, expected: expected?.[k], actual: actual?.[k] });
    }
  }
  return diffs;
}

function fmtOp(opRecord) {
  return `${opRecord.op}(${(opRecord.args ?? []).map(a => JSON.stringify(a)).join(', ')})`;
}

export function formatTerminalFailure({ scenarioName, totalSteps, expectedFinalState, finalState }) {
  const diffs = diffSnapshotFields(expectedFinalState, finalState);
  return [
    `FAIL ${scenarioName} (${totalSteps}-step integration test)`,
    `AssertionError [ERR_ASSERTION]: Step ${totalSteps} final snapshot mismatch (${diffs.length} mismatched field${diffs.length === 1 ? '' : 's'}):`,
    ...diffs.map(d => `  - ${d.field}: expected ${JSON.stringify(d.expected)}, received ${JSON.stringify(d.actual)}`),
  ].join('\n');
}

export function formatNaiveFirstResidual({ scenarioName, totalSteps, expectedFinalState, finalState, firstResidual }) {
  const terminal = formatTerminalFailure({ scenarioName, totalSteps, expectedFinalState, finalState });
  if (!firstResidual) return terminal;
  return [
    terminal,
    '',
    '--- State Invariant Observer: First Non-Zero Public Innovation Residual ---',
    `Earliest public invariant divergence at step t* = ${firstResidual.step} of ${firstResidual.totalSteps}:`,
    `  operation:         ${fmtOp(firstResidual.operation)}`,
    `  violatedInvariant: ${firstResidual.violatedInvariant}`,
    `  residual:          ${JSON.stringify(firstResidual.residual)}`,
    `  stateBefore (t=${firstResidual.step - 1}): ${JSON.stringify(firstResidual.stateBefore)}`,
    `  stateAfter  (t=${firstResidual.step}): ${JSON.stringify(firstResidual.stateAfter)}`,
    `(Public snapshot invariants held with zero residual across steps 0..${firstResidual.step - 1}; ${firstResidual.omittedLaterSteps} subsequent steps omitted.)`,
  ].join('\n');
}

export function formatCausalWriteResidual({ scenarioName, totalSteps, expectedFinalState, finalState, firstResidual }) {
  const naive = formatNaiveFirstResidual({ scenarioName, totalSteps, expectedFinalState, finalState, firstResidual });
  if (!firstResidual) return naive;
  const writes = firstResidual.causalBackwardSlice?.priorWrites ?? [];
  const historyLines = writes.length === 0
    ? ['  (no prior entity writes recorded before step t*)']
    : writes.map(w => {
        const untouched = w.untouchedFieldsOnRecord
          ? ` | untouchedOnRecord=${JSON.stringify(w.untouchedFieldsOnRecord)}`
          : '';
        return `  - [step ${String(w.step).padStart(2, '0')}] ${fmtOp(w.operation)} -> ${w.action} ${w.entity}: wrote=${JSON.stringify(w.fieldsWritten)}${untouched}`;
      });

  return [
    naive,
    '',
    `--- Proxy Causal Write Tracker: Backward Prior-Write Slice for Entities Accessed at Step t* = ${firstResidual.step} ---`,
    'Note: Delayed observability (nu >= 2) can cause an upstream latent-field write at t_fault < t* to remain invisible in public snapshots until read at step t*.',
    ...historyLines,
  ].join('\n');
}
