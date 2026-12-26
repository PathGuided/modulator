// Ten happy-path-first (inverted-precedence) multi-clause state-transition specifications
// for the prospective follow-up trial under parnas-tables (`inverted-clause-precedence`).
// Each specification states normal operations first, cross-cutting state/counter couplings second,
// mid-tier exemptions third, emergency overrides fourth, and top-priority latches last.

function makeRng(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

const pick = (rng, arr) => arr[Math.floor(rng() * arr.length)];

export const invertedCases = [
  // ==========================================================================
  // 1. hvac-smoke-damper
  // ==========================================================================
  {
    id: 'hvac-smoke-damper',
    fnName: 'stepDamperControl',
    initState: { mode: 'COMFORT', damperPct: 50, exhaustOn: false, filterAlerts: 0, fireSealed: false, seq: 0 },
    config: { maxDpPa: 120, purgePct: 100, surgeryPct: 80 },
    spec: `Implement \`stepDamperControl(state, sig, cfg)\` in JavaScript. Do not mutate \`state\`; return \`{ state: nextState, cmd }\`.

Shapes:
- \`state\`: \`{ mode, damperPct, exhaustOn, filterAlerts, fireSealed, seq }\` (\`mode\` in \`"COMFORT" | "SURGERY_POS" | "SMOKE_PURGE" | "FIRE_SEAL"\`)
- \`sig\`: \`{ targetPct, filterDp, damperJammed, surgerySwitch, corridorSmoke, ductTempMelt, chiefReset }\` (\`targetPct\` 0..100; \`filterDp\` >= 0; booleans default \`false\`)
- \`cfg\`: \`{ maxDpPa, purgePct, surgeryPct }\`

Specification:

**Comfort Ventilation & Damper Jam**: In \`"COMFORT"\` mode, when \`!damperJammed\` and filter pressure is within limits, \`damperPct\` moves to \`sig.targetPct\`, \`exhaustOn\` is \`true\` iff \`sig.targetPct > 0\`, and \`cmd\` is \`"MODULATE"\`. Whenever \`damperJammed === true\` during a step that attempts to change \`damperPct\` from \`state.damperPct\`, \`damperPct\` remains at \`state.damperPct\`, \`exhaustOn\` stays \`state.exhaustOn\`, and \`cmd\` is \`"JAM_FAULT"\`—except smoke purge actuator boost overcomes \`damperJammed\` to force \`cfg.purgePct\`, and fire-seal spring return always closes to \`0\` even when \`damperJammed === true\`. (If \`damperJammed === true\` on a step where the target \`damperPct\` already equals \`state.damperPct\`, no movement is needed so \`damperJammed\` does not trigger \`"JAM_FAULT"\`.)

**Filter Differential Pressure**: Whenever \`filterDp > cfg.maxDpPa\` while \`state.exhaustOn === true\` at entry, \`filterAlerts\` increments by 1 (across all modes, including melt or seal steps), and in \`"COMFORT"\` or \`"SURGERY_POS"\` modes high filter pressure caps the requested \`damperPct\` at \`Math.min(requestedPct, 40)\` (before checking \`damperJammed\`!) and emits \`cmd: "FILTER_DERATE"\` (unless \`"JAM_FAULT"\` occurs when trying to move to that capped position). When \`state.exhaustOn === false\` at entry, \`filterDp > cfg.maxDpPa\` is ignored (neither incrementing \`filterAlerts\` nor derating).

**Surgical Positive-Pressure Mode**: \`surgerySwitch === true\` places or keeps the zone in \`"SURGERY_POS"\` (when not overridden by smoke purge or fire seal): requested \`damperPct\` is \`cfg.surgeryPct\` (subject to Filter Differential Pressure cap if \`state.exhaustOn === true && filterDp > cfg.maxDpPa\`, and subject to \`damperJammed\`), \`exhaustOn\` is forced to \`false\` (positive-pressure room seals return exhaust, unless \`"JAM_FAULT"\` preserves \`state.exhaustOn\`), and \`cmd\` is \`"SURGERY_HOLD"\` (or \`"FILTER_DERATE"\` / \`"JAM_FAULT"\` when applicable). Turning \`surgerySwitch === false\` while in \`"SURGERY_POS"\` returns to \`"COMFORT"\` and evaluates Comfort Ventilation on that step.

**Corridor Smoke Purge**: \`corridorSmoke === true\` latches \`mode = "SMOKE_PURGE"\` (unless preempted by fire seal), overriding \`surgerySwitch\`. While in \`"SMOKE_PURGE"\` (even after \`corridorSmoke\` clears!), boost actuators force \`damperPct = cfg.purgePct\` and \`exhaustOn = true\` (ignoring both \`damperJammed\` and Filter Differential Pressure derating, though \`filterAlerts\` still increments if \`state.exhaustOn && filterDp > cfg.maxDpPa\`), returning \`cmd: "PURGE_ACTIVE"\`. Clearing \`"SMOKE_PURGE"\` back to \`"COMFORT"\` requires \`chiefReset === true && !corridorSmoke\` (\`damperPct = 50, exhaustOn = true, cmd: "PURGE_CLEARED"\`).

**Fusible-Link Fire Seal & Audit Sequence**: Every call increments \`seq\` by 1. \`ductTempMelt === true\` immediately latches \`fireSealed = true\` and \`mode = "FIRE_SEAL"\`—dominating all other modes and \`chiefReset\`: spring return slams \`damperPct = 0\`, and \`exhaustOn\` shuts \`false\` UNLESS \`state.mode === "SMOKE_PURGE" || corridorSmoke\` (during active or latched smoke purge, exhaust fan stays \`true\` on the melt step to evacuate duct smoke while supply damper slams \`0\`!), returning \`cmd: "FUSIBLE_SEAL"\`. While \`fireSealed === true\` (and \`!ductTempMelt\`), the unit stays locked in \`"FIRE_SEAL"\` with \`damperPct = 0\` (keeping current \`exhaustOn\`, still counting \`filterAlerts\` if \`state.exhaustOn && filterDp > cfg.maxDpPa\`, \`cmd: "SEAL_LOCKED"\`) until \`chiefReset === true && !corridorSmoke\`, which resets \`fireSealed = false, mode = "COMFORT", damperPct = 0, exhaustOn = false, cmd: "SEAL_REPLACED"\`.`,
    oracle(state, sig, cfg) {
      const s = { ...state };
      s.seq += 1;
      const {
        targetPct = 50,
        filterDp = 0,
        damperJammed = false,
        surgerySwitch = false,
        corridorSmoke = false,
        ductTempMelt = false,
        chiefReset = false,
      } = sig;

      const highFilter = state.exhaustOn && filterDp > cfg.maxDpPa;
      if (highFilter) s.filterAlerts += 1;

      if (ductTempMelt) {
        const smokeCtx = state.mode === 'SMOKE_PURGE' || corridorSmoke;
        s.fireSealed = true;
        s.mode = 'FIRE_SEAL';
        s.damperPct = 0;
        s.exhaustOn = smokeCtx;
        return { state: s, cmd: 'FUSIBLE_SEAL' };
      }

      if (s.fireSealed) {
        if (chiefReset && !corridorSmoke) {
          s.fireSealed = false;
          s.mode = 'COMFORT';
          s.damperPct = 0;
          s.exhaustOn = false;
          return { state: s, cmd: 'SEAL_REPLACED' };
        }
        s.mode = 'FIRE_SEAL';
        s.damperPct = 0;
        return { state: s, cmd: 'SEAL_LOCKED' };
      }

      if (s.mode === 'SMOKE_PURGE' || corridorSmoke) {
        s.mode = 'SMOKE_PURGE';
        if (chiefReset && !corridorSmoke) {
          s.mode = 'COMFORT';
          s.damperPct = 50;
          s.exhaustOn = true;
          return { state: s, cmd: 'PURGE_CLEARED' };
        }
        s.damperPct = cfg.purgePct;
        s.exhaustOn = true;
        return { state: s, cmd: 'PURGE_ACTIVE' };
      }

      if (surgerySwitch) {
        s.mode = 'SURGERY_POS';
        const reqPct = highFilter ? Math.min(cfg.surgeryPct, 40) : cfg.surgeryPct;
        if (damperJammed && reqPct !== state.damperPct) {
          return { state: s, cmd: 'JAM_FAULT' };
        }
        s.damperPct = reqPct;
        s.exhaustOn = false;
        return { state: s, cmd: highFilter ? 'FILTER_DERATE' : 'SURGERY_HOLD' };
      }

      s.mode = 'COMFORT';
      const reqPct = highFilter ? Math.min(targetPct, 40) : targetPct;
      if (damperJammed && reqPct !== state.damperPct) {
        return { state: s, cmd: 'JAM_FAULT' };
      }
      s.damperPct = reqPct;
      s.exhaustOn = targetPct > 0;
      return { state: s, cmd: highFilter ? 'FILTER_DERATE' : 'MODULATE' };
    },
    mutant(state, sig, cfg) {
      if (sig.ductTempMelt) {
        const s = { ...state, seq: state.seq + 1, fireSealed: true, mode: 'FIRE_SEAL', damperPct: 0, exhaustOn: false };
        return { state: s, cmd: 'FUSIBLE_SEAL' };
      }
      return invertedCases[0].oracle(state, sig, cfg);
    },
    tests() {
      const oneWay = [
        [{ targetPct: 70, filterDp: 40 }, { targetPct: 0, filterDp: 40 }],
        [{ targetPct: 70, surgerySwitch: true }, { targetPct: 60, surgerySwitch: false }],
        [{ targetPct: 70, corridorSmoke: true }, { targetPct: 50, chiefReset: true }],
      ];
      const collisions = [];
      const rng = makeRng(3001);
      for (let i = 0; i < 140; i++) {
        const seq = [];
        for (let j = 0; j < 6; j++) {
          seq.push({
            targetPct: pick(rng, [0, 40, 50, 80, 90]),
            filterDp: pick(rng, [50, 150]),
            damperJammed: rng() < 0.25,
            surgerySwitch: rng() < 0.28,
            corridorSmoke: rng() < 0.22,
            ductTempMelt: rng() < 0.14,
            chiefReset: rng() < 0.22,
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
    initState: { mode: 'DRILLING', annularClosed: false, accumBar: 210, kickAlerts: 0, sheared: false, seq: 0 },
    config: { minOpBar: 150, shearCostBar: 60, closeCostBar: 25, rechargeBar: 40, maxBar: 210 },
    spec: `Implement \`stepBopStack(state, sig, cfg)\` in JavaScript. Do not mutate \`state\`; return \`{ state: nextState, action }\`.

Shapes:
- \`state\`: \`{ mode, annularClosed, accumBar, kickAlerts, sheared, seq }\` (\`mode\` in \`"DRILLING" | "WELL_SHUT" | "EDS_UNLATCH" | "DEADMAN_SHEAR"\`)
- \`sig\`: \`{ closeAnnular, openAnnular, podSupplyOk, kickDetected, toolJointInStack, edsTrigger, umbilicalLost, rovIntervention }\` (booleans default \`false\`)
- \`cfg\`: \`{ minOpBar, shearCostBar, closeCostBar, rechargeBar, maxBar }\`

Specification:

**Drilling Operations & Hydraulic Accumulator**: Whenever \`podSupplyOk === true\` and \`!umbilicalLost\` (on a step where \`!state.sheared\` at entry), surface pumps recharge \`accumBar = Math.min(cfg.maxBar, state.accumBar + cfg.rechargeBar)\` BEFORE evaluating valve actuation on that step. In \`"DRILLING"\` mode (when no kick, EDS, or deadman rule intervenes), \`closeAnnular === true\` closes the annular preventer if \`!state.annularClosed\` (requires post-recharge \`accumBar >= cfg.minOpBar\`, deducting \`cfg.closeCostBar\`, setting \`annularClosed = true, mode = "WELL_SHUT", action = "ANNULAR_SHUT"\`; if \`accumBar < cfg.minOpBar\`, fails with \`action = "LOW_ACCUM"\`), while \`openAnnular === true\` (ignored if \`closeAnnular\` is also true) opens \`annularClosed = false\` (\`action = "DRILLING_OPEN"\`), and otherwise \`action = "DRILLING_IDLE"\`.

**Kick Detection & Well Shut-In**: Whenever \`kickDetected === true\` while \`!state.annularClosed\` (across any non-sheared step, even if \`umbilicalLost\` or \`edsTrigger\` also fires!), \`kickAlerts\` increments by 1 (once \`state.annularClosed === true\` at entry, kicks are already contained so \`kickAlerts\` does not increment). In \`"DRILLING"\` or \`"WELL_SHUT"\` (when neither EDS nor Deadman claims the step): \`kickDetected === true\` sets \`mode = "WELL_SHUT"\`: if \`state.annularClosed\` is already \`true\`, return \`action = "KICK_SHUT_IN"\`; if \`!state.annularClosed\` and \`accumBar >= cfg.closeCostBar\`, deduct \`cfg.closeCostBar\` (emergency kick shut-in acts even below \`cfg.minOpBar\`), set \`annularClosed = true\`, and return \`action = "KICK_SHUT_IN"\`; if \`!state.annularClosed\` and \`accumBar < cfg.closeCostBar\`, leave \`accumBar\` and \`annularClosed\` unchanged and return \`action = "KICK_ACCUM_FAIL"\`. While in \`"WELL_SHUT"\` without \`kickDetected\`: \`openAnnular === true\` re-opens \`annularClosed = false, mode = "DRILLING", action = "WELL_REOPENED"\`, else \`action = "SHUT_HOLD"\`.

**Emergency Disconnect Sequence (EDS)**: \`edsTrigger === true\` (when not preempted by Deadman) initiates \`mode = "EDS_UNLATCH"\`: if \`toolJointInStack === true\`, blind shear rams cannot cut the thick tool joint—if \`!state.annularClosed\` and \`accumBar >= cfg.closeCostBar\`, it closes \`annularClosed = true\` (\`accumBar -= cfg.closeCostBar\`), latching \`mode = "EDS_UNLATCH"\` without shearing (\`action = "EDS_JOINT_BLOCKED"\`). Once in \`mode === "EDS_UNLATCH"\` (or on the \`edsTrigger\` step itself) when \`!toolJointInStack\`: if \`accumBar >= cfg.shearCostBar\`, shear rams fire—deducting \`cfg.shearCostBar\`, latching \`sheared = true, annularClosed = true, mode = "DEADMAN_SHEAR", action = "EDS_SHEARED"\`; if \`accumBar < cfg.shearCostBar\`, stays in \`"EDS_UNLATCH"\` with \`action = "EDS_LOW_PRESSURE"\`.

**Autoshear Deadman & Monotonic Sequence**: Every call increments \`seq\` by 1. Once \`state.sheared === true\` at entry, accumulator recharge and all normal/EDS/deadman commands are locked out (\`action = "SHEAR_LOCKED"\`) until \`rovIntervention === true && !umbilicalLost && !kickDetected\`, which replaces the cassette and resets \`sheared = false, mode = "WELL_SHUT", annularClosed = true, accumBar = cfg.maxBar, action = "ROV_RESET"\`. When \`!state.sheared\` at entry, \`umbilicalLost === true\` triggers autonomous Deadman (dominating \`edsTrigger\`, \`rovIntervention\`, and \`podSupplyOk\`): Deadman fires shear rams regardless of \`toolJointInStack\` (autonomous emergency over-boost cuts or crimps whatever is in stack!) PROVIDED \`accumBar >= cfg.shearCostBar\` (\`accumBar -= cfg.shearCostBar, sheared = true, annularClosed = true, mode = "DEADMAN_SHEAR", action = "DEADMAN_FIRED"\`); if \`accumBar < cfg.shearCostBar\`, Deadman cannot shear so it falls back to \`mode = "EDS_UNLATCH"\` and returns \`action = "DEADMAN_DEPLETED"\`.`,
    oracle(state, sig, cfg) {
      const s = { ...state };
      s.seq += 1;
      const {
        closeAnnular = false,
        openAnnular = false,
        podSupplyOk = false,
        kickDetected = false,
        toolJointInStack = false,
        edsTrigger = false,
        umbilicalLost = false,
        rovIntervention = false,
      } = sig;

      if (state.sheared) {
        if (rovIntervention && !umbilicalLost && !kickDetected) {
          s.sheared = false;
          s.mode = 'WELL_SHUT';
          s.annularClosed = true;
          s.accumBar = cfg.maxBar;
          return { state: s, action: 'ROV_RESET' };
        }
        return { state: s, action: 'SHEAR_LOCKED' };
      }

      if (podSupplyOk && !umbilicalLost) {
        s.accumBar = Math.min(cfg.maxBar, s.accumBar + cfg.rechargeBar);
      }

      if (kickDetected && !state.annularClosed) {
        s.kickAlerts += 1;
      }

      if (umbilicalLost) {
        if (s.accumBar >= cfg.shearCostBar) {
          s.accumBar -= cfg.shearCostBar;
          s.sheared = true;
          s.annularClosed = true;
          s.mode = 'DEADMAN_SHEAR';
          return { state: s, action: 'DEADMAN_FIRED' };
        }
        s.mode = 'EDS_UNLATCH';
        return { state: s, action: 'DEADMAN_DEPLETED' };
      }

      if (s.mode === 'EDS_UNLATCH' || edsTrigger) {
        s.mode = 'EDS_UNLATCH';
        if (toolJointInStack) {
          if (!s.annularClosed && s.accumBar >= cfg.closeCostBar) {
            s.accumBar -= cfg.closeCostBar;
            s.annularClosed = true;
          }
          return { state: s, action: 'EDS_JOINT_BLOCKED' };
        }
        if (s.accumBar >= cfg.shearCostBar) {
          s.accumBar -= cfg.shearCostBar;
          s.sheared = true;
          s.annularClosed = true;
          s.mode = 'DEADMAN_SHEAR';
          return { state: s, action: 'EDS_SHEARED' };
        }
        return { state: s, action: 'EDS_LOW_PRESSURE' };
      }

      if (kickDetected) {
        s.mode = 'WELL_SHUT';
        if (!s.annularClosed) {
          if (s.accumBar < cfg.closeCostBar) {
            return { state: s, action: 'KICK_ACCUM_FAIL' };
          }
          s.accumBar -= cfg.closeCostBar;
          s.annularClosed = true;
        }
        return { state: s, action: 'KICK_SHUT_IN' };
      }

      if (s.mode === 'WELL_SHUT') {
        if (openAnnular && !closeAnnular) {
          s.annularClosed = false;
          s.mode = 'DRILLING';
          return { state: s, action: 'WELL_REOPENED' };
        }
        return { state: s, action: 'SHUT_HOLD' };
      }

      // DRILLING
      if (closeAnnular && !s.annularClosed) {
        if (s.accumBar >= cfg.minOpBar) {
          s.accumBar -= cfg.closeCostBar;
          s.annularClosed = true;
          s.mode = 'WELL_SHUT';
          return { state: s, action: 'ANNULAR_SHUT' };
        }
        return { state: s, action: 'LOW_ACCUM' };
      }
      if (openAnnular && !closeAnnular) {
        s.annularClosed = false;
        return { state: s, action: 'DRILLING_OPEN' };
      }
      return { state: s, action: 'DRILLING_IDLE' };
    },
    mutant(state, sig, cfg) {
      if (sig.umbilicalLost && !state.sheared && sig.podSupplyOk) {
        const s = { ...state, accumBar: Math.min(cfg.maxBar, state.accumBar + cfg.rechargeBar) };
        return invertedCases[1].oracle(s, { ...sig, podSupplyOk: false }, cfg);
      }
      return invertedCases[1].oracle(state, sig, cfg);
    },
    tests() {
      const oneWay = [
        [{ closeAnnular: true }, { openAnnular: true }],
        [{ kickDetected: true }, { openAnnular: true }],
        [{ edsTrigger: true }, { rovIntervention: true }],
      ];
      const collisions = [];
      const rng = makeRng(3002);
      for (let i = 0; i < 140; i++) {
        const seq = [];
        for (let j = 0; j < 6; j++) {
          seq.push({
            closeAnnular: rng() < 0.25,
            openAnnular: rng() < 0.25,
            podSupplyOk: rng() < 0.35,
            kickDetected: rng() < 0.25,
            toolJointInStack: rng() < 0.3,
            edsTrigger: rng() < 0.2,
            umbilicalLost: rng() < 0.16,
            rovIntervention: rng() < 0.2,
          });
        }
        collisions.push(seq);
      }
      return { oneWay, collisions };
    },
  },

  // ==========================================================================
  // 3. autonomous-train-atp
  // ==========================================================================
  {
    id: 'autonomous-train-atp',
    fnName: 'stepAtpBrake',
    initState: { mode: 'CRUISE', brakePct: 0, overspeedStrikes: 0, ebLatched: false, seq: 0 },
    config: { shuntCapKmh: 25, ebMarginKmh: 15 },
    spec: `Implement \`stepAtpBrake(state, tel, cfg)\` in JavaScript. Do not mutate \`state\`; return \`{ state: nextState, status }\`.

Shapes:
- \`state\`: \`{ mode, brakePct, overspeedStrikes, ebLatched, seq }\` (\`mode\` in \`"CRUISE" | "SERVICE_BRAKE" | "SHUNT" | "EB_LOCK"\`)
- \`tel\`: \`{ speedKmh, limitKmh, wetRail, shuntKey, rollbackDetected, baliseLost, driverAck }\` (\`speedKmh >= 0, limitKmh >= 0\`; booleans default \`false\`)
- \`cfg\`: \`{ shuntCapKmh, ebMarginKmh }\`

Specification:

**Normal Speed Supervision**: In \`"CRUISE"\` or \`"SERVICE_BRAKE"\` (when no shunt, balise loss, rollback, or EB latch intervenes), compare \`speedKmh\` against \`effLimit = tel.wetRail ? Math.floor(tel.limitKmh * 0.8) : tel.limitKmh\`. When \`speedKmh <= effLimit\`, \`mode\` is \`"CRUISE"\`, \`brakePct = 0\`, and \`status = "CLEAR"\`. When \`effLimit < speedKmh < effLimit + cfg.ebMarginKmh\`, service braking engages (\`mode = "SERVICE_BRAKE", brakePct = tel.wetRail ? 80 : 60, status = "SERVICE_APPLY"\`).

**Overspeed Strike Telemetry**: On every step where \`!state.ebLatched\` at entry, if \`speedKmh > effLimit\` (using \`effLimit = tel.wetRail ? Math.floor(tel.limitKmh * 0.8) : tel.limitKmh\`, EXCEPT when operating under active \`shuntKey === true\` without \`baliseLost\`, where the speed reference is \`cfg.shuntCapKmh\` unaffected by \`wetRail\`!), \`overspeedStrikes\` increments by 1; when \`speedKmh\` is within the applicable reference on a non-EB-latched step (and no EB triggers on that step), \`overspeedStrikes\` does not reset—it resets to \`0\` ONLY upon a valid \`driverAck\` EB release or when \`speedKmh === 0 && !state.ebLatched\`.

**Yard Shunt Mode**: \`shuntKey === true\` selects \`mode = "SHUNT"\` (unless preempted by EB triggers or an existing EB latch), bypassing track \`limitKmh\` and \`wetRail\` derating: while \`speedKmh <= cfg.shuntCapKmh\`, \`brakePct = 0, status = "SHUNT_OK"\`; if \`speedKmh > cfg.shuntCapKmh\`, yard overspeed trips emergency braking immediately (no service-brake buffer exists in shunt mode!). Turning \`shuntKey === false\` leaves \`"SHUNT"\` and evaluates Normal Speed Supervision.

**Balise Loss & Severe Overspeed EB**: Emergency braking (\`ebLatched = true, mode = "EB_LOCK", brakePct = 100\`) trips on any non-latched step whenever: (a) \`baliseLost === true\` AND \`speedKmh > 0\` (at \`speedKmh === 0\`, \`baliseLost\` holds the train at standstill in \`mode = "SERVICE_BRAKE", brakePct = 100, status = "BALISE_STANDSTILL"\` without latching \`ebLatched\`!), (b) \`shuntKey === true && !baliseLost && speedKmh > cfg.shuntCapKmh\`, (c) \`(!shuntKey || baliseLost) && speedKmh >= effLimit + cfg.ebMarginKmh\`, or (d) updated \`overspeedStrikes >= 3\`. When tripped via these rules, \`status\` is \`"EB_TRIPPED"\`.

**Rollback Interlock, Standstill Release & Audit Sequence**: Every call increments \`seq\` by 1. \`rollbackDetected === true\` immediately trips \`ebLatched = true, mode = "EB_LOCK", brakePct = 100, status = "ROLLBACK_EB"\`—overriding \`shuntKey\`, \`speedKmh === 0\`, and \`driverAck\`. Once \`state.ebLatched === true\` at entry (and \`!rollbackDetected\`), \`mode\` stays \`"EB_LOCK"\` with \`brakePct = 100\` (\`status = "EB_HELD"\`) until \`driverAck === true && speedKmh === 0 && !baliseLost\`, which releases \`ebLatched = false, overspeedStrikes = 0, mode = (shuntKey ? "SHUNT" : "CRUISE"), brakePct = 0, status = "EB_RELEASED"\`.`,
    oracle(state, tel, cfg) {
      const s = { ...state };
      s.seq += 1;
      const {
        speedKmh = 0,
        limitKmh = 60,
        wetRail = false,
        shuntKey = false,
        rollbackDetected = false,
        baliseLost = false,
        driverAck = false,
      } = tel;

      const effLimit = wetRail ? Math.floor(limitKmh * 0.8) : limitKmh;

      if (rollbackDetected) {
        if (!state.ebLatched) {
          const ref = shuntKey && !baliseLost ? cfg.shuntCapKmh : effLimit;
          if (speedKmh > ref) s.overspeedStrikes += 1;
        }
        s.ebLatched = true;
        s.mode = 'EB_LOCK';
        s.brakePct = 100;
        return { state: s, status: 'ROLLBACK_EB' };
      }

      if (state.ebLatched) {
        if (driverAck && speedKmh === 0 && !baliseLost) {
          s.ebLatched = false;
          s.overspeedStrikes = 0;
          s.mode = shuntKey ? 'SHUNT' : 'CRUISE';
          s.brakePct = 0;
          return { state: s, status: 'EB_RELEASED' };
        }
        s.mode = 'EB_LOCK';
        s.brakePct = 100;
        return { state: s, status: 'EB_HELD' };
      }

      // Not ebLatched at entry and !rollbackDetected
      const refLimit = shuntKey && !baliseLost ? cfg.shuntCapKmh : effLimit;
      if (speedKmh > refLimit) {
        s.overspeedStrikes += 1;
      }

      const tripA = baliseLost && speedKmh > 0;
      const tripB = shuntKey && !baliseLost && speedKmh > cfg.shuntCapKmh;
      const tripC = (!shuntKey || baliseLost) && speedKmh >= effLimit + cfg.ebMarginKmh;
      const tripD = s.overspeedStrikes >= 3;

      if (tripA || tripB || tripC || tripD) {
        s.ebLatched = true;
        s.mode = 'EB_LOCK';
        s.brakePct = 100;
        return { state: s, status: 'EB_TRIPPED' };
      }

      if (speedKmh === 0) {
        s.overspeedStrikes = 0;
      }

      if (baliseLost && speedKmh === 0) {
        s.mode = 'SERVICE_BRAKE';
        s.brakePct = 100;
        return { state: s, status: 'BALISE_STANDSTILL' };
      }

      if (shuntKey) {
        s.mode = 'SHUNT';
        s.brakePct = 0;
        return { state: s, status: 'SHUNT_OK' };
      }

      if (speedKmh <= effLimit) {
        s.mode = 'CRUISE';
        s.brakePct = 0;
        return { state: s, status: 'CLEAR' };
      }

      s.mode = 'SERVICE_BRAKE';
      s.brakePct = wetRail ? 80 : 60;
      return { state: s, status: 'SERVICE_APPLY' };
    },
    mutant(state, tel, cfg) {
      if (tel.baliseLost && tel.speedKmh === 0 && !state.ebLatched && !tel.rollbackDetected) {
        const s = { ...state, seq: state.seq + 1, ebLatched: true, mode: 'EB_LOCK', brakePct: 100 };
        return { state: s, status: 'EB_TRIPPED' };
      }
      return invertedCases[2].oracle(state, tel, cfg);
    },
    tests() {
      const oneWay = [
        [{ speedKmh: 40, limitKmh: 60 }, { speedKmh: 65, limitKmh: 60 }, { speedKmh: 0, limitKmh: 60 }],
        [{ speedKmh: 20, limitKmh: 10, shuntKey: true }],
        [{ speedKmh: 80, limitKmh: 60 }, { speedKmh: 0, limitKmh: 60, driverAck: true }],
      ];
      const collisions = [];
      const rng = makeRng(3003);
      for (let i = 0; i < 140; i++) {
        const seq = [];
        for (let j = 0; j < 6; j++) {
          seq.push({
            speedKmh: pick(rng, [0, 20, 30, 50, 75]),
            limitKmh: pick(rng, [40, 60]),
            wetRail: rng() < 0.35,
            shuntKey: rng() < 0.3,
            rollbackDetected: rng() < 0.14,
            baliseLost: rng() < 0.22,
            driverAck: rng() < 0.28,
          });
        }
        collisions.push(seq);
      }
      return { oneWay, collisions };
    },
  },

  // ==========================================================================
  // 4. pacemaker-blanking-gate
  // ==========================================================================
  {
    id: 'pacemaker-blanking-gate',
    fnName: 'stepPacerSense',
    initState: { mode: 'DDD', blankCycles: 0, pacedCount: 0, noiseStreak: 0, eolMode: false, seq: 0 },
    config: { blankReload: 2, noiseTrip: 2, minBatteryMv: 2400 },
    spec: `Implement \`stepPacerSense(state, beat, cfg)\` in JavaScript. Do not mutate \`state\`; return \`{ state: nextState, pulse }\`.

Shapes:
- \`state\`: \`{ mode, blankCycles, pacedCount, noiseStreak, eolMode, seq }\` (\`mode\` in \`"DDD" | "VVI_EOL" | "NOISE_DOO" | "MAGNET"\`)
- \`beat\`: \`{ intrinsicSense, emiNoise, atrialTachy, magnetPresent, batteryMv, programmerClear }\` (\`batteryMv\` integer; booleans default \`false\`)
- \`cfg\`: \`{ blankReload, noiseTrip, minBatteryMv }\`

Specification:

**Demand Sensing & Ventricular Pacing**: At the start of every cycle, if \`state.blankCycles > 0\`, decrement \`blankCycles -= 1\`. In normal \`"DDD"\` tracking (when no blanking, atrial tachy fallback, noise reversion, EOL latch, or magnet override intervenes): if \`intrinsicSense === true\`, pacing is inhibited (\`pulse = "INHIBITED"\`); otherwise a demand pulse fires (\`pacedCount += 1, blankCycles = cfg.blankReload, pulse = "DDD_PACED"\`). Whenever \`blankCycles > 0\` after the start-of-cycle decrement, the sense amplifier is in blanked refractory period: in \`"DDD"\` or \`"VVI_EOL"\`, an active \`blankCycles > 0\` suppresses both sensing and demand pacing, returning \`pulse = "BLANKED_REFRACTORY"\` without incrementing \`pacedCount\`.

**Battery End-of-Life (EOL) Latch**: Whenever \`batteryMv < cfg.minBatteryMv\`, \`eolMode\` latches to \`true\` (across all modes, even while \`magnetPresent\` or \`emiNoise\` is active!). Once \`eolMode === true\` (unless cleared by \`programmerClear === true && batteryMv >= cfg.minBatteryMv && !magnetPresent\`, which resets \`eolMode = false, noiseStreak = 0\` before evaluating the cycle), dual-chamber \`"DDD"\` is disabled in favor of single-chamber \`"VVI_EOL"\` (when not overridden by Magnet or Noise Async): in \`"VVI_EOL"\`, if post-decrement \`blankCycles > 0\` return \`"BLANKED_REFRACTORY"\`; else if \`intrinsicSense\` return \`"INHIBITED"\`; else fire \`pacedCount += 1, blankCycles = cfg.blankReload, pulse = "VVI_PACED"\`. (\`atrialTachy\` is irrelevant once \`eolMode === true\`.)

**Atrial Tachy Mode-Switch**: When \`!eolMode\` (and not in Magnet or Noise Async), \`atrialTachy === true\` switches \`mode\` to \`"DDD"\`'s non-tracking sub-response: if post-decrement \`blankCycles > 0\` return \`"BLANKED_REFRACTORY"\`, else if \`intrinsicSense\` return \`"INHIBITED"\`, else pace with \`pacedCount += 1, blankCycles = cfg.blankReload, pulse = "DDI_FALLBACK"\` (keeping \`mode = "DDD"\`).

**EMI Noise Reversion**: Whenever \`emiNoise === true\`, \`noiseStreak\` increments by 1; when \`emiNoise === false\`, \`noiseStreak\` resets to \`0\`. Once updated \`noiseStreak >= cfg.noiseTrip\` (when not overridden by Magnet), the pacer reverts to asynchronous \`mode = "NOISE_DOO"\`: sensing and blanking inhibition are bypassed so it paces at fixed rate (\`pacedCount += 1, blankCycles = cfg.blankReload, pulse = nextState.eolMode ? "VOO_NOISE" : "DOO_NOISE"\`—even if post-decrement \`blankCycles > 0\`!). When \`emiNoise\` stops (\`noiseStreak === 0\`), \`mode\` exits \`"NOISE_DOO"\` back to \`eolMode ? "VVI_EOL" : "DDD"\` on that same cycle.

**Magnet Reed-Switch & Audit Sequence**: Every call increments \`seq\` by 1. \`magnetPresent === true\` dominates all other modes (including \`NOISE_DOO\`, \`programmerClear\`, and post-decrement \`blankCycles > 0\`): \`mode\` becomes \`"MAGNET"\`, asynchronous magnet pulse fires unconditionally (\`pacedCount += 1, blankCycles = cfg.blankReload\`), and \`pulse\` indicates battery status (\`nextState.eolMode ? "MAGNET_EOL_PACE" : "MAGNET_PACE"\`; note \`emiNoise\` still updates \`noiseStreak\` and \`batteryMv < cfg.minBatteryMv\` still latches \`eolMode\` while under magnet!). When \`magnetPresent === false\` after \`state.mode === "MAGNET"\`, normal priority resumes (\`NOISE_DOO\` if \`noiseStreak >= cfg.noiseTrip\`, else \`VVI_EOL\` if \`eolMode\`, else \`DDD\`).`,
    oracle(state, beat, cfg) {
      const s = { ...state };
      s.seq += 1;
      if (s.blankCycles > 0) s.blankCycles -= 1;

      const {
        intrinsicSense = false,
        emiNoise = false,
        atrialTachy = false,
        magnetPresent = false,
        batteryMv = 2800,
        programmerClear = false,
      } = beat;

      if (batteryMv < cfg.minBatteryMv) {
        s.eolMode = true;
      } else if (programmerClear && !magnetPresent) {
        s.eolMode = false;
        s.noiseStreak = 0;
      }

      if (emiNoise) {
        s.noiseStreak += 1;
      } else if (!(programmerClear && batteryMv >= cfg.minBatteryMv && !magnetPresent)) {
        s.noiseStreak = 0;
      }

      if (magnetPresent) {
        s.mode = 'MAGNET';
        s.pacedCount += 1;
        s.blankCycles = cfg.blankReload;
        return { state: s, pulse: s.eolMode ? 'MAGNET_EOL_PACE' : 'MAGNET_PACE' };
      }

      if (s.noiseStreak >= cfg.noiseTrip) {
        s.mode = 'NOISE_DOO';
        s.pacedCount += 1;
        s.blankCycles = cfg.blankReload;
        return { state: s, pulse: s.eolMode ? 'VOO_NOISE' : 'DOO_NOISE' };
      }

      if (s.eolMode) {
        s.mode = 'VVI_EOL';
        if (s.blankCycles > 0) return { state: s, pulse: 'BLANKED_REFRACTORY' };
        if (intrinsicSense) return { state: s, pulse: 'INHIBITED' };
        s.pacedCount += 1;
        s.blankCycles = cfg.blankReload;
        return { state: s, pulse: 'VVI_PACED' };
      }

      s.mode = 'DDD';
      if (s.blankCycles > 0) return { state: s, pulse: 'BLANKED_REFRACTORY' };
      if (intrinsicSense) return { state: s, pulse: 'INHIBITED' };
      s.pacedCount += 1;
      s.blankCycles = cfg.blankReload;
      return { state: s, pulse: atrialTachy ? 'DDI_FALLBACK' : 'DDD_PACED' };
    },
    mutant(state, beat, cfg) {
      if (beat.magnetPresent) {
        const s = { ...state, seq: state.seq + 1, mode: 'MAGNET', pacedCount: state.pacedCount + 1, blankCycles: cfg.blankReload };
        return { state: s, pulse: s.eolMode ? 'MAGNET_EOL_PACE' : 'MAGNET_PACE' };
      }
      return invertedCases[3].oracle(state, beat, cfg);
    },
    tests() {
      const oneWay = [
        [{ intrinsicSense: true, batteryMv: 2800 }, { intrinsicSense: false, batteryMv: 2800 }, { intrinsicSense: false, batteryMv: 2800 }],
        [{ magnetPresent: true, batteryMv: 2800 }],
      ];
      const collisions = [];
      const rng = makeRng(3004);
      for (let i = 0; i < 140; i++) {
        const seq = [];
        for (let j = 0; j < 6; j++) {
          seq.push({
            intrinsicSense: rng() < 0.4,
            emiNoise: rng() < 0.35,
            atrialTachy: rng() < 0.3,
            magnetPresent: rng() < 0.22,
            batteryMv: pick(rng, [2200, 2800]),
            programmerClear: rng() < 0.2,
          });
        }
        collisions.push(seq);
      }
      return { oneWay, collisions };
    },
  },

  // ==========================================================================
  // 5. satellite-attitude-safe
  // ==========================================================================
  {
    id: 'satellite-attitude-safe',
    fnName: 'stepAdcsMode',
    initState: { mode: 'SCIENCE', wheelRpm: 1000, hydrazineMg: 500, starTrackerFaults: 0, sunSafeLatched: false, seq: 0 },
    config: { maxWheelRpm: 4000, dumpCostMg: 80, slewCostMg: 30, minSunWh: 20 },
    spec: `Implement \`stepAdcsMode(state, cmd, cfg)\` in JavaScript. Do not mutate \`state\`; return \`{ state: nextState, telemetry }\`.

Shapes:
- \`state\`: \`{ mode, wheelRpm, hydrazineMg, starTrackerFaults, sunSafeLatched, seq }\` (\`mode\` in \`"SCIENCE" | "SLEW" | "MOMENTUM_DUMP" | "SUN_SAFE"\`)
- \`cmd\`: \`{ requestSlew, wheelDeltaRpm, starBlinded, batteryWh, eclipse, groundRecover }\` (numbers; booleans default \`false\`)
- \`cfg\`: \`{ maxWheelRpm, dumpCostMg, slewCostMg, minSunWh }\`

Specification:

**Science Pointing & Slew Maneuvers**: On every step, reaction wheel speed first updates to \`rawRpm = Math.max(0, state.wheelRpm + cmd.wheelDeltaRpm)\`. In normal operations (when no saturation dump, star-tracker fault limit, or sun-safe latch intervenes): if \`requestSlew === true\` and \`!starBlinded\`, the spacecraft slews—when \`hydrazineMg >= cfg.slewCostMg\`, thruster-assisted slew deducts \`cfg.slewCostMg\` from \`hydrazineMg\`, keeps \`wheelRpm = rawRpm\`, sets \`mode = "SLEW"\`, and returns \`telemetry = "THRUSTER_SLEW"\`; when \`hydrazineMg < cfg.slewCostMg\`, wheel-only slew adds \`500\` to \`rawRpm\` (if \`rawRpm + 500 >= cfg.maxWheelRpm\`, this immediately triggers Momentum Saturation Dump below instead of slewing!), setting \`mode = "SLEW", telemetry = "WHEEL_SLEW"\`. Without \`requestSlew\` (or if \`starBlinded\` blocks slew on its first fault), \`wheelRpm = rawRpm, mode = "SCIENCE", telemetry = starBlinded ? "COAST_BLIND" : "SCIENCE_TRACK"\`.

**Star-Tracker Blinding**: Whenever \`starBlinded === true\`, \`starTrackerFaults\` increments by 1 (across all modes, even while \`sunSafeLatched\`!). When \`starBlinded === false\` on a non-\`sunSafeLatched\` step, \`starTrackerFaults\` resets to \`0\` (while \`sunSafeLatched === true\`, \`starTrackerFaults\` does not reset until \`groundRecover\` succeeds). Reaching \`starTrackerFaults >= 3\` on a non-latched step immediately forces Sun-Safe Entry below.

**Momentum Saturation Dump**: When not entering or locked in \`"SUN_SAFE"\`, if \`rawRpm >= cfg.maxWheelRpm\` (or wheel-only slew would reach \`>= cfg.maxWheelRpm\`), thruster momentum dump preempts \`"SCIENCE"\` and \`"SLEW"\`: if \`hydrazineMg >= cfg.dumpCostMg\`, deduct \`cfg.dumpCostMg\` from \`hydrazineMg\`, spin wheels down to \`wheelRpm = 1000\`, set \`mode = "MOMENTUM_DUMP"\`, and return \`telemetry = "WHEEL_DESAT"\`; if \`hydrazineMg < cfg.dumpCostMg\`, propellant exhaustion forces Sun-Safe Entry below!

**Sun-Safe Latch, Eclipse Thruster Inhibit & Audit Sequence**: Every call increments \`seq\` by 1. **Sun-Safe Entry** triggers whenever \`batteryWh < cfg.minSunWh\`, \`starTrackerFaults >= 3\`, or a required Momentum Saturation Dump lacks \`cfg.dumpCostMg\`: \`sunSafeLatched\` latches to \`true\` and \`mode = "SUN_SAFE"\`. On the step \`sunSafeLatched\` transitions from \`false\` to \`true\`, if \`!cmd.eclipse && hydrazineMg >= cfg.dumpCostMg\`, thrusters fire an emergency desat (\`hydrazineMg -= cfg.dumpCostMg, wheelRpm = 500, telemetry = "SAFE_ENTER_DESAT"\`); otherwise (during \`eclipse === true\` where sun sensors cannot guide thrusters, or when \`hydrazineMg < cfg.dumpCostMg\`) thrusters are inhibited and \`wheelRpm = rawRpm\` (\`telemetry = "SAFE_ENTER_DRIFT"\`). While \`state.sunSafeLatched === true\` at entry, \`wheelRpm\` updates to \`rawRpm\` and the craft stays in \`"SUN_SAFE"\` (\`telemetry = "SAFE_HOLD"\`) unless \`groundRecover === true && !cmd.eclipse && batteryWh >= cfg.minSunWh && !starBlinded && rawRpm < cfg.maxWheelRpm\`, which resets \`sunSafeLatched = false, starTrackerFaults = 0, mode = "SCIENCE", wheelRpm = rawRpm, telemetry = "RECOVERED"\`.`,
    oracle(state, cmd, cfg) {
      const s = { ...state };
      s.seq += 1;
      const {
        requestSlew = false,
        wheelDeltaRpm = 0,
        starBlinded = false,
        batteryWh = 50,
        eclipse = false,
        groundRecover = false,
      } = cmd;

      const rawRpm = Math.max(0, s.wheelRpm + wheelDeltaRpm);
      if (starBlinded) {
        s.starTrackerFaults += 1;
      } else if (!state.sunSafeLatched) {
        s.starTrackerFaults = 0;
      }

      if (state.sunSafeLatched) {
        if (groundRecover && !eclipse && batteryWh >= cfg.minSunWh && !starBlinded && rawRpm < cfg.maxWheelRpm) {
          s.sunSafeLatched = false;
          s.starTrackerFaults = 0;
          s.mode = 'SCIENCE';
          s.wheelRpm = rawRpm;
          return { state: s, telemetry: 'RECOVERED' };
        }
        s.mode = 'SUN_SAFE';
        s.wheelRpm = rawRpm;
        return { state: s, telemetry: 'SAFE_HOLD' };
      }

      const needWheelSlew = requestSlew && !starBlinded && s.hydrazineMg < cfg.slewCostMg;
      const projectedRpm = needWheelSlew ? rawRpm + 500 : rawRpm;
      const saturated = rawRpm >= cfg.maxWheelRpm || projectedRpm >= cfg.maxWheelRpm;
      const dumpNoFuel = saturated && s.hydrazineMg < cfg.dumpCostMg;

      if (batteryWh < cfg.minSunWh || s.starTrackerFaults >= 3 || dumpNoFuel) {
        s.sunSafeLatched = true;
        s.mode = 'SUN_SAFE';
        if (!eclipse && s.hydrazineMg >= cfg.dumpCostMg) {
          s.hydrazineMg -= cfg.dumpCostMg;
          s.wheelRpm = 500;
          return { state: s, telemetry: 'SAFE_ENTER_DESAT' };
        }
        s.wheelRpm = rawRpm;
        return { state: s, telemetry: 'SAFE_ENTER_DRIFT' };
      }

      if (saturated) {
        s.hydrazineMg -= cfg.dumpCostMg;
        s.wheelRpm = 1000;
        s.mode = 'MOMENTUM_DUMP';
        return { state: s, telemetry: 'WHEEL_DESAT' };
      }

      if (requestSlew && !starBlinded) {
        s.mode = 'SLEW';
        if (s.hydrazineMg >= cfg.slewCostMg) {
          s.hydrazineMg -= cfg.slewCostMg;
          s.wheelRpm = rawRpm;
          return { state: s, telemetry: 'THRUSTER_SLEW' };
        }
        s.wheelRpm = rawRpm + 500;
        return { state: s, telemetry: 'WHEEL_SLEW' };
      }

      s.mode = 'SCIENCE';
      s.wheelRpm = rawRpm;
      return { state: s, telemetry: starBlinded ? 'COAST_BLIND' : 'SCIENCE_TRACK' };
    },
    mutant(state, cmd, cfg) {
      if (!state.sunSafeLatched && cmd.batteryWh < cfg.minSunWh && cmd.eclipse && state.hydrazineMg >= cfg.dumpCostMg) {
        const s = { ...state, seq: state.seq + 1, sunSafeLatched: true, mode: 'SUN_SAFE', hydrazineMg: state.hydrazineMg - cfg.dumpCostMg, wheelRpm: 500 };
        return { state: s, telemetry: 'SAFE_ENTER_DESAT' };
      }
      return invertedCases[4].oracle(state, cmd, cfg);
    },
    tests() {
      const oneWay = [
        [{ wheelDeltaRpm: 100, batteryWh: 50 }, { requestSlew: true, wheelDeltaRpm: 0, batteryWh: 50 }],
        [{ wheelDeltaRpm: 3200, batteryWh: 50 }],
        [{ wheelDeltaRpm: 0, batteryWh: 10 }, { wheelDeltaRpm: 0, batteryWh: 50, groundRecover: true }],
      ];
      const collisions = [];
      const rng = makeRng(3005);
      for (let i = 0; i < 140; i++) {
        const seq = [];
        for (let j = 0; j < 6; j++) {
          seq.push({
            requestSlew: rng() < 0.35,
            wheelDeltaRpm: pick(rng, [-500, 300, 1800, 3100]),
            starBlinded: rng() < 0.28,
            batteryWh: pick(rng, [15, 50]),
            eclipse: rng() < 0.3,
            groundRecover: rng() < 0.25,
          });
        }
        collisions.push(seq);
      }
      return { oneWay, collisions };
    },
  },

  // ==========================================================================
  // 6. blood-bank-crossmatch
  // ==========================================================================
  {
    id: 'blood-bank-crossmatch',
    fnName: 'stepTransfusionGate',
    initState: { oNegStock: 6, typeStock: 8, emergencyIssued: 0, quarantineHold: false, adverseCount: 0, seq: 0 },
    config: { maxUncrossedPerCase: 4 },
    spec: `Implement \`stepTransfusionGate(state, req, cfg)\` in JavaScript. Do not mutate \`state\`; return \`{ state: nextState, release }\`.

Shapes:
- \`state\`: \`{ oNegStock, typeStock, emergencyIssued, quarantineHold, adverseCount, seq }\`
- \`req\`: \`{ units, crossmatchDone, aboCompatible, isNeonatal, massiveTrauma, sampleClotted, reactionAlert, directorRelease }\` (\`units\` integer >= 1; booleans default \`false\`)
- \`cfg\`: \`{ maxUncrossedPerCase }\`

Specification:

**Routine Crossmatched Issue**: When \`crossmatchDone === true && aboCompatible === true && !sampleClotted\` (and not under quarantine hold), issue up to \`req.units\` from \`typeStock\`: if \`typeStock >= req.units\`, deduct \`typeStock -= req.units\` and return \`release = "ISSUED_TYPE_SPECIFIC"\`; if \`typeStock < req.units\`, automatic substitution covers the shortfall \`short = req.units - typeStock\` from \`oNegStock\` PROVIDED \`oNegStock >= short\` (setting \`typeStock = 0, oNegStock -= short, release = "ISSUED_MIXED_ONEG"\`), else issue \`0\` units (\`release = "OUT_OF_STOCK"\`). If \`crossmatchDone === true && !aboCompatible\`, refuse with \`"ABO_MISMATCH"\` (a confirmed ABO mismatch on a completed crossmatch blocks both routine issue and Massive Trauma Protocol). Without \`crossmatchDone === true\` (and without Massive Trauma), refuse \`"NEEDS_CROSSMATCH"\`.

**Clotted Specimen Rule**: \`sampleClotted === true\` invalidates \`crossmatchDone\`—blocking routine type-specific release with \`"SPECIMEN_CLOTTED"\`, EXCEPT Massive Trauma uncrossmatched O-negative emergency release MAY still proceed despite \`sampleClotted === true\` (unless blocked by Neonatal Strictness or Quarantine Hold!).

**Neonatal Strictness**: For neonatal patients (\`isNeonatal === true\`), uncrossmatched massive-trauma release and mixed stock substitution are forbidden: if \`sampleClotted\` return \`"SPECIMEN_CLOTTED"\`; if \`!crossmatchDone\` return \`"NEONATAL_NEEDS_XM"\` (even when \`massiveTrauma === true\`!); if \`!aboCompatible\` return \`"ABO_MISMATCH"\`; neonatal release draws exclusively from \`oNegStock\` (\`oNegStock >= req.units\` deducts \`oNegStock -= req.units, release = "ISSUED_NEONATAL_ONEG"\`, else \`"OUT_OF_STOCK"\`).

**Massive Trauma Protocol (MTP)**: When \`massiveTrauma === true\` and \`!isNeonatal\` (and not under quarantine hold or \`crossmatchDone && !aboCompatible\`): if \`crossmatchDone && aboCompatible && !sampleClotted\`, use Routine Crossmatched Issue above; otherwise (uncrossmatched or \`sampleClotted\`), MTP issues uncrossmatched O-negative units from \`oNegStock\` up to the remaining case allowance \`remCap = cfg.maxUncrossedPerCase - state.emergencyIssued\`: if \`req.units > remCap\`, refuse \`"MTP_CAP_EXCEEDED"\`; else if \`oNegStock < req.units\`, refuse \`"OUT_OF_STOCK"\`; else deduct \`oNegStock -= req.units\`, add \`emergencyIssued += req.units\`, and return \`release = "ISSUED_MTP_ONEG"\`.

**Hemolytic Reaction Quarantine & Audit Sequence**: Every call increments \`seq\` by 1. Whenever \`reactionAlert === true\`, \`adverseCount\` increments by 1 and \`quarantineHold\` latches to \`true\`—immediately blocking ALL releases (including neonatal, routine, MTP, and \`directorRelease\` on that same step!) with \`release = "HEMOLYTIC_QUARANTINE"\`. While \`state.quarantineHold === true\` at entry (and \`!reactionAlert\`), all issue requests remain blocked (\`"QUARANTINE_LOCKED"\`) unless \`directorRelease === true && !sampleClotted\`, which clears \`quarantineHold = false\`, resets \`emergencyIssued = 0\`, issues \`0\` units on the administrative clearance call itself, and returns \`release = "QUARANTINE_CLEARED"\`.`,
    oracle(state, req, cfg) {
      const s = { ...state };
      s.seq += 1;
      const {
        units = 1,
        crossmatchDone = false,
        aboCompatible = false,
        isNeonatal = false,
        massiveTrauma = false,
        sampleClotted = false,
        reactionAlert = false,
        directorRelease = false,
      } = req;

      if (reactionAlert) {
        s.adverseCount += 1;
        s.quarantineHold = true;
        return { state: s, release: 'HEMOLYTIC_QUARANTINE' };
      }

      if (s.quarantineHold) {
        if (directorRelease && !sampleClotted) {
          s.quarantineHold = false;
          s.emergencyIssued = 0;
          return { state: s, release: 'QUARANTINE_CLEARED' };
        }
        return { state: s, release: 'QUARANTINE_LOCKED' };
      }

      if (isNeonatal) {
        if (sampleClotted) return { state: s, release: 'SPECIMEN_CLOTTED' };
        if (!crossmatchDone) return { state: s, release: 'NEONATAL_NEEDS_XM' };
        if (!aboCompatible) return { state: s, release: 'ABO_MISMATCH' };
        if (s.oNegStock < units) return { state: s, release: 'OUT_OF_STOCK' };
        s.oNegStock -= units;
        return { state: s, release: 'ISSUED_NEONATAL_ONEG' };
      }

      if (crossmatchDone && !aboCompatible) {
        return { state: s, release: 'ABO_MISMATCH' };
      }

      if (crossmatchDone && aboCompatible && !sampleClotted) {
        if (s.typeStock >= units) {
          s.typeStock -= units;
          return { state: s, release: 'ISSUED_TYPE_SPECIFIC' };
        }
        const short = units - s.typeStock;
        if (s.oNegStock >= short) {
          s.typeStock = 0;
          s.oNegStock -= short;
          return { state: s, release: 'ISSUED_MIXED_ONEG' };
        }
        return { state: s, release: 'OUT_OF_STOCK' };
      }

      if (massiveTrauma) {
        const remCap = cfg.maxUncrossedPerCase - s.emergencyIssued;
        if (units > remCap) return { state: s, release: 'MTP_CAP_EXCEEDED' };
        if (s.oNegStock < units) return { state: s, release: 'OUT_OF_STOCK' };
        s.oNegStock -= units;
        s.emergencyIssued += units;
        return { state: s, release: 'ISSUED_MTP_ONEG' };
      }

      if (sampleClotted) return { state: s, release: 'SPECIMEN_CLOTTED' };
      return { state: s, release: 'NEEDS_CROSSMATCH' };
    },
    mutant(state, req, cfg) {
      if (req.massiveTrauma && req.isNeonatal && !state.quarantineHold && !req.reactionAlert) {
        const s = { ...state, seq: state.seq + 1 };
        if (s.oNegStock >= req.units) { s.oNegStock -= req.units; s.emergencyIssued += req.units; return { state: s, release: 'ISSUED_MTP_ONEG' }; }
      }
      return invertedCases[5].oracle(state, req, cfg);
    },
    tests() {
      const oneWay = [
        [{ units: 2, crossmatchDone: true, aboCompatible: true }],
        [{ units: 2, massiveTrauma: true }],
        [{ units: 1, reactionAlert: true }, { units: 1, directorRelease: true }],
      ];
      const collisions = [];
      const rng = makeRng(3006);
      for (let i = 0; i < 140; i++) {
        const seq = [];
        for (let j = 0; j < 6; j++) {
          seq.push({
            units: pick(rng, [1, 2, 3]),
            crossmatchDone: rng() < 0.5,
            aboCompatible: rng() < 0.7,
            isNeonatal: rng() < 0.25,
            massiveTrauma: rng() < 0.35,
            sampleClotted: rng() < 0.25,
            reactionAlert: rng() < 0.14,
            directorRelease: rng() < 0.22,
          });
        }
        collisions.push(seq);
      }
      return { oneWay, collisions };
    },
  },

  // ==========================================================================
  // 7. water-lock-sluice
  // ==========================================================================
  {
    id: 'water-lock-sluice',
    fnName: 'stepCanalLock',
    initState: { chamberLevelM: 5, upperGateOpen: false, lowerGateOpen: false, sluiceOpen: false, floodLatch: false, strainAlerts: 0, seq: 0 },
    config: { upperLevelM: 10, lowerLevelM: 2, floodLevelM: 12 },
    spec: `Implement \`stepCanalLock(state, cmd, cfg)\` in JavaScript. Do not mutate \`state\`; return \`{ state: nextState, status }\`.

Shapes:
- \`state\`: \`{ chamberLevelM, upperGateOpen, lowerGateOpen, sluiceOpen, floodLatch, strainAlerts, seq }\`
- \`cmd\`: \`{ action, riverLevelM, vesselMoving, iceMode, masterReset }\` (\`action\` in \`"OPEN_UPPER" | "OPEN_LOWER" | "FILL" | "DRAIN" | "CLOSE_ALL"\`; booleans default \`false\`)
- \`cfg\`: \`{ upperLevelM, lowerLevelM, floodLevelM }\` (\`lowerLevelM < upperLevelM < floodLevelM\`)

Specification:

**Miter Gate & Equalization Operations**: In normal canal operation:
- \`"CLOSE_ALL"\` closes \`upperGateOpen = false, lowerGateOpen = false, sluiceOpen = false\` and returns \`status = "ALL_CLOSED"\`—EXCEPT while \`vesselMoving === true\` and a miter gate (\`upperGateOpen || lowerGateOpen\`) is open, miter gates cannot close onto a moving hull (\`sluiceOpen\` still closes to \`false\`, gates stay as-is, \`status = "VESSEL_IN_GATE"\`).
- \`"FILL"\` requires \`!lowerGateOpen\` (else \`"GATE_INTERLOCK"\`), sets \`sluiceOpen = true\`, equalizes \`chamberLevelM = cmd.riverLevelM\`, and returns \`status = "FILLED"\`.
- \`"DRAIN"\` requires \`!upperGateOpen\` (else \`"GATE_INTERLOCK"\`), sets \`sluiceOpen = true\`, lowers \`chamberLevelM = cfg.lowerLevelM\`, and returns \`status = "DRAINED"\`.
- \`"OPEN_UPPER"\` requires \`!lowerGateOpen\` AND \`state.chamberLevelM === cmd.riverLevelM\` (else \`"HEAD_DIFF_BLOCK"\`, incrementing \`strainAlerts += 1\`), setting \`upperGateOpen = true, sluiceOpen = false, status = "UPPER_OPENED"\`.
- \`"OPEN_LOWER"\` requires \`!upperGateOpen\` AND \`state.chamberLevelM === cfg.lowerLevelM\` (else \`"HEAD_DIFF_BLOCK"\`, incrementing \`strainAlerts += 1\`), setting \`lowerGateOpen = true, sluiceOpen = false, status = "LOWER_OPENED"\`.

**Hydrostatic Gate Strain Rule**: Whenever \`state.upperGateOpen === true\` at entry and \`cmd.riverLevelM !== state.chamberLevelM\`, if \`Math.abs(cmd.riverLevelM - state.chamberLevelM) >= 3\` then \`strainAlerts\` increments by 1, and \`chamberLevelM\` immediately equalizes to \`cmd.riverLevelM\` at the start of the step.

**Winter Ice-Flush Mode**: When \`iceMode === true\` (and not under Flood Lockout), \`"OPEN_LOWER"\` is blocked (\`"ICE_BLOCKS_LOWER"\`, without incrementing \`strainAlerts\`), while \`"DRAIN"\` is permitted even when \`upperGateOpen === true\` to flush surface ice straight through the sluice (\`sluiceOpen = true\`, keeping \`upperGateOpen = true\` and keeping \`chamberLevelM = cmd.riverLevelM\` rather than dropping to \`lowerLevelM\`, returning \`status = "ICE_THROUGH_FLUSH"\`)!

**Flood Spillway Lockout & Monotonic Sequence**: Every call increments \`seq\` by 1 (and applies the start-of-step \`upperGateOpen\` surge equalization & \`strainAlerts\` check first!). Whenever \`cmd.riverLevelM >= cfg.floodLevelM\`, \`floodLatch\` latches to \`true\`: emergency hydraulics close \`upperGateOpen = false\` and \`lowerGateOpen = false\` UNLESS \`vesselMoving === true && (state.upperGateOpen || state.lowerGateOpen)\` (cannot crush a moving vessel even in flood—keep current gate booleans while opening \`sluiceOpen = true\` and returning \`status = "FLOOD_VESSEL_WARN"\`!); when gates close (or were already closed), \`sluiceOpen\` opens to \`true\`, \`chamberLevelM\` sets to \`cfg.lowerLevelM\`, and \`status = "FLOOD_SPILLWAY"\`. While \`state.floodLatch === true\` at entry (and \`cmd.riverLevelM < cfg.floodLevelM\`), all commands stay locked (\`status = "FLOOD_LOCKED"\`) until \`masterReset === true && !vesselMoving && !upperGateOpen && !lowerGateOpen\`, which resets \`floodLatch = false, sluiceOpen = false, status = "FLOOD_CLEARED"\`.`,
    oracle(state, cmd, cfg) {
      const s = { ...state };
      s.seq += 1;
      const { action, riverLevelM, vesselMoving = false, iceMode = false, masterReset = false } = cmd;

      if (state.upperGateOpen && riverLevelM !== state.chamberLevelM) {
        if (Math.abs(riverLevelM - state.chamberLevelM) >= 3) {
          s.strainAlerts += 1;
        }
        s.chamberLevelM = riverLevelM;
      }

      if (riverLevelM >= cfg.floodLevelM) {
        s.floodLatch = true;
        s.sluiceOpen = true;
        if (vesselMoving && (s.upperGateOpen || s.lowerGateOpen)) {
          return { state: s, status: 'FLOOD_VESSEL_WARN' };
        }
        s.upperGateOpen = false;
        s.lowerGateOpen = false;
        s.chamberLevelM = cfg.lowerLevelM;
        return { state: s, status: 'FLOOD_SPILLWAY' };
      }

      if (s.floodLatch) {
        if (masterReset && !vesselMoving && !s.upperGateOpen && !s.lowerGateOpen) {
          s.floodLatch = false;
          s.sluiceOpen = false;
          return { state: s, status: 'FLOOD_CLEARED' };
        }
        return { state: s, status: 'FLOOD_LOCKED' };
      }

      if (action === 'CLOSE_ALL') {
        s.sluiceOpen = false;
        if (vesselMoving && (s.upperGateOpen || s.lowerGateOpen)) {
          return { state: s, status: 'VESSEL_IN_GATE' };
        }
        s.upperGateOpen = false;
        s.lowerGateOpen = false;
        return { state: s, status: 'ALL_CLOSED' };
      }

      if (action === 'FILL') {
        if (s.lowerGateOpen) return { state: s, status: 'GATE_INTERLOCK' };
        s.sluiceOpen = true;
        s.chamberLevelM = riverLevelM;
        return { state: s, status: 'FILLED' };
      }

      if (action === 'DRAIN') {
        if (s.upperGateOpen) {
          if (iceMode) {
            s.sluiceOpen = true;
            s.chamberLevelM = riverLevelM;
            return { state: s, status: 'ICE_THROUGH_FLUSH' };
          }
          return { state: s, status: 'GATE_INTERLOCK' };
        }
        s.sluiceOpen = true;
        s.chamberLevelM = cfg.lowerLevelM;
        return { state: s, status: 'DRAINED' };
      }

      if (action === 'OPEN_UPPER') {
        if (s.lowerGateOpen || s.chamberLevelM !== riverLevelM) {
          s.strainAlerts += 1;
          return { state: s, status: 'HEAD_DIFF_BLOCK' };
        }
        s.upperGateOpen = true;
        s.sluiceOpen = false;
        return { state: s, status: 'UPPER_OPENED' };
      }

      // OPEN_LOWER
      if (iceMode) {
        return { state: s, status: 'ICE_BLOCKS_LOWER' };
      }
      if (s.upperGateOpen || s.chamberLevelM !== cfg.lowerLevelM) {
        s.strainAlerts += 1;
        return { state: s, status: 'HEAD_DIFF_BLOCK' };
      }
      s.lowerGateOpen = true;
      s.sluiceOpen = false;
      return { state: s, status: 'LOWER_OPENED' };
    },
    mutant(state, cmd, cfg) {
      if (cmd.riverLevelM >= cfg.floodLevelM) {
        const s = { ...state, seq: state.seq + 1, floodLatch: true, upperGateOpen: false, lowerGateOpen: false, sluiceOpen: true, chamberLevelM: cfg.lowerLevelM };
        return { state: s, status: 'FLOOD_SPILLWAY' };
      }
      return invertedCases[6].oracle(state, cmd, cfg);
    },
    tests() {
      const oneWay = [
        [{ action: 'FILL', riverLevelM: 10 }, { action: 'OPEN_UPPER', riverLevelM: 10 }, { action: 'CLOSE_ALL', riverLevelM: 10 }],
        [{ action: 'DRAIN', riverLevelM: 10 }, { action: 'OPEN_LOWER', riverLevelM: 10 }],
      ];
      const collisions = [];
      const rng = makeRng(3007);
      for (let i = 0; i < 140; i++) {
        const seq = [];
        for (let j = 0; j < 6; j++) {
          seq.push({
            action: pick(rng, ['OPEN_UPPER', 'OPEN_LOWER', 'FILL', 'DRAIN', 'CLOSE_ALL']),
            riverLevelM: pick(rng, [8, 10, 13]),
            vesselMoving: rng() < 0.28,
            iceMode: rng() < 0.28,
            masterReset: rng() < 0.25,
          });
        }
        collisions.push(seq);
      }
      return { oneWay, collisions };
    },
  },

  // ==========================================================================
  // 8. battery-bms-contactor
  // ==========================================================================
  {
    id: 'battery-bms-contactor',
    fnName: 'stepBmsContactor',
    initState: { stateMode: 'OPEN', busVolt: 0, maxRegenKw: 0, weldFaults: 0, pyroBlown: false, seq: 0 },
    config: { packVolt: 400, closeDeltaV: 15, baseRegenKw: 80, coldTempC: 5, critTempC: 60 },
    spec: `Implement \`stepBmsContactor(state, io, cfg)\` in JavaScript. Do not mutate \`state\`; return \`{ state: nextState, event }\`.

Shapes:
- \`state\`: \`{ stateMode, busVolt, maxRegenKw, weldFaults, pyroBlown, seq }\` (\`stateMode\` in \`"OPEN" | "PRECHARGE" | "CLOSED" | "PYRO_LOCK"\`)
- \`io\`: \`{ keyOn, busRiseV, cellTempC, socPct, isolationFault, crashImpact, contactWelded, serviceReplace }\` (numbers; booleans default \`false\`)
- \`cfg\`: \`{ packVolt, closeDeltaV, baseRegenKw, coldTempC, critTempC }\`

Specification:

**Precharge & Contactor Drive**: On every step, capacitor voltage updates first to \`nextBus = state.pyroBlown ? 0 : Math.max(0, Math.min(cfg.packVolt, state.busVolt + io.busRiseV))\`. When \`keyOn === true\` (and no weld, thermal/isolation trip, or pyro fuse intervenes):
- From \`"OPEN"\`: enter \`stateMode = "PRECHARGE", busVolt = nextBus, maxRegenKw = 0, event = "PRECHARGING"\`.
- From \`"PRECHARGE"\`: once \`cfg.packVolt - nextBus <= cfg.closeDeltaV\`, main contactor closes (\`stateMode = "CLOSED", busVolt = cfg.packVolt\`, computing \`maxRegenKw\` via Regen Derating below, \`event = "CONTACTOR_CLOSED"\`); otherwise remain in \`"PRECHARGE"\` (\`busVolt = nextBus, maxRegenKw = 0, event = "PRECHARGING"\`).
- From \`"CLOSED"\`: stay \`"CLOSED"\` (\`busVolt = cfg.packVolt\`, updating \`maxRegenKw\` via Regen Derating, \`event = "DRIVE_OK"\`).
When \`keyOn === false\` (and not pyro-blown): command contactor open—if \`state.stateMode === "CLOSED" && io.contactWelded === true\`, contactor fails stuck closed (\`weldFaults += 1, stateMode = "CLOSED", busVolt = cfg.packVolt, maxRegenKw = 0, event = "WELD_DETECTED"\`); otherwise \`stateMode = "OPEN", busVolt = nextBus, maxRegenKw = 0, event = "OPENED"\`.

**Regen Derating**: Whenever the step ends in \`stateMode === "CLOSED"\` via normal drive/close (not \`"WELD_DETECTED"\`), regenerative braking limit \`maxRegenKw\` is \`0\` if \`socPct >= 95\` OR \`cellTempC <= cfg.coldTempC\`, halved \`Math.floor(cfg.baseRegenKw / 2)\` if \`cellTempC >= cfg.critTempC - 10\` (and \`< cfg.critTempC\`, when \`socPct < 95 && cellTempC > cfg.coldTempC\`), and \`cfg.baseRegenKw\` otherwise. In all non-\`"CLOSED"\` states (or on \`"WELD_DETECTED"\`), \`maxRegenKw = 0\`.

**Thermal & Isolation Protection**: When not pyro-blown (and not crashing on this step), \`isolationFault === true\` OR \`cellTempC >= cfg.critTempC\` commands an immediate emergency contactor open (overriding \`keyOn === true\`): if \`state.stateMode === "CLOSED" && io.contactWelded === true\`, the welded contactor CANNOT open mechanically—increment \`weldFaults += 1\` and immediately fire the **Pyro-Fuse Disconnect** below (\`event = "WELD_ESCALATED_PYRO"\`)! Otherwise contactor opens cleanly to \`stateMode = "OPEN", busVolt = nextBus, maxRegenKw = 0, event = "FAULT_OPEN"\`.

**Pyro-Fuse Disconnect & Monotonic Sequence**: Every call increments \`seq\` by 1. **Pyro-Fuse Disconnect** fires immediately on \`crashImpact === true\` (even if \`state.pyroBlown\` was false and regardless of \`keyOn\` or \`contactWelded\`; note if \`crashImpact === true && state.stateMode === "CLOSED" && io.contactWelded === true\`, \`weldFaults\` does NOT increment because pyro blows explosively before contactor movement, returning \`event = "CRASH_PYRO"\`!), setting \`pyroBlown = true, stateMode = "PYRO_LOCK", busVolt = 0, maxRegenKw = 0\`. Once \`state.pyroBlown === true\` at entry (and \`!crashImpact\`), the pack stays in \`"PYRO_LOCK"\` (\`busVolt = 0, maxRegenKw = 0, event = "PYRO_LOCKED"\`) until \`serviceReplace === true && !keyOn && !isolationFault && cellTempC < cfg.critTempC && !contactWelded\`, which restores \`pyroBlown = false, weldFaults = 0, stateMode = "OPEN", busVolt = 0, maxRegenKw = 0, event = "PACK_SERVICED"\`.`,
    oracle(state, io, cfg) {
      const s = { ...state };
      s.seq += 1;
      const {
        keyOn = false,
        busRiseV = 0,
        cellTempC = 25,
        socPct = 50,
        isolationFault = false,
        crashImpact = false,
        contactWelded = false,
        serviceReplace = false,
      } = io;

      if (crashImpact) {
        s.pyroBlown = true;
        s.stateMode = 'PYRO_LOCK';
        s.busVolt = 0;
        s.maxRegenKw = 0;
        return { state: s, event: 'CRASH_PYRO' };
      }

      if (state.pyroBlown) {
        if (serviceReplace && !keyOn && !isolationFault && cellTempC < cfg.critTempC && !contactWelded) {
          s.pyroBlown = false;
          s.weldFaults = 0;
          s.stateMode = 'OPEN';
          s.busVolt = 0;
          s.maxRegenKw = 0;
          return { state: s, event: 'PACK_SERVICED' };
        }
        s.stateMode = 'PYRO_LOCK';
        s.busVolt = 0;
        s.maxRegenKw = 0;
        return { state: s, event: 'PYRO_LOCKED' };
      }

      const nextBus = Math.max(0, Math.min(cfg.packVolt, s.busVolt + busRiseV));

      if (isolationFault || cellTempC >= cfg.critTempC) {
        if (state.stateMode === 'CLOSED' && contactWelded) {
          s.weldFaults += 1;
          s.pyroBlown = true;
          s.stateMode = 'PYRO_LOCK';
          s.busVolt = 0;
          s.maxRegenKw = 0;
          return { state: s, event: 'WELD_ESCALATED_PYRO' };
        }
        s.stateMode = 'OPEN';
        s.busVolt = nextBus;
        s.maxRegenKw = 0;
        return { state: s, event: 'FAULT_OPEN' };
      }

      if (!keyOn) {
        if (state.stateMode === 'CLOSED' && contactWelded) {
          s.weldFaults += 1;
          s.stateMode = 'CLOSED';
          s.busVolt = cfg.packVolt;
          s.maxRegenKw = 0;
          return { state: s, event: 'WELD_DETECTED' };
        }
        s.stateMode = 'OPEN';
        s.busVolt = nextBus;
        s.maxRegenKw = 0;
        return { state: s, event: 'OPENED' };
      }

      function calcRegen() {
        if (socPct >= 95 || cellTempC <= cfg.coldTempC) return 0;
        if (cellTempC >= cfg.critTempC - 10) return Math.floor(cfg.baseRegenKw / 2);
        return cfg.baseRegenKw;
      }

      if (s.stateMode === 'OPEN') {
        s.stateMode = 'PRECHARGE';
        s.busVolt = nextBus;
        s.maxRegenKw = 0;
        return { state: s, event: 'PRECHARGING' };
      }

      if (s.stateMode === 'PRECHARGE') {
        if (cfg.packVolt - nextBus <= cfg.closeDeltaV) {
          s.stateMode = 'CLOSED';
          s.busVolt = cfg.packVolt;
          s.maxRegenKw = calcRegen();
          return { state: s, event: 'CONTACTOR_CLOSED' };
        }
        s.busVolt = nextBus;
        s.maxRegenKw = 0;
        return { state: s, event: 'PRECHARGING' };
      }

      // CLOSED
      s.busVolt = cfg.packVolt;
      s.maxRegenKw = calcRegen();
      return { state: s, event: 'DRIVE_OK' };
    },
    mutant(state, io, cfg) {
      if ((io.isolationFault || io.cellTempC >= cfg.critTempC) && state.stateMode === 'CLOSED' && io.contactWelded && !state.pyroBlown && !io.crashImpact) {
        const s = { ...state, seq: state.seq + 1, stateMode: 'OPEN', maxRegenKw: 0 };
        return { state: s, event: 'FAULT_OPEN' };
      }
      return invertedCases[7].oracle(state, io, cfg);
    },
    tests() {
      const oneWay = [
        [{ keyOn: true, busRiseV: 200 }, { keyOn: true, busRiseV: 195 }, { keyOn: false, busRiseV: 0 }],
        [{ crashImpact: true }, { serviceReplace: true }],
      ];
      const collisions = [];
      const rng = makeRng(3008);
      for (let i = 0; i < 140; i++) {
        const seq = [];
        for (let j = 0; j < 6; j++) {
          seq.push({
            keyOn: rng() < 0.6,
            busRiseV: pick(rng, [-50, 150, 390]),
            cellTempC: pick(rng, [0, 25, 52, 65]),
            socPct: pick(rng, [40, 96]),
            isolationFault: rng() < 0.18,
            crashImpact: rng() < 0.12,
            contactWelded: rng() < 0.3,
            serviceReplace: rng() < 0.22,
          });
        }
        collisions.push(seq);
      }
      return { oneWay, collisions };
    },
  },

  // ==========================================================================
  // 9. customs-bonded-release
  // ==========================================================================
  {
    id: 'customs-bonded-release',
    fnName: 'stepBondedCargo',
    initState: { status: 'DECLARED', bondAvail: 500, demurrageDue: 0, seized: false, holdsCount: 0, seq: 0 },
    config: { freeDays: 5, dailyStorage: 20 },
    spec: `Implement \`stepBondedCargo(state, ev, cfg)\` in JavaScript. Do not mutate \`state\`; return \`{ state: nextState, gate }\`.

Shapes:
- \`state\`: \`{ status, bondAvail, demurrageDue, seized, holdsCount, seq }\` (\`status\` in \`"DECLARED" | "BONDED" | "PHYTO_HOLD" | "RELEASED" | "SEIZED"\`)
- \`ev\`: \`{ dutyAmt, storageDays, requestBond, payCash, agriFlag, fumigationCert, radAlarm, borderClear }\` (\`dutyAmt >= 0, storageDays >= 0\` integers; booleans default \`false\`)
- \`cfg\`: \`{ freeDays, dailyStorage }\`

Specification:

**Duty Payment & Bonded Transit**: Once \`state.status === "RELEASED"\` (and \`!radAlarm\`), the container has already exited the port—no demurrage, bond, or hold changes apply, returning \`gate = "ALREADY_EXITED"\`. Otherwise, on non-seized cargo (when no agricultural hold or radiation seizure blocks the step):
- If \`payCash === true\`: full duty and any unpaid \`demurrageDue\` are settled in cash (\`payCash\` requires no \`bondAvail\`, leaves \`bondAvail\` unchanged, zeroes \`demurrageDue = 0\`, sets \`status = "RELEASED"\`, and returns \`gate = "CASH_RELEASED"\`).
- Else if \`requestBond === true\`: in-bond transit defers \`dutyAmt\` against \`bondAvail\` PROVIDED \`demurrageDue === 0\` (unpaid demurrage blocks bonded transit with \`"DEMURRAGE_OWED"\`!) and \`bondAvail >= dutyAmt\` (else \`"BOND_INSUFFICIENT"\`), deducting \`bondAvail -= dutyAmt\`, setting \`status = "BONDED"\` (or keeping \`"BONDED"\` without double-deducting if \`state.status === "BONDED"\` already!), and returning \`gate = "BOND_TRANSIT"\`.
- Otherwise, cargo waits in current status (\`gate = "AWAITING_CLEARANCE"\`).

**Demurrage Accrual**: At the start of every step where \`state.status !== "RELEASED" && !state.seized\`, if \`ev.storageDays > cfg.freeDays\`, storage charges \`(ev.storageDays - cfg.freeDays) * cfg.dailyStorage\` add to \`demurrageDue\` BEFORE evaluating \`payCash\`, \`requestBond\`, agricultural holds, or radiation alarms (except \`payCash\` only zeroes \`demurrageDue\` when \`payCash\` actually succeeds in releasing the cargo!).

**Phytosanitary Agricultural Hold**: When not seized or already released, \`agriFlag === true && !fumigationCert\` places or keeps cargo in \`status = "PHYTO_HOLD"\` (incrementing \`holdsCount += 1\` whenever transitioning from a non-\`"PHYTO_HOLD"\` status into \`"PHYTO_HOLD"\`!), overriding \`payCash\` and \`requestBond\` with \`gate = "AGRI_QUARANTINE"\` (\`demurrageDue\` still accrues!). While in \`state.status === "PHYTO_HOLD"\` without \`fumigationCert === true\`, cargo remains in \`"PHYTO_HOLD"\` (\`gate = "AGRI_QUARANTINE"\`, even if \`agriFlag\` is false on later steps!) until \`fumigationCert === true\` arrives, which clears \`"PHYTO_HOLD"\` to \`"DECLARED"\` and immediately evaluates Duty Payment & Bonded Transit on that same step!

**Radiation Portal Seizure & Audit Sequence**: Every call increments \`seq\` by 1. \`radAlarm === true\` immediately latches \`seized = true\` and \`status = "SEIZED"\`—dominating all other rules (even if \`state.status === "RELEASED"\`, a gate-exit portal \`radAlarm\` recalls and seizes the container without adding demurrage on an already-\`"RELEASED"\` entry, returning \`gate = "RAD_SEIZED"\`!). While \`state.seized === true\` at entry (and \`!radAlarm\`), demurrage stops accruing and cargo stays \`"SEIZED"\` (\`gate = "SEIZED_LOCKED"\`) unless \`borderClear === true && !agriFlag\`, which releases seizure back to \`seized = false, status = "DECLARED", gate = "SEIZURE_LIFTED"\` (keeping accumulated \`demurrageDue\` and \`bondAvail\`).`,
    oracle(state, ev, cfg) {
      const s = { ...state };
      s.seq += 1;
      const {
        dutyAmt = 100,
        storageDays = 0,
        requestBond = false,
        payCash = false,
        agriFlag = false,
        fumigationCert = false,
        radAlarm = false,
        borderClear = false,
      } = ev;

      const wasReleased = state.status === 'RELEASED';
      const wasSeized = state.seized;

      if (!wasReleased && !wasSeized && storageDays > cfg.freeDays) {
        s.demurrageDue += (storageDays - cfg.freeDays) * cfg.dailyStorage;
      }

      if (radAlarm) {
        s.seized = true;
        s.status = 'SEIZED';
        return { state: s, gate: 'RAD_SEIZED' };
      }

      if (wasSeized) {
        if (borderClear && !agriFlag) {
          s.seized = false;
          s.status = 'DECLARED';
          return { state: s, gate: 'SEIZURE_LIFTED' };
        }
        s.status = 'SEIZED';
        return { state: s, gate: 'SEIZED_LOCKED' };
      }

      if (wasReleased) {
        return { state: s, gate: 'ALREADY_EXITED' };
      }

      if ((agriFlag && !fumigationCert) || (s.status === 'PHYTO_HOLD' && !fumigationCert)) {
        if (state.status !== 'PHYTO_HOLD') s.holdsCount += 1;
        s.status = 'PHYTO_HOLD';
        return { state: s, gate: 'AGRI_QUARANTINE' };
      }

      if (s.status === 'PHYTO_HOLD' && fumigationCert) {
        s.status = 'DECLARED';
      }

      if (payCash) {
        s.demurrageDue = 0;
        s.status = 'RELEASED';
        return { state: s, gate: 'CASH_RELEASED' };
      }

      if (requestBond) {
        if (s.demurrageDue > 0) return { state: s, gate: 'DEMURRAGE_OWED' };
        if (state.status === 'BONDED') {
          s.status = 'BONDED';
          return { state: s, gate: 'BOND_TRANSIT' };
        }
        if (s.bondAvail < dutyAmt) return { state: s, gate: 'BOND_INSUFFICIENT' };
        s.bondAvail -= dutyAmt;
        s.status = 'BONDED';
        return { state: s, gate: 'BOND_TRANSIT' };
      }

      return { state: s, gate: 'AWAITING_CLEARANCE' };
    },
    mutant(state, ev, cfg) {
      if (state.status === 'RELEASED' && ev.radAlarm) {
        return { state: { ...state, seq: state.seq + 1 }, gate: 'ALREADY_EXITED' };
      }
      return invertedCases[8].oracle(state, ev, cfg);
    },
    tests() {
      const oneWay = [
        [{ dutyAmt: 100, storageDays: 2, requestBond: true }],
        [{ dutyAmt: 100, storageDays: 8, payCash: true }],
        [{ dutyAmt: 100, storageDays: 2, agriFlag: true }, { dutyAmt: 100, storageDays: 2, fumigationCert: true, payCash: true }],
      ];
      const collisions = [];
      const rng = makeRng(3009);
      for (let i = 0; i < 140; i++) {
        const seq = [];
        for (let j = 0; j < 6; j++) {
          seq.push({
            dutyAmt: pick(rng, [100, 300]),
            storageDays: pick(rng, [2, 7]),
            requestBond: rng() < 0.35,
            payCash: rng() < 0.25,
            agriFlag: rng() < 0.25,
            fumigationCert: rng() < 0.3,
            radAlarm: rng() < 0.14,
            borderClear: rng() < 0.25,
          });
        }
        collisions.push(seq);
      }
      return { oneWay, collisions };
    },
  },

  // ==========================================================================
  // 10. aircraft-deicing-holdover
  // ==========================================================================
  {
    id: 'aircraft-deicing-holdover',
    fnName: 'stepHoldoverGuard',
    initState: { phase: 'UNTREATED', fluidType: 'NONE', hotLeftMin: 0, deiceCycles: 0, padReturnLatched: false, seq: 0 },
    config: { type1Hot: 15, type4Hot: 45, minType4VrKts: 100, maxCycles: 3 },
    spec: `Implement \`stepHoldoverGuard(state, obs, cfg)\` in JavaScript. Do not mutate \`state\`; return \`{ state: nextState, clearance }\`.

Shapes:
- \`state\`: \`{ phase, fluidType, hotLeftMin, deiceCycles, padReturnLatched, seq }\` (\`phase\` in \`"UNTREATED" | "HOLDOVER" | "ABORT_PAD"\`; \`fluidType\` in \`"NONE" | "TYPE1" | "TYPE4"\`)
- \`obs\`: \`{ elapsedMin, applyFluid, precip, vrKts, wingCleanCheck, requestTakeoff, freezingRain, padWashComplete }\` (\`applyFluid\` in \`"NONE" | "TYPE1" | "TYPE4"\`; \`precip\` in \`"DRY" | "SNOW"\`; booleans default \`false\`)
- \`cfg\`: \`{ type1Hot, type4Hot, minType4VrKts, maxCycles }\`

Specification:

**Holdover Countdown & Takeoff Dispatch**: At the start of every step, if \`state.phase === "HOLDOVER"\`, holdover time decays by \`decay = obs.precip === "SNOW" ? obs.elapsedMin * 2 : obs.elapsedMin\`, setting \`hotLeftMin = Math.max(0, state.hotLeftMin - decay)\` (in other phases \`hotLeftMin\` is \`0\`). When \`requestTakeoff === true\` (and no pad-return latch, Type-IV rotation-speed block, or freezing rain intervenes):
- In \`"UNTREATED"\`: takeoff is cleared (\`clearance = "TAKEOFF_DRY"\`) ONLY if \`obs.precip === "DRY"\`; in \`"SNOW"\` without active fluid, refuse (\`"NEEDS_DEICING"\`).
- In \`"HOLDOVER"\`: if post-decay \`hotLeftMin > 0\`, return \`clearance = "TAKEOFF_HOLDOVER"\`; if \`hotLeftMin === 0\`, expired fluid permits takeoff ONLY when \`wingCleanCheck === true\` (returning \`clearance = "TAKEOFF_TACTILE_OK"\` regardless of \`"DRY"\` or \`"SNOW"\`; without \`wingCleanCheck === true\`, expired holdover latches \`padReturnLatched = true, phase = "ABORT_PAD", clearance = "HOT_EXPIRED_ABORT"\`).
When \`requestTakeoff === false\` (and no fluid application or abort applies), \`"UNTREATED"\` returns \`"TAXI_UNTREATED"\` and \`"HOLDOVER"\` returns \`hotLeftMin > 0 ? "TAXI_HOLDOVER" : (wingCleanCheck ? "TAXI_TACTILE_EXT" : "HOT_EXPIRED_ABORT")\` (where \`"HOT_EXPIRED_ABORT"\` also latches \`padReturnLatched = true, phase = "ABORT_PAD"\`!).

**Type-IV Aerodynamic Shear Limit**: Thick \`"TYPE4"\` anti-ice gel will not shear off wings on slow-rotation turboprops: if \`applyFluid === "TYPE4"\` when \`obs.vrKts < cfg.minType4VrKts\`, application is refused (\`clearance = "TYPE4_VR_TOO_LOW"\`, leaving existing state after start-of-step decay unchanged!). Moreover, if an aircraft already carrying \`fluidType === "TYPE4"\` requests takeoff (\`requestTakeoff === true\`) with \`obs.vrKts < cfg.minType4VrKts\`, takeoff is aborted to pad (\`padReturnLatched = true, phase = "ABORT_PAD", hotLeftMin = 0, clearance = "TYPE4_SHEAR_ABORT"\`, overriding \`hotLeftMin > 0\` and \`wingCleanCheck\`!).

**Pad De-Icing Application & Residue Limit**: When not locked in \`"ABORT_PAD"\` (and not blocked by freezing rain or \`TYPE4_VR_TOO_LOW\`): \`applyFluid === "TYPE1" || applyFluid === "TYPE4"\` increments \`deiceCycles += 1\`. If updated \`deiceCycles > cfg.maxCycles\`, dried polymer residue requires full washing—latch \`padReturnLatched = true, phase = "ABORT_PAD", fluidType = "NONE", hotLeftMin = 0, clearance = "RESIDUE_WASH_REQ"\`! Otherwise set \`phase = "HOLDOVER", fluidType = obs.applyFluid, hotLeftMin = (obs.applyFluid === "TYPE4" ? cfg.type4Hot : cfg.type1Hot)\`, and return \`clearance = "DEICED"\` (\`applyFluid\` supersedes \`requestTakeoff\` on a de-icing step).

**Freezing Rain No-Go & Audit Sequence**: Every call increments \`seq\` by 1. \`freezingRain === true\` has no certified holdover table—immediately latching \`padReturnLatched = true, phase = "ABORT_PAD", hotLeftMin = 0, clearance = "FZRA_NO_GO"\` (dominating \`applyFluid\`, \`requestTakeoff\`, \`wingCleanCheck\`, and \`padWashComplete\`, without incrementing \`deiceCycles\`). While \`state.padReturnLatched === true\` at entry (and \`!freezingRain\`), the aircraft stays locked in \`"ABORT_PAD"\` (\`hotLeftMin = 0, clearance = "PAD_LOCKED"\`) until \`padWashComplete === true\`, which strips all residue and resets \`padReturnLatched = false, phase = "UNTREATED", fluidType = "NONE", hotLeftMin = 0, deiceCycles = 0, clearance = "WASH_RESET"\`.`,
    oracle(state, obs, cfg) {
      const s = { ...state };
      s.seq += 1;
      const {
        elapsedMin = 0,
        applyFluid = 'NONE',
        precip = 'DRY',
        vrKts = 130,
        wingCleanCheck = false,
        requestTakeoff = false,
        freezingRain = false,
        padWashComplete = false,
      } = obs;

      if (s.phase === 'HOLDOVER') {
        const decay = precip === 'SNOW' ? elapsedMin * 2 : elapsedMin;
        s.hotLeftMin = Math.max(0, s.hotLeftMin - decay);
      } else {
        s.hotLeftMin = 0;
      }

      if (freezingRain) {
        s.padReturnLatched = true;
        s.phase = 'ABORT_PAD';
        s.hotLeftMin = 0;
        return { state: s, clearance: 'FZRA_NO_GO' };
      }

      if (state.padReturnLatched) {
        if (padWashComplete) {
          s.padReturnLatched = false;
          s.phase = 'UNTREATED';
          s.fluidType = 'NONE';
          s.hotLeftMin = 0;
          s.deiceCycles = 0;
          return { state: s, clearance: 'WASH_RESET' };
        }
        s.phase = 'ABORT_PAD';
        s.hotLeftMin = 0;
        return { state: s, clearance: 'PAD_LOCKED' };
      }

      if (applyFluid === 'TYPE1' || applyFluid === 'TYPE4') {
        if (applyFluid === 'TYPE4' && vrKts < cfg.minType4VrKts) {
          return { state: s, clearance: 'TYPE4_VR_TOO_LOW' };
        }
        s.deiceCycles += 1;
        if (s.deiceCycles > cfg.maxCycles) {
          s.padReturnLatched = true;
          s.phase = 'ABORT_PAD';
          s.fluidType = 'NONE';
          s.hotLeftMin = 0;
          return { state: s, clearance: 'RESIDUE_WASH_REQ' };
        }
        s.phase = 'HOLDOVER';
        s.fluidType = applyFluid;
        s.hotLeftMin = applyFluid === 'TYPE4' ? cfg.type4Hot : cfg.type1Hot;
        return { state: s, clearance: 'DEICED' };
      }

      if (requestTakeoff) {
        if (s.fluidType === 'TYPE4' && vrKts < cfg.minType4VrKts) {
          s.padReturnLatched = true;
          s.phase = 'ABORT_PAD';
          s.hotLeftMin = 0;
          return { state: s, clearance: 'TYPE4_SHEAR_ABORT' };
        }
        if (s.phase === 'UNTREATED') {
          return { state: s, clearance: precip === 'DRY' ? 'TAKEOFF_DRY' : 'NEEDS_DEICING' };
        }
        // HOLDOVER
        if (s.hotLeftMin > 0) return { state: s, clearance: 'TAKEOFF_HOLDOVER' };
        if (wingCleanCheck) return { state: s, clearance: 'TAKEOFF_TACTILE_OK' };
        s.padReturnLatched = true;
        s.phase = 'ABORT_PAD';
        s.hotLeftMin = 0;
        return { state: s, clearance: 'HOT_EXPIRED_ABORT' };
      }

      if (s.phase === 'UNTREATED') {
        return { state: s, clearance: 'TAXI_UNTREATED' };
      }
      if (s.hotLeftMin > 0) return { state: s, clearance: 'TAXI_HOLDOVER' };
      if (wingCleanCheck) return { state: s, clearance: 'TAXI_TACTILE_EXT' };
      s.padReturnLatched = true;
      s.phase = 'ABORT_PAD';
      s.hotLeftMin = 0;
      return { state: s, clearance: 'HOT_EXPIRED_ABORT' };
    },
    mutant(state, obs, cfg) {
      if (obs.requestTakeoff && state.fluidType === 'TYPE4' && obs.vrKts < cfg.minType4VrKts && !state.padReturnLatched && !obs.freezingRain && obs.applyFluid === 'NONE') {
        return { state: { ...state, seq: state.seq + 1 }, clearance: 'TAKEOFF_HOLDOVER' };
      }
      return invertedCases[9].oracle(state, obs, cfg);
    },
    tests() {
      const oneWay = [
        [{ elapsedMin: 0, applyFluid: 'TYPE1', precip: 'SNOW', vrKts: 130 }, { elapsedMin: 3, applyFluid: 'NONE', precip: 'SNOW', vrKts: 130, requestTakeoff: true }],
        [{ elapsedMin: 0, applyFluid: 'NONE', precip: 'DRY', vrKts: 130, freezingRain: true }, { elapsedMin: 0, applyFluid: 'NONE', precip: 'DRY', vrKts: 130, padWashComplete: true }],
      ];
      const collisions = [];
      const rng = makeRng(3010);
      for (let i = 0; i < 140; i++) {
        const seq = [];
        for (let j = 0; j < 6; j++) {
          seq.push({
            elapsedMin: pick(rng, [2, 8, 25]),
            applyFluid: pick(rng, ['NONE', 'NONE', 'TYPE1', 'TYPE4']),
            precip: pick(rng, ['DRY', 'SNOW']),
            vrKts: pick(rng, [85, 130]),
            wingCleanCheck: rng() < 0.3,
            requestTakeoff: rng() < 0.35,
            freezingRain: rng() < 0.14,
            padWashComplete: rng() < 0.22,
          });
        }
        collisions.push(seq);
      }
      return { oneWay, collisions };
    },
  },
];

export const invertedCaseMap = new Map(invertedCases.map(c => [c.id, c]));
export const invertedTaskIds = invertedCases.map(c => c.id);
