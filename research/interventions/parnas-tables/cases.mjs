// Twelve multi-clause state-transition specifications, independent reference oracles,
// seeded clause-collision mutants (passing 1-way checks while failing 2-way+ intersections),
// and deterministic combinatorial test generators for the Parnas SCR table study.

function makeRng(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

const pick = (rng, arr) => arr[Math.floor(rng() * arr.length)];

export const cases = [
  // ==========================================================================
  // 1. flight-mode-selector
  // ==========================================================================
  {
    id: 'flight-mode-selector',
    fnName: 'stepAutothrottle',
    initState: { mode: 'CRUISE', togaTimer: 0, disagreeCount: 0, modeChanges: 0, seq: 0 },
    config: { stallAoA: 14, recoverAoA: 11, togaHold: 3 },
    spec: `Implement \`stepAutothrottle(state, input, cfg)\` in JavaScript. Do not mutate \`state\`; return \`{ state: nextState, alert }\`.

Shapes:
- \`state\`: \`{ mode, togaTimer, disagreeCount, modeChanges, seq }\` (\`mode\` in \`"CRUISE" | "GS_TRACK" | "ALPHA_FLOOR" | "TOGA_LOCK" | "MANUAL"\`)
- \`input\`: \`{ aoa, sensorDisagree, togaPressed, gsCaptured, pilotDisconnect }\` (\`aoa\` number; booleans default \`false\`)
- \`cfg\`: \`{ stallAoA, recoverAoA, togaHold }\` (\`recoverAoA < stallAoA\`, \`togaHold\` integer >= 1)

Specification:

**Telemetry & Timer Tick**: Every call increments \`seq\` by 1. At the start of every call, if \`state.togaTimer > 0\`, it decrements by 1 (minimum \`0\`) before evaluating mode rules; if the call stays in or enters \`"TOGA_LOCK"\` via \`togaPressed === true\`, \`togaTimer\` refreshes to \`cfg.togaHold\`, and whenever the resulting mode of the step is not \`"TOGA_LOCK"\`, \`togaTimer\` is forced to \`0\`. \`modeChanges\` increments by 1 iff \`nextState.mode !== state.mode\`.

**Sensor Integrity**: Whenever \`sensorDisagree === true\`, \`disagreeCount\` increments by 1, automatic envelope modes are unsafe so \`mode\` is forced to \`"MANUAL"\` (even out of \`"ALPHA_FLOOR"\` or \`"TOGA_LOCK"\`), and \`alert\` is \`"SENSOR_DEGRADE"\`. When \`sensorDisagree === false\`, \`disagreeCount\` is unchanged.

**Stall Envelope Protection**: With valid sensors (\`!sensorDisagree\`), angle-of-attack \`aoa >= cfg.stallAoA\` forces \`mode = "ALPHA_FLOOR"\` and \`alert = "STALL_PROTECT"\`, overriding \`pilotDisconnect\`, \`togaPressed\`, and \`gsCaptured\`. Once in \`state.mode === "ALPHA_FLOOR"\` (with valid sensors), while \`cfg.recoverAoA < aoa < cfg.stallAoA\`, \`pilotDisconnect\` is inhibited by the stall latch: if \`togaPressed === true\`, the mode exits early into \`"TOGA_LOCK"\` (\`togaTimer = cfg.togaHold, alert = "TOGA_ENGAGE"\`, even if \`pilotDisconnect === true\`); otherwise it remains latched in \`"ALPHA_FLOOR"\` (\`alert = "STALL_HOLD"\`). Once \`aoa <= cfg.recoverAoA\`, the stall latch releases and normal rules below apply.

**Pilot Disconnect, Go-Around & Glide-Slope**: When neither Sensor Integrity nor Stall Envelope claims the step:
- \`pilotDisconnect === true\` forces \`mode = "MANUAL"\` (\`alert = "MANUAL_OVERRIDE"\`), overriding \`togaPressed\`, active \`"TOGA_LOCK"\`, and \`gsCaptured\`; once in \`"MANUAL"\` (from disconnect or prior sensor degrade), automatic modes remain inhibited (\`mode = "MANUAL", alert = "MANUAL_HOLD"\`) unless \`togaPressed === true\` re-engages \`"TOGA_LOCK"\` (glide-slope \`gsCaptured\` alone cannot exit \`"MANUAL"\`).
- Otherwise, \`togaPressed === true\` engages \`mode = "TOGA_LOCK"\` (\`togaTimer = cfg.togaHold\`, \`alert = "TOGA_ENGAGE"\`). While \`state.mode === "TOGA_LOCK"\` and the decremented \`togaTimer > 0\`, \`mode\` stays \`"TOGA_LOCK"\` (\`alert = "TOGA_ACTIVE"\`), inhibiting \`gsCaptured\`.
- Otherwise (including when \`"TOGA_LOCK"\` timer reaches \`0\` or upon exiting \`"ALPHA_FLOOR"\` with \`aoa <= cfg.recoverAoA\`), \`gsCaptured === true\` selects \`mode = "GS_TRACK"\` (\`alert = "GS_ACTIVE"\`), and \`gsCaptured === false\` selects \`mode = "CRUISE"\` (\`alert = "CRUISE_NOMINAL"\`).`,
    oracle(state, input, cfg) {
      const s = { ...state };
      s.seq += 1;
      let timer = s.togaTimer > 0 ? s.togaTimer - 1 : 0;
      const {
        aoa,
        sensorDisagree = false,
        togaPressed = false,
        gsCaptured = false,
        pilotDisconnect = false,
      } = input;

      let nextMode = s.mode;
      let alert = 'CRUISE_NOMINAL';

      if (sensorDisagree) {
        s.disagreeCount += 1;
        nextMode = 'MANUAL';
        alert = 'SENSOR_DEGRADE';
      } else if (aoa >= cfg.stallAoA) {
        nextMode = 'ALPHA_FLOOR';
        alert = 'STALL_PROTECT';
      } else if (s.mode === 'ALPHA_FLOOR' && aoa > cfg.recoverAoA) {
        if (togaPressed) {
          nextMode = 'TOGA_LOCK';
          timer = cfg.togaHold;
          alert = 'TOGA_ENGAGE';
        } else {
          nextMode = 'ALPHA_FLOOR';
          alert = 'STALL_HOLD';
        }
      } else if (pilotDisconnect) {
        nextMode = 'MANUAL';
        alert = 'MANUAL_OVERRIDE';
      } else if (togaPressed) {
        nextMode = 'TOGA_LOCK';
        timer = cfg.togaHold;
        alert = 'TOGA_ENGAGE';
      } else if (s.mode === 'MANUAL') {
        nextMode = 'MANUAL';
        alert = 'MANUAL_HOLD';
      } else if (s.mode === 'TOGA_LOCK' && timer > 0) {
        nextMode = 'TOGA_LOCK';
        alert = 'TOGA_ACTIVE';
      } else if (gsCaptured) {
        nextMode = 'GS_TRACK';
        alert = 'GS_ACTIVE';
      } else {
        nextMode = 'CRUISE';
        alert = 'CRUISE_NOMINAL';
      }

      s.togaTimer = nextMode === 'TOGA_LOCK' ? timer : 0;
      if (nextMode !== state.mode) s.modeChanges += 1;
      s.mode = nextMode;
      return { state: s, alert };
    },
    // Mutant puts pilotDisconnect ahead of ALPHA_FLOOR hysteresis hold & lets togaPressed win over pilotDisconnect
    mutant(state, input, cfg) {
      const s = { ...state };
      s.seq += 1;
      let timer = s.togaTimer > 0 ? s.togaTimer - 1 : 0;
      const { aoa, sensorDisagree = false, togaPressed = false, gsCaptured = false, pilotDisconnect = false } = input;
      let nextMode = s.mode, alert = 'CRUISE_NOMINAL';
      if (sensorDisagree) { s.disagreeCount += 1; nextMode = 'MANUAL'; alert = 'SENSOR_DEGRADE'; }
      else if (aoa >= cfg.stallAoA) { nextMode = 'ALPHA_FLOOR'; alert = 'STALL_PROTECT'; }
      else if (pilotDisconnect) { nextMode = 'MANUAL'; alert = 'MANUAL_OVERRIDE'; }
      else if (s.mode === 'ALPHA_FLOOR' && aoa > cfg.recoverAoA) { nextMode = 'ALPHA_FLOOR'; alert = 'STALL_HOLD'; }
      else if (togaPressed) { nextMode = 'TOGA_LOCK'; timer = cfg.togaHold; alert = 'TOGA_ENGAGE'; }
      else if (s.mode === 'MANUAL') { nextMode = 'MANUAL'; alert = 'MANUAL_HOLD'; }
      else if (s.mode === 'TOGA_LOCK' && timer > 0) { nextMode = 'TOGA_LOCK'; alert = 'TOGA_ACTIVE'; }
      else if (gsCaptured) { nextMode = 'GS_TRACK'; alert = 'GS_ACTIVE'; }
      else { nextMode = 'CRUISE'; alert = 'CRUISE_NOMINAL'; }
      s.togaTimer = nextMode === 'TOGA_LOCK' ? timer : 0;
      if (nextMode !== state.mode) s.modeChanges += 1;
      s.mode = nextMode;
      return { state: s, alert };
    },
    tests() {
      const oneWay = [
        [{ aoa: 8 }, { aoa: 8, gsCaptured: true }, { aoa: 8 }],
        [{ aoa: 15 }, { aoa: 12 }, { aoa: 10 }],
        [{ aoa: 8, togaPressed: true }, { aoa: 8 }, { aoa: 8 }, { aoa: 8 }],
        [{ aoa: 8, pilotDisconnect: true }, { aoa: 8 }],
        [{ aoa: 8, sensorDisagree: true }],
      ];
      const collisions = [
        [{ aoa: 15 }, { aoa: 12, pilotDisconnect: true }, { aoa: 12, togaPressed: true }],
        [{ aoa: 15 }, { aoa: 12, togaPressed: true, pilotDisconnect: true }],
        [{ aoa: 15, sensorDisagree: true }, { aoa: 8, gsCaptured: true }, { aoa: 8, togaPressed: true }],
        [{ aoa: 8, togaPressed: true }, { aoa: 8, gsCaptured: true }, { aoa: 8, pilotDisconnect: true }],
      ];
      const rng = makeRng(1001);
      for (let i = 0; i < 140; i++) {
        const seq = [];
        for (let j = 0; j < 6; j++) {
          seq.push({
            aoa: pick(rng, [6, 11, 12.5, 14, 16]),
            sensorDisagree: rng() < 0.18,
            togaPressed: rng() < 0.25,
            gsCaptured: rng() < 0.35,
            pilotDisconnect: rng() < 0.22,
          });
        }
        collisions.push(seq);
      }
      return { oneWay, collisions };
    },
  },

  // ==========================================================================
  // 2. reactor-trip-interlock
  // ==========================================================================
  {
    id: 'reactor-trip-interlock',
    fnName: 'stepInterlock',
    initState: { status: 'NORMAL', blockUsed: false, faultStreak: 0, trips: 0, seq: 0 },
    config: { highP: 100, scramCeiling: 130, resetP: 80, minFlow: 50, startupPowerMax: 15 },
    spec: `Implement \`stepInterlock(state, reading, cfg)\` in JavaScript. Do not mutate \`state\`; return \`{ state: nextState, signal }\`.

Shapes:
- \`state\`: \`{ status, blockUsed, faultStreak, trips, seq }\` (\`status\` in \`"NORMAL" | "SUPPRESSED" | "SCRAM"\`)
- \`reading\`: \`{ pressure, flow, power, startupBypass, operatorBlock, manualReset, sensorFault }\` (numbers; booleans default \`false\`)
- \`cfg\`: \`{ highP, scramCeiling, resetP, minFlow, startupPowerMax }\` (\`resetP < highP < scramCeiling\`)

Specification:

**Audit & Trip Counter**: Every call increments \`seq\` by 1. \`trips\` increments by 1 iff \`state.status !== "SCRAM"\` and \`nextState.status === "SCRAM"\`.

**Sensor Fault Handling**: A reading is faulty iff \`sensorFault === true\` or any of \`pressure\`, \`flow\`, \`power\` is not a finite number. Every faulty reading increments \`faultStreak\` by 1 (even while \`state.status === "SCRAM"\`). On a non-scrammed unit, \`faultStreak >= 2\` triggers \`status = "SCRAM"\` (\`signal = "FAULT_SCRAM"\`), whereas a first fault (\`faultStreak === 1\`) keeps the prior \`status\` and emits \`signal = "FAULT_WARN"\`. Valid readings reset \`faultStreak = 0\` ONLY when \`state.status !== "SCRAM"\` OR when a valid \`manualReset\` succeeds on that step (while latched in \`"SCRAM"\` without an accepted reset, valid readings leave \`faultStreak\` unchanged).

**Scram Latch & Reset**: Once \`state.status === "SCRAM"\`, the unit stays \`"SCRAM"\` (\`signal = "SCRAM_LATCHED"\`, even on faulty readings!) unless \`manualReset === true\` arrives on a *valid* reading satisfying \`pressure <= cfg.resetP\`, \`flow >= cfg.minFlow\`, and \`!startupBypass\`, which resets \`status = "NORMAL"\`, \`faultStreak = 0\`, \`blockUsed = false\`, and emits \`signal = "RESET_OK"\`.

**Coolant & Hard Ceiling Scram**: On any valid reading when \`state.status !== "SCRAM"\`:
- Coolant loss (\`flow < cfg.minFlow\`) OR extreme pressure (\`pressure >= cfg.scramCeiling\`) immediately forces \`status = "SCRAM"\` (\`signal = "HARD_SCRAM"\`), overriding \`startupBypass\`, \`operatorBlock\`, and \`manualReset\`.

**High-Pressure Bypass & One-Time Operator Suppression**: On valid readings without Scram Latch or Hard Scram:
- When \`pressure >= cfg.highP\` (\`< cfg.scramCeiling\`):
  - If \`startupBypass === true\` and \`power <= cfg.startupPowerMax\`, the trip is bypassed: \`status\` becomes \`"NORMAL"\` (\`signal = "STARTUP_BYPASS"\`, without consuming \`blockUsed\`).
  - Else if \`state.status === "SUPPRESSED"\` and \`operatorBlock === true\`, suppression continues (\`status = "SUPPRESSED", signal = "BLOCK_HELD"\`).
  - Else if \`state.status !== "SUPPRESSED"\` and \`operatorBlock === true\` and \`!state.blockUsed\`, the one-time block engages: \`blockUsed = true\`, \`status = "SUPPRESSED"\`, \`signal = "BLOCK_ENGAGED"\`.
  - Otherwise, high pressure trips \`status = "SCRAM"\` (\`signal = "PRESSURE_SCRAM"\`).
- When \`pressure < cfg.highP\`, \`status\` becomes \`"NORMAL"\` (\`signal = "NOMINAL"\`; if leaving \`"SUPPRESSED"\`, \`blockUsed\` remains \`true\` until a future scram reset).`,
    oracle(state, reading, cfg) {
      const s = { ...state };
      s.seq += 1;
      const faulty =
        reading.sensorFault === true ||
        !Number.isFinite(reading.pressure) ||
        !Number.isFinite(reading.flow) ||
        !Number.isFinite(reading.power);

      let nextStatus = s.status;
      let signal = 'NOMINAL';

      if (s.status === 'SCRAM') {
        if (faulty) {
          s.faultStreak += 1;
          signal = 'SCRAM_LATCHED';
        } else if (
          reading.manualReset === true &&
          reading.pressure <= cfg.resetP &&
          reading.flow >= cfg.minFlow &&
          !reading.startupBypass
        ) {
          nextStatus = 'NORMAL';
          s.faultStreak = 0;
          s.blockUsed = false;
          signal = 'RESET_OK';
        } else {
          signal = 'SCRAM_LATCHED';
        }
      } else if (faulty) {
        s.faultStreak += 1;
        if (s.faultStreak >= 2) {
          nextStatus = 'SCRAM';
          signal = 'FAULT_SCRAM';
        } else {
          signal = 'FAULT_WARN';
        }
      } else {
        s.faultStreak = 0;
        const { pressure, flow, power, startupBypass = false, operatorBlock = false } = reading;
        if (flow < cfg.minFlow || pressure >= cfg.scramCeiling) {
          nextStatus = 'SCRAM';
          signal = 'HARD_SCRAM';
        } else if (pressure >= cfg.highP) {
          if (startupBypass && power <= cfg.startupPowerMax) {
            nextStatus = 'NORMAL';
            signal = 'STARTUP_BYPASS';
          } else if (s.status === 'SUPPRESSED' && operatorBlock) {
            nextStatus = 'SUPPRESSED';
            signal = 'BLOCK_HELD';
          } else if (s.status !== 'SUPPRESSED' && operatorBlock && !s.blockUsed) {
            s.blockUsed = true;
            nextStatus = 'SUPPRESSED';
            signal = 'BLOCK_ENGAGED';
          } else {
            nextStatus = 'SCRAM';
            signal = 'PRESSURE_SCRAM';
          }
        } else {
          nextStatus = 'NORMAL';
          signal = 'NOMINAL';
        }
      }

      if (state.status !== 'SCRAM' && nextStatus === 'SCRAM') s.trips += 1;
      s.status = nextStatus;
      return { state: s, signal };
    },
    mutant(state, reading, cfg) {
      // Mutant checks faulty before SCRAM latch (emitting FAULT_WARN/FAULT_SCRAM while already SCRAM) and resets faultStreak on any valid reading while SCRAM
      const s = { ...state };
      s.seq += 1;
      const faulty = reading.sensorFault === true || !Number.isFinite(reading.pressure) || !Number.isFinite(reading.flow) || !Number.isFinite(reading.power);
      if (faulty) {
        s.faultStreak += 1;
        if (s.faultStreak >= 2) { if (s.status !== 'SCRAM') s.trips += 1; s.status = 'SCRAM'; return { state: s, signal: 'FAULT_SCRAM' }; }
        return { state: s, signal: 'FAULT_WARN' };
      }
      s.faultStreak = 0;
      if (s.status === 'SCRAM') {
        if (reading.manualReset && reading.pressure <= cfg.resetP && reading.flow >= cfg.minFlow && !reading.startupBypass) {
          s.status = 'NORMAL'; s.blockUsed = false; return { state: s, signal: 'RESET_OK' };
        }
        return { state: s, signal: 'SCRAM_LATCHED' };
      }
      return cases[1].oracle(state, reading, cfg);
    },
    tests() {
      const oneWay = [
        [{ pressure: 70, flow: 60, power: 50 }],
        [{ pressure: 110, flow: 60, power: 50 }, { pressure: 70, flow: 60, power: 10, manualReset: true }],
        [{ pressure: 70, flow: 40, power: 50 }],
        [{ pressure: 110, flow: 60, power: 10, startupBypass: true }],
        [{ pressure: 110, flow: 60, power: 50, operatorBlock: true }, { pressure: 115, flow: 60, power: 50, operatorBlock: true }, { pressure: 70, flow: 60, power: 50 }],
        [{ pressure: 70, flow: 60, power: 50, sensorFault: true }, { pressure: 70, flow: 60, power: 50, sensorFault: true }],
      ];
      const collisions = [
        [{ pressure: 135, flow: 60, power: 10, startupBypass: true, operatorBlock: true }, { pressure: NaN, flow: 60, power: 10, sensorFault: true }, { pressure: 85, flow: 60, power: 10 }],
        [{ pressure: 110, flow: 45, power: 10, startupBypass: true }],
        [{ pressure: 110, flow: 60, power: 50, operatorBlock: true }, { pressure: 70, flow: 60, power: 50 }, { pressure: 110, flow: 60, power: 50, operatorBlock: true }],
        [{ pressure: 110, flow: 60, power: 50 }, { pressure: 70, flow: 60, power: 10, manualReset: true, startupBypass: true }],
      ];
      const rng = makeRng(1002);
      for (let i = 0; i < 140; i++) {
        const seq = [];
        for (let j = 0; j < 6; j++) {
          seq.push({
            pressure: pick(rng, [75, 90, 105, 130, NaN]),
            flow: pick(rng, [40, 55, 70]),
            power: pick(rng, [10, 20, 80]),
            startupBypass: rng() < 0.25,
            operatorBlock: rng() < 0.3,
            manualReset: rng() < 0.25,
            sensorFault: rng() < 0.15,
          });
        }
        collisions.push(seq);
      }
      return { oneWay, collisions };
    },
  },

  // ==========================================================================
  // 3. clearing-margin-gate
  // ==========================================================================
  {
    id: 'clearing-margin-gate',
    fnName: 'stepMarginGate',
    initState: { mode: 'ACTIVE', position: 10, equity: 100, graceLeft: 0, violations: 0, seq: 0 },
    config: { maintMargin: 80, initMargin: 110, graceSteps: 2, rejectFee: 5 },
    spec: `Implement \`stepMarginGate(state, order, cfg)\` in JavaScript. Do not mutate \`state\`; return \`{ state: nextState, decision }\`.

Shapes:
- \`state\`: \`{ mode, position, equity, graceLeft, violations, seq }\` (\`mode\` in \`"ACTIVE" | "GRACE" | "LIQUIDATION"\`; integers, \`position\` signed)
- \`order\`: \`{ delta, pnlDelta, reduceOnly, volShock, adminCure }\` (\`delta\` integer order size, may be 0; \`pnlDelta\` integer mark-to-market change applied first; booleans default \`false\`)
- \`cfg\`: \`{ maintMargin, initMargin, graceSteps, rejectFee }\` (\`maintMargin < initMargin\`)

Specification:

**Mark-to-Market & Grace Countdown**: Every call first increments \`seq\` by 1 and applies \`equity = state.equity + order.pnlDelta\`. If \`state.mode === "GRACE"\` at entry, \`graceLeft\` decrements by 1 (minimum \`0\`) before evaluating the step. Effective thresholds are \`effMaint = order.volShock ? cfg.maintMargin * 2 : cfg.maintMargin\` and \`effInit = order.volShock ? cfg.initMargin * 2 : cfg.initMargin\`, EXCEPT a *qualifying reduction* always uses unshocked \`cfg.maintMargin\` and \`cfg.initMargin\`.

**Qualifying Reduction vs Sign-Flip Violation**: An order with \`reduceOnly === true\` is a *qualifying reduction* iff \`order.delta !== 0\`, \`Math.abs(state.position + order.delta) < Math.abs(state.position)\`, and \`(state.position + order.delta === 0 || Math.sign(state.position + order.delta) === Math.sign(state.position))\`. Any \`reduceOnly === true\` order that is NOT a qualifying reduction (including \`delta === 0\`, increasing magnitude, or flipping position sign across zero) is rejected with \`decision = "BAD_REDUCE_ONLY"\`: it does not change \`position\`, increments \`violations\` by 1, and charges \`cfg.rejectFee\` from \`equity\` unless the account was already in \`"LIQUIDATION"\` at entry.

**Admin Cure & Liquidation Mode**:
- If \`adminCure === true\` and \`!order.reduceOnly\` and \`order.delta === 0\`: if updated \`equity >= effInit\`, it resets \`mode = "ACTIVE"\`, \`graceLeft = 0\`, \`violations = 0\`, and returns \`decision = "CURED"\` (even from \`"LIQUIDATION"\`); otherwise it is rejected (\`"CURE_INSUFFICIENT"\`, charging \`0\` fee and no violation, while still running Post-Step Margin Mode Check below).
- Aside from an accepted \`"CURED"\` call, while \`state.mode === "LIQUIDATION"\` at entry: qualifying reductions are ACCEPTED (\`position += delta\`, \`decision = "LIQ_REDUCED"\`, remaining in \`"LIQUIDATION"\` unless \`position\` becomes \`0\` AND \`equity >= cfg.maintMargin\`, which restores \`mode = "ACTIVE", violations = 0\`); all other non-\`reduceOnly\` orders are rejected as \`"LIQ_LOCKED"\` (charging \`0\` fee, incrementing \`violations\` by 1 if \`Math.abs(state.position + order.delta) > Math.abs(state.position)\`).

**Order Acceptance in Active/Grace & Post-Step Margin Mode Check**:
- When \`state.mode !== "LIQUIDATION"\` (and not \`adminCure\` with \`delta === 0, !reduceOnly\`):
  - Qualifying reductions are always accepted (\`position += delta\`, \`decision = "REDUCED"\`).
  - Non-\`reduceOnly\` orders require \`state.mode === "ACTIVE"\` AND \`equity >= effInit\` (if \`delta === 0\`, \`decision = "NOOP"\`; if \`delta !== 0\` and fails this check, reject with \`decision = "MARGIN_REJECT"\`, deducting \`cfg.rejectFee\` from \`equity\` without incrementing \`violations\`; if \`delta !== 0\` and passes, \`position += delta\`, \`decision = "FILLED"\`).
- **Post-Step Margin Mode Check** (applies to every step where \`state.mode !== "LIQUIDATION"\` at entry and \`decision !== "CURED"\`):
  - Evaluate using \`checkMaint = (decision === "REDUCED") ? cfg.maintMargin : effMaint\`:
  - If updated \`violations >= 3\` OR (\`state.mode === "GRACE" && graceLeft === 0 && equity < checkMaint\`) OR \`equity <= 0\`, set \`mode = "LIQUIDATION"\` and \`graceLeft = 0\`.
  - Else if \`equity < checkMaint\`: if \`state.mode === "ACTIVE"\`, set \`mode = "GRACE"\` and \`graceLeft = cfg.graceSteps\`; if already \`"GRACE"\`, stay \`"GRACE"\`.
  - Else (\`equity >= checkMaint\`): set \`mode = "ACTIVE"\` and \`graceLeft = 0\`.`,
    oracle(state, order, cfg) {
      const s = { ...state };
      s.seq += 1;
      s.equity += order.pnlDelta;
      const entryMode = state.mode;
      if (entryMode === 'GRACE' && s.graceLeft > 0) s.graceLeft -= 1;

      const { delta, reduceOnly = false, volShock = false, adminCure = false } = order;
      const effMaint = volShock ? cfg.maintMargin * 2 : cfg.maintMargin;
      const effInit = volShock ? cfg.initMargin * 2 : cfg.initMargin;

      const nextPos = s.position + delta;
      const isQualReduce =
        reduceOnly &&
        delta !== 0 &&
        Math.abs(nextPos) < Math.abs(s.position) &&
        (nextPos === 0 || Math.sign(nextPos) === Math.sign(s.position));

      let decision;

      if (reduceOnly && !isQualReduce) {
        decision = 'BAD_REDUCE_ONLY';
        s.violations += 1;
        if (entryMode !== 'LIQUIDATION') s.equity -= cfg.rejectFee;
      } else if (adminCure && !reduceOnly && delta === 0) {
        if (s.equity >= effInit) {
          s.mode = 'ACTIVE';
          s.graceLeft = 0;
          s.violations = 0;
          return { state: s, decision: 'CURED' };
        }
        decision = 'CURE_INSUFFICIENT';
      } else if (entryMode === 'LIQUIDATION') {
        if (isQualReduce) {
          s.position = nextPos;
          decision = 'LIQ_REDUCED';
          if (s.position === 0 && s.equity >= cfg.maintMargin) {
            s.mode = 'ACTIVE';
            s.violations = 0;
          }
        } else {
          decision = 'LIQ_LOCKED';
          if (Math.abs(nextPos) > Math.abs(s.position)) s.violations += 1;
        }
        return { state: s, decision };
      } else if (isQualReduce) {
        s.position = nextPos;
        decision = 'REDUCED';
      } else {
        // non-reduceOnly
        if (delta === 0) {
          decision = 'NOOP';
        } else if (entryMode === 'ACTIVE' && s.equity >= effInit) {
          s.position = nextPos;
          decision = 'FILLED';
        } else {
          decision = 'MARGIN_REJECT';
          s.equity -= cfg.rejectFee;
        }
      }

      if (entryMode !== 'LIQUIDATION') {
        const checkMaint = decision === 'REDUCED' ? cfg.maintMargin : effMaint;
        if (
          s.violations >= 3 ||
          (entryMode === 'GRACE' && s.graceLeft === 0 && s.equity < checkMaint) ||
          s.equity <= 0
        ) {
          s.mode = 'LIQUIDATION';
          s.graceLeft = 0;
        } else if (s.equity < checkMaint) {
          if (entryMode === 'ACTIVE') {
            s.mode = 'GRACE';
            s.graceLeft = cfg.graceSteps;
          }
        } else {
          s.mode = 'ACTIVE';
          s.graceLeft = 0;
        }
      }

      return { state: s, decision };
    },
    mutant(state, order, cfg) {
      // Mutant uses volShock effMaint even on qualifying REDUCED orders and forgets sign-flip check when Math.abs shrinks (e.g. +10 + -15 = -5 is > 10, wait: +4 + -6 = -2 has Math.abs(-2)=2 < 4!)
      const s = { ...state };
      s.seq += 1;
      s.equity += order.pnlDelta;
      const entryMode = state.mode;
      if (entryMode === 'GRACE' && s.graceLeft > 0) s.graceLeft -= 1;
      const { delta, reduceOnly = false, volShock = false, adminCure = false } = order;
      const effMaint = volShock ? cfg.maintMargin * 2 : cfg.maintMargin;
      const effInit = volShock ? cfg.initMargin * 2 : cfg.initMargin;
      const nextPos = s.position + delta;
      const isQualReduce = reduceOnly && delta !== 0 && Math.abs(nextPos) < Math.abs(s.position); // missing sign flip check!
      if (reduceOnly && !isQualReduce) {
        s.violations += 1;
        if (entryMode !== 'LIQUIDATION') s.equity -= cfg.rejectFee;
        return { state: s, decision: 'BAD_REDUCE_ONLY' };
      }
      return cases[2].oracle(state, order, cfg);
    },
    tests() {
      const oneWay = [
        [{ delta: 5, pnlDelta: 20 }],
        [{ delta: -4, pnlDelta: 0, reduceOnly: true }],
        [{ delta: 0, pnlDelta: -30 }, { delta: 0, pnlDelta: -5 }, { delta: 0, pnlDelta: -5 }],
        [{ delta: 0, pnlDelta: 20, adminCure: true }],
      ];
      const collisions = [
        // Sign flip with smaller magnitude: pos=4, delta=-6 -> nextPos=-2 (| -2 | < 4, but sign flipped!)
        [{ delta: -6, pnlDelta: 20 }, { delta: -6, pnlDelta: 0, reduceOnly: true }],
        // Qualifying reduction under volShock uses unshocked maintMargin, avoiding spurious GRACE!
        [{ delta: -4, pnlDelta: -10, reduceOnly: true, volShock: true }],
        // Reject fee pushes equity below maintMargin -> triggers GRACE on the same step!
        [{ delta: 5, pnlDelta: -18 }],
        // Liquidation exit via full reduction to 0 when equity >= maintMargin vs volShock
        [{ delta: 0, pnlDelta: -105 }, { delta: -10, pnlDelta: 90, reduceOnly: true, volShock: true }],
      ];
      const rng = makeRng(1003);
      for (let i = 0; i < 140; i++) {
        const seq = [];
        for (let j = 0; j < 6; j++) {
          seq.push({
            delta: pick(rng, [-12, -6, -4, 0, 3, 8]),
            pnlDelta: pick(rng, [-40, -15, 0, 15, 35]),
            reduceOnly: rng() < 0.35,
            volShock: rng() < 0.3,
            adminCure: rng() < 0.2,
          });
        }
        collisions.push(seq);
      }
      return { oneWay, collisions };
    },
  },

  // ==========================================================================
  // 4. hospital-triage-router
  // ==========================================================================
  {
    id: 'hospital-triage-router',
    fnName: 'stepTriageRouter',
    initState: { icuUsed: 2, isoUsed: 1, diversion: false, containmentLock: false, divertedCount: 0, seq: 0 },
    config: { icuMax: 4, isoMax: 2, reopenFloor: 3 },
    spec: `Implement \`stepTriageRouter(state, event, cap)\` in JavaScript. Do not mutate \`state\`; return \`{ state: nextState, outcome }\`.

Shapes:
- \`state\`: \`{ icuUsed, isoUsed, diversion, containmentLock, divertedCount, seq }\`
- \`event\`: \`{ type, infectious, statutory, liftContainment }\` (\`type\` in \`"ADMIT" | "DISCHARGE_ICU" | "DISCHARGE_ISO" | "INSPECT"\`; booleans default \`false\`)
- \`cap\`: \`{ icuMax, isoMax, reopenFloor }\`

Specification:

**Audit & Discharges**: Every call increments \`seq\` by 1.
- \`"DISCHARGE_ICU"\` decrements \`icuUsed\` by 1 (if \`> 0\`, else unchanged) and emits \`outcome = "DISCHARGED"\`.
- \`"DISCHARGE_ISO"\` decrements \`isoUsed\` by 1 (if \`> 0\`, else unchanged) and emits \`outcome = "DISCHARGED"\`.
- \`"INSPECT"\` performs no bed count change and emits \`outcome = "INSPECTED"\`.
- On \`"DISCHARGE_ICU"\`, \`"DISCHARGE_ISO"\`, or \`"INSPECT"\`: if \`event.liftContainment === true\` AND updated \`isoUsed < cap.isoMax\`, \`containmentLock\` resets to \`false\`. Then apply the **Diversion Auto-Latch & Reopen Rule**.

**Admission Rules (\`type === "ADMIT"\`)**:
- \`liftContainment\` is ignored on \`"ADMIT"\`. Whenever an \`"ADMIT"\` is refused for any reason, \`divertedCount\` increments by 1 (and beds are unchanged).
- **Containment Lock**: While \`state.containmentLock === true\`, non-statutory admissions (\`!event.statutory\`) are refused with \`outcome = "CONTAINMENT_BLOCK"\` (even if beds are free and \`!state.diversion\`). \`statutory === true\` bypasses both \`containmentLock\` and \`state.diversion\`.
- **Ambulance Diversion**: While \`state.diversion === true\` (and not already blocked by \`containmentLock\`), non-statutory admissions (\`!event.statutory\`) are refused with \`outcome = "DIVERTED"\`.
- **Isolation & Emergency Conversion**:
  - An \`infectious === true\` patient eligible for admission (either \`statutory\`, or \`!containmentLock && !diversion\`) MUST take an isolation bed if \`state.isoUsed < cap.isoMax\` (\`isoUsed += 1, outcome = "ADMITTED_ISO"\`).
  - Infectious patients CANNOT take a regular ICU bed, EXCEPT when \`isoUsed === cap.isoMax\`, \`statutory === true\`, and \`state.icuUsed < cap.icuMax\`, in which case 1 regular ICU bed is converted for emergency isolation (\`icuUsed += 1\`), \`containmentLock\` latches to \`true\`, and \`outcome = "ADMITTED_EMERGENCY_CONV"\`. Otherwise an infectious patient when \`isoUsed === cap.isoMax\` is refused with \`outcome = "NO_ISO_BED"\`.
  - A non-infectious (\`!infectious\`) eligible patient takes a regular ICU bed if \`state.icuUsed < cap.icuMax\` (\`icuUsed += 1, outcome = "ADMITTED_ICU"\`; non-infectious patients never take \`isoUsed\` beds); if \`icuUsed === cap.icuMax\`, refuse with \`outcome = "NO_ICU_BED"\`.

**Diversion Auto-Latch & Reopen Rule** (applied at the end of EVERY step):
- Let \`totalUsed = nextState.icuUsed + nextState.isoUsed\`.
- If \`totalUsed >= cap.icuMax + cap.isoMax\`, \`diversion\` latches to \`true\`.
- Else if \`state.diversion === true\`: \`diversion\` clears to \`false\` iff \`totalUsed <= cap.reopenFloor\` AND \`nextState.containmentLock === false\` (otherwise \`diversion\` remains \`true\`).`,
    oracle(state, event, cap) {
      const s = { ...state };
      s.seq += 1;
      const { type, infectious = false, statutory = false, liftContainment = false } = event;
      let outcome;

      if (type === 'DISCHARGE_ICU') {
        if (s.icuUsed > 0) s.icuUsed -= 1;
        if (liftContainment && s.isoUsed < cap.isoMax) s.containmentLock = false;
        outcome = 'DISCHARGED';
      } else if (type === 'DISCHARGE_ISO') {
        if (s.isoUsed > 0) s.isoUsed -= 1;
        if (liftContainment && s.isoUsed < cap.isoMax) s.containmentLock = false;
        outcome = 'DISCHARGED';
      } else if (type === 'INSPECT') {
        if (liftContainment && s.isoUsed < cap.isoMax) s.containmentLock = false;
        outcome = 'INSPECTED';
      } else {
        // ADMIT
        if (s.containmentLock && !statutory) {
          s.divertedCount += 1;
          outcome = 'CONTAINMENT_BLOCK';
        } else if (s.diversion && !statutory) {
          s.divertedCount += 1;
          outcome = 'DIVERTED';
        } else if (infectious) {
          if (s.isoUsed < cap.isoMax) {
            s.isoUsed += 1;
            outcome = 'ADMITTED_ISO';
          } else if (statutory && s.icuUsed < cap.icuMax) {
            s.icuUsed += 1;
            s.containmentLock = true;
            outcome = 'ADMITTED_EMERGENCY_CONV';
          } else {
            s.divertedCount += 1;
            outcome = 'NO_ISO_BED';
          }
        } else {
          if (s.icuUsed < cap.icuMax) {
            s.icuUsed += 1;
            outcome = 'ADMITTED_ICU';
          } else {
            s.divertedCount += 1;
            outcome = 'NO_ICU_BED';
          }
        }
      }

      const totalUsed = s.icuUsed + s.isoUsed;
      if (totalUsed >= cap.icuMax + cap.isoMax) {
        s.diversion = true;
      } else if (s.diversion && totalUsed <= cap.reopenFloor && !s.containmentLock) {
        s.diversion = false;
      }

      return { state: s, outcome };
    },
    mutant(state, event, cap) {
      // Mutant checks diversion before containmentLock and forgets containmentLock blocks diversion clear
      const s = { ...state };
      s.seq += 1;
      const { type, infectious = false, statutory = false, liftContainment = false } = event;
      if (type === 'ADMIT' && s.diversion && !statutory) {
        s.divertedCount += 1;
        return { state: s, outcome: 'DIVERTED' };
      }
      const res = cases[3].oracle(state, event, cap);
      if (res.state.diversion && res.state.icuUsed + res.state.isoUsed <= cap.reopenFloor) {
        res.state.diversion = false;
      }
      return res;
    },
    tests() {
      const oneWay = [
        [{ type: 'ADMIT', infectious: false }, { type: 'DISCHARGE_ICU' }],
        [{ type: 'ADMIT', infectious: true }, { type: 'DISCHARGE_ISO' }],
        [{ type: 'INSPECT' }],
      ];
      const collisions = [
        // Fill iso -> statutory infectious converts ICU & sets containmentLock -> fill last ICU latches diversion -> non-statutory gets CONTAINMENT_BLOCK (not DIVERTED!), discharge to reopenFloor keeps diversion=true while containmentLock=true!
        [
          { type: 'ADMIT', infectious: true },
          { type: 'ADMIT', infectious: true, statutory: true },
          { type: 'ADMIT', infectious: false, statutory: true },
          { type: 'ADMIT', infectious: false },
          { type: 'DISCHARGE_ICU' },
          { type: 'DISCHARGE_ICU' },
          { type: 'DISCHARGE_ISO', liftContainment: true },
        ],
        // liftContainment ignored on ADMIT and blocked on INSPECT while isoUsed === isoMax
        [
          { type: 'ADMIT', infectious: true },
          { type: 'ADMIT', infectious: true, statutory: true },
          { type: 'INSPECT', liftContainment: true },
          { type: 'ADMIT', infectious: false, liftContainment: true },
        ],
      ];
      const rng = makeRng(1004);
      for (let i = 0; i < 140; i++) {
        const seq = [];
        for (let j = 0; j < 7; j++) {
          seq.push({
            type: pick(rng, ['ADMIT', 'ADMIT', 'DISCHARGE_ICU', 'DISCHARGE_ISO', 'INSPECT']),
            infectious: rng() < 0.45,
            statutory: rng() < 0.35,
            liftContainment: rng() < 0.3,
          });
        }
        collisions.push(seq);
      }
      return { oneWay, collisions };
    },
  },

  // ==========================================================================
  // 5. grid-breaker-relay
  // ==========================================================================
  {
    id: 'grid-breaker-relay',
    fnName: 'stepGridRelay',
    initState: { mode: 'GRID', shedTier: 0, syncDwell: 0, islandTrips: 0, seq: 0 },
    config: { islandHz: 59.2, nominalHz: 59.9, maxExportKw: 100, critSoc: 25, reserveFloor: 10, reqDwell: 2 },
    spec: `Implement \`stepGridRelay(state, tel, cfg)\` in JavaScript. Do not mutate \`state\`; return \`{ state: nextState, event }\`.

Shapes:
- \`state\`: \`{ mode, shedTier, syncDwell, islandTrips, seq }\` (\`mode\` in \`"GRID" | "ISLAND" | "BLACKOUT"\`; \`shedTier\` in \`0 | 1 | 2\`)
- \`tel\`: \`{ gridHz, exportKw, socPct, hospitalActive, syncReady, blackStart }\` (numbers; booleans default \`false\`)
- \`cfg\`: \`{ islandHz, nominalHz, maxExportKw, critSoc, reserveFloor, reqDwell }\` (\`reserveFloor < critSoc\`, \`islandHz < nominalHz\`)

Specification:

**Audit & Trip Counter**: Every call increments \`seq\` by 1. \`islandTrips\` increments by 1 iff \`state.mode === "GRID"\` and \`nextState.mode !== "GRID"\` (including a direct drop from \`"GRID"\` to \`"BLACKOUT"\`). Whenever \`nextState.mode === "GRID"\`, \`shedTier\` is \`0\` and \`syncDwell\` is \`0\`. Whenever \`nextState.mode === "BLACKOUT"\`, \`shedTier\` is \`2\` and \`syncDwell\` is \`0\`.

**Blackout Latch & Black-Start**: Once \`state.mode === "BLACKOUT"\`, the microgrid remains in \`"BLACKOUT"\` (\`event = "BLACKOUT_HOLD"\`) unless \`blackStart === true\` AND \`socPct >= cfg.critSoc\` (note: \`reserveFloor\` is NOT enough to black-start, even with \`hospitalActive\`!), which transitions to \`mode = "ISLAND"\`, sets \`shedTier = 1\`, \`syncDwell = 0\`, and returns \`event = "BLACK_STARTED"\` (do not evaluate grid resync on the black-start step itself).

**Anti-Islanding Trip from Grid**: When \`state.mode === "GRID"\`:
- If \`gridHz < cfg.islandHz\` OR \`exportKw > cfg.maxExportKw\`, the breaker opens to disconnect from the utility grid; evaluate **Island Battery & Hospital Load-Shedding** immediately on this same step to decide whether the disconnected microgrid lands in \`"ISLAND"\` (\`event = "ISLAND_TRIP"\`) or collapses straight to \`"BLACKOUT"\` (\`event = "TRIP_TO_BLACKOUT"\`).
- Otherwise, remain in \`"GRID"\` (\`shedTier = 0, syncDwell = 0, event = "GRID_OK"\`).

**Island Resynchronization vs Battery Load-Shedding**:
- When \`state.mode === "ISLAND"\` at entry:
  - First check battery survival (**Island Battery & Hospital Load-Shedding**): if the battery collapses to \`"BLACKOUT"\`, transition immediately to \`"BLACKOUT"\` (\`event = "SOC_BLACKOUT"\`, overriding \`syncReady\`!).
  - If the island survives: check resynchronization eligibility—requires \`syncReady === true\`, \`gridHz >= cfg.nominalHz\`, AND \`exportKw <= cfg.maxExportKw\`. On an eligible step, increment \`syncDwell\` by 1: if \`syncDwell >= cfg.reqDwell\`, close breaker back to \`mode = "GRID"\` (\`shedTier = 0, syncDwell = 0, event = "RESYNCED"\`); otherwise stay in \`"ISLAND"\` with the battery-determined \`shedTier\` and \`event = "SYNC_DWELL"\`. On any ineligible island step, reset \`syncDwell = 0\` and stay in \`"ISLAND"\` with \`event = "ISLAND_HOLD"\`.

**Island Battery & Hospital Load-Shedding**:
- If \`socPct < cfg.reserveFloor\`: battery collapses to \`"BLACKOUT"\` unconditionally.
- Else if \`socPct < cfg.critSoc\`: if \`hospitalActive === true\`, survive in \`"ISLAND"\` with emergency \`shedTier = 2\`; otherwise collapse to \`"BLACKOUT"\`.
- Else (\`socPct >= cfg.critSoc\`): survive in \`"ISLAND"\` with \`shedTier = (socPct < 50 ? 1 : 0)\`.`,
    oracle(state, tel, cfg) {
      const s = { ...state };
      s.seq += 1;
      const { gridHz, exportKw, socPct, hospitalActive = false, syncReady = false, blackStart = false } = tel;

      function evalIslandBattery() {
        if (socPct < cfg.reserveFloor) return { ok: false, tier: 2 };
        if (socPct < cfg.critSoc) {
          return hospitalActive ? { ok: true, tier: 2 } : { ok: false, tier: 2 };
        }
        return { ok: true, tier: socPct < 50 ? 1 : 0 };
      }

      let nextMode = s.mode;
      let event;

      if (s.mode === 'BLACKOUT') {
        if (blackStart && socPct >= cfg.critSoc) {
          nextMode = 'ISLAND';
          s.shedTier = 1;
          s.syncDwell = 0;
          event = 'BLACK_STARTED';
        } else {
          nextMode = 'BLACKOUT';
          s.shedTier = 2;
          s.syncDwell = 0;
          event = 'BLACKOUT_HOLD';
        }
      } else if (s.mode === 'GRID') {
        if (gridHz < cfg.islandHz || exportKw > cfg.maxExportKw) {
          const bat = evalIslandBattery();
          if (!bat.ok) {
            nextMode = 'BLACKOUT';
            s.shedTier = 2;
            s.syncDwell = 0;
            event = 'TRIP_TO_BLACKOUT';
          } else {
            nextMode = 'ISLAND';
            s.shedTier = bat.tier;
            s.syncDwell = 0;
            event = 'ISLAND_TRIP';
          }
        } else {
          nextMode = 'GRID';
          s.shedTier = 0;
          s.syncDwell = 0;
          event = 'GRID_OK';
        }
      } else {
        // ISLAND
        const bat = evalIslandBattery();
        if (!bat.ok) {
          nextMode = 'BLACKOUT';
          s.shedTier = 2;
          s.syncDwell = 0;
          event = 'SOC_BLACKOUT';
        } else {
          s.shedTier = bat.tier;
          if (syncReady && gridHz >= cfg.nominalHz && exportKw <= cfg.maxExportKw) {
            s.syncDwell += 1;
            if (s.syncDwell >= cfg.reqDwell) {
              nextMode = 'GRID';
              s.shedTier = 0;
              s.syncDwell = 0;
              event = 'RESYNCED';
            } else {
              nextMode = 'ISLAND';
              event = 'SYNC_DWELL';
            }
          } else {
            s.syncDwell = 0;
            nextMode = 'ISLAND';
            event = 'ISLAND_HOLD';
          }
        }
      }

      if (state.mode === 'GRID' && nextMode !== 'GRID') s.islandTrips += 1;
      s.mode = nextMode;
      return { state: s, event };
    },
    mutant(state, tel, cfg) {
      // Mutant evaluates resync BEFORE battery survival in ISLAND and only counts islandTrips when nextMode === 'ISLAND' (missing TRIP_TO_BLACKOUT)
      const s = { ...state };
      s.seq += 1;
      if (s.mode === 'ISLAND' && tel.syncReady && tel.gridHz >= cfg.nominalHz && tel.exportKw <= cfg.maxExportKw) {
        s.syncDwell += 1;
        if (s.syncDwell >= cfg.reqDwell) {
          s.mode = 'GRID'; s.shedTier = 0; s.syncDwell = 0;
          return { state: s, event: 'RESYNCED' };
        }
      }
      const r = cases[4].oracle(state, tel, cfg);
      if (state.mode === 'GRID' && r.state.mode === 'BLACKOUT') r.state.islandTrips = state.islandTrips;
      return r;
    },
    tests() {
      const oneWay = [
        [{ gridHz: 60.0, exportKw: 50, socPct: 80 }],
        [{ gridHz: 58.5, exportKw: 50, socPct: 80 }, { gridHz: 60.0, exportKw: 50, socPct: 80, syncReady: true }, { gridHz: 60.0, exportKw: 50, socPct: 80, syncReady: true }],
        [{ gridHz: 58.5, exportKw: 50, socPct: 40 }, { gridHz: 59.5, exportKw: 50, socPct: 5 }, { gridHz: 60.0, exportKw: 20, socPct: 40, blackStart: true }],
      ];
      const collisions = [
        // Direct trip from GRID to BLACKOUT increments islandTrips; hospitalActive rescues socPct=15 but NOT socPct=8; blackStart rejected at socPct=20 even with hospitalActive!
        [
          { gridHz: 58.5, exportKw: 50, socPct: 8, hospitalActive: true },
          { gridHz: 60.0, exportKw: 20, socPct: 20, hospitalActive: true, blackStart: true },
          { gridHz: 60.0, exportKw: 20, socPct: 60, blackStart: true, syncReady: true },
        ],
        // ISLAND resync overridden by battery collapse when !hospitalActive and socPct < critSoc
        [
          { gridHz: 58.5, exportKw: 50, socPct: 60 },
          { gridHz: 60.0, exportKw: 50, socPct: 60, syncReady: true },
          { gridHz: 60.0, exportKw: 50, socPct: 20, syncReady: true, hospitalActive: false },
        ],
        // ISLAND resync blocked when exportKw > maxExportKw resets syncDwell
        [
          { gridHz: 58.5, exportKw: 50, socPct: 60 },
          { gridHz: 60.0, exportKw: 50, socPct: 60, syncReady: true },
          { gridHz: 60.0, exportKw: 120, socPct: 60, syncReady: true },
          { gridHz: 60.0, exportKw: 50, socPct: 60, syncReady: true },
        ],
      ];
      const rng = makeRng(1005);
      for (let i = 0; i < 140; i++) {
        const seq = [];
        for (let j = 0; j < 6; j++) {
          seq.push({
            gridHz: pick(rng, [58.8, 59.5, 60.0]),
            exportKw: pick(rng, [40, 100, 130]),
            socPct: pick(rng, [5, 15, 35, 70]),
            hospitalActive: rng() < 0.35,
            syncReady: rng() < 0.35,
            blackStart: rng() < 0.25,
          });
        }
        collisions.push(seq);
      }
      return { oneWay, collisions };
    },
  },

  // ==========================================================================
  // 6. drm-offline-license
  // ==========================================================================
  {
    id: 'drm-offline-license',
    fnName: 'stepLicenseGuard',
    initState: { status: 'VALID', leaseUntil: 100, maxSeenTs: 50, tamperStrikes: 0, graceUsed: false, seq: 0 },
    config: { ttl: 100, allowDowngrade: true },
    spec: `Implement \`stepLicenseGuard(state, req, policy)\` in JavaScript. Do not mutate \`state\`; return \`{ state: nextState, grant }\`.

Shapes:
- \`state\`: \`{ status, leaseUntil, maxSeenTs, tamperStrikes, graceUsed, seq }\` (\`status\` in \`"VALID" | "DEGRADED" | "REVOKED"\`)
- \`req\`: \`{ deviceTs, tier, hdcpOk, onlineRenew, emergencyGrace, studioRevoke }\` (\`tier\` in \`"SD" | "UHD"\`; booleans default \`false\`)
- \`policy\`: \`{ ttl, allowDowngrade }\`

Specification:

**Sequence & Studio Watermark Revocation**: Every call increments \`seq\` by 1. If \`req.studioRevoke === true\` OR \`state.status === "REVOKED"\` at entry, \`status\` is permanently \`"REVOKED"\`:
- Even when \`"REVOKED"\` (at entry or via \`studioRevoke\`), if \`req.deviceTs < state.maxSeenTs\`, \`tamperStrikes\` still increments by 1 (and \`maxSeenTs\` never decreases). Once \`state.status === "REVOKED"\` at entry, \`maxSeenTs\` never advances (even if \`studioRevoke\` is true); when \`state.status !== "REVOKED"\` at entry and \`req.studioRevoke === true\` with \`req.deviceTs >= state.maxSeenTs\`, \`maxSeenTs\` updates to \`req.deviceTs\`.
- Return \`grant = req.studioRevoke ? "STUDIO_REVOKED" : "REVOKED_LOCK"\` (no renewal, grace, or playback is ever granted).

**Monotonic Clock Tamper Check**: On non-revoked calls without \`studioRevoke\`:
- If \`req.deviceTs < state.maxSeenTs\`, do NOT update \`maxSeenTs\` or \`leaseUntil\`; increment \`tamperStrikes\` by 1. If updated \`tamperStrikes >= 2\`, set \`status = "REVOKED"\` (\`grant = "TAMPER_REVOKED"\`); otherwise set \`status = "DEGRADED"\` (\`grant = "CLOCK_TAMPER"\`). \`onlineRenew\` and \`emergencyGrace\` cannot bypass clock rollback!
- Otherwise (\`req.deviceTs >= state.maxSeenTs\`), update \`maxSeenTs = req.deviceTs\`.

**Online Renewal vs Offline Lease & Emergency Grace**: On non-revoked, non-rollback calls:
- If \`onlineRenew === true\`: refresh \`leaseUntil = req.deviceTs + policy.ttl\`, reset \`graceUsed = false\`, and restore \`status = "VALID"\` (clearing prior \`"DEGRADED"\` status, though HDCP evaluation below on this same request may degrade it back to \`"DEGRADED"\`!). Then evaluate **HDCP & Output Tier** for playback on this call.
- Else if \`req.deviceTs >= state.leaseUntil\` (expired offline lease):
  - If \`emergencyGrace === true\` and \`!state.graceUsed\`: consume \`graceUsed = true\`, set \`status = "DEGRADED"\`, do NOT extend \`leaseUntil\`, and grant \`"PLAY_SD_GRACE"\` (even if \`req.tier === "UHD"\` or \`!req.hdcpOk\`—SD grace play requires no HDCP and downgrades UHD automatically!).
  - Otherwise reject with \`grant = "LEASE_EXPIRED"\`.

**HDCP & Output Tier** (when lease is unexpired or refreshed via \`onlineRenew\`):
- If \`req.tier === "SD"\` OR \`req.hdcpOk === true\`: return \`grant = (req.tier === "UHD" ? "PLAY_UHD" : "PLAY_SD")\` (keeping current \`status\`).
- Else (\`req.tier === "UHD" && !req.hdcpOk\`): if \`policy.allowDowngrade === true\`, set \`status = "DEGRADED"\` and return \`grant = "PLAY_SD_DOWNGRADED"\`; otherwise reject with \`grant = "HDCP_BLOCKED"\`.`,
    oracle(state, req, policy) {
      const s = { ...state };
      s.seq += 1;
      const {
        deviceTs,
        tier = 'SD',
        hdcpOk = false,
        onlineRenew = false,
        emergencyGrace = false,
        studioRevoke = false,
      } = req;

      if (state.status === 'REVOKED' || studioRevoke) {
        if (deviceTs < s.maxSeenTs) {
          s.tamperStrikes += 1;
        } else if (state.status !== 'REVOKED' && studioRevoke) {
          s.maxSeenTs = deviceTs;
        }
        s.status = 'REVOKED';
        return { state: s, grant: studioRevoke ? 'STUDIO_REVOKED' : 'REVOKED_LOCK' };
      }

      if (deviceTs < s.maxSeenTs) {
        s.tamperStrikes += 1;
        if (s.tamperStrikes >= 2) {
          s.status = 'REVOKED';
          return { state: s, grant: 'TAMPER_REVOKED' };
        }
        s.status = 'DEGRADED';
        return { state: s, grant: 'CLOCK_TAMPER' };
      }

      s.maxSeenTs = deviceTs;

      if (onlineRenew) {
        s.leaseUntil = deviceTs + policy.ttl;
        s.graceUsed = false;
        s.status = 'VALID';
      } else if (deviceTs >= s.leaseUntil) {
        if (emergencyGrace && !s.graceUsed) {
          s.graceUsed = true;
          s.status = 'DEGRADED';
          return { state: s, grant: 'PLAY_SD_GRACE' };
        }
        return { state: s, grant: 'LEASE_EXPIRED' };
      }

      if (tier === 'SD' || hdcpOk) {
        return { state: s, grant: tier === 'UHD' ? 'PLAY_UHD' : 'PLAY_SD' };
      }
      if (policy.allowDowngrade) {
        s.status = 'DEGRADED';
        return { state: s, grant: 'PLAY_SD_DOWNGRADED' };
      }
      return { state: s, grant: 'HDCP_BLOCKED' };
    },
    mutant(state, req, policy) {
      // Mutant processes onlineRenew before clock tamper check and forgets studioRevoke returns STUDIO_REVOKED even when already REVOKED
      const s = { ...state };
      s.seq += 1;
      if (state.status === 'REVOKED') return { state: s, grant: 'REVOKED_LOCK' };
      if (req.onlineRenew && !req.studioRevoke) {
        s.maxSeenTs = req.deviceTs;
        s.leaseUntil = req.deviceTs + policy.ttl;
        s.graceUsed = false;
        s.status = 'VALID';
      }
      return cases[5].oracle(state, req, policy);
    },
    tests() {
      const oneWay = [
        [{ deviceTs: 60, tier: 'SD' }, { deviceTs: 70, tier: 'UHD', hdcpOk: true }],
        [{ deviceTs: 110, tier: 'SD' }, { deviceTs: 115, tier: 'SD', onlineRenew: true }],
        [{ deviceTs: 40, tier: 'SD' }, { deviceTs: 35, tier: 'SD' }],
        [{ deviceTs: 60, tier: 'SD', studioRevoke: true }],
      ];
      const collisions = [
        // Clock tamper + onlineRenew rejected as tamper; already REVOKED + studioRevoke + rollback increments tamperStrikes and returns STUDIO_REVOKED
        [{ deviceTs: 40, tier: 'SD', onlineRenew: true }, { deviceTs: 60, tier: 'SD', studioRevoke: true }, { deviceTs: 50, tier: 'SD', studioRevoke: true }],
        // onlineRenew clears DEGRADED, then UHD without hdcpOk immediately re-degrades on same step!
        [{ deviceTs: 110, tier: 'UHD', emergencyGrace: true }, { deviceTs: 120, tier: 'UHD', hdcpOk: false, onlineRenew: true }],
        // Revoked at entry does not advance maxSeenTs on forward deviceTs
        [{ deviceTs: 60, studioRevoke: true }, { deviceTs: 90, onlineRenew: true }],
      ];
      const rng = makeRng(1006);
      for (let i = 0; i < 140; i++) {
        const seq = [];
        let ts = 50;
        for (let j = 0; j < 6; j++) {
          ts += pick(rng, [-10, 0, 20, 45]);
          seq.push({
            deviceTs: ts,
            tier: pick(rng, ['SD', 'UHD']),
            hdcpOk: rng() < 0.5,
            onlineRenew: rng() < 0.25,
            emergencyGrace: rng() < 0.3,
            studioRevoke: rng() < 0.12,
          });
        }
        collisions.push(seq);
      }
      return { oneWay, collisions };
    },
  },

  // ==========================================================================
  // 7. warehouse-agv-zone
  // ==========================================================================
  {
    id: 'warehouse-agv-zone',
    fnName: 'stepZoneArbiter',
    initState: { occupant: null, curtainDown: false, firePending: false, quarantined: false, preemptions: 0, denials: 0, seq: 0 },
    config: { limpBattery: 15 },
    spec: `Implement \`stepZoneArbiter(state, cmd, cfg)\` in JavaScript. Do not mutate \`state\`; return \`{ state: nextState, status }\`.

Shapes:
- \`state\`: \`{ occupant, curtainDown, firePending, quarantined, preemptions, denials, seq }\` (\`occupant\` is \`null\` or \`{ id, role, hazmat }\`, where \`role\` is \`"STANDARD" | "EMERGENCY"\`)
- \`cmd\`: \`{ action, id, role, hazmat, battery, obstacleFault, fireClear }\` (\`action\` in \`"ENTER" | "EXIT" | "FIRE_ALARM" | "RESET_ZONE"\`; booleans default \`false\`)
- \`cfg\`: \`{ limpBattery }\`

Specification:

**Universal Sequence & Fault Quarantine**: Every call increments \`seq\` by 1. If \`cmd.obstacleFault === true\` on ANY action, \`quarantined\` immediately latches to \`true\` before action handling (if \`action === "ENTER"\`, that \`ENTER\` is denied with \`"QUARANTINED"\` and increments \`denials\`).

**Fire Curtain & Hazmat Containment**:
- On \`action === "FIRE_ALARM"\`: if \`state.occupant !== null && state.occupant.hazmat === true\`, the fire curtain CANNOT drop onto the hazmat vehicle—latch \`firePending = true\` (keeping \`curtainDown = false\` and keeping \`occupant\` inside) and return \`status = "FIRE_DEFERRED_HAZMAT"\`. Otherwise, immediately drop \`curtainDown = true\`, \`firePending = false\`, evict any non-hazmat \`occupant\` (\`occupant = null\`, does NOT count as \`preemptions\`), and return \`status = "CURTAIN_DROPPED"\`.
- Whenever an occupant exits via \`action === "EXIT"\` (\`cmd.id\` must match \`state.occupant?.id\`, else return \`"NOT_OCCUPANT"\` without changing \`occupant\` or curtain state): set \`occupant = null\`; if \`state.firePending === true\`, immediately drop \`curtainDown = true\`, clear \`firePending = false\`, and return \`status = "EXITED_CURTAIN_DROPPED"\`; otherwise return \`status = "EXITED"\`.

**Zone Reset (\`action === "RESET_ZONE"\`)**:
- Requires \`state.occupant === null\` (else return \`"ZONE_OCCUPIED"\`).
- If \`cmd.fireClear === true\`, clears \`curtainDown = false\` and \`firePending = false\`.
- Clears \`quarantined = false\` ONLY if \`cmd.obstacleFault !== true\` AND the resulting \`curtainDown === false && firePending === false\` (cannot clear quarantine while fire curtain is down or pending!). Returns \`status = "ZONE_RESET"\`.

**Zone Entry & Limp-Home Preemption (\`action === "ENTER"\`)**:
- Every refused \`"ENTER"\` increments \`denials\` by 1.
- Entry is refused if \`quarantined\` (\`"QUARANTINED"\`), else if \`curtainDown || firePending\` (\`"FIRE_LOCKOUT"\`—no vehicle, not even \`"EMERGENCY"\` or limp-home, may enter during active or pending fire curtain!).
- Otherwise, if \`state.occupant === null\`, admit \`{ id: cmd.id, role: cmd.role ?? "STANDARD", hazmat: Boolean(cmd.hazmat) }\` and return \`status = "ENTERED"\`.
- If \`state.occupant !== null\`: if \`state.occupant.id === cmd.id\`, update nothing and return \`"ALREADY_IN_ZONE"\` (not a denial!). Otherwise preemption succeeds iff the current occupant has \`!state.occupant.hazmat && state.occupant.role === "STANDARD"\` AND the requester has (\`cmd.role === "EMERGENCY"\` OR \`cmd.battery <= cfg.limpBattery\`): replace \`occupant\` with requester, increment \`preemptions\` by 1, and return \`status = "PREEMPTED"\`. Otherwise refuse entry (\`denials += 1, status = "BUSY"\`).`,
    oracle(state, cmd, cfg) {
      const s = { ...state };
      s.seq += 1;
      if (cmd.obstacleFault === true) s.quarantined = true;

      if (cmd.action === 'FIRE_ALARM') {
        if (s.occupant && s.occupant.hazmat) {
          s.firePending = true;
          return { state: s, status: 'FIRE_DEFERRED_HAZMAT' };
        }
        s.curtainDown = true;
        s.firePending = false;
        s.occupant = null;
        return { state: s, status: 'CURTAIN_DROPPED' };
      }

      if (cmd.action === 'EXIT') {
        if (!s.occupant || s.occupant.id !== cmd.id) {
          return { state: s, status: 'NOT_OCCUPANT' };
        }
        s.occupant = null;
        if (s.firePending) {
          s.curtainDown = true;
          s.firePending = false;
          return { state: s, status: 'EXITED_CURTAIN_DROPPED' };
        }
        return { state: s, status: 'EXITED' };
      }

      if (cmd.action === 'RESET_ZONE') {
        if (s.occupant !== null) {
          return { state: s, status: 'ZONE_OCCUPIED' };
        }
        if (cmd.fireClear === true) {
          s.curtainDown = false;
          s.firePending = false;
        }
        if (cmd.obstacleFault !== true && !s.curtainDown && !s.firePending) {
          s.quarantined = false;
        }
        return { state: s, status: 'ZONE_RESET' };
      }

      // ENTER
      if (s.quarantined) {
        s.denials += 1;
        return { state: s, status: 'QUARANTINED' };
      }
      if (s.curtainDown || s.firePending) {
        s.denials += 1;
        return { state: s, status: 'FIRE_LOCKOUT' };
      }
      const nextOcc = { id: cmd.id, role: cmd.role ?? 'STANDARD', hazmat: Boolean(cmd.hazmat) };
      if (s.occupant === null) {
        s.occupant = nextOcc;
        return { state: s, status: 'ENTERED' };
      }
      if (s.occupant.id === cmd.id) {
        return { state: s, status: 'ALREADY_IN_ZONE' };
      }
      const canPreempt =
        !s.occupant.hazmat &&
        s.occupant.role === 'STANDARD' &&
        (nextOcc.role === 'EMERGENCY' || (typeof cmd.battery === 'number' && cmd.battery <= cfg.limpBattery));
      if (canPreempt) {
        s.occupant = nextOcc;
        s.preemptions += 1;
        return { state: s, status: 'PREEMPTED' };
      }
      s.denials += 1;
      return { state: s, status: 'BUSY' };
    },
    mutant(state, cmd, cfg) {
      // Mutant allows EMERGENCY to preempt a STANDARD hazmat occupant and lets RESET_ZONE clear quarantined while curtainDown
      const s = { ...state };
      s.seq += 1;
      if (cmd.obstacleFault === true) s.quarantined = true;
      if (cmd.action === 'RESET_ZONE' && s.occupant === null) {
        if (cmd.fireClear) { s.curtainDown = false; s.firePending = false; }
        if (!cmd.obstacleFault) s.quarantined = false;
        return { state: s, status: 'ZONE_RESET' };
      }
      return cases[6].oracle(state, cmd, cfg);
    },
    tests() {
      const oneWay = [
        [{ action: 'ENTER', id: 'v1', role: 'STANDARD', battery: 80 }, { action: 'EXIT', id: 'v1' }],
        [{ action: 'FIRE_ALARM' }, { action: 'RESET_ZONE', fireClear: true }],
        [{ action: 'ENTER', id: 'v1', role: 'STANDARD', battery: 80 }, { action: 'ENTER', id: 'v2', role: 'EMERGENCY', battery: 80 }],
      ];
      const collisions = [
        // Hazmat occupant defers fire curtain -> emergency blocked by FIRE_LOCKOUT -> hazmat exits & drops curtain -> RESET_ZONE without fireClear cannot clear obstacle quarantine!
        [
          { action: 'ENTER', id: 'h1', role: 'STANDARD', hazmat: true, battery: 80 },
          { action: 'FIRE_ALARM', obstacleFault: true },
          { action: 'ENTER', id: 'e1', role: 'EMERGENCY', battery: 10 },
          { action: 'EXIT', id: 'h1' },
          { action: 'RESET_ZONE', fireClear: false },
          { action: 'RESET_ZONE', fireClear: true },
        ],
        // Standard hazmat cannot be preempted by limp-home or emergency
        [
          { action: 'ENTER', id: 'h1', role: 'STANDARD', hazmat: true, battery: 80 },
          { action: 'ENTER', id: 'e1', role: 'EMERGENCY', battery: 5 },
        ],
        // RESET_ZONE with fireClear=true AND obstacleFault=true clears fire but keeps quarantined=true
        [
          { action: 'FIRE_ALARM' },
          { action: 'RESET_ZONE', fireClear: true, obstacleFault: true },
        ],
      ];
      const rng = makeRng(1007);
      for (let i = 0; i < 140; i++) {
        const seq = [];
        for (let j = 0; j < 7; j++) {
          seq.push({
            action: pick(rng, ['ENTER', 'ENTER', 'EXIT', 'FIRE_ALARM', 'RESET_ZONE']),
            id: pick(rng, ['v1', 'v2', 'h1']),
            role: pick(rng, ['STANDARD', 'EMERGENCY']),
            hazmat: rng() < 0.3,
            battery: pick(rng, [10, 50, 90]),
            obstacleFault: rng() < 0.15,
            fireClear: rng() < 0.4,
          });
        }
        collisions.push(seq);
      }
      return { oneWay, collisions };
    },
  },

  // ==========================================================================
  // 8. tax-withholding-nexus
  // ==========================================================================
  {
    id: 'tax-withholding-nexus',
    fnName: 'stepWithholding',
    initState: { ytdGross: 0, ytdTax: 0, escrowTotal: 0, formExpiry: 100, graceUsed: false, sanctionLatch: false, seq: 0 },
    config: { treatyPct: 10, statutoryPct: 30, backupPct: 24, graceDays: 30, deMinimisCap: 500 },
    spec: `Implement \`stepWithholding(state, payout, rules)\` in JavaScript. Do not mutate \`state\`; return \`{ state: nextState, receipt }\`.

Shapes:
- \`state\`: \`{ ytdGross, ytdTax, escrowTotal, formExpiry, graceUsed, sanctionLatch, seq }\` (integers/booleans)
- \`payout\`: \`{ gross, day, tinMismatch, sanctioned, renewFormUntil }\` (\`gross\` positive integer >= 1; \`day\` integer; booleans default \`false\`; \`renewFormUntil\` integer or \`null\`)
- \`rules\`: \`{ treatyPct, statutoryPct, backupPct, graceDays, deMinimisCap }\`

Specification:

**Sequence & Form Renewal**: Every call increments \`seq\` by 1. If \`typeof payout.renewFormUntil === "number"\` and \`payout.renewFormUntil > state.formExpiry\` AND \`!(state.sanctionLatch || payout.sanctioned)\`, update \`formExpiry = payout.renewFormUntil\` and reset \`graceUsed = false\` before evaluating the payout.

**Sanctions Freeze**: If \`state.sanctionLatch === true\` OR \`payout.sanctioned === true\`, \`sanctionLatch\` latches permanently to \`true\`, 100% of \`payout.gross\` is diverted to \`escrowTotal\` (\`escrowTotal += gross\`), \`ytdGross\` and \`ytdTax\` are NOT incremented (frozen funds are neither paid nor taxed), and \`receipt\` is \`{ net: 0, tax: 0, escrowed: gross, regime: "SANCTION_ESCROW" }\`.

**Rate Determination (Non-Sanctioned)**:
- If \`payout.tinMismatch === true\`: \`ratePct = rules.backupPct\`, \`regime = "BACKUP_TIN"\` (overrides active treaty form, grace window, AND the de-minimis exemption!).
- Else if \`payout.day <= nextState.formExpiry\`: \`ratePct = rules.treatyPct\`, \`regime = "TREATY"\`.
- Else if \`payout.day <= nextState.formExpiry + rules.graceDays\` AND \`!nextState.graceUsed\`: \`ratePct = rules.treatyPct\`, \`regime = "TREATY_GRACE"\`, and consume \`graceUsed = true\` ONLY IF \`payout.gross > 0\` AND taxable base after de-minimis is \`> 0\` (a zero-tax de-minimis payout during the grace window must NOT burn the one-time grace!).
- Else: \`ratePct = rules.statutoryPct\`, \`regime = "STATUTORY"\`.

**De-Minimis Cap & Marginal Crossing**:
- On non-sanctioned payouts, update \`ytdGross = state.ytdGross + payout.gross\`.
- If \`payout.tinMismatch === true\`, \`taxableBase = payout.gross\`.
- Otherwise, cumulative gross up to \`rules.deMinimisCap\` is exempt:
  - If \`nextState.ytdGross <= rules.deMinimisCap\`, \`taxableBase = 0\` and \`regime = "DE_MINIMIS"\` (remember: \`graceUsed\` is NOT consumed!).
  - Else if \`state.ytdGross < rules.deMinimisCap\` (this payout crosses \`deMinimisCap\`), \`taxableBase = nextState.ytdGross - rules.deMinimisCap\` (only the marginal excess above \`deMinimisCap\` is taxed at \`ratePct\`!).
  - Else (\`state.ytdGross >= rules.deMinimisCap\`), \`taxableBase = payout.gross\`.
- Compute \`tax = Math.floor((taxableBase * ratePct) / 100)\`, add \`tax\` to \`ytdTax\`, and return \`receipt = { net: payout.gross - tax, tax, escrowed: 0, regime }\`.`,
    oracle(state, payout, rules) {
      const s = { ...state };
      s.seq += 1;
      const { gross, day, tinMismatch = false, sanctioned = false, renewFormUntil = null } = payout;

      if (s.sanctionLatch || sanctioned) {
        s.sanctionLatch = true;
        s.escrowTotal += gross;
        return {
          state: s,
          receipt: { net: 0, tax: 0, escrowed: gross, regime: 'SANCTION_ESCROW' },
        };
      }

      if (typeof renewFormUntil === 'number' && renewFormUntil > s.formExpiry) {
        s.formExpiry = renewFormUntil;
        s.graceUsed = false;
      }

      const prevYtd = s.ytdGross;
      s.ytdGross += gross;

      let taxableBase;
      if (tinMismatch) {
        taxableBase = gross;
      } else if (s.ytdGross <= rules.deMinimisCap) {
        taxableBase = 0;
      } else if (prevYtd < rules.deMinimisCap) {
        taxableBase = s.ytdGross - rules.deMinimisCap;
      } else {
        taxableBase = gross;
      }

      let ratePct, regime;
      if (tinMismatch) {
        ratePct = rules.backupPct;
        regime = 'BACKUP_TIN';
      } else if (taxableBase === 0) {
        ratePct = 0;
        regime = 'DE_MINIMIS';
      } else if (day <= s.formExpiry) {
        ratePct = rules.treatyPct;
        regime = 'TREATY';
      } else if (day <= s.formExpiry + rules.graceDays && !s.graceUsed) {
        ratePct = rules.treatyPct;
        regime = 'TREATY_GRACE';
        s.graceUsed = true;
      } else {
        ratePct = rules.statutoryPct;
        regime = 'STATUTORY';
      }

      const tax = Math.floor((taxableBase * ratePct) / 100);
      s.ytdTax += tax;
      return {
        state: s,
        receipt: { net: gross - tax, tax, escrowed: 0, regime },
      };
    },
    mutant(state, payout, rules) {
      // Mutant burns graceUsed even when deMinimis exempts the payout (taxableBase===0) and updates formExpiry even when sanctioned
      const s = { ...state };
      s.seq += 1;
      if (typeof payout.renewFormUntil === 'number' && payout.renewFormUntil > s.formExpiry) {
        s.formExpiry = payout.renewFormUntil; s.graceUsed = false;
      }
      if (s.sanctionLatch || payout.sanctioned) {
        s.sanctionLatch = true; s.escrowTotal += payout.gross;
        return { state: s, receipt: { net: 0, tax: 0, escrowed: payout.gross, regime: 'SANCTION_ESCROW' } };
      }
      if (!payout.tinMismatch && payout.day > s.formExpiry && payout.day <= s.formExpiry + rules.graceDays && !s.graceUsed) {
        s.graceUsed = true;
      }
      return cases[7].oracle(state, payout, rules);
    },
    tests() {
      const oneWay = [
        [{ gross: 200, day: 50 }],
        [{ gross: 600, day: 50 }, { gross: 200, day: 60 }],
        [{ gross: 200, day: 50, sanctioned: true }],
        [{ gross: 200, day: 50, tinMismatch: true }],
      ];
      const collisions = [
        // De-minimis payout during grace window must NOT burn graceUsed, so next crossing payout in grace window gets TREATY_GRACE on marginal excess!
        [{ gross: 300, day: 110 }, { gross: 400, day: 120 }, { gross: 200, day: 125 }],
        // Sanctioned + renewFormUntil ignores form renewal and does not add to ytdGross
        [{ gross: 300, day: 50, sanctioned: true, renewFormUntil: 200 }, { gross: 300, day: 60 }],
        // tinMismatch below deMinimisCap taxes 100% of gross AND still increments ytdGross toward future deMinimis crossings!
        [{ gross: 300, day: 50, tinMismatch: true }, { gross: 300, day: 60, tinMismatch: false }],
      ];
      const rng = makeRng(1008);
      for (let i = 0; i < 140; i++) {
        const seq = [];
        let day = 80;
        for (let j = 0; j < 6; j++) {
          day += pick(rng, [5, 15, 25]);
          seq.push({
            gross: pick(rng, [100, 150, 300, 600]),
            day,
            tinMismatch: rng() < 0.25,
            sanctioned: rng() < 0.12,
            renewFormUntil: rng() < 0.2 ? day + 60 : null,
          });
        }
        collisions.push(seq);
      }
      return { oneWay, collisions };
    },
  },

  // ==========================================================================
  // 9. feature-flag-rollout
  // ==========================================================================
  {
    id: 'feature-flag-rollout',
    fnName: 'stepFlagEval',
    initState: { circuitOpen: false, errorStreak: 0, evals: 0, fallbacks: 0, seq: 0 },
    config: { tripStreak: 3, maxConfigAge: 60, rolloutPct: 30 },
    spec: `Implement \`stepFlagEval(state, ctx, cfg)\` in JavaScript. Do not mutate \`state\`; return \`{ state: nextState, result }\` where \`result\` is \`{ enabled, reason }\`.

Shapes:
- \`state\`: \`{ circuitOpen, errorStreak, evals, fallbacks, seq }\`
- \`ctx\`: \`{ bucket, configAge, cachedVal, allowlisted, prereqMet, regionBlocked, killSwitch, outcomeSignal, manualReset, forceLive }\` (\`bucket\` 0..99; \`outcomeSignal\` in \`"NONE" | "ERROR" | "SUCCESS"\`; booleans default \`false\`)
- \`cfg\`: \`{ tripStreak, maxConfigAge, rolloutPct }\`

Specification:

**Sequence & Telemetry Feedback (Applied Before Flag Evaluation)**:
- Every call increments \`seq\` by 1 and \`evals\` by 1.
- First apply telemetry:
  - If \`ctx.manualReset === true\`: reset \`circuitOpen = false\` and \`errorStreak = 0\` (and if \`ctx.outcomeSignal === "ERROR"\` on the same call, that error immediately increments \`errorStreak\` to \`1\`, tripping \`circuitOpen\` again if \`cfg.tripStreak <= 1\`).
  - Else if \`ctx.outcomeSignal === "ERROR"\`: increment \`errorStreak\` by 1; if \`errorStreak >= cfg.tripStreak\`, latch \`circuitOpen = true\`.
  - Else if \`ctx.outcomeSignal === "SUCCESS"\`: decrement \`errorStreak\` by 1 (minimum \`0\`), WITHOUT closing an already-open \`circuitOpen\`.

**Global Kill-Switch & Circuit Breaker**:
- \`ctx.killSwitch === true\` dominates all other flag rules (including \`allowlisted\`, \`circuitOpen\`, and stale fallback), returning \`{ enabled: false, reason: "KILL_SWITCH" }\`.
- Otherwise, if updated \`circuitOpen === true\`, return \`{ enabled: false, reason: "CIRCUIT_OPEN" }\` (even for \`allowlisted\` users or stale configs!).

**Stale Configuration Fallback**:
- When neither Kill-Switch nor Circuit Breaker tripped, if \`ctx.configAge > cfg.maxConfigAge\` AND \`!ctx.forceLive\`: increment \`fallbacks\` by 1 and return \`{ enabled: Boolean(ctx.cachedVal), reason: "STALE_FALLBACK" }\` (note: stale fallback returns \`cachedVal\` directly without checking \`prereqMet\`, \`allowlisted\`, or \`regionBlocked\`!).
- If \`ctx.forceLive === true\`, evaluate the live rules below even when \`configAge > cfg.maxConfigAge\` (without incrementing \`fallbacks\`).

**Live Targeting & Prerequisite Rules**:
- \`ctx.prereqMet !== true\` forces \`{ enabled: false, reason: "PREREQ_FAILED" }\` (even when \`ctx.allowlisted === true\`!).
- Else if \`ctx.allowlisted === true\`, return \`{ enabled: true, reason: "ALLOWLIST" }\` (allowlisted users bypass \`regionBlocked\` and \`rolloutPct\`).
- Else if \`ctx.regionBlocked === true\`, return \`{ enabled: false, reason: "REGION_BLOCKED" }\`.
- Else if \`ctx.bucket < cfg.rolloutPct\`, return \`{ enabled: true, reason: "ROLLOUT_MATCH" }\`.
- Else return \`{ enabled: false, reason: "ROLLOUT_MISS" }\`.`,
    oracle(state, ctx, cfg) {
      const s = { ...state };
      s.seq += 1;
      s.evals += 1;
      const {
        bucket = 50,
        configAge = 0,
        cachedVal = false,
        allowlisted = false,
        prereqMet = false,
        regionBlocked = false,
        killSwitch = false,
        outcomeSignal = 'NONE',
        manualReset = false,
        forceLive = false,
      } = ctx;

      if (manualReset) {
        s.circuitOpen = false;
        s.errorStreak = 0;
        if (outcomeSignal === 'ERROR') {
          s.errorStreak = 1;
          if (s.errorStreak >= cfg.tripStreak) s.circuitOpen = true;
        }
      } else if (outcomeSignal === 'ERROR') {
        s.errorStreak += 1;
        if (s.errorStreak >= cfg.tripStreak) s.circuitOpen = true;
      } else if (outcomeSignal === 'SUCCESS') {
        if (s.errorStreak > 0) s.errorStreak -= 1;
      }

      if (killSwitch) {
        return { state: s, result: { enabled: false, reason: 'KILL_SWITCH' } };
      }
      if (s.circuitOpen) {
        return { state: s, result: { enabled: false, reason: 'CIRCUIT_OPEN' } };
      }
      if (configAge > cfg.maxConfigAge && !forceLive) {
        s.fallbacks += 1;
        return { state: s, result: { enabled: Boolean(cachedVal), reason: 'STALE_FALLBACK' } };
      }
      if (!prereqMet) {
        return { state: s, result: { enabled: false, reason: 'PREREQ_FAILED' } };
      }
      if (allowlisted) {
        return { state: s, result: { enabled: true, reason: 'ALLOWLIST' } };
      }
      if (regionBlocked) {
        return { state: s, result: { enabled: false, reason: 'REGION_BLOCKED' } };
      }
      if (bucket < cfg.rolloutPct) {
        return { state: s, result: { enabled: true, reason: 'ROLLOUT_MATCH' } };
      }
      return { state: s, result: { enabled: false, reason: 'ROLLOUT_MISS' } };
    },
    mutant(state, ctx, cfg) {
      // Mutant puts allowlisted before prereqMet and skips telemetry update when killSwitch is true
      if (ctx.killSwitch) {
        return { state: { ...state, seq: state.seq + 1, evals: state.evals + 1 }, result: { enabled: false, reason: 'KILL_SWITCH' } };
      }
      return cases[8].oracle(state, ctx, cfg);
    },
    tests() {
      const oneWay = [
        [{ bucket: 10, prereqMet: true }, { bucket: 80, prereqMet: true }],
        [{ bucket: 10, prereqMet: true, killSwitch: true }],
        [{ bucket: 80, prereqMet: true, allowlisted: true }],
        [{ bucket: 10, configAge: 100, cachedVal: true, prereqMet: true }],
      ];
      const collisions = [
        // killSwitch + outcomeSignal ERROR still advances errorStreak and trips circuitOpen for subsequent calls!
        [
          { bucket: 10, prereqMet: true, killSwitch: true, outcomeSignal: 'ERROR' },
          { bucket: 10, prereqMet: true, killSwitch: true, outcomeSignal: 'ERROR' },
          { bucket: 10, prereqMet: true, killSwitch: true, outcomeSignal: 'ERROR' },
          { bucket: 10, prereqMet: true, allowlisted: true },
        ],
        // allowlisted + !prereqMet fails PREREQ_FAILED, UNLESS config is stale without forceLive (which returns STALE_FALLBACK)!
        [
          { bucket: 10, allowlisted: true, prereqMet: false, configAge: 10 },
          { bucket: 10, allowlisted: true, prereqMet: false, configAge: 90, cachedVal: true },
          { bucket: 10, allowlisted: true, prereqMet: false, configAge: 90, cachedVal: true, forceLive: true },
        ],
        // manualReset + outcomeSignal ERROR sets errorStreak=1
        [
          { bucket: 10, prereqMet: true, outcomeSignal: 'ERROR' },
          { bucket: 10, prereqMet: true, outcomeSignal: 'ERROR' },
          { bucket: 10, prereqMet: true, manualReset: true, outcomeSignal: 'ERROR' },
        ],
      ];
      const rng = makeRng(1009);
      for (let i = 0; i < 140; i++) {
        const seq = [];
        for (let j = 0; j < 6; j++) {
          seq.push({
            bucket: pick(rng, [5, 29, 30, 75]),
            configAge: pick(rng, [10, 60, 90]),
            cachedVal: rng() < 0.5,
            allowlisted: rng() < 0.3,
            prereqMet: rng() < 0.6,
            regionBlocked: rng() < 0.25,
            killSwitch: rng() < 0.15,
            outcomeSignal: pick(rng, ['NONE', 'ERROR', 'SUCCESS']),
            manualReset: rng() < 0.18,
            forceLive: rng() < 0.25,
          });
        }
        collisions.push(seq);
      }
      return { oneWay, collisions };
    },
  },

  // ==========================================================================
  // 10. railway-interlocking
  // ==========================================================================
  {
    id: 'railway-interlocking',
    fnName: 'stepInterlocking',
    initState: { aspect: 'RED', routeLocked: false, approachTimer: 0, safetyDrops: 0, seq: 0 },
    config: { approachHold: 3 },
    spec: `Implement \`stepInterlocking(state, ev, cfg)\` in JavaScript. Do not mutate \`state\`; return \`{ state: nextState, notice }\`.

Shapes:
- \`state\`: \`{ aspect, routeLocked, approachTimer, safetyDrops, seq }\` (\`aspect\` in \`"RED" | "PROCEED" | "CALL_ON"\`)
- \`ev\`: \`{ cmd, trackOccupied, approachOccupied, pointsLocked, opposingActive, shuntAuth }\` (\`cmd\` in \`"CLEAR_PROCEED" | "CALL_ON" | "CANCEL" | "TICK"\`; booleans default \`false\`)
- \`cfg\`: \`{ approachHold }\` (integer >= 1)

Specification:

**Universal Sequence & Safety Drop**:
- Every call increments \`seq\` by 1.
- **Continuous Interlocking Guard**: Before executing \`ev.cmd\`, check whether an active non-\`"RED"\` signal (\`state.aspect === "PROCEED" || state.aspect === "CALL_ON"\`) violates continuous safety:
  - \`!ev.pointsLocked\` OR \`ev.opposingActive\` drops BOTH \`"PROCEED"\` and \`"CALL_ON"\` to \`"RED"\`.
  - \`ev.trackOccupied\` drops \`"PROCEED"\` to \`"RED"\` (whereas \`"CALL_ON"\` is permitted on an occupied track!).
  - When this guard drops an active signal to \`"RED"\`: increment \`safetyDrops\` by 1; if the dropped signal was \`"PROCEED"\` AND \`ev.approachOccupied === true\`, latch \`routeLocked = true\` and \`approachTimer = cfg.approachHold\`; else keep \`routeLocked = Boolean(ev.trackOccupied)\` and \`approachTimer = 0\`; return immediately with \`notice = "SAFETY_DROP"\` (do NOT execute \`ev.cmd\` on a step that triggered \`"SAFETY_DROP"\`!).

**Approach Timer & Route Lock Release (\`cmd === "TICK"\`)**:
- When \`state.aspect === "RED"\` (not a \`"SAFETY_DROP"\` step):
  - On \`"TICK"\`, if \`state.approachTimer > 0\`, decrement \`approachTimer\` by 1.
  - Whenever \`state.aspect === "RED"\` on \`"TICK"\`, \`routeLocked\` clears to \`false\` iff updated \`approachTimer === 0\` AND \`!ev.trackOccupied\`; otherwise \`routeLocked\` remains unchanged (a \`"TICK"\` on \`"RED"\` never locks an unlocked route). Return \`notice = "TICK_OK"\`.
- On \`"TICK"\` while \`state.aspect !== "RED"\` (safe active signal), keep \`routeLocked = true\` and return \`notice = "SIGNAL_HELD"\`.

**Signal Cancellation (\`cmd === "CANCEL"\`)**:
- If \`state.aspect === "RED"\`, leave \`aspect = "RED"\` (do not reset an active \`approachTimer\`; if \`approachTimer === 0 && !ev.trackOccupied\`, clear \`routeLocked = false\`) and return \`notice = "ALREADY_RED"\`.
- If \`state.aspect === "PROCEED"\`: set \`aspect = "RED"\`; if \`ev.approachOccupied === true\`, keep \`routeLocked = true\` and set \`approachTimer = cfg.approachHold\` (\`notice = "APPROACH_LOCKED"\`); else set \`approachTimer = 0\`, \`routeLocked = Boolean(ev.trackOccupied)\`, and return \`notice = "CANCELLED_FREE"\`.
- If \`state.aspect === "CALL_ON"\`: set \`aspect = "RED"\`, \`approachTimer = 0\`, \`routeLocked = Boolean(ev.trackOccupied)\` (shunt \`"CALL_ON"\` never starts \`approachTimer\`!), and return \`notice = "CANCELLED_SHUNT"\`.

**Clearing Signals (\`cmd === "CLEAR_PROCEED"\` or \`"CALL_ON"\`)**:
- Both require \`state.aspect === "RED"\`, \`state.approachTimer === 0\`, \`ev.pointsLocked === true\`, and \`!ev.opposingActive\` (else reject with \`notice = "INTERLOCK_DENIED"\`, leaving state unchanged except \`seq\`).
- \`"CLEAR_PROCEED"\` additionally requires \`!ev.trackOccupied\` and \`!state.routeLocked\` (else \`"INTERLOCK_DENIED"\`); when accepted, sets \`aspect = "PROCEED", routeLocked = true, approachTimer = 0, notice = "PROCEED_SET"\`.
- \`"CALL_ON"\` requires \`ev.trackOccupied === true\` AND \`ev.shuntAuth === true\` ( permitted even if \`state.routeLocked === true\`, provided \`state.approachTimer === 0\`!); when accepted, sets \`aspect = "CALL_ON", routeLocked = true, approachTimer = 0, notice = "CALL_ON_SET"\`.`,
    oracle(state, ev, cfg) {
      const s = { ...state };
      s.seq += 1;
      const {
        cmd,
        trackOccupied = false,
        approachOccupied = false,
        pointsLocked = false,
        opposingActive = false,
        shuntAuth = false,
      } = ev;

      // Continuous Interlocking Guard
      if (s.aspect !== 'RED') {
        const unsafe =
          !pointsLocked || opposingActive || (s.aspect === 'PROCEED' && trackOccupied);
        if (unsafe) {
          const wasProceed = s.aspect === 'PROCEED';
          s.aspect = 'RED';
          s.safetyDrops += 1;
          if (wasProceed && approachOccupied) {
            s.routeLocked = true;
            s.approachTimer = cfg.approachHold;
          } else {
            s.routeLocked = Boolean(trackOccupied);
            s.approachTimer = 0;
          }
          return { state: s, notice: 'SAFETY_DROP' };
        }
      }

      if (cmd === 'TICK') {
        if (s.aspect === 'RED') {
          if (s.approachTimer > 0) s.approachTimer -= 1;
          if (s.approachTimer === 0 && !trackOccupied) s.routeLocked = false;
          return { state: s, notice: 'TICK_OK' };
        }
        s.routeLocked = true;
        return { state: s, notice: 'SIGNAL_HELD' };
      }

      if (cmd === 'CANCEL') {
        if (s.aspect === 'RED') {
          if (s.approachTimer === 0 && !trackOccupied) s.routeLocked = false;
          return { state: s, notice: 'ALREADY_RED' };
        }
        if (s.aspect === 'PROCEED') {
          s.aspect = 'RED';
          if (approachOccupied) {
            s.routeLocked = true;
            s.approachTimer = cfg.approachHold;
            return { state: s, notice: 'APPROACH_LOCKED' };
          }
          s.approachTimer = 0;
          s.routeLocked = Boolean(trackOccupied);
          return { state: s, notice: 'CANCELLED_FREE' };
        }
        // CALL_ON
        s.aspect = 'RED';
        s.approachTimer = 0;
        s.routeLocked = Boolean(trackOccupied);
        return { state: s, notice: 'CANCELLED_SHUNT' };
      }

      if (s.aspect !== 'RED' || s.approachTimer !== 0 || !pointsLocked || opposingActive) {
        return { state: s, notice: 'INTERLOCK_DENIED' };
      }

      if (cmd === 'CLEAR_PROCEED') {
        if (trackOccupied || s.routeLocked) {
          return { state: s, notice: 'INTERLOCK_DENIED' };
        }
        s.aspect = 'PROCEED';
        s.routeLocked = true;
        s.approachTimer = 0;
        return { state: s, notice: 'PROCEED_SET' };
      }

      // CALL_ON
      if (!trackOccupied || !shuntAuth) {
        return { state: s, notice: 'INTERLOCK_DENIED' };
      }
      s.aspect = 'CALL_ON';
      s.routeLocked = true;
      s.approachTimer = 0;
      return { state: s, notice: 'CALL_ON_SET' };
    },
    mutant(state, ev, cfg) {
      // Mutant executes CANCEL before continuous safety guard (missing SAFETY_DROP when points unlocked during CANCEL)
      if (ev.cmd === 'CANCEL' && state.aspect !== 'RED') {
        const wasCallOn = state.aspect === 'CALL_ON';
        const s = { ...state, seq: state.seq + 1, aspect: 'RED', approachTimer: (!wasCallOn && ev.approachOccupied) ? cfg.approachHold : 0, routeLocked: Boolean((!wasCallOn && ev.approachOccupied) || ev.trackOccupied) };
        return { state: s, notice: wasCallOn ? 'CANCELLED_SHUNT' : ev.approachOccupied ? 'APPROACH_LOCKED' : 'CANCELLED_FREE' };
      }
      return cases[9].oracle(state, ev, cfg);
    },
    tests() {
      const oneWay = [
        [{ cmd: 'CLEAR_PROCEED', pointsLocked: true }, { cmd: 'TICK', pointsLocked: true }, { cmd: 'CANCEL', pointsLocked: true }],
        [{ cmd: 'CALL_ON', trackOccupied: true, pointsLocked: true, shuntAuth: true }, { cmd: 'CANCEL', trackOccupied: false, pointsLocked: true }],
      ];
      const collisions = [
        // CANCEL while points unlocked triggers SAFETY_DROP (not CANCELLED_FREE!); PROCEED safety drop with approachOccupied sets approachTimer, blocking CALL_ON until timer ticks to 0!
        [
          { cmd: 'CLEAR_PROCEED', pointsLocked: true },
          { cmd: 'CANCEL', pointsLocked: false, approachOccupied: true },
          { cmd: 'CALL_ON', trackOccupied: true, pointsLocked: true, shuntAuth: true },
          { cmd: 'TICK', trackOccupied: true, pointsLocked: true },
          { cmd: 'TICK', trackOccupied: true, pointsLocked: true },
          { cmd: 'TICK', trackOccupied: true, pointsLocked: true },
          { cmd: 'CALL_ON', trackOccupied: true, pointsLocked: true, shuntAuth: true },
        ],
        // CALL_ON cancelled with approachOccupied does NOT start approachTimer, keeping routeLocked=true while trackOccupied, then allows immediate re-CALL_ON!
        [
          { cmd: 'CALL_ON', trackOccupied: true, pointsLocked: true, shuntAuth: true },
          { cmd: 'CANCEL', trackOccupied: true, approachOccupied: true, pointsLocked: true },
          { cmd: 'CALL_ON', trackOccupied: true, pointsLocked: true, shuntAuth: true },
        ],
      ];
      const rng = makeRng(1010);
      for (let i = 0; i < 140; i++) {
        const seq = [];
        for (let j = 0; j < 7; j++) {
          seq.push({
            cmd: pick(rng, ['CLEAR_PROCEED', 'CALL_ON', 'CANCEL', 'TICK', 'TICK']),
            trackOccupied: rng() < 0.35,
            approachOccupied: rng() < 0.35,
            pointsLocked: rng() < 0.75,
            opposingActive: rng() < 0.15,
            shuntAuth: rng() < 0.4,
          });
        }
        collisions.push(seq);
      }
      return { oneWay, collisions };
    },
  },

  // ==========================================================================
  // 11. clinical-dose-guard
  // ==========================================================================
  {
    id: 'clinical-dose-guard',
    fnName: 'stepInfusionGuard',
    initState: { alarmLatched: false, totalMl: 0, lastBolusTs: null, blockedBoluses: 0, seq: 0 },
    config: { maxTotalMl: 100, renalMaxMl: 60, cooldownSec: 30, maxSingleBolus: 25 },
    spec: `Implement \`stepInfusionGuard(state, req, limits)\` in JavaScript. Do not mutate \`state\`; return \`{ state: nextState, delivery }\` where \`delivery\` is \`{ basalDelivered, bolusDelivered, code }\`.

Shapes:
- \`state\`: \`{ alarmLatched, totalMl, lastBolusTs, blockedBoluses, seq }\` (\`lastBolusTs\` is \`null\` or integer)
- \`req\`: \`{ now, basalMl, bolusMl, clinicianOverride, dualSignoff, renalImpaired, lineFault, nurseClear }\` (\`basalMl\` >= 0, \`bolusMl\` >= 0 integers; booleans default \`false\`)
- \`limits\`: \`{ maxTotalMl, renalMaxMl, cooldownSec, maxSingleBolus }\` (\`renalMaxMl < maxTotalMl\`)

Specification:

**Sequence & Line Fault Alarm Latch**:
- Every call increments \`seq\` by 1.
- If \`req.lineFault === true\`, \`alarmLatched\` latches to \`true\` (even if \`req.nurseClear === true\` on the same step!): deliver \`0\` basal and \`0\` bolus (if \`req.bolusMl > 0\`, do NOT increment \`blockedBoluses\` on an alarm latch step—hardware alarm freeze is distinct from bolus policy rejection) and return \`code = "LINE_ALARM"\`.
- If \`state.alarmLatched === true\` and \`req.lineFault !== true\`:
  - Without \`req.nurseClear === true\`, remain latched and return \`{ basalDelivered: 0, bolusDelivered: 0, code: "ALARM_HELD" }\`.
  - With \`req.nurseClear === true\`, clear \`alarmLatched = false\`. However, **no bolus is permitted on the alarm-clearing step**: if \`req.bolusMl > 0\`, increment \`blockedBoluses\` by 1, deliver \`bolusDelivered = 0\`, STILL deliver scheduled \`basalMl\` up to the **Cumulative Ceiling**, and return \`code = "CLEARED_BOLUS_BLOCKED"\`; if \`req.bolusMl === 0\`, deliver scheduled \`basalMl\` up to the **Cumulative Ceiling** and return \`code = "ALARM_CLEARED"\`.

**Cumulative Ceiling & Renal Override**:
- Effective cumulative ceiling is \`ceiling = req.renalImpaired ? limits.renalMaxMl : limits.maxTotalMl\` (renal impairment cap CANNOT be overridden by \`clinicianOverride\` or \`dualSignoff\`!).
- Remaining headroom is \`headroom = Math.max(0, ceiling - state.totalMl)\`. Scheduled \`basalMl\` is ALWAYS allocated from \`headroom\` BEFORE any bolus: \`basalDelivered = Math.min(req.basalMl, headroom)\`, leaving \`remAfterBasal = headroom - basalDelivered\`.

**Bolus Policy, Cooldown & Clinician Override** (on non-alarm, non-\`nurseClear\`-from-latched steps; note \`nurseClear\` when \`state.alarmLatched === false\` is harmless and ignored!):
- If \`req.bolusMl === 0\`: add \`basalDelivered\` to \`totalMl\` and return \`code = (basalDelivered < req.basalMl ? "CEILING_CLAMPED" : "BASAL_ONLY")\`.
- When \`req.bolusMl > 0\` (evaluate rejection guards in exact order: single-bolus cap, then cooldown, then remaining ceiling):
  - Valid clinician override requires BOTH \`req.clinicianOverride === true\` AND \`req.dualSignoff === true\`.
  - Single-bolus cap: without valid clinician override, \`req.bolusMl > limits.maxSingleBolus\` rejects the bolus (\`bolusDelivered = 0, blockedBoluses += 1, code = "BOLUS_OVER_MAX"\`, while \`basalDelivered\` STILL infuses and adds to \`totalMl\`!). With valid clinician override, \`maxSingleBolus\` is bypassed (still subject to \`remAfterBasal\`!).
  - Cooldown check: if \`state.lastBolusTs !== null && req.now - state.lastBolusTs < limits.cooldownSec\` AND no valid clinician override, reject the bolus (\`bolusDelivered = 0, blockedBoluses += 1, code = "COOLDOWN_BLOCKED"\`, while \`basalDelivered\` still infuses!).
  - Ceiling check for eligible bolus: if \`remAfterBasal === 0\`, zero bolus can infuse so reject bolus (\`bolusDelivered = 0, blockedBoluses += 1, code = "CEILING_BLOCKED"\`, \`basalDelivered\` still infuses!); otherwise deliver \`bolusDelivered = Math.min(req.bolusMl, remAfterBasal)\`, add \`basalDelivered + bolusDelivered\` to \`totalMl\`, update \`lastBolusTs = req.now\`, and return \`code = (bolusDelivered < req.bolusMl ? "BOLUS_CLAMPED" : "BOLUS_OK")\`.`,
    oracle(state, req, limits) {
      const s = { ...state };
      s.seq += 1;
      const {
        now,
        basalMl = 0,
        bolusMl = 0,
        clinicianOverride = false,
        dualSignoff = false,
        renalImpaired = false,
        lineFault = false,
        nurseClear = false,
      } = req;

      const ceiling = renalImpaired ? limits.renalMaxMl : limits.maxTotalMl;
      const headroom = Math.max(0, ceiling - s.totalMl);

      if (lineFault) {
        s.alarmLatched = true;
        return { state: s, delivery: { basalDelivered: 0, bolusDelivered: 0, code: 'LINE_ALARM' } };
      }

      if (s.alarmLatched) {
        if (!nurseClear) {
          return { state: s, delivery: { basalDelivered: 0, bolusDelivered: 0, code: 'ALARM_HELD' } };
        }
        s.alarmLatched = false;
        const basalDelivered = Math.min(basalMl, headroom);
        s.totalMl += basalDelivered;
        if (bolusMl > 0) {
          s.blockedBoluses += 1;
          return { state: s, delivery: { basalDelivered, bolusDelivered: 0, code: 'CLEARED_BOLUS_BLOCKED' } };
        }
        return { state: s, delivery: { basalDelivered, bolusDelivered: 0, code: 'ALARM_CLEARED' } };
      }

      const basalDelivered = Math.min(basalMl, headroom);
      const remAfterBasal = headroom - basalDelivered;

      if (bolusMl === 0) {
        s.totalMl += basalDelivered;
        return {
          state: s,
          delivery: {
            basalDelivered,
            bolusDelivered: 0,
            code: basalDelivered < basalMl ? 'CEILING_CLAMPED' : 'BASAL_ONLY',
          },
        };
      }

      const validOverride = clinicianOverride && dualSignoff;
      if (!validOverride && bolusMl > limits.maxSingleBolus) {
        s.totalMl += basalDelivered;
        s.blockedBoluses += 1;
        return { state: s, delivery: { basalDelivered, bolusDelivered: 0, code: 'BOLUS_OVER_MAX' } };
      }

      if (!validOverride && s.lastBolusTs !== null && now - s.lastBolusTs < limits.cooldownSec) {
        s.totalMl += basalDelivered;
        s.blockedBoluses += 1;
        return { state: s, delivery: { basalDelivered, bolusDelivered: 0, code: 'COOLDOWN_BLOCKED' } };
      }

      if (remAfterBasal === 0) {
        s.totalMl += basalDelivered;
        s.blockedBoluses += 1;
        return { state: s, delivery: { basalDelivered, bolusDelivered: 0, code: 'CEILING_BLOCKED' } };
      }

      const bolusDelivered = Math.min(bolusMl, remAfterBasal);
      s.totalMl += basalDelivered + bolusDelivered;
      s.lastBolusTs = now;
      return {
        state: s,
        delivery: {
          basalDelivered,
          bolusDelivered,
          code: bolusDelivered < bolusMl ? 'BOLUS_CLAMPED' : 'BOLUS_OK',
        },
      };
    },
    mutant(state, req, limits) {
      // Mutant skips basal infusion when bolus is rejected for cooldown and blocks bolus when nurseClear=true even though alarmLatched was false!
      if (req.nurseClear && !state.alarmLatched && req.bolusMl > 0) {
        const s = { ...state, seq: state.seq + 1, blockedBoluses: state.blockedBoluses + 1, totalMl: state.totalMl + req.basalMl };
        return { state: s, delivery: { basalDelivered: req.basalMl, bolusDelivered: 0, code: 'CLEARED_BOLUS_BLOCKED' } };
      }
      return cases[10].oracle(state, req, limits);
    },
    tests() {
      const oneWay = [
        [{ now: 10, basalMl: 5, bolusMl: 0 }],
        [{ now: 10, basalMl: 5, bolusMl: 15 }, { now: 50, basalMl: 5, bolusMl: 15 }],
        [{ now: 10, basalMl: 5, bolusMl: 0, lineFault: true }, { now: 20, basalMl: 5, bolusMl: 0, nurseClear: true }],
      ];
      const collisions = [
        // nurseClear when NOT alarmLatched allows bolus normally; cooldown rejection still delivers basalMl; clinicianOverride+dualSignoff bypasses cooldown & maxSingleBolus but still clamps at renalMaxMl!
        [
          { now: 10, basalMl: 5, bolusMl: 15, nurseClear: true },
          { now: 20, basalMl: 10, bolusMl: 10 },
          { now: 25, basalMl: 10, bolusMl: 40, clinicianOverride: true, dualSignoff: true, renalImpaired: true },
          { now: 30, basalMl: 5, bolusMl: 10, clinicianOverride: true, dualSignoff: true, renalImpaired: true },
        ],
        // lineFault + nurseClear on same step latches alarm; next step nurseClear + bolus blocks bolus while delivering basal clamped to renal cap
        [
          { now: 10, basalMl: 55, bolusMl: 0 },
          { now: 15, basalMl: 5, bolusMl: 10, lineFault: true, nurseClear: true },
          { now: 20, basalMl: 10, bolusMl: 10, nurseClear: true, renalImpaired: true },
        ],
      ];
      const rng = makeRng(1011);
      for (let i = 0; i < 140; i++) {
        const seq = [];
        let now = 0;
        for (let j = 0; j < 6; j++) {
          now += pick(rng, [5, 15, 35]);
          seq.push({
            now,
            basalMl: pick(rng, [0, 5, 15]),
            bolusMl: pick(rng, [0, 10, 30]),
            clinicianOverride: rng() < 0.3,
            dualSignoff: rng() < 0.4,
            renalImpaired: rng() < 0.35,
            lineFault: rng() < 0.15,
            nurseClear: rng() < 0.25,
          });
        }
        collisions.push(seq);
      }
      return { oneWay, collisions };
    },
  },

  // ==========================================================================
  // 12. cloud-spot-evictor
  // ==========================================================================
  {
    id: 'cloud-spot-evictor',
    fnName: 'stepEvictionController',
    initState: { cordoned: false, replicas: 3, evicted: 0, denied: 0, pdbBreaches: 0, seq: 0 },
    config: { pdbMin: 2, requireCordonSpot: true },
    spec: `Implement \`stepEvictionController(state, ev, policy)\` in JavaScript. Do not mutate \`state\`; return \`{ state: nextState, verdict }\`.

Shapes:
- \`state\`: \`{ cordoned, replicas, evicted, denied, pdbBreaches, seq }\`
- \`ev\`: \`{ kind, slaProtected, graceExpired, quorumStateful, backedUp, allowOnCordoned }\` (\`kind\` in \`"SPOT_RECLAIM" | "NODE_DRAIN" | "KERNEL_PANIC" | "REPLICA_READY" | "UNCORDON"\`; booleans default \`false\`)
- \`policy\`: \`{ pdbMin, requireCordonSpot }\`

Specification:

**Universal Sequence, Uncordon & Replica Scale-Up**:
- Every call increments \`seq\` by 1.
- \`"UNCORDON"\` sets \`cordoned = false\` and returns \`verdict = "UNCORDONED"\`.
- \`"REPLICA_READY"\`: if \`state.cordoned === true\` and \`!ev.allowOnCordoned\`, reject scale-up (do NOT increment \`denied\`—\`denied\` counts rejected *evictions* only!) with \`verdict = "CORDON_BLOCKED_SCALE"\`; otherwise increment \`replicas += 1\` and return \`verdict = "SCALED_UP"\`.

**Auto-Cordon Side Effect on Drain & Panic**:
- On \`"NODE_DRAIN"\` or \`"KERNEL_PANIC"\`, \`cordoned\` immediately becomes \`true\` at the start of the step—**even if the eviction itself is subsequently denied** (e.g. for \`replicas === 0\`, SLA protection, PDB floor, or unbacked quorum last replica)! \`"SPOT_RECLAIM"\` never modifies \`cordoned\`.

**Eviction Guards (\`"SPOT_RECLAIM"\`, \`"NODE_DRAIN"\`, \`"KERNEL_PANIC"\`)**:
- Every denied eviction request increments \`denied\` by 1 and leaves \`replicas\` unchanged.
- If \`state.replicas <= 0\`, deny with \`verdict = "NO_REPLICAS"\`.
- **Quorum Last-Replica Guard**: If \`ev.quorumStateful === true\` AND \`state.replicas === 1\` AND \`!ev.backedUp\`, deny with \`verdict = "QUORUM_PROTECTED"\` (this data-loss guard blocks ALL eviction kinds, including \`"KERNEL_PANIC"\`!).
- **Kernel Panic Override**: When not blocked by \`NO_REPLICAS\` or \`QUORUM_PROTECTED\`, \`"KERNEL_PANIC"\` overrides Cordon requirements, \`slaProtected\`, AND the \`policy.pdbMin\` floor: decrement \`replicas -= 1\`, increment \`evicted += 1\`, and if the resulting \`nextState.replicas < policy.pdbMin\`, also increment \`pdbBreaches += 1\`; return \`verdict = "PANIC_EVICTED"\`.
- **Spot Reclaim vs Node Drain Rules**:
  - \`"SPOT_RECLAIM"\`: if \`policy.requireCordonSpot && !state.cordoned\`, deny with \`"SPOT_NEEDS_CORDON"\`; else if \`ev.slaProtected\`, deny with \`"SLA_BLOCKED"\` (\`graceExpired\` does NOT unlock spot reclaim of SLA pods!).
  - \`"NODE_DRAIN"\`: if \`ev.slaProtected && !ev.graceExpired\`, deny with \`"SLA_GRACE_WAIT"\`.
  - **PDB Floor** (applies to both \`"SPOT_RECLAIM"\` and \`"NODE_DRAIN"\` once eligible above): if \`state.replicas - 1 < policy.pdbMin\`, deny with \`"PDB_BLOCKED"\`; otherwise decrement \`replicas -= 1\`, increment \`evicted += 1\`, and return \`verdict = "EVICTED"\`.`,
    oracle(state, ev, policy) {
      const s = { ...state };
      s.seq += 1;
      const {
        kind,
        slaProtected = false,
        graceExpired = false,
        quorumStateful = false,
        backedUp = false,
        allowOnCordoned = false,
      } = ev;

      if (kind === 'UNCORDON') {
        s.cordoned = false;
        return { state: s, verdict: 'UNCORDONED' };
      }

      if (kind === 'REPLICA_READY') {
        if (s.cordoned && !allowOnCordoned) {
          return { state: s, verdict: 'CORDON_BLOCKED_SCALE' };
        }
        s.replicas += 1;
        return { state: s, verdict: 'SCALED_UP' };
      }

      if (kind === 'NODE_DRAIN' || kind === 'KERNEL_PANIC') {
        s.cordoned = true;
      }

      if (s.replicas <= 0) {
        s.denied += 1;
        return { state: s, verdict: 'NO_REPLICAS' };
      }

      if (quorumStateful && s.replicas === 1 && !backedUp) {
        s.denied += 1;
        return { state: s, verdict: 'QUORUM_PROTECTED' };
      }

      if (kind === 'KERNEL_PANIC') {
        s.replicas -= 1;
        s.evicted += 1;
        if (s.replicas < policy.pdbMin) s.pdbBreaches += 1;
        return { state: s, verdict: 'PANIC_EVICTED' };
      }

      if (kind === 'SPOT_RECLAIM') {
        if (policy.requireCordonSpot && !s.cordoned) {
          s.denied += 1;
          return { state: s, verdict: 'SPOT_NEEDS_CORDON' };
        }
        if (slaProtected) {
          s.denied += 1;
          return { state: s, verdict: 'SLA_BLOCKED' };
        }
      } else if (kind === 'NODE_DRAIN') {
        if (slaProtected && !graceExpired) {
          s.denied += 1;
          return { state: s, verdict: 'SLA_GRACE_WAIT' };
        }
      }

      if (s.replicas - 1 < policy.pdbMin) {
        s.denied += 1;
        return { state: s, verdict: 'PDB_BLOCKED' };
      }

      s.replicas -= 1;
      s.evicted += 1;
      return { state: s, verdict: 'EVICTED' };
    },
    mutant(state, ev, policy) {
      // Mutant forgets auto-cordon when NODE_DRAIN is denied by SLA_GRACE_WAIT and lets KERNEL_PANIC bypass QUORUM_PROTECTED
      const s = { ...state };
      s.seq += 1;
      if (ev.kind === 'NODE_DRAIN' && ev.slaProtected && !ev.graceExpired && s.replicas > 0) {
        s.denied += 1;
        return { state: s, verdict: 'SLA_GRACE_WAIT' };
      }
      return cases[11].oracle(state, ev, policy);
    },
    tests() {
      const oneWay = [
        [{ kind: 'NODE_DRAIN' }, { kind: 'UNCORDON' }],
        [{ kind: 'REPLICA_READY' }],
        [{ kind: 'SPOT_RECLAIM' }],
      ];
      const collisions = [
        // Denied NODE_DRAIN (due to SLA_GRACE_WAIT) still cordons node -> enabling subsequent non-SLA SPOT_RECLAIM & blocking REPLICA_READY without allowOnCordoned!
        [
          { kind: 'NODE_DRAIN', slaProtected: true, graceExpired: false },
          { kind: 'REPLICA_READY', allowOnCordoned: false },
          { kind: 'SPOT_RECLAIM', slaProtected: false },
        ],
        // KERNEL_PANIC overrides PDB (incrementing pdbBreaches) down to 1 replica, then blocked by QUORUM_PROTECTED when !backedUp, then succeeds when backedUp!
        [
          { kind: 'KERNEL_PANIC', slaProtected: true },
          { kind: 'KERNEL_PANIC', slaProtected: true },
          { kind: 'KERNEL_PANIC', quorumStateful: true, backedUp: false },
          { kind: 'KERNEL_PANIC', quorumStateful: true, backedUp: true },
          { kind: 'KERNEL_PANIC' },
        ],
      ];
      const rng = makeRng(1012);
      for (let i = 0; i < 140; i++) {
        const seq = [];
        for (let j = 0; j < 7; j++) {
          seq.push({
            kind: pick(rng, ['SPOT_RECLAIM', 'NODE_DRAIN', 'KERNEL_PANIC', 'REPLICA_READY', 'UNCORDON']),
            slaProtected: rng() < 0.35,
            graceExpired: rng() < 0.4,
            quorumStateful: rng() < 0.35,
            backedUp: rng() < 0.4,
            allowOnCordoned: rng() < 0.3,
          });
        }
        collisions.push(seq);
      }
      return { oneWay, collisions };
    },
  },
];

export const caseMap = new Map(cases.map(c => [c.id, c]));
export const taskIds = cases.map(c => c.id);
