// Twelve happy-path-first multi-column stateful JavaScript reducers for the
// Epistemic Action Draft-Then-Refactor study (Kirsh & Maglio 1994; Schon 1983).
// Every task has:
// - 5 paragraphs in natural happy-path-first order (normal flow -> secondary mode ->
//   entry-level physical update -> orthogonal cross-cutting strike counter ->
//   dominating safety latch with narrow carve-out and multi-guard reset)
// - integer-only state arithmetic (zero floating-point ambiguity)
// - an independent reference oracle and a seeded early-return / primacy mutant
//   that passes 100% of 1-way sequences while failing 2-way+ collision sequences.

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
  // 1. autoclave-steam-sterilizer
  // ==========================================================================
  {
    id: 'autoclave-steam-sterilizer',
    fnName: 'stepAutoclave',
    initState: { seq: 0, phase: 'HEAT', tempC: 105, sterilizeTicks: 0, wetStrikes: 0, bioLock: false },
    config: { targetC: 134, maxStepC: 12, holdTicks: 3, maxDrainPct: 75 },
    spec: `Implement \`stepAutoclave(state, cycle, cfg)\` (do not mutate \`state\`; return \`{ state: nextState, out }\`).

State: \`{ seq, phase, tempC, sterilizeTicks, wetStrikes, bioLock }\` (\`phase\` in \`"HEAT" | "STERILIZE" | "DRY" | "VAC_PURGE" | "BIO_LOCK"\`).
Config: \`{ targetC, maxStepC, holdTicks, maxDrainPct }\`.
Cycle input: \`{ steamAddC = 0, jacketLossC = 0, condensatePct = 0, vacPulse = false, doorUnseal = false, bioKeyReset = false }\`.

In normal \`"HEAT"\` or \`"STERILIZE"\` operation, after applying jacket heat loss (\`cooledC\`, defined below), add \`gain = Math.max(0, Math.min(steamAddC, cfg.maxStepC, Math.max(0, cfg.targetC - cooledC)))\` so \`tempC = cooledC + gain\`. If the step started in \`"STERILIZE"\` and \`tempC >= cfg.targetC\`, increment \`sterilizeTicks += 1\`: once \`sterilizeTicks >= cfg.holdTicks\`, transition \`phase = "DRY"\` (\`out: "STERILIZE_COMPLETE"\`), otherwise remain in \`"STERILIZE"\` (\`out: "STERILIZING"\`). If the step started in \`"STERILIZE"\` and \`tempC < cfg.targetC\`, exposure was interrupted so reset \`sterilizeTicks = 0, phase = "HEAT"\` (\`out: "TEMP_SAG_REHEAT"\`). From \`"HEAT"\`, reaching \`tempC >= cfg.targetC\` enters \`phase = "STERILIZE", sterilizeTicks = 0\` (\`out: "ENTER_STERILIZE"\`), else stays \`"HEAT"\` (\`out: "HEATING"\`). In \`"DRY"\`, steam injection is off (\`tempC = cooledC\`, \`phase = "DRY"\`, \`out: "DRYING"\`).

When \`vacPulse === true\`, active vacuum extraction sets \`phase = "VAC_PURGE", tempC = cooledC\` (no steam added) and resets \`sterilizeTicks = 0\`, returning \`out: "VAC_PULSE"\` (when \`vacPulse === false\` on a later step after \`"VAC_PURGE"\`, normal heating resumes as if starting from \`"HEAT"\`).

Every call increments \`seq += 1\` and computes start-of-step jacket cooling \`cooledC = Math.max(90, state.tempC - jacketLossC)\` before evaluating faults, vacuum pulses, or heating.

Across all unlatched steps (\`!state.bioLock\` at entry), monitor condensate saturation before mode logic: if \`condensatePct > cfg.maxDrainPct\`, increment \`wetStrikes += 1\`; otherwise (\`condensatePct <= cfg.maxDrainPct\`), \`wetStrikes\` decays by 1 (\`Math.max(0, state.wetStrikes - 1)\`) ONLY when \`vacPulse === true\` (normal \`HEAT/STERILIZE/DRY\` steps leave \`wetStrikes\` unchanged when \`condensatePct <= cfg.maxDrainPct\`). If \`condensatePct > cfg.maxDrainPct\` during \`"STERILIZE"\` or \`"HEAT"\` (and \`!vacPulse\`), wet steam blocks temperature gain for that step (\`tempC = cooledC, sterilizeTicks = 0, phase = "HEAT", out: "WET_STEAM_HOLD"\`, unless escalated to \`BIO_LOCK\` below).

Bio-containment interlock dominates all modes and \`vacPulse\`: if \`doorUnseal === true && (cooledC > 100 || state.sterilizeTicks < cfg.holdTicks && state.phase !== "DRY")\` OR (unlatched updated \`wetStrikes >= 3\`), immediately latch \`bioLock = true, phase = "BIO_LOCK", tempC = cooledC, sterilizeTicks = 0\` and return \`out: "BIO_CONTAINMENT_TRIP"\` (narrow carve-out: opening \`doorUnseal === true\` when already in \`state.phase === "DRY"\` AND \`cooledC <= 100\` and \`!state.bioLock\` is a valid finished-load unload—provided updated \`wetStrikes < 3\`, it keeps \`phase = "DRY", tempC = cooledC, wetStrikes = 0\` and returns \`out: "UNLOAD_READY"\`!). While \`state.bioLock === true\` at entry, \`tempC\` updates to \`cooledC\`, \`phase\` stays \`"BIO_LOCK"\`, \`sterilizeTicks\` stays \`0\`, and \`wetStrikes\` does not change, returning \`out: "CHAMBER_SEALED"\` unless \`bioKeyReset === true && vacPulse === true && !doorUnseal && cooledC <= 100 && condensatePct <= cfg.maxDrainPct\`, which clears \`bioLock = false, wetStrikes = 0, sterilizeTicks = 0, phase = "VAC_PURGE", tempC = cooledC\` (\`out: "BIO_RESET_PURGE"\`).`,
    oracle(state, cycle, cfg) {
      const s = structuredClone(state);
      s.seq += 1;
      const addC = cycle.steamAddC ?? 0;
      const lossC = cycle.jacketLossC ?? 0;
      const cond = cycle.condensatePct ?? 0;
      const vac = Boolean(cycle.vacPulse);
      const door = Boolean(cycle.doorUnseal);
      const reset = Boolean(cycle.bioKeyReset);

      const cooledC = Math.max(90, s.tempC - lossC);
      s.tempC = cooledC;

      if (s.bioLock) {
        s.phase = 'BIO_LOCK';
        s.sterilizeTicks = 0;
        if (reset && vac && !door && cooledC <= 100 && cond <= cfg.maxDrainPct) {
          s.bioLock = false;
          s.wetStrikes = 0;
          s.phase = 'VAC_PURGE';
          return { state: s, out: 'BIO_RESET_PURGE' };
        }
        return { state: s, out: 'CHAMBER_SEALED' };
      }

      const highWet = cond > cfg.maxDrainPct;
      if (highWet) {
        s.wetStrikes += 1;
      } else if (vac) {
        s.wetStrikes = Math.max(0, s.wetStrikes - 1);
      }

      const validUnload = door && s.phase === 'DRY' && cooledC <= 100;
      if ((door && !validUnload) || s.wetStrikes >= 3) {
        s.bioLock = true;
        s.phase = 'BIO_LOCK';
        s.sterilizeTicks = 0;
        return { state: s, out: 'BIO_CONTAINMENT_TRIP' };
      }

      if (validUnload) {
        s.phase = 'DRY';
        s.wetStrikes = 0;
        return { state: s, out: 'UNLOAD_READY' };
      }

      if (vac) {
        s.phase = 'VAC_PURGE';
        s.sterilizeTicks = 0;
        return { state: s, out: 'VAC_PULSE' };
      }

      if (s.phase === 'DRY') {
        return { state: s, out: 'DRYING' };
      }

      if (highWet) {
        s.phase = 'HEAT';
        s.sterilizeTicks = 0;
        return { state: s, out: 'WET_STEAM_HOLD' };
      }

      const startedSterilize = s.phase === 'STERILIZE';
      const gain = Math.max(0, Math.min(addC, cfg.maxStepC, Math.max(0, cfg.targetC - cooledC)));
      s.tempC = cooledC + gain;

      if (startedSterilize) {
        if (s.tempC >= cfg.targetC) {
          s.sterilizeTicks += 1;
          if (s.sterilizeTicks >= cfg.holdTicks) {
            s.phase = 'DRY';
            return { state: s, out: 'STERILIZE_COMPLETE' };
          }
          return { state: s, out: 'STERILIZING' };
        }
        s.sterilizeTicks = 0;
        s.phase = 'HEAT';
        return { state: s, out: 'TEMP_SAG_REHEAT' };
      }

      if (s.tempC >= cfg.targetC) {
        s.phase = 'STERILIZE';
        s.sterilizeTicks = 0;
        return { state: s, out: 'ENTER_STERILIZE' };
      }
      s.phase = 'HEAT';
      return { state: s, out: 'HEATING' };
    },
    mutant(state, cycle, cfg) {
      // Early-return vacPulse before wetStrikes update and doorUnseal check
      const s = structuredClone(state);
      s.seq += 1;
      const cooledC = Math.max(90, s.tempC - (cycle.jacketLossC ?? 0));
      s.tempC = cooledC;
      if (cycle.vacPulse && !s.bioLock) {
        s.phase = 'VAC_PURGE';
        s.sterilizeTicks = 0;
        return { state: s, out: 'VAC_PULSE' };
      }
      return this.oracle(state, cycle, cfg);
    },
    tests() {
      const oneWay = [
        [{ steamAddC: 12 }, { steamAddC: 12 }, { steamAddC: 12 }, { steamAddC: 0 }, { steamAddC: 0 }, { steamAddC: 0 }],
        [{ vacPulse: true }, { steamAddC: 10 }],
        [{ doorUnseal: true }],
      ];
      const collisions = [];
      const rng = makeRng(9101);
      for (let i = 0; i < 140; i++) {
        const seq = [];
        for (let j = 0; j < 7; j++) {
          seq.push({
            steamAddC: pick(rng, [0, 12, 20]),
            jacketLossC: pick(rng, [0, 5, 25]),
            condensatePct: pick(rng, [30, 85]),
            vacPulse: rng() < 0.3,
            doorUnseal: rng() < 0.2,
            bioKeyReset: rng() < 0.25,
          });
        }
        collisions.push(seq);
      }
      return { oneWay, collisions };
    },
  },

  // ==========================================================================
  // 2. subsea-blowout-preventer
  // ==========================================================================
  {
    id: 'subsea-blowout-preventer',
    fnName: 'stepBopStack',
    initState: { seq: 0, ramState: 'OPEN', accPsi: 2600, kickStrikes: 0, shearLatched: false },
    config: { minOpPsi: 1800, maxPsi: 3000, chargePsi: 350, annularCostPsi: 400, shearCostPsi: 900, kickLimitBpm: 15 },
    spec: `Implement \`stepBopStack(state, sig, cfg)\` (do not mutate \`state\`; return \`{ state: nextState, status }\`).

State: \`{ seq, ramState, accPsi, kickStrikes, shearLatched }\` (\`ramState\` in \`"OPEN" | "ANNULAR_CLOSED" | "PIPE_RAM_CLOSED" | "BLIND_SHEARED"\`).
Config: \`{ minOpPsi, maxPsi, chargePsi, annularCostPsi, shearCostPsi, kickLimitBpm }\`.
Signal: \`{ cmd = "HOLD", pumpOnline = true, leakPsi = 0, diffFlowBpm = 0, toolJointInStack = false, deadmanLoss = false, rovOverrideReset = false }\` (\`cmd\` in \`"HOLD" | "OPEN_ALL" | "CLOSE_ANNULAR" | "CLOSE_PIPE" | "SHEAR"\`).

During normal drilling control, \`"HOLD"\` preserves the current \`ramState\` (\`status: "STACK_HOLD"\`). \`"CLOSE_ANNULAR"\` closes the elastomer seal around drill pipe if \`ramState === "OPEN"\` by spending \`cfg.annularCostPsi\` from accumulator pressure (\`accPsi -= cfg.annularCostPsi\`, \`ramState = "ANNULAR_CLOSED"\`, \`status: "ANNULAR_SEALED"\`; if already \`"ANNULAR_CLOSED"\` or \`"PIPE_RAM_CLOSED"\`, it holds without spending extra pressure, \`status: "ALREADY_SEALED"\`). \`"CLOSE_PIPE"\` closes steel pipe rams (from \`"OPEN"\` or \`"ANNULAR_CLOSED"\`) by spending \`cfg.annularCostPsi\` unless \`toolJointInStack === true\`, in which case closing steel pipe rams on a tool joint is blocked—if \`ramState === "OPEN"\`, automatically fall back to \`"ANNULAR_CLOSED"\` spending \`cfg.annularCostPsi\` (\`status: "JOINT_ANNULAR_FALLBACK"\`), or if already \`"ANNULAR_CLOSED"\` stay \`"ANNULAR_CLOSED"\` spending \`0\` (\`status: "JOINT_HOLD_ANNULAR"\`); when \`!toolJointInStack\`, set \`ramState = "PIPE_RAM_CLOSED"\` (spending \`cfg.annularCostPsi\` only if \`ramState !== "PIPE_RAM_CLOSED"\`, \`status: "PIPE_RAM_SEALED"\`). \`"OPEN_ALL"\` opens rams (\`ramState = "OPEN"\`, spending \`0\`, \`status: "STACK_OPENED"\`) provided \`diffFlowBpm <= 0\`; if \`diffFlowBpm > 0\`, refuse to open into a flowing well (\`status: "WELL_FLOW_BLOCK"\`).

Low hydraulic accumulator guard: after applying start-of-step charge/leak (\`basePsi\`, defined below), if \`basePsi < cfg.minOpPsi\`, normal \`"CLOSE_ANNULAR"\`, \`"CLOSE_PIPE"\`, and \`"OPEN_ALL"\` cannot actuate and leave \`ramState\` and \`accPsi = basePsi\` unchanged (\`status: "LOW_ACC_PRESSURE"\`), except emergency shear rules below still fire down to \`cfg.shearCostPsi\`.

Every call increments \`seq += 1\` and updates accumulator pressure at step entry before any counter or command: \`charged = pumpOnline ? Math.min(cfg.maxPsi, state.accPsi + cfg.chargePsi) : state.accPsi\`, then \`basePsi = Math.max(0, charged - leakPsi)\`, setting \`accPsi = basePsi\`.

On every unlatched step (\`!state.shearLatched\` at entry), evaluate kick differential telemetry before low-pressure holds or command dispatch: if \`diffFlowBpm > cfg.kickLimitBpm\`, increment \`kickStrikes += 1\`; if \`diffFlowBpm <= 0\` AND \`state.ramState !== "OPEN"\`, reset \`kickStrikes = 0\` (otherwise leave \`kickStrikes\` unchanged).

Blind-shear emergency shut-in dominates all commands, \`toolJointInStack\`, and \`minOpPsi\`: if \`cmd === "SHEAR"\` OR \`deadmanLoss === true\` OR (unlatched updated \`kickStrikes >= 3\`), attempt blind-shear actuation: if \`basePsi >= cfg.shearCostPsi\`, spend \`accPsi = basePsi - cfg.shearCostPsi\`, latch \`shearLatched = true, ramState = "BLIND_SHEARED"\`, and return \`status: "BLIND_SHEAR_FIRED"\`; if \`basePsi < cfg.shearCostPsi\`, latch \`shearLatched = true\` while leaving \`ramState\` as-is and \`accPsi = basePsi\`, returning \`status: "SHEAR_INSUFFICIENT_PSI"\`. Once \`state.shearLatched === true\` at step entry, \`accPsi\` still updates to \`basePsi\` while \`kickStrikes\` and \`ramState\` remain frozen (\`status: "SHEAR_LOCKED"\`—unless \`state.ramState !== "BLIND_SHEARED"\` from an earlier low-psi trip and \`basePsi >= cfg.shearCostPsi\`, in which case automatic accumulator recovery immediately completes the pending shear: \`accPsi = basePsi - cfg.shearCostPsi, ramState = "BLIND_SHEARED", status: "BLIND_SHEAR_FIRED"\`!), and can only unlatch when \`rovOverrideReset === true && state.ramState === "BLIND_SHEARED" && !deadmanLoss && cmd !== "SHEAR" && diffFlowBpm <= 0 && basePsi >= cfg.minOpPsi\`, which sets \`shearLatched = false, kickStrikes = 0, ramState = "OPEN"\` (\`status: "ROV_STACK_RESET"\`).`,
    oracle(state, sig, cfg) {
      const s = structuredClone(state);
      s.seq += 1;
      const cmd = sig.cmd ?? 'HOLD';
      const pump = sig.pumpOnline ?? true;
      const leak = sig.leakPsi ?? 0;
      const flow = sig.diffFlowBpm ?? 0;
      const joint = Boolean(sig.toolJointInStack);
      const deadman = Boolean(sig.deadmanLoss);
      const rov = Boolean(sig.rovOverrideReset);

      const charged = pump ? Math.min(cfg.maxPsi, s.accPsi + cfg.chargePsi) : s.accPsi;
      const basePsi = Math.max(0, charged - leak);
      s.accPsi = basePsi;

      if (s.shearLatched) {
        if (s.ramState !== 'BLIND_SHEARED' && basePsi >= cfg.shearCostPsi) {
          s.accPsi = basePsi - cfg.shearCostPsi;
          s.ramState = 'BLIND_SHEARED';
          return { state: s, status: 'BLIND_SHEAR_FIRED' };
        }
        if (
          rov &&
          s.ramState === 'BLIND_SHEARED' &&
          !deadman &&
          cmd !== 'SHEAR' &&
          flow <= 0 &&
          basePsi >= cfg.minOpPsi
        ) {
          s.shearLatched = false;
          s.kickStrikes = 0;
          s.ramState = 'OPEN';
          return { state: s, status: 'ROV_STACK_RESET' };
        }
        return { state: s, status: 'SHEAR_LOCKED' };
      }

      if (flow > cfg.kickLimitBpm) {
        s.kickStrikes += 1;
      } else if (flow <= 0 && s.ramState !== 'OPEN') {
        s.kickStrikes = 0;
      }

      if (cmd === 'SHEAR' || deadman || s.kickStrikes >= 3) {
        s.shearLatched = true;
        if (basePsi >= cfg.shearCostPsi) {
          s.accPsi = basePsi - cfg.shearCostPsi;
          s.ramState = 'BLIND_SHEARED';
          return { state: s, status: 'BLIND_SHEAR_FIRED' };
        }
        return { state: s, status: 'SHEAR_INSUFFICIENT_PSI' };
      }

      if (cmd === 'HOLD') {
        return { state: s, status: 'STACK_HOLD' };
      }

      if (basePsi < cfg.minOpPsi) {
        return { state: s, status: 'LOW_ACC_PRESSURE' };
      }

      if (cmd === 'OPEN_ALL') {
        if (flow > 0) return { state: s, status: 'WELL_FLOW_BLOCK' };
        s.ramState = 'OPEN';
        return { state: s, status: 'STACK_OPENED' };
      }

      if (cmd === 'CLOSE_ANNULAR') {
        if (s.ramState === 'OPEN') {
          s.accPsi = basePsi - cfg.annularCostPsi;
          s.ramState = 'ANNULAR_CLOSED';
          return { state: s, status: 'ANNULAR_SEALED' };
        }
        return { state: s, status: 'ALREADY_SEALED' };
      }

      if (cmd === 'CLOSE_PIPE') {
        if (joint) {
          if (s.ramState === 'OPEN') {
            s.accPsi = basePsi - cfg.annularCostPsi;
            s.ramState = 'ANNULAR_CLOSED';
            return { state: s, status: 'JOINT_ANNULAR_FALLBACK' };
          }
          if (s.ramState === 'ANNULAR_CLOSED') {
            return { state: s, status: 'JOINT_HOLD_ANNULAR' };
          }
          return { state: s, status: 'PIPE_RAM_SEALED' };
        }
        if (s.ramState !== 'PIPE_RAM_CLOSED') {
          s.accPsi = basePsi - cfg.annularCostPsi;
          s.ramState = 'PIPE_RAM_CLOSED';
        }
        return { state: s, status: 'PIPE_RAM_SEALED' };
      }

      throw new Error('Unknown cmd');
    },
    mutant(state, sig, cfg) {
      // Early return on low accPsi before updating kickStrikes or checking SHEAR/deadman
      const s = structuredClone(state);
      const pump = sig.pumpOnline ?? true;
      const charged = pump ? Math.min(cfg.maxPsi, s.accPsi + cfg.chargePsi) : s.accPsi;
      const basePsi = Math.max(0, charged - (sig.leakPsi ?? 0));
      if (!s.shearLatched && basePsi < cfg.minOpPsi && sig.cmd !== 'HOLD') {
        s.seq += 1;
        s.accPsi = basePsi;
        return { state: s, status: 'LOW_ACC_PRESSURE' };
      }
      return this.oracle(state, sig, cfg);
    },
    tests() {
      const oneWay = [
        [{ cmd: 'CLOSE_ANNULAR' }, { cmd: 'CLOSE_PIPE' }, { cmd: 'OPEN_ALL' }],
        [{ cmd: 'HOLD' }, { cmd: 'SHEAR' }],
      ];
      const collisions = [];
      const rng = makeRng(9102);
      for (let i = 0; i < 140; i++) {
        const seq = [];
        for (let j = 0; j < 7; j++) {
          seq.push({
            cmd: pick(rng, ['HOLD', 'OPEN_ALL', 'CLOSE_ANNULAR', 'CLOSE_PIPE', 'SHEAR']),
            pumpOnline: rng() < 0.65,
            leakPsi: pick(rng, [0, 400, 1100]),
            diffFlowBpm: pick(rng, [0, 10, 22]),
            toolJointInStack: rng() < 0.35,
            deadmanLoss: rng() < 0.15,
            rovOverrideReset: rng() < 0.3,
          });
        }
        collisions.push(seq);
      }
      return { oneWay, collisions };
    },
  },

  // ==========================================================================
  // 3. aircraft-cabin-outflow
  // ==========================================================================
  {
    id: 'aircraft-cabin-outflow',
    fnName: 'stepOutflowValve',
    initState: { seq: 0, mode: 'AUTO', cabinFt: 2000, valvePct: 30, diffStrikes: 0, ditchLatched: false },
    config: { maxCabinFt: 8000, maxStepFt: 500, maxDiffPsi: 9, negReliefPsi: -1 },
    spec: `Implement \`stepOutflowValve(state, tlm, cfg)\` (do not mutate \`state\`; return \`{ state: nextState, code }\`).

State: \`{ seq, mode, cabinFt, valvePct, diffStrikes, ditchLatched }\` (\`mode\` in \`"AUTO" | "SMOKE_VENT" | "RELIEF" | "DITCH_SEAL"\`).
Config: \`{ maxCabinFt, maxStepFt, maxDiffPsi, negReliefPsi }\`.
Telemetry: \`{ targetCabinFt = 6000, aircraftFt = 30000, diffPsi = 7, smokePurge = false, ditchSwitch = false, groundReset = false }\`.

In normal \`"AUTO"\` flight control, clamp \`goalFt = Math.max(0, Math.min(cfg.maxCabinFt, aircraftFt, targetCabinFt))\` and move \`cabinFt\` toward \`goalFt\` by at most \`cfg.maxStepFt\`; set \`valvePct\` to \`45\` when climbing (\`nextCabinFt > state.cabinFt\`), \`15\` when descending (\`nextCabinFt < state.cabinFt\`), or \`30\` when level, with \`mode = "AUTO"\` and \`code: "AUTO_REGULATED"\`.

When \`smokePurge === true\`, the cockpit smoke-evacuation schedule opens the outflow valve to \`valvePct = 85\`, sets \`mode = "SMOKE_VENT"\`, and climbs \`cabinFt\` toward \`Math.min(10000, aircraftFt)\` (note the \`10000\` ft smoke-purge ceiling above \`cfg.maxCabinFt\`!) by at most \`cfg.maxStepFt * 2\`, returning \`code: "SMOKE_PURGING"\`.

Structural differential-pressure relief overrides \`"AUTO"\` and \`"SMOKE_VENT"\`: if \`diffPsi > cfg.maxDiffPsi\`, positive over-pressure forces \`mode = "RELIEF", valvePct = 100\` and climbs \`cabinFt = Math.min(aircraftFt, state.cabinFt + cfg.maxStepFt * 2)\` (\`code: "POS_PRESSURE_RELIEF"\`); if \`diffPsi < cfg.negReliefPsi\`, negative differential suction opens inward relief \`mode = "RELIEF", valvePct = 70\` and descends \`cabinFt = Math.max(aircraftFt, state.cabinFt - cfg.maxStepFt * 2)\` (\`code: "NEG_PRESSURE_RELIEF"\`).

Every call increments \`seq += 1\` first. On every unlatched step (\`!state.ditchLatched\` at entry), update structural hull-stress strikes BEFORE ditching or relief/mode logic: if \`diffPsi > cfg.maxDiffPsi || diffPsi < cfg.negReliefPsi\`, increment \`diffStrikes += 1\`; otherwise if \`!smokePurge\`, \`diffStrikes\` decays by \`Math.max(0, state.diffStrikes - 1)\` (during \`smokePurge === true\`, non-exceedance steps hold \`diffStrikes\` unchanged without decaying).

Water-ditching hull seal dominates normal \`AUTO\` and \`SMOKE_VENT\`: if \`ditchSwitch === true\` OR (unlatched updated \`diffStrikes >= 3\`), latch \`ditchLatched = true\`. Whenever \`ditchLatched === true\` (either newly latched on this step or \`state.ditchLatched === true\` at entry, where \`diffStrikes\` no longer changes on already-latched entry steps), close the valve hermetically (\`mode = "DITCH_SEAL", valvePct = 0, cabinFt = state.cabinFt\`), returning \`code: "DITCH_SEALED"\`—EXCEPT for one structural safety carve-out: even while \`ditchLatched === true\`, if \`diffPsi > cfg.maxDiffPsi + 2\` (catastrophic hull-rupture over-pressure), mechanical poppet springs crack \`valvePct = 50, cabinFt = Math.min(aircraftFt, state.cabinFt + cfg.maxStepFt)\` while keeping \`ditchLatched = true, mode = "DITCH_SEAL"\` (\`code: "DITCH_POPPET_RELIEF"\`)! A latched \`ditchLatched\` clears ONLY when \`groundReset === true && !ditchSwitch && aircraftFt <= 2000 && diffPsi >= 0 && diffPsi <= 1\`, setting \`ditchLatched = false, diffStrikes = 0, mode = "AUTO", valvePct = 100, cabinFt = aircraftFt\` (\`code: "GROUND_UNSEALED"\`).`,
    oracle(state, tlm, cfg) {
      const s = structuredClone(state);
      s.seq += 1;
      const targetFt = tlm.targetCabinFt ?? 6000;
      const acFt = tlm.aircraftFt ?? 30000;
      const diff = tlm.diffPsi ?? 7;
      const smoke = Boolean(tlm.smokePurge);
      const ditch = Boolean(tlm.ditchSwitch);
      const reset = Boolean(tlm.groundReset);

      const wasLatched = s.ditchLatched;
      if (!wasLatched) {
        if (diff > cfg.maxDiffPsi || diff < cfg.negReliefPsi) {
          s.diffStrikes += 1;
        } else if (!smoke) {
          s.diffStrikes = Math.max(0, s.diffStrikes - 1);
        }
        if (ditch || s.diffStrikes >= 3) {
          s.ditchLatched = true;
        }
      }

      if (s.ditchLatched) {
        if (wasLatched && reset && !ditch && acFt <= 2000 && diff >= 0 && diff <= 1) {
          s.ditchLatched = false;
          s.diffStrikes = 0;
          s.mode = 'AUTO';
          s.valvePct = 100;
          s.cabinFt = acFt;
          return { state: s, code: 'GROUND_UNSEALED' };
        }
        s.mode = 'DITCH_SEAL';
        if (diff > cfg.maxDiffPsi + 2) {
          s.valvePct = 50;
          s.cabinFt = Math.min(acFt, s.cabinFt + cfg.maxStepFt);
          return { state: s, code: 'DITCH_POPPET_RELIEF' };
        }
        s.valvePct = 0;
        return { state: s, code: 'DITCH_SEALED' };
      }

      if (diff > cfg.maxDiffPsi) {
        s.mode = 'RELIEF';
        s.valvePct = 100;
        s.cabinFt = Math.min(acFt, s.cabinFt + cfg.maxStepFt * 2);
        return { state: s, code: 'POS_PRESSURE_RELIEF' };
      }

      if (diff < cfg.negReliefPsi) {
        s.mode = 'RELIEF';
        s.valvePct = 70;
        s.cabinFt = Math.max(acFt, s.cabinFt - cfg.maxStepFt * 2);
        return { state: s, code: 'NEG_PRESSURE_RELIEF' };
      }

      if (smoke) {
        s.mode = 'SMOKE_VENT';
        s.valvePct = 85;
        const smokeGoal = Math.min(10000, acFt);
        const step = cfg.maxStepFt * 2;
        if (s.cabinFt < smokeGoal) s.cabinFt = Math.min(smokeGoal, s.cabinFt + step);
        else if (s.cabinFt > smokeGoal) s.cabinFt = Math.max(smokeGoal, s.cabinFt - step);
        return { state: s, code: 'SMOKE_PURGING' };
      }

      const prevFt = s.cabinFt;
      const goalFt = Math.max(0, Math.min(cfg.maxCabinFt, acFt, targetFt));
      if (s.cabinFt < goalFt) s.cabinFt = Math.min(goalFt, s.cabinFt + cfg.maxStepFt);
      else if (s.cabinFt > goalFt) s.cabinFt = Math.max(goalFt, s.cabinFt - cfg.maxStepFt);

      s.mode = 'AUTO';
      s.valvePct = s.cabinFt > prevFt ? 45 : s.cabinFt < prevFt ? 15 : 30;
      return { state: s, code: 'AUTO_REGULATED' };
    },
    mutant(state, tlm, cfg) {
      // Early return on RELIEF before updating diffStrikes / checking 3rd-strike ditch latch
      if (!state.ditchLatched && !tlm.ditchSwitch && tlm.diffPsi > cfg.maxDiffPsi) {
        const s = structuredClone(state);
        s.seq += 1;
        s.mode = 'RELIEF';
        s.valvePct = 100;
        s.cabinFt = Math.min(tlm.aircraftFt ?? 30000, s.cabinFt + cfg.maxStepFt * 2);
        return { state: s, code: 'POS_PRESSURE_RELIEF' };
      }
      return this.oracle(state, tlm, cfg);
    },
    tests() {
      const oneWay = [
        [{ targetCabinFt: 4000, aircraftFt: 30000, diffPsi: 6 }, { targetCabinFt: 4000, aircraftFt: 30000, diffPsi: 6 }],
        [{ smokePurge: true, aircraftFt: 25000, diffPsi: 5 }],
        [{ ditchSwitch: true, aircraftFt: 5000, diffPsi: 4 }],
      ];
      const collisions = [];
      const rng = makeRng(9103);
      for (let i = 0; i < 140; i++) {
        const seq = [];
        for (let j = 0; j < 7; j++) {
          seq.push({
            targetCabinFt: pick(rng, [1500, 6000, 9000]),
            aircraftFt: pick(rng, [1000, 8500, 32000]),
            diffPsi: pick(rng, [-2, 0, 6, 10, 12]),
            smokePurge: rng() < 0.3,
            ditchSwitch: rng() < 0.2,
            groundReset: rng() < 0.25,
          });
        }
        collisions.push(seq);
      }
      return { oneWay, collisions };
    },
  },

  // ==========================================================================
  // 4. battery-bms-precharge
  // ==========================================================================
  {
    id: 'battery-bms-precharge',
    fnName: 'stepBmsContactor',
    initState: { seq: 0, busState: 'OPEN', busVolts: 300, packTempC: 25, arcStrikes: 0, pyroBlown: false },
    config: { packVolts: 800, prechargeStepV: 250, closeTolV: 20, derateTempC: 50, tripTempC: 65, weldAmpLimit: 400 },
    spec: `Implement \`stepBmsContactor(state, ev, cfg)\` (do not mutate \`state\`; return \`{ state: nextState, out }\`).

State: \`{ seq, busState, busVolts, packTempC, arcStrikes, pyroBlown }\` (\`busState\` in \`"OPEN" | "PRECHARGE" | "CLOSED" | "THERMAL_DERATE" | "PYRO_ISOLATED"\`).
Config: \`{ packVolts, prechargeStepV, closeTolV, derateTempC, tripTempC, weldAmpLimit }\`.
Event: \`{ reqClose = true, loadAmps = 0, deltaTempC = 0, regenBrake = false, crashSignal = false, serviceReplacePyro = false }\`.

In normal drive startup (\`reqClose === true\`), from \`"OPEN"\` or \`"PRECHARGE"\` the precharge resistor charges \`busVolts = Math.min(cfg.packVolts, state.busVolts + cfg.prechargeStepV)\`: if \`cfg.packVolts - busVolts <= cfg.closeTolV\`, the main contactor closes (\`busState = "CLOSED", busVolts = cfg.packVolts, out: "MAIN_CLOSED"\`), otherwise \`busState = "PRECHARGE"\` (\`out: "PRECHARGING"\`). Once in \`"CLOSED"\` (or \`"THERMAL_DERATE"\`) with \`reqClose === true\`, \`busVolts\` stays \`cfg.packVolts\`: if updated \`packTempC >= cfg.derateTempC\`, set \`busState = "THERMAL_DERATE"\` (\`out: "DRIVE_DERATED"\`), else \`busState = "CLOSED"\` (\`out: "DRIVE_OK"\`).

When \`reqClose === false\`, normal disconnect opens the bus (\`busState = "OPEN", busVolts = Math.max(0, state.busVolts - 300)\`, \`out: "BUS_OPENED"\`)—EXCEPT during active regenerative braking (\`regenBrake === true && (state.busState === "CLOSED" || state.busState === "THERMAL_DERATE")\`) when \`loadAmps <= cfg.weldAmpLimit\`, where opening contactors under regen inductive back-EMF is deferred for safety so the bus remains closed at \`busVolts = cfg.packVolts\` (in \`"THERMAL_DERATE"\` if \`packTempC >= cfg.derateTempC\`, else \`"CLOSED"\`) with \`out: "REGEN_HOLD_CLOSED"\`!

Every call increments \`seq += 1\` and updates cell temperature first: \`nextTempC = Math.max(-20, state.packTempC + deltaTempC)\`, storing \`packTempC = nextTempC\`.

Across all unlatched steps (\`!state.pyroBlown\` at entry), track contactor arc/overcurrent stress before pyro checks or switching: whenever (\`reqClose === false && !regenBrake && (state.busState === "CLOSED" || state.busState === "THERMAL_DERATE") && loadAmps > 150\`) OR \`loadAmps > cfg.weldAmpLimit\`, increment \`arcStrikes += 1\` (even if \`reqClose === false && regenBrake === true && loadAmps > cfg.weldAmpLimit\`, excess current overrides \`REGEN_HOLD_CLOSED\` by forcing an emergency arc open \`busState = "OPEN", busVolts = 0, out: "ARC_FORCE_OPEN"\` unless pyro blows below!). When \`busState === "OPEN" && !reqClose && loadAmps === 0\`, \`arcStrikes\` does not change (arc wear is cumulative until service reset).

Pyrotechnic fuse isolation dominates all modes and \`regenBrake\`: if \`crashSignal === true\` OR \`nextTempC >= cfg.tripTempC\` OR (unlatched updated \`arcStrikes >= 3\`), blow the pyro-fuse (\`pyroBlown = true, busState = "PYRO_ISOLATED", busVolts = 0\`, \`out: "PYRO_TRIP"\`). Once \`state.pyroBlown === true\` at entry, \`packTempC\` still updates to \`nextTempC\` while \`busState\` stays \`"PYRO_ISOLATED"\`, \`busVolts\` stays \`0\`, and \`arcStrikes\` does not change (\`out: "PYRO_LOCKED"\`), clearing ONLY when \`serviceReplacePyro === true && !reqClose && !crashSignal && loadAmps === 0 && nextTempC < cfg.derateTempC\`, which sets \`pyroBlown = false, arcStrikes = 0, busState = "OPEN", busVolts = 0\` (\`out: "PYRO_REPLACED"\`).`,
    oracle(state, ev, cfg) {
      const s = structuredClone(state);
      s.seq += 1;
      const reqClose = ev.reqClose ?? true;
      const amps = ev.loadAmps ?? 0;
      const dT = ev.deltaTempC ?? 0;
      const regen = Boolean(ev.regenBrake);
      const crash = Boolean(ev.crashSignal);
      const replace = Boolean(ev.serviceReplacePyro);

      const nextTempC = Math.max(-20, s.packTempC + dT);
      s.packTempC = nextTempC;

      if (s.pyroBlown) {
        s.busState = 'PYRO_ISOLATED';
        s.busVolts = 0;
        if (replace && !reqClose && !crash && amps === 0 && nextTempC < cfg.derateTempC) {
          s.pyroBlown = false;
          s.arcStrikes = 0;
          s.busState = 'OPEN';
          return { state: s, out: 'PYRO_REPLACED' };
        }
        return { state: s, out: 'PYRO_LOCKED' };
      }

      const wasClosed = s.busState === 'CLOSED' || s.busState === 'THERMAL_DERATE';
      if ((!reqClose && !regen && wasClosed && amps > 150) || amps > cfg.weldAmpLimit) {
        s.arcStrikes += 1;
      }

      if (crash || nextTempC >= cfg.tripTempC || s.arcStrikes >= 3) {
        s.pyroBlown = true;
        s.busState = 'PYRO_ISOLATED';
        s.busVolts = 0;
        return { state: s, out: 'PYRO_TRIP' };
      }

      if (!reqClose) {
        if (regen && wasClosed) {
          if (amps > cfg.weldAmpLimit) {
            s.busState = 'OPEN';
            s.busVolts = 0;
            return { state: s, out: 'ARC_FORCE_OPEN' };
          }
          s.busVolts = cfg.packVolts;
          s.busState = nextTempC >= cfg.derateTempC ? 'THERMAL_DERATE' : 'CLOSED';
          return { state: s, out: 'REGEN_HOLD_CLOSED' };
        }
        s.busState = 'OPEN';
        s.busVolts = Math.max(0, s.busVolts - 300);
        return { state: s, out: 'BUS_OPENED' };
      }

      if (wasClosed) {
        s.busVolts = cfg.packVolts;
        if (nextTempC >= cfg.derateTempC) {
          s.busState = 'THERMAL_DERATE';
          return { state: s, out: 'DRIVE_DERATED' };
        }
        s.busState = 'CLOSED';
        return { state: s, out: 'DRIVE_OK' };
      }

      s.busVolts = Math.min(cfg.packVolts, s.busVolts + cfg.prechargeStepV);
      if (cfg.packVolts - s.busVolts <= cfg.closeTolV) {
        s.busVolts = cfg.packVolts;
        s.busState = 'CLOSED';
        return { state: s, out: 'MAIN_CLOSED' };
      }
      s.busState = 'PRECHARGE';
      return { state: s, out: 'PRECHARGING' };
    },
    mutant(state, ev, cfg) {
      // Early return on REGEN_HOLD_CLOSED before checking weldAmpLimit / crashSignal / tripTempC
      if (!state.pyroBlown && ev.reqClose === false && ev.regenBrake && (state.busState === 'CLOSED' || state.busState === 'THERMAL_DERATE')) {
        const s = structuredClone(state);
        s.seq += 1;
        s.packTempC = Math.max(-20, s.packTempC + (ev.deltaTempC ?? 0));
        s.busVolts = cfg.packVolts;
        return { state: s, out: 'REGEN_HOLD_CLOSED' };
      }
      return this.oracle(state, ev, cfg);
    },
    tests() {
      const oneWay = [
        [{ reqClose: true }, { reqClose: true }, { reqClose: true }, { reqClose: false }],
        [{ reqClose: true }, { reqClose: true }, { reqClose: true }, { reqClose: false, regenBrake: true, loadAmps: 100 }],
        [{ reqClose: true, crashSignal: true }],
      ];
      const collisions = [];
      const rng = makeRng(9104);
      for (let i = 0; i < 140; i++) {
        const seq = [];
        for (let j = 0; j < 7; j++) {
          seq.push({
            reqClose: rng() < 0.6,
            loadAmps: pick(rng, [0, 100, 220, 450]),
            deltaTempC: pick(rng, [-10, 0, 15, 25]),
            regenBrake: rng() < 0.35,
            crashSignal: rng() < 0.15,
            serviceReplacePyro: rng() < 0.3,
          });
        }
        collisions.push(seq);
      }
      return { oneWay, collisions };
    },
  },

  // ==========================================================================
  // 5. blood-apheresis-centrifuge
  // ==========================================================================
  {
    id: 'blood-apheresis-centrifuge',
    fnName: 'stepApheresisPump',
    initState: { seq: 0, phase: 'DRAW', bowlMl: 0, plasmaBagMl: 0, citrateStrikes: 0, airClamped: false },
    config: { bowlCapMl: 240, maxDrawMl: 80, maxCitrateRate: 12 },
    spec: `Implement \`stepApheresisPump(state, step, cfg)\` (do not mutate \`state\`; return \`{ state: nextState, code }\`).

State: \`{ seq, phase, bowlMl, plasmaBagMl, citrateStrikes, airClamped }\` (\`phase\` in \`"DRAW" | "RETURN_RBC" | "SALINE_RINSE" | "LINE_CLAMPED"\`).
Config: \`{ bowlCapMl, maxDrawMl, maxCitrateRate }\`.
Step input: \`{ reqFlowMl = 60, citrateRate = 8, salineFlush = false, bubbleUltrasonic = false, microFoam = false, nurseReprime = false }\`.

In normal donor \`"DRAW"\`, clamp draw volume \`addMl = Math.max(0, Math.min(reqFlowMl, cfg.maxDrawMl, cfg.bowlCapMl - state.bowlMl))\` and add \`bowlMl = state.bowlMl + addMl\`; once \`bowlMl >= cfg.bowlCapMl\`, centrifuge separation harvests \`60\` mL into \`plasmaBagMl += 60\`, leaves \`bowlMl = cfg.bowlCapMl - 60\` of packed red cells, and switches \`phase = "RETURN_RBC"\` (\`code: "PLASMA_HARVESTED"\`), otherwise stays \`"DRAW"\` (\`code: "DRAWING"\`). During \`"RETURN_RBC"\`, return \`retMl = Math.min(state.bowlMl, cfg.maxDrawMl)\` to the donor so \`bowlMl = state.bowlMl - retMl\`: when \`bowlMl === 0\`, switch back to \`phase = "DRAW"\` (\`code: "RETURN_COMPLETE"\`), else remain \`"RETURN_RBC"\` (\`code: "RETURNING_RBC"\`).

When \`salineFlush === true\`, gravity saline rinse sets \`phase = "SALINE_RINSE"\`, returns up to \`40\` mL from \`bowlMl = Math.max(0, state.bowlMl - 40)\` without drawing new blood or harvesting plasma, and returns \`code: "SALINE_FLUSHING"\` (when \`salineFlush === false\` on a later step from \`"SALINE_RINSE"\`, if \`state.bowlMl > 0\` resume \`"RETURN_RBC"\`, else resume \`"DRAW"\`).

Every call increments \`seq += 1\` first. Across all unlatched steps (\`!state.airClamped\` at entry), evaluate donor citrate toxicity before flush or pump phases: if \`citrateRate > cfg.maxCitrateRate\` AND (\`salineFlush === false\`, since citrate pump is physically bypassed during \`salineFlush === true\`!), increment \`citrateStrikes += 1\`, halve that step's allowed flow cap to \`Math.floor(cfg.maxDrawMl / 2)\` (applying both to \`DRAW\` and \`RETURN_RBC\`), and if \`citrateStrikes === 1 || citrateStrikes === 2\` while not tripped by air below, append no extra state field but note if \`citrateStrikes >= 3\` it triggers safety clamp below; when \`citrateRate <= cfg.maxCitrateRate || salineFlush === true\`, \`citrateStrikes\` decays by \`Math.max(0, state.citrateStrikes - 1)\` ONLY during \`salineFlush === true\` (normal steps keep \`citrateStrikes\` unchanged).

Extracorporeal air-embolism clamp dominates donor return and draw: if \`bubbleUltrasonic === true\` OR (\`microFoam === true && (state.phase === "RETURN_RBC" || (state.phase === "SALINE_RINSE" && state.bowlMl > 0))\`) OR (unlatched updated \`citrateStrikes >= 3\`), immediately clamp the donor line (\`airClamped = true, phase = "LINE_CLAMPED"\`, \`bowlMl\` and \`plasmaBagMl\` frozen as-is, \`code: "SAFETY_CLAMP_TRIP"\` — note the carve-out: \`microFoam === true\` during \`state.phase === "DRAW"\` or empty-bowl \`"SALINE_RINSE"\` when \`!bubbleUltrasonic\` and \`citrateStrikes < 3\` is trapped inside the centrifuge bowl headspace rather than the return line, so it does NOT latch \`airClamped\`, and instead pauses pump movement for 1 step keeping \`bowlMl\` unchanged and returning \`code: "FOAM_SETTLE_PAUSE"\`!). While \`state.airClamped === true\` at entry, \`bowlMl\`, \`plasmaBagMl\`, and \`citrateStrikes\` stay frozen in \`phase = "LINE_CLAMPED"\` (\`code: "CLAMP_HOLD"\`) unless \`nurseReprime === true && salineFlush === true && !bubbleUltrasonic && !microFoam && citrateRate <= cfg.maxCitrateRate\`, which discards any trapped bowl cells (\`bowlMl = 0\`), resets \`airClamped = false, citrateStrikes = 0, phase = "SALINE_RINSE"\`, and preserves \`plasmaBagMl\` (\`code: "LINE_REPRIMED"\`).`,
    oracle(state, step, cfg) {
      const s = structuredClone(state);
      s.seq += 1;
      const reqMl = step.reqFlowMl ?? 60;
      const cit = step.citrateRate ?? 8;
      const saline = Boolean(step.salineFlush);
      const bubble = Boolean(step.bubbleUltrasonic);
      const foam = Boolean(step.microFoam);
      const reprime = Boolean(step.nurseReprime);

      if (s.airClamped) {
        s.phase = 'LINE_CLAMPED';
        if (reprime && saline && !bubble && !foam && cit <= cfg.maxCitrateRate) {
          s.airClamped = false;
          s.citrateStrikes = 0;
          s.bowlMl = 0;
          s.phase = 'SALINE_RINSE';
          return { state: s, code: 'LINE_REPRIMED' };
        }
        return { state: s, code: 'CLAMP_HOLD' };
      }

      const highCit = cit > cfg.maxCitrateRate && !saline;
      if (highCit) {
        s.citrateStrikes += 1;
      } else if (saline) {
        s.citrateStrikes = Math.max(0, s.citrateStrikes - 1);
      }

      const returnRisk = s.phase === 'RETURN_RBC' || (s.phase === 'SALINE_RINSE' && s.bowlMl > 0);
      if (bubble || (foam && returnRisk) || s.citrateStrikes >= 3) {
        s.airClamped = true;
        s.phase = 'LINE_CLAMPED';
        return { state: s, code: 'SAFETY_CLAMP_TRIP' };
      }

      if (foam) {
        return { state: s, code: 'FOAM_SETTLE_PAUSE' };
      }

      if (saline) {
        s.phase = 'SALINE_RINSE';
        s.bowlMl = Math.max(0, s.bowlMl - 40);
        return { state: s, code: 'SALINE_FLUSHING' };
      }

      const effPhase = s.phase === 'SALINE_RINSE' ? (s.bowlMl > 0 ? 'RETURN_RBC' : 'DRAW') : s.phase;
      const capMl = highCit ? Math.floor(cfg.maxDrawMl / 2) : cfg.maxDrawMl;

      if (effPhase === 'RETURN_RBC') {
        const retMl = Math.min(s.bowlMl, capMl);
        s.bowlMl -= retMl;
        if (s.bowlMl === 0) {
          s.phase = 'DRAW';
          return { state: s, code: 'RETURN_COMPLETE' };
        }
        s.phase = 'RETURN_RBC';
        return { state: s, code: 'RETURNING_RBC' };
      }

      const addMl = Math.max(0, Math.min(reqMl, capMl, cfg.bowlCapMl - s.bowlMl));
      s.bowlMl += addMl;
      if (s.bowlMl >= cfg.bowlCapMl) {
        s.plasmaBagMl += 60;
        s.bowlMl = cfg.bowlCapMl - 60;
        s.phase = 'RETURN_RBC';
        return { state: s, code: 'PLASMA_HARVESTED' };
      }
      s.phase = 'DRAW';
      return { state: s, code: 'DRAWING' };
    },
    mutant(state, step, cfg) {
      // Early return on salineFlush before bubbleUltrasonic / microFoam returnRisk check
      if (!state.airClamped && step.salineFlush) {
        const s = structuredClone(state);
        s.seq += 1;
        s.phase = 'SALINE_RINSE';
        s.bowlMl = Math.max(0, s.bowlMl - 40);
        return { state: s, code: 'SALINE_FLUSHING' };
      }
      return this.oracle(state, step, cfg);
    },
    tests() {
      const oneWay = [
        [{ reqFlowMl: 80 }, { reqFlowMl: 80 }, { reqFlowMl: 80 }, { reqFlowMl: 80 }, { reqFlowMl: 80 }, { reqFlowMl: 80 }],
        [{ salineFlush: true }],
        [{ bubbleUltrasonic: true }],
      ];
      const collisions = [];
      const rng = makeRng(9105);
      for (let i = 0; i < 140; i++) {
        const seq = [];
        for (let j = 0; j < 7; j++) {
          seq.push({
            reqFlowMl: pick(rng, [40, 80, 100]),
            citrateRate: pick(rng, [6, 15]),
            salineFlush: rng() < 0.3,
            bubbleUltrasonic: rng() < 0.15,
            microFoam: rng() < 0.25,
            nurseReprime: rng() < 0.3,
          });
        }
        collisions.push(seq);
      }
      return { oneWay, collisions };
    },
  },

  // ==========================================================================
  // 6. lng-boiloff-reliquefier
  // ==========================================================================
  {
    id: 'lng-boiloff-reliquefier',
    fnName: 'stepBogCompressor',
    initState: { seq: 0, mode: 'RELIQUEFY', headerKpa: 112, rpm: 3000, surgeStrikes: 0, liquidTrip: false },
    config: { targetKpa: 106, maxRpm: 6000, flareKpa: 125, vacuumFloorKpa: 101, vibLimitMm: 7 },
    spec: `Implement \`stepBogCompressor(state, tlm, cfg)\` (do not mutate \`state\`; return \`{ state: nextState, status }\`).

State: \`{ seq, mode, headerKpa, rpm, surgeStrikes, liquidTrip }\` (\`mode\` in \`"RELIQUEFY" | "GCU_FLARE" | "IDLE_VAC_GUARD" | "LIQUID_LOCKOUT"\`).
Config: \`{ targetKpa, maxRpm, flareKpa, vacuumFloorKpa, vibLimitMm }\`.
Telemetry: \`{ boiloffRiseKpa = 4, reqRpm = 3600, vibMm = 2, gcuForce = false, mistCarryover = false, mistDrainPurge = false }\`.

In normal \`"RELIQUEFY"\` operation, clamp \`rpm = Math.max(1200, Math.min(cfg.maxRpm, reqRpm))\` and pull down tank vapor pressure from \`preKpa\` (defined below) by \`pullKpa = Math.floor(rpm / 600)\`, clamping \`headerKpa = Math.max(cfg.vacuumFloorKpa, preKpa - pullKpa)\`, with \`mode = "RELIQUEFY"\` and \`status: "RELIQUEFY_OK"\`. If \`preKpa <= cfg.vacuumFloorKpa\`, sub-atmospheric air-ingress protection idles the compressor instead: \`mode = "IDLE_VAC_GUARD", rpm = 0, headerKpa = preKpa\` (\`status: "VAC_FLOOR_IDLE"\`).

When \`gcuForce === true\` OR \`preKpa >= cfg.flareKpa\`, the Gas Combustion Unit opens thermal flaring: if \`preKpa <= cfg.vacuumFloorKpa\`, vacuum guard still takes priority (\`mode = "IDLE_VAC_GUARD", rpm = 0, headerKpa = preKpa, status: "VAC_FLOOR_IDLE"\`); otherwise \`mode = "GCU_FLARE"\`, compressor drops to minimum recycle \`rpm = 1200\`, and combined reliquefaction + GCU burn reduces \`headerKpa = Math.max(cfg.targetKpa, preKpa - 12)\` (\`status: "GCU_BURNING"\`).

Every call increments \`seq += 1\` and computes incoming boil-off vapor rise first: \`preKpa = Math.max(95, state.headerKpa + boiloffRiseKpa)\`.

Across all unlatched steps (\`!state.liquidTrip\` at entry), evaluate antisurge vibration before vacuum-floor, GCU, or normal reliquefaction: if \`vibMm > cfg.vibLimitMm && state.rpm > 0\`, increment \`surgeStrikes += 1\` (note this depends on \`state.rpm > 0\` at step entry!); when \`vibMm <= cfg.vibLimitMm\`, \`surgeStrikes\` decays by \`Math.max(0, state.surgeStrikes - 1)\` ONLY when \`gcuForce === true || state.mode === "IDLE_VAC_GUARD"\` (normal \`RELIQUEFY\` holds \`surgeStrikes\` unchanged).

Cryogenic liquid-droplet carryover protection dominates compressor operation: if \`mistCarryover === true\` OR (unlatched updated \`surgeStrikes >= 3\`), immediately trip the compressor (\`liquidTrip = true, mode = "LIQUID_LOCKOUT", rpm = 0\`). However, tank over-pressure safety has an essential flare carve-out during \`liquidTrip === true\` (both on the trip step and while \`state.liquidTrip === true\` at entry, where \`surgeStrikes\` no longer changes on already-latched entry steps): if \`preKpa >= cfg.flareKpa\`, the passive GCU thermal burner STILL vents excess vapor \`headerKpa = Math.max(cfg.targetKpa, preKpa - 10)\` while keeping \`liquidTrip = true, mode = "LIQUID_LOCKOUT", rpm = 0\` (\`status: "LOCKOUT_GCU_RELIEF"\`); otherwise \`headerKpa = preKpa\` (\`status: wasLatched ? "COMPRESSOR_LOCKED" : "CARRYOVER_TRIP"\`). A latched \`liquidTrip\` clears ONLY when \`mistDrainPurge === true && !mistCarryover && vibMm <= cfg.vibLimitMm && preKpa < cfg.flareKpa\`, setting \`liquidTrip = false, surgeStrikes = 0, mode = "IDLE_VAC_GUARD", rpm = 0, headerKpa = preKpa\` (\`status: "SEPARATOR_DRAINED"\`).`,
    oracle(state, tlm, cfg) {
      const s = structuredClone(state);
      s.seq += 1;
      const rise = tlm.boiloffRiseKpa ?? 4;
      const reqRpm = tlm.reqRpm ?? 3600;
      const vib = tlm.vibMm ?? 2;
      const gcu = Boolean(tlm.gcuForce);
      const mist = Boolean(tlm.mistCarryover);
      const drain = Boolean(tlm.mistDrainPurge);

      const preKpa = Math.max(95, s.headerKpa + rise);
      const wasLatched = s.liquidTrip;

      if (!wasLatched) {
        if (vib > cfg.vibLimitMm && s.rpm > 0) {
          s.surgeStrikes += 1;
        } else if (vib <= cfg.vibLimitMm && (gcu || s.mode === 'IDLE_VAC_GUARD')) {
          s.surgeStrikes = Math.max(0, s.surgeStrikes - 1);
        }
        if (mist || s.surgeStrikes >= 3) {
          s.liquidTrip = true;
        }
      }

      if (s.liquidTrip) {
        s.rpm = 0;
        if (wasLatched && drain && !mist && vib <= cfg.vibLimitMm && preKpa < cfg.flareKpa) {
          s.liquidTrip = false;
          s.surgeStrikes = 0;
          s.mode = 'IDLE_VAC_GUARD';
          s.headerKpa = preKpa;
          return { state: s, status: 'SEPARATOR_DRAINED' };
        }
        s.mode = 'LIQUID_LOCKOUT';
        if (preKpa >= cfg.flareKpa) {
          s.headerKpa = Math.max(cfg.targetKpa, preKpa - 10);
          return { state: s, status: 'LOCKOUT_GCU_RELIEF' };
        }
        s.headerKpa = preKpa;
        return { state: s, status: wasLatched ? 'COMPRESSOR_LOCKED' : 'CARRYOVER_TRIP' };
      }

      if (preKpa <= cfg.vacuumFloorKpa) {
        s.mode = 'IDLE_VAC_GUARD';
        s.rpm = 0;
        s.headerKpa = preKpa;
        return { state: s, status: 'VAC_FLOOR_IDLE' };
      }

      if (gcu || preKpa >= cfg.flareKpa) {
        s.mode = 'GCU_FLARE';
        s.rpm = 1200;
        s.headerKpa = Math.max(cfg.targetKpa, preKpa - 12);
        return { state: s, status: 'GCU_BURNING' };
      }

      s.mode = 'RELIQUEFY';
      s.rpm = Math.max(1200, Math.min(cfg.maxRpm, reqRpm));
      const pull = Math.floor(s.rpm / 600);
      s.headerKpa = Math.max(cfg.vacuumFloorKpa, preKpa - pull);
      return { state: s, status: 'RELIQUEFY_OK' };
    },
    mutant(state, tlm, cfg) {
      // Forgets LOCKOUT_GCU_RELIEF carve-out when preKpa >= flareKpa on trip step
      const res = this.oracle(state, tlm, cfg);
      if (!state.liquidTrip && res.state.liquidTrip && (state.headerKpa + (tlm.boiloffRiseKpa ?? 4)) >= cfg.flareKpa) {
        res.state.headerKpa = Math.max(95, state.headerKpa + (tlm.boiloffRiseKpa ?? 4));
        res.status = 'CARRYOVER_TRIP';
      }
      return res;
    },
    tests() {
      const oneWay = [
        [{ boiloffRiseKpa: 5, reqRpm: 3600 }, { boiloffRiseKpa: -10, reqRpm: 3600 }],
        [{ boiloffRiseKpa: 4, gcuForce: true }],
        [{ boiloffRiseKpa: 2, mistCarryover: true }],
      ];
      const collisions = [];
      const rng = makeRng(9106);
      for (let i = 0; i < 140; i++) {
        const seq = [];
        for (let j = 0; j < 7; j++) {
          seq.push({
            boiloffRiseKpa: pick(rng, [-8, 2, 8, 16]),
            reqRpm: pick(rng, [1800, 4200, 6000]),
            vibMm: pick(rng, [2, 6, 10]),
            gcuForce: rng() < 0.3,
            mistCarryover: rng() < 0.2,
            mistDrainPurge: rng() < 0.3,
          });
        }
        collisions.push(seq);
      }
      return { oneWay, collisions };
    },
  },

  // ==========================================================================
  // 7. proton-cyclotron-beamline
  // ==========================================================================
  {
    id: 'proton-cyclotron-beamline',
    fnName: 'stepBeamDosimeter',
    initState: { seq: 0, stateMode: 'IRRADIATE', spotIdx: 0, spotMuDelivered: 0, asymStrikes: 0, interlockLatched: false },
    config: { totalSpots: 3, muPerSpot: 100, maxMuPerStep: 40, maxAsymPct: 3 },
    spec: `Implement \`stepBeamDosimeter(state, pulse, cfg)\` (do not mutate \`state\`; return \`{ state: nextState, out }\`).

State: \`{ seq, stateMode, spotIdx, spotMuDelivered, asymStrikes, interlockLatched }\` (\`stateMode\` in \`"IRRADIATE" | "GATED_HOLD" | "FIELD_DONE" | "BEAM_INTERLOCK"\`).
Config: \`{ totalSpots, muPerSpot, maxMuPerStep, maxAsymPct }\`.
Pulse: \`{ reqMu = 30, actualExtraMu = 0, respInWindow = true, icAsymPct = 1, cupVerifySweep = false, physicistAck = false }\`.

In normal spot-scanning \`"IRRADIATE"\` (when \`spotIdx < cfg.totalSpots\`), deliver \`mu = Math.max(0, Math.min(reqMu, cfg.maxMuPerStep, cfg.muPerSpot - state.spotMuDelivered))\` so \`spotMuDelivered = state.spotMuDelivered + mu\`: if \`spotMuDelivered >= cfg.muPerSpot\`, advance \`spotIdx = state.spotIdx + 1\`: if \`spotIdx >= cfg.totalSpots\`, set \`spotMuDelivered = 0, stateMode = "FIELD_DONE"\` (\`out: "TREATMENT_COMPLETE"\`), else set \`spotMuDelivered = 0, stateMode = "IRRADIATE"\` (\`out: "NEXT_SPOT"\`); if \`spotMuDelivered < cfg.muPerSpot\`, remain \`stateMode = "IRRADIATE"\` (\`out: "SPOT_ACTIVE"\`). Once in \`"FIELD_DONE"\`, no further dose is delivered (\`out: "TREATMENT_COMPLETE"\`).

When \`respInWindow === false\` (patient respiratory motion outside gate) and \`state.stateMode !== "FIELD_DONE"\`, beam extraction pauses: \`stateMode = "GATED_HOLD"\`, \`0\` planned MU delivered, \`out: "RESP_HOLD"\` (automatically returning to \`"IRRADIATE"\` when \`respInWindow === true\` on a subsequent step). Similarly, \`cupVerifySweep === true\` diverts the beam into the closed Faraday cup for QA calibration without irradiating the patient (\`spotMuDelivered\` unchanged, \`stateMode = state.stateMode === "FIELD_DONE" ? "FIELD_DONE" : "GATED_HOLD"\`, \`out: "FARADAY_QA_SWEEP"\`).

Every call increments \`seq += 1\` first. Before evaluating gating or planned dose on any step, account for dark-current leakage \`actualExtraMu > 0\`: if \`actualExtraMu > 0 && !cupVerifySweep\`, unintended beam reached the nozzle so add \`spotMuDelivered = state.spotMuDelivered + actualExtraMu\` immediately!

Across all unlatched steps (\`!state.interlockLatched\` at entry), monitor dual-ionization-chamber symmetry: if \`icAsymPct > cfg.maxAsymPct\`, increment \`asymStrikes += 1\` (even during \`cupVerifySweep\` or \`respInWindow === false\`); if \`icAsymPct <= cfg.maxAsymPct && cupVerifySweep === true\`, a clean Faraday QA sweep resets \`asymStrikes = 0\` (normal patient steps leave \`asymStrikes\` unchanged when \`icAsymPct <= cfg.maxAsymPct\`). When \`icAsymPct > cfg.maxAsymPct\` on a patient step (\`!cupVerifySweep\`) and updated \`asymStrikes < 2\` (with no overdose trip below), suppress planned \`reqMu\` for that step (\`stateMode = "GATED_HOLD", out: "ASYM_PAUSE"\`).

Patient radiation-overdose interlock dominates all modes: if \`actualExtraMu > 0 && !cupVerifySweep && (!respInWindow || state.stateMode === "FIELD_DONE" || state.interlockLatched || state.spotMuDelivered + actualExtraMu > cfg.muPerSpot)\` OR (unlatched updated \`asymStrikes >= 2\`), immediately fire the fast kicker magnet (\`interlockLatched = true, stateMode = "BEAM_INTERLOCK"\`, keeping the already-recorded \`spotMuDelivered\` including any leaked \`actualExtraMu\`, \`out: "OVERDOSE_INTERLOCK"\` — note the carve-out: \`actualExtraMu > 0\` during an active unlatched in-window \`respInWindow === true\` patient spot where \`state.stateMode !== "FIELD_DONE"\` and \`state.spotMuDelivered + actualExtraMu <= cfg.muPerSpot\` is absorbed into \`spotMuDelivered\` and reduces that step's remaining \`cfg.muPerSpot - spotMuDelivered\` budget without tripping!). While \`state.interlockLatched === true\` at entry (and no new unshielded \`actualExtraMu > 0 && !cupVerifySweep\` leak fires \`"OVERDOSE_INTERLOCK"\`), hold \`stateMode = "BEAM_INTERLOCK"\` with \`spotMuDelivered\` and \`asymStrikes\` frozen (\`out: "INTERLOCK_HOLD"\`) unless \`physicistAck === true && cupVerifySweep === true && actualExtraMu === 0 && icAsymPct <= cfg.maxAsymPct\`, which clears \`interlockLatched = false, asymStrikes = 0\` and sets \`stateMode = state.spotIdx >= cfg.totalSpots ? "FIELD_DONE" : "GATED_HOLD"\` (clamping \`spotMuDelivered = Math.min(state.spotMuDelivered, cfg.muPerSpot - 1)\` if not \`FIELD_DONE\`, \`out: "INTERLOCK_CLEARED"\`).`,
    oracle(state, pulse, cfg) {
      const s = structuredClone(state);
      s.seq += 1;
      const reqMu = pulse.reqMu ?? 30;
      const extra = pulse.actualExtraMu ?? 0;
      const inWin = pulse.respInWindow ?? true;
      const asym = pulse.icAsymPct ?? 1;
      const cup = Boolean(pulse.cupVerifySweep);
      const ack = Boolean(pulse.physicistAck);

      const wasLatched = s.interlockLatched;
      const preSpotMu = s.spotMuDelivered;
      const preMode = s.stateMode;

      if (extra > 0 && !cup) {
        s.spotMuDelivered += extra;
      }

      if (!wasLatched) {
        if (asym > cfg.maxAsymPct) {
          s.asymStrikes += 1;
        } else if (cup) {
          s.asymStrikes = 0;
        }
      }

      const leakViolation =
        extra > 0 &&
        !cup &&
        (!inWin || preMode === 'FIELD_DONE' || wasLatched || preSpotMu + extra > cfg.muPerSpot);

      if (leakViolation || (!wasLatched && s.asymStrikes >= 2)) {
        s.interlockLatched = true;
        s.stateMode = 'BEAM_INTERLOCK';
        return { state: s, out: 'OVERDOSE_INTERLOCK' };
      }

      if (wasLatched) {
        s.stateMode = 'BEAM_INTERLOCK';
        if (ack && cup && extra === 0 && asym <= cfg.maxAsymPct) {
          s.interlockLatched = false;
          s.asymStrikes = 0;
          if (s.spotIdx >= cfg.totalSpots) {
            s.stateMode = 'FIELD_DONE';
          } else {
            s.stateMode = 'GATED_HOLD';
            s.spotMuDelivered = Math.min(s.spotMuDelivered, cfg.muPerSpot - 1);
          }
          return { state: s, out: 'INTERLOCK_CLEARED' };
        }
        return { state: s, out: 'INTERLOCK_HOLD' };
      }

      if (cup) {
        s.stateMode = s.stateMode === 'FIELD_DONE' ? 'FIELD_DONE' : 'GATED_HOLD';
        return { state: s, out: 'FARADAY_QA_SWEEP' };
      }

      if (s.stateMode === 'FIELD_DONE' || s.spotIdx >= cfg.totalSpots) {
        s.stateMode = 'FIELD_DONE';
        return { state: s, out: 'TREATMENT_COMPLETE' };
      }

      if (asym > cfg.maxAsymPct) {
        s.stateMode = 'GATED_HOLD';
        return { state: s, out: 'ASYM_PAUSE' };
      }

      if (!inWin) {
        s.stateMode = 'GATED_HOLD';
        return { state: s, out: 'RESP_HOLD' };
      }

      const mu = Math.max(0, Math.min(reqMu, cfg.maxMuPerStep, cfg.muPerSpot - s.spotMuDelivered));
      s.spotMuDelivered += mu;
      if (s.spotMuDelivered >= cfg.muPerSpot) {
        s.spotIdx += 1;
        s.spotMuDelivered = 0;
        if (s.spotIdx >= cfg.totalSpots) {
          s.stateMode = 'FIELD_DONE';
          return { state: s, out: 'TREATMENT_COMPLETE' };
        }
        s.stateMode = 'IRRADIATE';
        return { state: s, out: 'NEXT_SPOT' };
      }
      s.stateMode = 'IRRADIATE';
      return { state: s, out: 'SPOT_ACTIVE' };
    },
    mutant(state, pulse, cfg) {
      // Early return on respInWindow === false before checking actualExtraMu leak or asymStrikes
      if (!state.interlockLatched && pulse.respInWindow === false && !pulse.cupVerifySweep) {
        const s = structuredClone(state);
        s.seq += 1;
        s.stateMode = 'GATED_HOLD';
        return { state: s, out: 'RESP_HOLD' };
      }
      return this.oracle(state, pulse, cfg);
    },
    tests() {
      const oneWay = [
        [{ reqMu: 40 }, { reqMu: 40 }, { reqMu: 40 }],
        [{ respInWindow: false, reqMu: 30 }],
        [{ cupVerifySweep: true }],
      ];
      const collisions = [];
      const rng = makeRng(9107);
      for (let i = 0; i < 140; i++) {
        const seq = [];
        for (let j = 0; j < 7; j++) {
          seq.push({
            reqMu: pick(rng, [25, 45]),
            actualExtraMu: pick(rng, [0, 0, 2, 10]),
            respInWindow: rng() < 0.7,
            icAsymPct: pick(rng, [1, 5]),
            cupVerifySweep: rng() < 0.25,
            physicistAck: rng() < 0.3,
          });
        }
        collisions.push(seq);
      }
      return { oneWay, collisions };
    },
  },

  // ==========================================================================
  // 8. hydro-pelton-deflector
  // ==========================================================================
  {
    id: 'hydro-pelton-deflector',
    fnName: 'stepPeltonNozzle',
    initState: { seq: 0, mode: 'GENERATING', needlePct: 60, deflectorIn: false, surgeStrikes: 0, penstockShut: false },
    config: { maxNeedleStepPct: 15, overspeedRpm: 660, tripRpm: 720, maxPenstockBar: 90 },
    spec: `Implement \`stepPeltonNozzle(state, gov, cfg)\` (do not mutate \`state\`; return \`{ state: nextState, action }\`).

State: \`{ seq, mode, needlePct, deflectorIn, surgeStrikes, penstockShut }\` (\`mode\` in \`"GENERATING" | "DEFLECTED" | "IDLE" | "EMERGENCY_SHUT"\`).
Config: \`{ maxNeedleStepPct, overspeedRpm, tripRpm, maxPenstockBar }\`.
Governor input: \`{ targetNeedlePct = 60, runnerRpm = 600, penstockBar = 70, gridBreakerOpen = false, hydraulicReset = false }\`.

In normal grid-connected \`"GENERATING"\` or \`"IDLE"\`, penstock waterhammer protection limits needle movement to \`cfg.maxNeedleStepPct\` per step toward \`goal = Math.max(0, Math.min(100, targetNeedlePct))\`: \`deflectorIn\` is \`false\`, and \`mode\` is \`"IDLE"\` when resulting \`needlePct === 0\` (\`action: "NOZZLE_IDLE"\`) or \`"GENERATING"\` otherwise (\`action: "NEEDLE_TRACKING"\`).

When \`gridBreakerOpen === true\` OR \`runnerRpm >= cfg.overspeedRpm\`, fast jet deflection cuts runner torque WITHOUT slamming the penstock needle valve shut (slamming the needle causes catastrophic waterhammer!): immediately insert \`deflectorIn = true, mode = "DEFLECTED"\` while ramping \`needlePct\` DOWN smoothly by \`Math.min(state.needlePct, cfg.maxNeedleStepPct)\` (\`needlePct = Math.max(0, state.needlePct - cfg.maxNeedleStepPct)\`, never increasing \`needlePct\` while deflected!), returning \`action: "JET_DEFLECTED"\`.

Every call increments \`seq += 1\` first. Across all unlatched steps (\`!state.penstockShut\` at entry), monitor penstock pressure surges before deflector or needle tracking: if \`penstockBar > cfg.maxPenstockBar\`, increment \`surgeStrikes += 1\` and freeze \`needlePct = state.needlePct\` for that step (even if \`gridBreakerOpen === true || runnerRpm >= cfg.overspeedRpm\`, inserting \`deflectorIn = true, mode = "DEFLECTED"\` while holding \`needlePct = state.needlePct\` fixed so closing the needle cannot worsen the pressure wave, \`action: "SURGE_DEFLECT_HOLD"\`, unless tripped below!). When \`penstockBar <= cfg.maxPenstockBar\`, \`surgeStrikes\` decays by \`Math.max(0, state.surgeStrikes - 1)\` ONLY when \`state.needlePct === 0\` (otherwise holds unchanged).

Main spherical inlet-valve trip dominates operation: if \`runnerRpm >= cfg.tripRpm\` OR (unlatched updated \`surgeStrikes >= 3\`), latch \`penstockShut = true, mode = "EMERGENCY_SHUT", deflectorIn = true\`: even during \`EMERGENCY_SHUT\`, waterhammer safety still ramps \`needlePct = penstockBar > cfg.maxPenstockBar ? state.needlePct : Math.max(0, state.needlePct - cfg.maxNeedleStepPct)\` rather than snapping \`needlePct\` to \`0\` instantaneously (\`action: "SPHERICAL_VALVE_TRIP"\`). While \`state.penstockShut === true\` at entry, \`mode\` stays \`"EMERGENCY_SHUT"\`, \`deflectorIn\` stays \`true\`, \`surgeStrikes\` stays unchanged, and \`needlePct\` continues ramping down by \`penstockBar > cfg.maxPenstockBar ? 0 : cfg.maxNeedleStepPct\` toward \`0\` (\`action: "SHUTDOWN_RAMP"\`) unless \`hydraulicReset === true && state.needlePct === 0 && !gridBreakerOpen && runnerRpm < cfg.overspeedRpm && penstockBar <= cfg.maxPenstockBar\`, which clears \`penstockShut = false, deflectorIn = false, surgeStrikes = 0, mode = "IDLE", needlePct = 0\` (\`action: "UNIT_REARMED"\`).`,
    oracle(state, gov, cfg) {
      const s = structuredClone(state);
      s.seq += 1;
      const target = gov.targetNeedlePct ?? 60;
      const rpm = gov.runnerRpm ?? 600;
      const bar = gov.penstockBar ?? 70;
      const gridOpen = Boolean(gov.gridBreakerOpen);
      const reset = Boolean(gov.hydraulicReset);

      const highBar = bar > cfg.maxPenstockBar;
      const wasShut = s.penstockShut;

      if (wasShut) {
        if (
          reset &&
          s.needlePct === 0 &&
          !gridOpen &&
          rpm < cfg.overspeedRpm &&
          !highBar
        ) {
          s.penstockShut = false;
          s.deflectorIn = false;
          s.surgeStrikes = 0;
          s.mode = 'IDLE';
          s.needlePct = 0;
          return { state: s, action: 'UNIT_REARMED' };
        }
        s.mode = 'EMERGENCY_SHUT';
        s.deflectorIn = true;
        if (!highBar) {
          s.needlePct = Math.max(0, s.needlePct - cfg.maxNeedleStepPct);
        }
        return { state: s, action: 'SHUTDOWN_RAMP' };
      }

      if (highBar) {
        s.surgeStrikes += 1;
      } else if (s.needlePct === 0) {
        s.surgeStrikes = Math.max(0, s.surgeStrikes - 1);
      }

      if (rpm >= cfg.tripRpm || s.surgeStrikes >= 3) {
        s.penstockShut = true;
        s.mode = 'EMERGENCY_SHUT';
        s.deflectorIn = true;
        if (!highBar) {
          s.needlePct = Math.max(0, s.needlePct - cfg.maxNeedleStepPct);
        }
        return { state: s, action: 'SPHERICAL_VALVE_TRIP' };
      }

      if (highBar) {
        s.deflectorIn = true;
        s.mode = 'DEFLECTED';
        return { state: s, action: 'SURGE_DEFLECT_HOLD' };
      }

      if (gridOpen || rpm >= cfg.overspeedRpm) {
        s.deflectorIn = true;
        s.mode = 'DEFLECTED';
        s.needlePct = Math.max(0, s.needlePct - cfg.maxNeedleStepPct);
        return { state: s, action: 'JET_DEFLECTED' };
      }

      s.deflectorIn = false;
      const goal = Math.max(0, Math.min(100, target));
      if (s.needlePct < goal) s.needlePct = Math.min(goal, s.needlePct + cfg.maxNeedleStepPct);
      else if (s.needlePct > goal) s.needlePct = Math.max(goal, s.needlePct - cfg.maxNeedleStepPct);

      if (s.needlePct === 0) {
        s.mode = 'IDLE';
        return { state: s, action: 'NOZZLE_IDLE' };
      }
      s.mode = 'GENERATING';
      return { state: s, action: 'NEEDLE_TRACKING' };
    },
    mutant(state, gov, cfg) {
      // Snaps needlePct = 0 on SPHERICAL_VALVE_TRIP when gridBreakerOpen is also true
      const res = this.oracle(state, gov, cfg);
      if (!state.penstockShut && res.state.penstockShut && gov.gridBreakerOpen) {
        res.state.needlePct = 0;
      }
      return res;
    },
    tests() {
      const oneWay = [
        [{ targetNeedlePct: 80 }, { targetNeedlePct: 40 }],
        [{ gridBreakerOpen: true }],
        [{ runnerRpm: 730 }],
      ];
      const collisions = [];
      const rng = makeRng(9108);
      for (let i = 0; i < 140; i++) {
        const seq = [];
        for (let j = 0; j < 7; j++) {
          seq.push({
            targetNeedlePct: pick(rng, [0, 30, 85]),
            runnerRpm: pick(rng, [600, 680, 740]),
            penstockBar: pick(rng, [65, 96]),
            gridBreakerOpen: rng() < 0.3,
            hydraulicReset: rng() < 0.35,
          });
        }
        collisions.push(seq);
      }
      return { oneWay, collisions };
    },
  },

  // ==========================================================================
  // 9. cold-chain-reefer-defrost
  // ==========================================================================
  {
    id: 'cold-chain-reefer-defrost',
    fnName: 'stepReeferUnit',
    initState: { seq: 0, mode: 'COOL', boxTempC: 5, coilIceMm: 1, excursionStrikes: 0, quarantineLatched: false },
    config: { setTempC: 4, minSafeC: 2, maxSafeC: 8, iceDefrostMm: 4 },
    spec: `Implement \`stepReeferUnit(state, ev, cfg)\` (do not mutate \`state\`; return \`{ state: nextState, code }\`).

State: \`{ seq, mode, boxTempC, coilIceMm, excursionStrikes, quarantineLatched }\` (\`mode\` in \`"COOL" | "DEFROST" | "FREEZE_GUARD" | "DOOR_FAN_CUT" | "QUARANTINE"\`).
Config: \`{ setTempC, minSafeC, maxSafeC, iceDefrostMm }\`.
Event: \`{ ambientGainC = 1, humidityIceMm = 0, manualDefrost = false, doorOpen = false, qaRelease = false }\`.

In normal vaccine cold-chain \`"COOL"\` regulation, after applying start-of-step ambient drift and coil icing (\`driftedC\` and \`icedMm\`, defined below), active refrigeration pulls \`boxTempC\` down toward \`cfg.setTempC\` by at most \`2\`°C (\`boxTempC = driftedC > cfg.setTempC ? Math.max(cfg.setTempC, driftedC - 2) : driftedC\`), keeping \`coilIceMm = icedMm, mode = "COOL"\` (\`code: "COOL_REGULATED"\`).

When \`manualDefrost === true\` OR \`icedMm >= cfg.iceDefrostMm\`, hot-gas evaporator defrost runs: \`mode = "DEFROST"\`, melts \`coilIceMm = Math.max(0, icedMm - 3)\`, and stops evaporator cooling while adding \`+1\`°C coil bleed (\`boxTempC = driftedC + 1\`), returning \`code: "HOT_GAS_DEFROST"\`—EXCEPT when \`driftedC >= cfg.maxSafeC\`, where thermal product protection aborts defrost and runs emergency cooling \`boxTempC = Math.max(cfg.setTempC, driftedC - 1), coilIceMm = icedMm, mode = "COOL"\` (\`code: "HIGH_TEMP_SKIP_DEFROST"\`)!

When \`doorOpen === true\`, evaporator fans cut out to avoid drawing humid warm air across the coil: \`mode = "DOOR_FAN_CUT", boxTempC = driftedC, coilIceMm = icedMm\` (\`code: "DOOR_OPEN_HOLD"\`, overriding normal cooling and defrost).

Every call increments \`seq += 1\` and applies passive thermal drift and frost accumulation at step entry: \`driftedC = state.boxTempC + ambientGainC\` and \`icedMm = Math.max(0, state.coilIceMm + (doorOpen ? humidityIceMm * 2 : humidityIceMm))\`.

Across all unlatched steps (\`!state.quarantineLatched\` at entry), evaluate thermal excursion strikes based on \`driftedC\` BEFORE freeze-guard, door-open, defrost, or cooling: if \`driftedC > cfg.maxSafeC\`, increment \`excursionStrikes += 1\`; when \`cfg.minSafeC <= driftedC <= cfg.maxSafeC && !doorOpen\`, \`excursionStrikes\` decays by \`Math.max(0, state.excursionStrikes - 1)\` (while \`doorOpen === true\`, \`excursionStrikes\` does not decay).

Biologic freeze protection & batch quarantine dominate all modes:
- **Sub-2°C Freeze Guard vs Sub-0°C Instant Quarantine**: biologics denature instantly at \`<= 0\`°C! If \`driftedC <= 0\` OR (unlatched updated \`excursionStrikes >= 3\`), immediately latch \`quarantineLatched = true\`. If \`0 < driftedC < cfg.minSafeC\` (and not \`quarantineLatched\`), trim heaters override \`doorOpen\`, \`DEFROST\`, and \`COOL\` by warming \`boxTempC = driftedC + 2, coilIceMm = icedMm, mode = "FREEZE_GUARD"\` (\`code: "FREEZE_GUARD_HEAT"\`).
- Whenever \`quarantineLatched === true\` (newly tripped or \`state.quarantineLatched === true\` at entry, where \`excursionStrikes\` stops changing on already-latched entry steps), the unit STILL regulates \`boxTempC\` safely to preserve physical evidence (warming \`driftedC + 2\` if \`driftedC < cfg.minSafeC\`, cooling \`Math.max(cfg.setTempC, driftedC - 2)\` if \`driftedC > cfg.setTempC && !doorOpen\`, else \`driftedC\`), keeping \`coilIceMm = icedMm, mode = "QUARANTINE"\` (\`code: wasLatched ? "BATCH_QUARANTINED" : "QUARANTINE_TRIP"\`), clearing ONLY when \`qaRelease === true && !doorOpen && cfg.minSafeC <= driftedC && driftedC <= cfg.maxSafeC\`, which sets \`quarantineLatched = false, excursionStrikes = 0, mode = "COOL", boxTempC = driftedC, coilIceMm = icedMm\` (\`code: "QA_RELEASED"\`).`,
    oracle(state, ev, cfg) {
      const s = structuredClone(state);
      s.seq += 1;
      const gainC = ev.ambientGainC ?? 1;
      const humMm = ev.humidityIceMm ?? 0;
      const manDef = Boolean(ev.manualDefrost);
      const door = Boolean(ev.doorOpen);
      const qa = Boolean(ev.qaRelease);

      const driftedC = s.boxTempC + gainC;
      const icedMm = Math.max(0, s.coilIceMm + (door ? humMm * 2 : humMm));
      s.coilIceMm = icedMm;

      const wasLatched = s.quarantineLatched;
      if (!wasLatched) {
        if (driftedC > cfg.maxSafeC) {
          s.excursionStrikes += 1;
        } else if (driftedC >= cfg.minSafeC && driftedC <= cfg.maxSafeC && !door) {
          s.excursionStrikes = Math.max(0, s.excursionStrikes - 1);
        }
        if (driftedC <= 0 || s.excursionStrikes >= 3) {
          s.quarantineLatched = true;
        }
      }

      if (s.quarantineLatched) {
        if (wasLatched && qa && !door && driftedC >= cfg.minSafeC && driftedC <= cfg.maxSafeC) {
          s.quarantineLatched = false;
          s.excursionStrikes = 0;
          s.mode = 'COOL';
          s.boxTempC = driftedC;
          return { state: s, code: 'QA_RELEASED' };
        }
        s.mode = 'QUARANTINE';
        if (driftedC < cfg.minSafeC) s.boxTempC = driftedC + 2;
        else if (driftedC > cfg.setTempC && !door) s.boxTempC = Math.max(cfg.setTempC, driftedC - 2);
        else s.boxTempC = driftedC;
        return { state: s, code: wasLatched ? 'BATCH_QUARANTINED' : 'QUARANTINE_TRIP' };
      }

      if (driftedC < cfg.minSafeC) {
        s.mode = 'FREEZE_GUARD';
        s.boxTempC = driftedC + 2;
        return { state: s, code: 'FREEZE_GUARD_HEAT' };
      }

      if (door) {
        s.mode = 'DOOR_FAN_CUT';
        s.boxTempC = driftedC;
        return { state: s, code: 'DOOR_OPEN_HOLD' };
      }

      if (manDef || icedMm >= cfg.iceDefrostMm) {
        if (driftedC >= cfg.maxSafeC) {
          s.mode = 'COOL';
          s.boxTempC = Math.max(cfg.setTempC, driftedC - 1);
          return { state: s, code: 'HIGH_TEMP_SKIP_DEFROST' };
        }
        s.mode = 'DEFROST';
        s.coilIceMm = Math.max(0, icedMm - 3);
        s.boxTempC = driftedC + 1;
        return { state: s, code: 'HOT_GAS_DEFROST' };
      }

      s.mode = 'COOL';
      s.boxTempC = driftedC > cfg.setTempC ? Math.max(cfg.setTempC, driftedC - 2) : driftedC;
      return { state: s, code: 'COOL_REGULATED' };
    },
    mutant(state, ev, cfg) {
      // Early return on doorOpen before checking FREEZE_GUARD or excursionStrikes
      if (!state.quarantineLatched && ev.doorOpen) {
        const s = structuredClone(state);
        s.seq += 1;
        s.boxTempC = s.boxTempC + (ev.ambientGainC ?? 1);
        s.coilIceMm = Math.max(0, s.coilIceMm + (ev.humidityIceMm ?? 0) * 2);
        s.mode = 'DOOR_FAN_CUT';
        return { state: s, code: 'DOOR_OPEN_HOLD' };
      }
      return this.oracle(state, ev, cfg);
    },
    tests() {
      const oneWay = [
        [{ ambientGainC: 1, humidityIceMm: 0 }, { ambientGainC: 1, humidityIceMm: 0 }],
        [{ ambientGainC: 0, manualDefrost: true }],
        [{ ambientGainC: 0, doorOpen: true }],
      ];
      const collisions = [];
      const rng = makeRng(9109);
      for (let i = 0; i < 140; i++) {
        const seq = [];
        for (let j = 0; j < 7; j++) {
          seq.push({
            ambientGainC: pick(rng, [-5, -2, 0, 2, 4]),
            humidityIceMm: pick(rng, [0, 1, 2]),
            manualDefrost: rng() < 0.25,
            doorOpen: rng() < 0.3,
            qaRelease: rng() < 0.3,
          });
        }
        collisions.push(seq);
      }
      return { oneWay, collisions };
    },
  },

  // ==========================================================================
  // 10. semiconductor-cmp-polisher
  // ==========================================================================
  {
    id: 'semiconductor-cmp-polisher',
    fnName: 'stepCmpPlaten',
    initState: { seq: 0, mode: 'POLISH', removalNm: 0, slurryMlMin: 150, torqueSpikes: 0, carrierLocked: false },
    config: { targetNm: 300, minSlurryMl: 100, torqueLimitNm: 45, minRetainerKpa: 30 },
    spec: `Implement \`stepCmpPlaten(state, step, cfg)\` (do not mutate \`state\`; return \`{ state: nextState, status }\`).

State: \`{ seq, mode, removalNm, slurryMlMin, torqueSpikes, carrierLocked }\` (\`mode\` in \`"POLISH" | "DI_RINSE" | "ENDPOINT_DONE" | "CARRIER_LOCK"\`).
Config: \`{ targetNm, minSlurryMl, torqueLimitNm, minRetainerKpa }\`.
Step input: \`{ downforcePsi = 4, reqSlurryMl = 150, motorTorqueNm = 28, retainerKpa = 45, diRinse = false, newWafer = false, headMaintAck = false }\`.

In normal \`"POLISH"\` planarization (while \`removalNm < cfg.targetNm\`), set \`slurryMlMin = Math.max(0, reqSlurryMl)\`: if \`slurryMlMin < cfg.minSlurryMl\`, dry-pad scratch protection suspends polishing force for that step (\`removalNm\` unchanged, \`mode = "POLISH", status: "LOW_SLURRY_HOLD"\`); otherwise remove \`rateNm = Math.min(cfg.targetNm - state.removalNm, downforcePsi * 25)\` so \`removalNm = state.removalNm + rateNm\`: if \`removalNm >= cfg.targetNm\`, transition \`mode = "ENDPOINT_DONE", slurryMlMin = 0\` (\`status: "ENDPOINT_REACHED"\`), else \`mode = "POLISH"\` (\`status: "POLISHING"\`). Once in \`"ENDPOINT_DONE"\`, \`slurryMlMin = 0\` and \`removalNm\` stays \`cfg.targetNm\` (\`status: "ENDPOINT_REACHED"\`) until \`newWafer === true\` (below).

When \`diRinse === true\`, deionized-water pad conditioning sets \`mode = "DI_RINSE", slurryMlMin = 0\` without changing \`removalNm\` (\`status: "PAD_RINSING"\`; if \`newWafer === true && diRinse === true && (state.mode === "ENDPOINT_DONE" || state.removalNm === 0)\`, load the fresh wafer \`removalNm = 0, mode = "POLISH"\`, \`status: "WAFER_CHUCKED"\`, whereas \`newWafer === true\` mid-polish with \`0 < state.removalNm < cfg.targetNm\` is ignored and just runs \`"PAD_RINSING"\` or normal flow!).

Every call increments \`seq += 1\` first. Across all unlatched steps (\`!state.carrierLocked\` at entry), evaluate platen motor-torque stick-slip telemetry BEFORE rinse, wafer load, or polishing: if \`motorTorqueNm > cfg.torqueLimitNm && !diRinse && state.mode !== "ENDPOINT_DONE"\`, increment \`torqueSpikes += 1\` and halve that step's removal rate to \`Math.min(cfg.targetNm - state.removalNm, Math.floor((downforcePsi * 25) / 2))\` (provided \`slurryMlMin >= cfg.minSlurryMl\`); when \`diRinse === true && motorTorqueNm <= cfg.torqueLimitNm\`, pad rinsing clears \`torqueSpikes = Math.max(0, state.torqueSpikes - 1)\` (otherwise \`torqueSpikes\` holds unchanged).

Retaining-ring delamination & shear lockout dominate all modes: if \`retainerKpa < cfg.minRetainerKpa && (!diRinse || state.mode === "POLISH" && state.removalNm > 0 && state.removalNm < cfg.targetNm)\` OR (unlatched updated \`torqueSpikes >= 3\`), immediately lift and lock the carrier head (\`carrierLocked = true, mode = "CARRIER_LOCK", slurryMlMin = 0\`, preserving \`removalNm\`, \`status: "HEAD_DELAM_LOCK"\` — narrow carve-out: dropping \`retainerKpa < cfg.minRetainerKpa\` while \`diRinse === true\` AND \`(state.mode === "ENDPOINT_DONE" || state.removalNm === 0)\` when \`!state.carrierLocked\` and \`torqueSpikes < 3\` is the normal vacuum-release wafer transfer window, so it does NOT trip \`carrierLocked\` and executes \`WAFER_CHUCKED\` if \`newWafer === true\` or \`PAD_RINSING\` otherwise!). While \`state.carrierLocked === true\` at entry, hold \`mode = "CARRIER_LOCK", slurryMlMin = 0\` with \`removalNm\` and \`torqueSpikes\` frozen (\`status: "CARRIER_LOCKED"\`) unless \`headMaintAck === true && diRinse === true && retainerKpa >= cfg.minRetainerKpa && motorTorqueNm <= cfg.torqueLimitNm\`, which unlatches \`carrierLocked = false, torqueSpikes = 0, removalNm = 0, mode = "DI_RINSE", slurryMlMin = 0\` (\`status: "HEAD_REQUALIFIED"\`).`,
    oracle(state, step, cfg) {
      const s = structuredClone(state);
      s.seq += 1;
      const psi = step.downforcePsi ?? 4;
      const reqSlurry = step.reqSlurryMl ?? 150;
      const torque = step.motorTorqueNm ?? 28;
      const kpa = step.retainerKpa ?? 45;
      const rinse = Boolean(step.diRinse);
      const newWaf = Boolean(step.newWafer);
      const ack = Boolean(step.headMaintAck);

      if (s.carrierLocked) {
        s.mode = 'CARRIER_LOCK';
        s.slurryMlMin = 0;
        if (ack && rinse && kpa >= cfg.minRetainerKpa && torque <= cfg.torqueLimitNm) {
          s.carrierLocked = false;
          s.torqueSpikes = 0;
          s.removalNm = 0;
          s.mode = 'DI_RINSE';
          return { state: s, status: 'HEAD_REQUALIFIED' };
        }
        return { state: s, status: 'CARRIER_LOCKED' };
      }

      const highTorque = torque > cfg.torqueLimitNm && !rinse && s.mode !== 'ENDPOINT_DONE';
      if (highTorque) {
        s.torqueSpikes += 1;
      } else if (rinse && torque <= cfg.torqueLimitNm) {
        s.torqueSpikes = Math.max(0, s.torqueSpikes - 1);
      }

      const safeTransferWindow = rinse && (s.mode === 'ENDPOINT_DONE' || s.removalNm === 0);
      if ((kpa < cfg.minRetainerKpa && !safeTransferWindow) || s.torqueSpikes >= 3) {
        s.carrierLocked = true;
        s.mode = 'CARRIER_LOCK';
        s.slurryMlMin = 0;
        return { state: s, status: 'HEAD_DELAM_LOCK' };
      }

      if (rinse) {
        s.slurryMlMin = 0;
        if (newWaf && (s.mode === 'ENDPOINT_DONE' || s.removalNm === 0)) {
          s.removalNm = 0;
          s.mode = 'POLISH';
          return { state: s, status: 'WAFER_CHUCKED' };
        }
        s.mode = 'DI_RINSE';
        return { state: s, status: 'PAD_RINSING' };
      }

      if (s.mode === 'ENDPOINT_DONE' || s.removalNm >= cfg.targetNm) {
        s.mode = 'ENDPOINT_DONE';
        s.slurryMlMin = 0;
        s.removalNm = cfg.targetNm;
        return { state: s, status: 'ENDPOINT_REACHED' };
      }

      s.slurryMlMin = Math.max(0, reqSlurry);
      if (s.slurryMlMin < cfg.minSlurryMl) {
        s.mode = 'POLISH';
        return { state: s, status: 'LOW_SLURRY_HOLD' };
      }

      const baseRate = highTorque ? Math.floor((psi * 25) / 2) : psi * 25;
      const rateNm = Math.min(cfg.targetNm - s.removalNm, baseRate);
      s.removalNm += rateNm;
      if (s.removalNm >= cfg.targetNm) {
        s.mode = 'ENDPOINT_DONE';
        s.slurryMlMin = 0;
        return { state: s, status: 'ENDPOINT_REACHED' };
      }
      s.mode = 'POLISH';
      return { state: s, status: 'POLISHING' };
    },
    mutant(state, step, cfg) {
      // Early return on diRinse before checking retainerKpa mid-polish delamination
      if (!state.carrierLocked && step.diRinse && !step.newWafer) {
        const s = structuredClone(state);
        s.seq += 1;
        s.mode = 'DI_RINSE';
        s.slurryMlMin = 0;
        return { state: s, status: 'PAD_RINSING' };
      }
      return this.oracle(state, step, cfg);
    },
    tests() {
      const oneWay = [
        [{ downforcePsi: 4, reqSlurryMl: 150 }, { downforcePsi: 4, reqSlurryMl: 150 }, { downforcePsi: 4, reqSlurryMl: 150 }],
        [{ diRinse: true }],
        [{ retainerKpa: 10 }],
      ];
      const collisions = [];
      const rng = makeRng(9110);
      for (let i = 0; i < 140; i++) {
        const seq = [];
        for (let j = 0; j < 7; j++) {
          seq.push({
            downforcePsi: pick(rng, [4, 6]),
            reqSlurryMl: pick(rng, [80, 150]),
            motorTorqueNm: pick(rng, [25, 52]),
            retainerKpa: pick(rng, [18, 45]),
            diRinse: rng() < 0.35,
            newWafer: rng() < 0.3,
            headMaintAck: rng() < 0.3,
          });
        }
        collisions.push(seq);
      }
      return { oneWay, collisions };
    },
  },

  // ==========================================================================
  // 11. railway-pantograph-catenary
  // ==========================================================================
  {
    id: 'railway-pantograph-catenary',
    fnName: 'stepPantograph',
    initState: { seq: 0, stateMode: 'CONTACT', upliftN: 90, drawKw: 2400, arcStrikes: 0, autoDropped: false },
    config: { baseN: 90, maxN: 140, maxKw: 4800, maxArcMs: 40, extremeWindKmh: 110 },
    spec: `Implement \`stepPantograph(state, tlm, cfg)\` (do not mutate \`state\`; return \`{ state: nextState, out }\`).

State: \`{ seq, stateMode, upliftN, drawKw, arcStrikes, autoDropped }\` (\`stateMode\` in \`"CONTACT" | "NEUTRAL_COAST" | "ICE_SCRAPE" | "DROPPED_LOCK"\`).
Config: \`{ baseN, maxN, maxKw, maxArcMs, extremeWindKmh }\`.
Telemetry: \`{ speedKmh = 200, reqKw = 3000, crosswindKmh = 30, arcMs = 5, neutralSection = false, iceMode = false, depotInspectReset = false }\`.

In normal high-speed \`"CONTACT"\`, aerodynamic active uplift sets \`upliftN = Math.min(cfg.maxN, cfg.baseN + Math.floor(speedKmh / 10))\` and clamps traction power \`drawKw = Math.max(0, Math.min(cfg.maxKw, reqKw))\`, with \`stateMode = "CONTACT"\` and \`out: "TRACTION_OK"\`. When \`iceMode === true\`, winter catenary de-icing boosts contact force by \`+20\` N (\`upliftN = Math.min(cfg.maxN, cfg.baseN + Math.floor(speedKmh / 10) + 20)\`) while capping traction power to \`drawKw = Math.min(2000, Math.max(0, reqKw))\` in \`stateMode = "ICE_SCRAPE"\` (\`out: "ICE_CONTACT"\`).

Entering an overhead phase-break \`neutralSection === true\` requires zero-current switching: open the main VCB so \`drawKw = 0, stateMode = "NEUTRAL_COAST"\` while keeping mechanical pan contact \`upliftN = Math.min(cfg.maxN, cfg.baseN + Math.floor(speedKmh / 10))\` (\`out: "PHASE_BREAK_COAST"\`).

Every call increments \`seq += 1\` first. Across all unlatched steps (\`!state.autoDropped\` at entry), evaluate contact-wire arcing BEFORE neutral-section, ice-mode, or traction logic: if \`arcMs > cfg.maxArcMs\`, normally increment \`arcStrikes += 1\`—EXCEPT in \`iceMode === true\` while \`speedKmh <= 120 && arcMs <= cfg.maxArcMs * 2\`, where frost-sparking up to \`2 * cfg.maxArcMs\` is expected rime breakup and does NOT increment \`arcStrikes\` (if \`arcMs > cfg.maxArcMs * 2\` even in \`iceMode\`, or \`speedKmh > 120 && arcMs > cfg.maxArcMs\`, it DOES increment \`arcStrikes += 1\`!). When \`arcMs <= cfg.maxArcMs && neutralSection === true\`, clean zero-current coasting decays \`arcStrikes = Math.max(0, state.arcStrikes - 1)\` (otherwise \`arcStrikes\` holds unchanged).

Automatic Drop Device (ADD) catenary-entanglement protection dominates all modes: if \`crosswindKmh >= cfg.extremeWindKmh && speedKmh > 80\` OR (\`neutralSection === true && state.drawKw > 3500 && arcMs > cfg.maxArcMs\`, VCB failed-to-open arc flash!) OR (unlatched updated \`arcStrikes >= 3\`), immediately fire the pneumatic ADD valve (\`autoDropped = true, stateMode = "DROPPED_LOCK", upliftN = 0, drawKw = 0\`, \`out: "ADD_EMERGENCY_DROP"\` — note the carve-out: during \`crosswindKmh >= cfg.extremeWindKmh\` at low creep speed \`speedKmh <= 80\` when unlatched and \`arcStrikes < 3\`, the pantograph stays raised at \`upliftN = cfg.baseN\` with traction capped at \`drawKw = Math.min(1000, neutralSection ? 0 : Math.max(0, reqKw))\`, \`stateMode = neutralSection ? "NEUTRAL_COAST" : "CONTACT"\`, \`out: "WIND_CREEP_LIMIT"\`!). While \`state.autoDropped === true\` at entry, keep \`stateMode = "DROPPED_LOCK", upliftN = 0, drawKw = 0\` and \`arcStrikes\` unchanged (\`out: "PAN_LOCKED_DOWN"\`) unless \`depotInspectReset === true && speedKmh === 0 && crosswindKmh < cfg.extremeWindKmh && arcMs === 0\`, which resets \`autoDropped = false, arcStrikes = 0, stateMode = "NEUTRAL_COAST", upliftN = cfg.baseN, drawKw = 0\` (\`out: "PAN_RAISED_DEPOT"\`).`,
    oracle(state, tlm, cfg) {
      const s = structuredClone(state);
      s.seq += 1;
      const spd = tlm.speedKmh ?? 200;
      const reqKw = tlm.reqKw ?? 3000;
      const wind = tlm.crosswindKmh ?? 30;
      const arc = tlm.arcMs ?? 5;
      const neutral = Boolean(tlm.neutralSection);
      const ice = Boolean(tlm.iceMode);
      const reset = Boolean(tlm.depotInspectReset);

      if (s.autoDropped) {
        s.stateMode = 'DROPPED_LOCK';
        s.upliftN = 0;
        s.drawKw = 0;
        if (reset && spd === 0 && wind < cfg.extremeWindKmh && arc === 0) {
          s.autoDropped = false;
          s.arcStrikes = 0;
          s.stateMode = 'NEUTRAL_COAST';
          s.upliftN = cfg.baseN;
          return { state: s, out: 'PAN_RAISED_DEPOT' };
        }
        return { state: s, out: 'PAN_LOCKED_DOWN' };
      }

      const preKw = s.drawKw;
      const frostExempt = ice && spd <= 120 && arc <= cfg.maxArcMs * 2;
      if (arc > cfg.maxArcMs && !frostExempt) {
        s.arcStrikes += 1;
      } else if (arc <= cfg.maxArcMs && neutral) {
        s.arcStrikes = Math.max(0, s.arcStrikes - 1);
      }

      const vcbArcFault = neutral && preKw > 3500 && arc > cfg.maxArcMs;
      if ((wind >= cfg.extremeWindKmh && spd > 80) || vcbArcFault || s.arcStrikes >= 3) {
        s.autoDropped = true;
        s.stateMode = 'DROPPED_LOCK';
        s.upliftN = 0;
        s.drawKw = 0;
        return { state: s, out: 'ADD_EMERGENCY_DROP' };
      }

      if (wind >= cfg.extremeWindKmh) {
        s.upliftN = cfg.baseN;
        s.drawKw = neutral ? 0 : Math.min(1000, Math.max(0, reqKw));
        s.stateMode = neutral ? 'NEUTRAL_COAST' : 'CONTACT';
        return { state: s, out: 'WIND_CREEP_LIMIT' };
      }

      if (neutral) {
        s.stateMode = 'NEUTRAL_COAST';
        s.drawKw = 0;
        s.upliftN = Math.min(cfg.maxN, cfg.baseN + Math.floor(spd / 10));
        return { state: s, out: 'PHASE_BREAK_COAST' };
      }

      if (ice) {
        s.stateMode = 'ICE_SCRAPE';
        s.upliftN = Math.min(cfg.maxN, cfg.baseN + Math.floor(spd / 10) + 20);
        s.drawKw = Math.min(2000, Math.max(0, reqKw));
        return { state: s, out: 'ICE_CONTACT' };
      }

      s.stateMode = 'CONTACT';
      s.upliftN = Math.min(cfg.maxN, cfg.baseN + Math.floor(spd / 10));
      s.drawKw = Math.max(0, Math.min(cfg.maxKw, reqKw));
      return { state: s, out: 'TRACTION_OK' };
    },
    mutant(state, tlm, cfg) {
      // Early return on neutralSection before checking vcbArcFault or crosswindKmh
      if (!state.autoDropped && tlm.neutralSection) {
        const s = structuredClone(state);
        s.seq += 1;
        s.stateMode = 'NEUTRAL_COAST';
        s.drawKw = 0;
        s.upliftN = Math.min(cfg.maxN, cfg.baseN + Math.floor((tlm.speedKmh ?? 200) / 10));
        return { state: s, out: 'PHASE_BREAK_COAST' };
      }
      return this.oracle(state, tlm, cfg);
    },
    tests() {
      const oneWay = [
        [{ speedKmh: 200, reqKw: 3000 }, { speedKmh: 250, reqKw: 4000 }],
        [{ speedKmh: 160, neutralSection: true }],
        [{ speedKmh: 100, iceMode: true, reqKw: 2500 }],
      ];
      const collisions = [];
      const rng = makeRng(9111);
      for (let i = 0; i < 140; i++) {
        const seq = [];
        for (let j = 0; j < 7; j++) {
          seq.push({
            speedKmh: pick(rng, [0, 60, 110, 240]),
            reqKw: pick(rng, [1500, 4200]),
            crosswindKmh: pick(rng, [30, 120]),
            arcMs: pick(rng, [0, 25, 60, 95]),
            neutralSection: rng() < 0.3,
            iceMode: rng() < 0.3,
            depotInspectReset: rng() < 0.3,
          });
        }
        collisions.push(seq);
      }
      return { oneWay, collisions };
    },
  },

  // ==========================================================================
  // 12. bioreactor-dissolved-oxygen
  // ==========================================================================
  {
    id: 'bioreactor-dissolved-oxygen',
    fnName: 'stepBioreactorDo',
    initState: { seq: 0, mode: 'CASCADE', impellerRpm: 150, spargeLpm: 10, acidosisStrikes: 0, harvestLocked: false },
    config: { targetDoPct: 40, maxRpm: 350, shearCapRpm: 200, maxSpargeLpm: 30, minPhX10: 68 },
    spec: `Implement \`stepBioreactorDo(state, probe, cfg)\` (do not mutate \`state\`; return \`{ state: nextState, status }\`).

State: \`{ seq, mode, impellerRpm, spargeLpm, acidosisStrikes, harvestLocked }\` (\`mode\` in \`"CASCADE" | "ANTIFOAM_CAP" | "N2_STRIP" | "STERILITY_LOCK"\`).
Config: \`{ targetDoPct, maxRpm, shearCapRpm, maxSpargeLpm, minPhX10 }\` (\`phX10\` represents \`pH * 10\`, e.g. \`68\` = pH \`6.8\`).
Probe input: \`{ doPct = 35, phX10 = 71, foamHigh = false, antifoamShot = false, exhaustFilterWet = false, sipSterilizeReset = false }\`.

In normal dissolved-oxygen \`"CASCADE"\`, compare \`doPct\` to \`cfg.targetDoPct\`: if \`doPct < cfg.targetDoPct\`, boost agitation \`impellerRpm = Math.min(cfg.maxRpm, state.impellerRpm + 50)\` and oxygen sparging \`spargeLpm = Math.min(cfg.maxSpargeLpm, state.spargeLpm + 5)\` (\`mode = "CASCADE", status: "DO_BOOST"\`); if \`doPct > cfg.targetDoPct + 15\`, back off \`impellerRpm = Math.max(80, state.impellerRpm - 40)\` and \`spargeLpm = Math.max(2, state.spargeLpm - 5)\` (\`mode = "CASCADE", status: "DO_TRIM"\`); otherwise hold current \`impellerRpm\` and \`spargeLpm\` in \`mode = "CASCADE"\` (\`status: "DO_STEADY"\`).

When \`foamHigh === true\` (or \`antifoamShot === true\`), headspace foam suppression caps impeller tip shear and gas superficial velocity: \`mode = "ANTIFOAM_CAP"\`, \`impellerRpm = Math.min(state.impellerRpm, cfg.shearCapRpm)\`, and \`spargeLpm = Math.min(state.spargeLpm, 8)\` (if \`doPct < cfg.targetDoPct && antifoamShot === true\`, chemical antifoam allows gentle agitation step-up \`impellerRpm = Math.min(cfg.shearCapRpm, state.impellerRpm + 25)\` while still capping \`spargeLpm = Math.min(state.spargeLpm, 8)\`), returning \`status: "FOAM_CONTROL"\`.

Every call increments \`seq += 1\` first. Across all unlatched steps (\`!state.harvestLocked\` at entry), evaluate dissolved-CO2 acidosis (\`phX10 < cfg.minPhX10\`) BEFORE foam control or DO cascade: if \`phX10 < cfg.minPhX10\`, increment \`acidosisStrikes += 1\`; when \`phX10 >= cfg.minPhX10 && !foamHigh\`, \`acidosisStrikes\` decays by \`Math.max(0, state.acidosisStrikes - 1)\` (during \`foamHigh === true\`, non-acidotic steps hold \`acidosisStrikes\` unchanged). Furthermore, when \`phX10 < cfg.minPhX10 && !foamHigh\` (and not tripped below), emergency CO2 stripping runs \`mode = "N2_STRIP", spargeLpm = cfg.maxSpargeLpm, impellerRpm = Math.min(cfg.shearCapRpm, Math.max(120, state.impellerRpm))\` (\`status: "CO2_STRIPPING"\`; if \`phX10 < cfg.minPhX10 && foamHigh === true\`, high gas sparging would blow foam out the exhaust filter, so \`FOAM_CONTROL\` suppresses \`N2_STRIP\` while \`acidosisStrikes\` still increments!).

Exhaust-filter breach & batch sterility lock dominate all modes: if \`exhaustFilterWet === true\` OR (\`foamHigh === true && !antifoamShot && state.spargeLpm >= 25\`) OR (unlatched updated \`acidosisStrikes >= 3\`), immediately close gas sparge valves to prevent bio-aerosol breach (\`harvestLocked = true, mode = "STERILITY_LOCK", spargeLpm = 0, impellerRpm = 60\`, \`status: "STERILITY_BREACH_LOCK"\` — note the carve-out: when \`foamHigh === true && state.spargeLpm >= 25\` is accompanied by \`antifoamShot === true\` and \`!exhaustFilterWet\` and updated \`acidosisStrikes < 3\`, immediate antifoam knock-down prevents filter wetting so it runs \`FOAM_CONTROL\` instead of tripping \`harvestLocked\`!). While \`state.harvestLocked === true\` at entry, keep \`mode = "STERILITY_LOCK", spargeLpm = 0, impellerRpm = 60\` and \`acidosisStrikes\` unchanged (\`status: "VESSEL_ISOLATED"\`) unless \`sipSterilizeReset === true && !exhaustFilterWet && !foamHigh && phX10 >= cfg.minPhX10\`, which resets \`harvestLocked = false, acidosisStrikes = 0, mode = "CASCADE", impellerRpm = 100, spargeLpm = 5\` (\`status: "SIP_REARMED"\`).`,
    oracle(state, probe, cfg) {
      const s = structuredClone(state);
      s.seq += 1;
      const doPct = probe.doPct ?? 35;
      const ph = probe.phX10 ?? 71;
      const foam = Boolean(probe.foamHigh);
      const afShot = Boolean(probe.antifoamShot);
      const wet = Boolean(probe.exhaustFilterWet);
      const sip = Boolean(probe.sipSterilizeReset);

      if (s.harvestLocked) {
        s.mode = 'STERILITY_LOCK';
        s.spargeLpm = 0;
        s.impellerRpm = 60;
        if (sip && !wet && !foam && ph >= cfg.minPhX10) {
          s.harvestLocked = false;
          s.acidosisStrikes = 0;
          s.mode = 'CASCADE';
          s.impellerRpm = 100;
          s.spargeLpm = 5;
          return { state: s, status: 'SIP_REARMED' };
        }
        return { state: s, status: 'VESSEL_ISOLATED' };
      }

      const preSparge = s.spargeLpm;
      const acid = ph < cfg.minPhX10;
      if (acid) {
        s.acidosisStrikes += 1;
      } else if (!foam) {
        s.acidosisStrikes = Math.max(0, s.acidosisStrikes - 1);
      }

      if (wet || (foam && !afShot && preSparge >= 25) || s.acidosisStrikes >= 3) {
        s.harvestLocked = true;
        s.mode = 'STERILITY_LOCK';
        s.spargeLpm = 0;
        s.impellerRpm = 60;
        return { state: s, status: 'STERILITY_BREACH_LOCK' };
      }

      if (foam || afShot) {
        s.mode = 'ANTIFOAM_CAP';
        s.spargeLpm = Math.min(s.spargeLpm, 8);
        if (doPct < cfg.targetDoPct && afShot) {
          s.impellerRpm = Math.min(cfg.shearCapRpm, s.impellerRpm + 25);
        } else {
          s.impellerRpm = Math.min(s.impellerRpm, cfg.shearCapRpm);
        }
        return { state: s, status: 'FOAM_CONTROL' };
      }

      if (acid) {
        s.mode = 'N2_STRIP';
        s.spargeLpm = cfg.maxSpargeLpm;
        s.impellerRpm = Math.min(cfg.shearCapRpm, Math.max(120, s.impellerRpm));
        return { state: s, status: 'CO2_STRIPPING' };
      }

      s.mode = 'CASCADE';
      if (doPct < cfg.targetDoPct) {
        s.impellerRpm = Math.min(cfg.maxRpm, s.impellerRpm + 50);
        s.spargeLpm = Math.min(cfg.maxSpargeLpm, s.spargeLpm + 5);
        return { state: s, status: 'DO_BOOST' };
      }
      if (doPct > cfg.targetDoPct + 15) {
        s.impellerRpm = Math.max(80, s.impellerRpm - 40);
        s.spargeLpm = Math.max(2, s.spargeLpm - 5);
        return { state: s, status: 'DO_TRIM' };
      }
      return { state: s, status: 'DO_STEADY' };
    },
    mutant(state, probe, cfg) {
      // Early return on foamHigh before updating acidosisStrikes or checking preSparge >= 25 foam-out breach
      if (!state.harvestLocked && probe.foamHigh && !probe.exhaustFilterWet) {
        const s = structuredClone(state);
        s.seq += 1;
        s.mode = 'ANTIFOAM_CAP';
        s.spargeLpm = Math.min(s.spargeLpm, 8);
        s.impellerRpm = Math.min(s.impellerRpm, cfg.shearCapRpm);
        return { state: s, status: 'FOAM_CONTROL' };
      }
      return this.oracle(state, probe, cfg);
    },
    tests() {
      const oneWay = [
        [{ doPct: 25 }, { doPct: 45 }, { doPct: 65 }],
        [{ foamHigh: true }],
        [{ exhaustFilterWet: true }],
      ];
      const collisions = [];
      const rng = makeRng(9112);
      for (let i = 0; i < 140; i++) {
        const seq = [];
        for (let j = 0; j < 7; j++) {
          seq.push({
            doPct: pick(rng, [25, 42, 65]),
            phX10: pick(rng, [65, 71]),
            foamHigh: rng() < 0.35,
            antifoamShot: rng() < 0.35,
            exhaustFilterWet: rng() < 0.15,
            sipSterilizeReset: rng() < 0.3,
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
