// Zero-LLM deterministic Luenberger/Kalman state-invariant residual observer.
// Grounded in Luenberger (1964) state observers and Kalman (1960) innovation residuals.
// Evaluates ONLY generic public domain invariants declared in the module contract
// across state transitions t = 0..T, emitting the First Non-Zero Innovation Residual at step t*.
// Pure ESM, zero external dependencies, zero oracle answer peeking.

import { isDeepStrictEqual } from 'node:util';

function cloneSnapshot(value) {
  return structuredClone(value);
}

export function observeTransitions({ createSystem, operations, snapshot, invariants }) {
  const sys = createSystem();
  const initialState = cloneSnapshot(snapshot(sys));
  let prevState = initialState;

  const trace = [];
  let firstResidual = null;

  // Check initial state invariants (t = 0)
  for (const inv of invariants) {
    const checkResult = inv.check(initialState, null, { op: '__init__', args: [] }, 0);
    if (checkResult && checkResult.ok === false && !firstResidual) {
      firstResidual = {
        step: 0,
        totalSteps: operations.length,
        operation: { op: '__init__', args: [] },
        violatedInvariant: `${inv.id} (${inv.name})`,
        residual: {
          expected: checkResult.expected,
          actual: checkResult.actual,
          delta: checkResult.residual ?? null,
          detail: checkResult.detail,
        },
        stateBefore: null,
        stateAfter: initialState,
        omittedLaterSteps: operations.length,
      };
    }
  }

  for (let idx = 0; idx < operations.length; idx++) {
    const step = idx + 1;
    const opRecord = operations[idx];
    const { op, args = [] } = opRecord;
    let returnValue;
    let thrownError = null;

    try {
      returnValue = sys[op](...args);
    } catch (err) {
      thrownError = String(err?.message ?? err);
    }

    const stateAfter = cloneSnapshot(snapshot(sys));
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
      returnValue: returnValue === undefined ? null : cloneSnapshot(returnValue),
      stateBefore: prevState,
      stateAfter,
      violations,
    });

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
        omittedLaterSteps: operations.length - step,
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
      diffs.push({
        field: k,
        expected: expected?.[k],
        actual: actual?.[k],
      });
    }
  }
  return diffs;
}

export function formatTerminalFailure({ scenarioName, totalSteps, expectedFinalState, finalState }) {
  const diffs = diffSnapshotFields(expectedFinalState, finalState);
  const lines = [
    `FAIL ${scenarioName} (${totalSteps}-step integration test)`,
    `AssertionError [ERR_ASSERTION]: Step ${totalSteps} final snapshot mismatch (${diffs.length} mismatched field${diffs.length === 1 ? '' : 's'}):`,
    ...diffs.map(d => `  - ${d.field}: expected ${JSON.stringify(d.expected)}, received ${JSON.stringify(d.actual)}`),
  ];
  return lines.join('\n');
}

export function formatFullTraceDump({ scenarioName, totalSteps, expectedFinalState, finalState, initialState, trace }) {
  const terminal = formatTerminalFailure({ scenarioName, totalSteps, expectedFinalState, finalState });
  const dumpLines = [
    terminal,
    '',
    `--- Full Raw State Trace (steps 0..${totalSteps}) ---`,
    `[step 00] __init__ -> ${JSON.stringify(initialState)}`,
    ...trace.map(row =>
      `[step ${String(row.step).padStart(2, '0')}] ${row.operation.op}(${(row.operation.args ?? []).map(a => JSON.stringify(a)).join(', ')}) -> ${JSON.stringify(row.stateAfter)}`
    ),
  ];
  return dumpLines.join('\n');
}

export function formatFirstResidual({ scenarioName, totalSteps, expectedFinalState, finalState, firstResidual }) {
  const terminal = formatTerminalFailure({ scenarioName, totalSteps, expectedFinalState, finalState });
  if (!firstResidual) {
    return `${terminal}\n\n[Observer] All registered public contract invariants held with zero residual across steps 0..${totalSteps}.`;
  }
  const opStr = `${firstResidual.operation.op}(${(firstResidual.operation.args ?? []).map(a => JSON.stringify(a)).join(', ')})`;
  const lines = [
    terminal,
    '',
    `--- State Invariant Observer: First Non-Zero Innovation Residual ---`,
    `Earliest invariant divergence at step t* = ${firstResidual.step} of ${firstResidual.totalSteps}:`,
    `  operation:         ${opStr}`,
    `  violatedInvariant: ${firstResidual.violatedInvariant}`,
    `  residual:          ${JSON.stringify(firstResidual.residual)}`,
    `  stateBefore (t=${firstResidual.step - 1}): ${JSON.stringify(firstResidual.stateBefore)}`,
    `  stateAfter  (t=${firstResidual.step}): ${JSON.stringify(firstResidual.stateAfter)}`,
    `(All public invariants held with zero residual across steps 0..${firstResidual.step - 1}; ${firstResidual.omittedLaterSteps} subsequent steps omitted after first divergence.)`,
  ];
  return lines.join('\n');
}
