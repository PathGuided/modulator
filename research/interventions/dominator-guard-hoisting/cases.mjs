// Twelve happy-path-first (inverted-precedence) multi-clause state-transition specifications,
// independent reference oracles, seeded dominator-order mutants, and deterministic combinatorial
// test generators for the O(k) Dominator Guard Hoisting study.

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
  // 1. wind-turbine-pitch
  // ==========================================================================
  {
    id: 'wind-turbine-pitch',
    fnName: 'stepBladePitch',
    initState: { mode: 'MPPT', pitchDeg: 5, powerKw: 1500, oilAlerts: 0, brakeLocked: false, seq: 0 },
    config: { maxPowerKw: 2000, hotOilC: 85, stormWindMs: 25, featherDeg: 90 },
    spec: `Implement \`stepBladePitch(state, tel, cfg)\` in JavaScript. Do not mutate \`state\`; return \`{ state: nextState, action }\`.

Shapes:
- \`state\`: \`{ mode, pitchDeg, powerKw, oilAlerts, brakeLocked, seq }\` (\`mode\` in \`"MPPT" | "CURTAILED" | "FEATHER" | "BRAKE_LOCK"\`)
- \`tel\`: \`{ windMs, targetPitchDeg, gridCapKw, oilTempC, servoFrozen, gustEmergency, iceImbalance, techReset }\` (numbers >= 0; booleans default \`false\`)
- \`cfg\`: \`{ maxPowerKw, hotOilC, stormWindMs, featherDeg }\`

Specification:

**MPPT Generation & Servo Freeze**: In \`"MPPT"\` tracking, requested pitch is \`tel.targetPitchDeg\` and raw output is \`rawKw = Math.min(cfg.maxPowerKw, tel.windMs * 100)\`. If \`servoFrozen === true\` whenever a step in \`"MPPT"\` or \`"CURTAILED"\` tries to change \`pitchDeg\` from \`state.pitchDeg\`, \`pitchDeg\` stays at \`state.pitchDeg\`, \`powerKw\` drops to \`Math.min(rawKw, 400)\`, and \`action\` is \`"SERVO_FROZEN"\`. Otherwise in \`"MPPT"\`, \`pitchDeg\` moves to requested pitch, \`powerKw\` is \`rawKw\` (subject to Gearbox Thermal Derate), and \`action\` is \`"TRACKING"\` (or \`"THERMAL_DERATE"\` when oil derating reduced \`powerKw\` below \`rawKw\`).

**Gearbox Thermal Derate**: Whenever \`oilTempC >= cfg.hotOilC\` and \`state.powerKw > 0\` at entry, \`oilAlerts\` increments by 1 (this sensor check runs on every call before mode transitions, except when \`state.brakeLocked === true\` at entry where the shaft is already stopped). Additionally, in \`"MPPT"\` and \`"CURTAILED"\` modes, \`oilTempC >= cfg.hotOilC\` caps \`powerKw\` at \`Math.min(computedKw, Math.floor(cfg.maxPowerKw / 2))\`.

**Grid Curtailment Dispatch**: When \`gridCapKw < cfg.maxPowerKw\` (and \`tel.windMs > 0\`), utility curtailment engages \`mode = "CURTAILED"\` (returning \`gridCapKw >= cfg.maxPowerKw\` or \`windMs === 0\` reverts \`"CURTAILED"\` to \`"MPPT"\`): requested pitch is \`Math.max(tel.targetPitchDeg, 25)\` (subject to \`servoFrozen\`), \`powerKw\` is \`Math.min(rawKw, gridCapKw)\` (and further capped by Gearbox Thermal Derate if \`oilTempC >= cfg.hotOilC\`), and \`action\` is \`"GRID_CURTAILED"\` (even when thermal cap also applies, unless \`"SERVO_FROZEN"\` fires).

**Storm Feathering Latch**: \`tel.windMs >= cfg.stormWindMs\` or \`gustEmergency === true\` overrides \`"MPPT"\` and \`"CURTAILED"\`, latching \`mode = "FEATHER"\`: independent hydraulic accumulators bypass \`servoFrozen\` to drive \`pitchDeg = cfg.featherDeg\`, cutting \`powerKw = 0\` (\`action = "STORM_FEATHER"\`). Once latched in \`state.mode === "FEATHER"\`, the rotor remains at \`pitchDeg = cfg.featherDeg, powerKw = 0\` (\`action = "FEATHER_HOLD"\`) until \`techReset === true && tel.windMs < cfg.stormWindMs && !gustEmergency\`, which restores \`mode = "MPPT", pitchDeg = 15, powerKw = 0, action = "FEATHER_RESET"\`.

**Ice-Throw Rotor Brake Lock & Audit Sequence**: Every call increments \`seq\` by 1. \`iceImbalance === true\` overrides all modes and \`techReset\`, latching \`brakeLocked = true\` and \`mode = "BRAKE_LOCK"\` with \`powerKw = 0\`: mechanical caliper clamping sets \`pitchDeg = cfg.featherDeg\` (\`action = "ICE_BRAKE_TRIP"\`)—UNLESS \`servoFrozen === true\` AND \`tel.windMs < cfg.stormWindMs && !gustEmergency\` (below storm conditions without gust emergency, accumulator feather boost is withheld on an ice brake trip to save accumulator pressure, so a frozen servo leaves \`pitchDeg = state.pitchDeg\` while still locking \`brakeLocked = true, mode = "BRAKE_LOCK", powerKw = 0, action = "ICE_BRAKE_FROZEN_PITCH"\`; during storm winds or \`gustEmergency\`, accumulators still force \`pitchDeg = cfg.featherDeg\` with \`"ICE_BRAKE_TRIP"\`). Once \`state.brakeLocked === true\` at entry (and \`!iceImbalance\`), the turbine stays in \`"BRAKE_LOCK"\` (\`powerKw = 0\`, preserving \`pitchDeg\`, \`action = "BRAKE_LOCKED"\`) until \`techReset === true && tel.windMs <= 10 && !gustEmergency && !servoFrozen\`, which resets \`brakeLocked = false, mode = "MPPT", pitchDeg = 15, powerKw = 0, action = "BRAKE_RELEASED"\`.`,
    oracle(state, tel, cfg) {
      const s = { ...state };
      s.seq += 1;
      const {
        windMs = 10,
        targetPitchDeg = 5,
        gridCapKw = 2000,
        oilTempC = 60,
        servoFrozen = false,
        gustEmergency = false,
        iceImbalance = false,
        techReset = false,
      } = tel;

      const hotOil = oilTempC >= cfg.hotOilC;
      if (!state.brakeLocked && hotOil && state.powerKw > 0) {
        s.oilAlerts += 1;
      }

      if (iceImbalance) {
        s.brakeLocked = true;
        s.mode = 'BRAKE_LOCK';
        s.powerKw = 0;
        const storm = windMs >= cfg.stormWindMs || gustEmergency;
        if (servoFrozen && !storm) {
          return { state: s, action: 'ICE_BRAKE_FROZEN_PITCH' };
        }
        s.pitchDeg = cfg.featherDeg;
        return { state: s, action: 'ICE_BRAKE_TRIP' };
      }

      if (state.brakeLocked) {
        if (techReset && windMs <= 10 && !gustEmergency && !servoFrozen) {
          s.brakeLocked = false;
          s.mode = 'MPPT';
          s.pitchDeg = 15;
          s.powerKw = 0;
          return { state: s, action: 'BRAKE_RELEASED' };
        }
        s.mode = 'BRAKE_LOCK';
        s.powerKw = 0;
        return { state: s, action: 'BRAKE_LOCKED' };
      }

      if (windMs >= cfg.stormWindMs || gustEmergency) {
        s.mode = 'FEATHER';
        s.pitchDeg = cfg.featherDeg;
        s.powerKw = 0;
        return { state: s, action: 'STORM_FEATHER' };
      }

      if (s.mode === 'FEATHER') {
        if (techReset && windMs < cfg.stormWindMs && !gustEmergency) {
          s.mode = 'MPPT';
          s.pitchDeg = 15;
          s.powerKw = 0;
          return { state: s, action: 'FEATHER_RESET' };
        }
        s.pitchDeg = cfg.featherDeg;
        s.powerKw = 0;
        return { state: s, action: 'FEATHER_HOLD' };
      }

      const rawKw = Math.min(cfg.maxPowerKw, windMs * 100);
      const thermalCap = Math.floor(cfg.maxPowerKw / 2);

      if (gridCapKw < cfg.maxPowerKw && windMs > 0) {
        s.mode = 'CURTAILED';
        const reqPitch = Math.max(targetPitchDeg, 25);
        if (servoFrozen && reqPitch !== state.pitchDeg) {
          s.powerKw = Math.min(rawKw, 400);
          return { state: s, action: 'SERVO_FROZEN' };
        }
        s.pitchDeg = reqPitch;
        let kw = Math.min(rawKw, gridCapKw);
        if (hotOil) kw = Math.min(kw, thermalCap);
        s.powerKw = kw;
        return { state: s, action: 'GRID_CURTAILED' };
      }

      s.mode = 'MPPT';
      if (servoFrozen && targetPitchDeg !== state.pitchDeg) {
        s.powerKw = Math.min(rawKw, 400);
        return { state: s, action: 'SERVO_FROZEN' };
      }
      s.pitchDeg = targetPitchDeg;
      const deratedKw = hotOil ? Math.min(rawKw, thermalCap) : rawKw;
      s.powerKw = deratedKw;
      return { state: s, action: deratedKw < rawKw ? 'THERMAL_DERATE' : 'TRACKING' };
    },
    mutant(state, tel, cfg) {
      // Mutant handles servoFrozen at top before storm feather & ice brake
      if (tel.servoFrozen && tel.targetPitchDeg !== state.pitchDeg && !state.brakeLocked) {
        const s = { ...state, seq: state.seq + 1, powerKw: Math.min(cfg.maxPowerKw, tel.windMs * 100, 400) };
        return { state: s, action: 'SERVO_FROZEN' };
      }
      return cases[0].oracle(state, tel, cfg);
    },
    tests() {
      const oneWay = [
        [{ windMs: 12, targetPitchDeg: 8, gridCapKw: 2000, oilTempC: 60 }],
        [{ windMs: 12, targetPitchDeg: 8, gridCapKw: 1000, oilTempC: 60 }],
        [{ windMs: 28, targetPitchDeg: 5, gridCapKw: 2000, oilTempC: 60 }, { windMs: 8, targetPitchDeg: 5, gridCapKw: 2000, oilTempC: 60, techReset: true }],
      ];
      const collisions = [];
      const rng = makeRng(4001);
      for (let i = 0; i < 140; i++) {
        const seq = [];
        for (let j = 0; j < 6; j++) {
          seq.push({
            windMs: pick(rng, [0, 8, 15, 27]),
            targetPitchDeg: pick(rng, [5, 15, 25]),
            gridCapKw: pick(rng, [800, 1400, 2000]),
            oilTempC: pick(rng, [65, 90]),
            servoFrozen: rng() < 0.25,
            gustEmergency: rng() < 0.2,
            iceImbalance: rng() < 0.14,
            techReset: rng() < 0.25,
          });
        }
        collisions.push(seq);
      }
      return { oneWay, collisions };
    },
  },

  // ==========================================================================
  // 2. cleanroom-airlock-door
  // ==========================================================================
  {
    id: 'cleanroom-airlock-door',
    fnName: 'stepAirlockController',
    initState: { mode: 'NORMAL', outerOpen: false, innerOpen: false, purgeTimer: 0, particleStrikes: 0, seismicBolted: false, seq: 0 },
    config: { maxParticles: 100, showerCycles: 2, hfPurgeCycles: 3 },
    spec: `Implement \`stepAirlockController(state, ev, cfg)\` in JavaScript. Do not mutate \`state\`; return \`{ state: nextState, status }\`.

Shapes:
- \`state\`: \`{ mode, outerOpen, innerOpen, purgeTimer, particleStrikes, seismicBolted, seq }\` (\`mode\` in \`"NORMAL" | "CART_BYPASS" | "HF_PURGE" | "SEISMIC_BOLT"\`)
- \`ev\`: \`{ cmd, particles, doorBlocked, vipCart, hfGasPpm, seismicShock, safetyClear }\` (\`cmd\` in \`"OPEN_OUTER" | "OPEN_INNER" | "CLOSE_DOORS" | "STEP_TIMER"\`; numbers >= 0; booleans default \`false\`)
- \`cfg\`: \`{ maxParticles, showerCycles, hfPurgeCycles }\`

Specification:

**Interlocked Door Commands & Timer Decay**: At the start of \`"STEP_TIMER"\` (when both \`outerOpen === false && innerOpen === false\` and \`state.purgeTimer > 0\`), \`purgeTimer\` decrements by 1; \`"STEP_TIMER"\` leaves doors unchanged and returns \`status = "TIMER_TICK"\`. In \`"NORMAL"\` mode:
- \`"CLOSE_DOORS"\`: if \`doorBlocked === true\` while \`outerOpen || innerOpen\`, doors stay as-is (\`status = "DOOR_OBSTRUCTED"\`); otherwise sets \`outerOpen = false, innerOpen = false, status = "DOORS_SHUT"\`.
- \`"OPEN_OUTER"\`: requires \`!innerOpen\` (else \`"INTERLOCK_DENIED"\`), sets \`outerOpen = true, status = "OUTER_OPEN"\`.
- \`"OPEN_INNER"\`: requires \`!outerOpen\` (else \`"INTERLOCK_DENIED"\`) and \`purgeTimer === 0\` (else \`"SHOWER_WAIT"\`), setting \`innerOpen = true, status = "INNER_OPEN"\`.

**Particle Contamination Shower**: Whenever \`particles > cfg.maxParticles\` on a step where \`!state.seismicBolted\` at entry, \`particleStrikes\` increments by 1; moreover, in \`"NORMAL"\` mode (not \`"CART_BYPASS"\` while \`particleStrikes < 3\`), \`particles > cfg.maxParticles\` raises \`purgeTimer = Math.max(purgeTimer, cfg.showerCycles)\` BEFORE evaluating \`ev.cmd\` (thus blocking \`"OPEN_INNER"\` with \`"SHOWER_WAIT"\` on that step!).

**VIP Wafer-Cart Bypass**: \`vipCart === true\` selects \`mode = "CART_BYPASS"\` (reverting to \`"NORMAL"\` when \`vipCart === false\`): while updated \`particleStrikes < 3\`, \`"CART_BYPASS"\` skips the Particle Contamination Shower timer raise and allows \`"OPEN_INNER"\` even if \`state.purgeTimer > 0\` (provided \`!outerOpen\`, zeroing \`purgeTimer = 0\` on \`"OPEN_INNER"\` and returning \`"CART_INNER_OPEN"\`). However, once updated \`particleStrikes >= 3\`, contamination saturation revokes cart privileges—forcing \`purgeTimer = Math.max(purgeTimer, cfg.showerCycles)\` and evaluating \`"NORMAL"\` rules (still setting \`mode = "NORMAL"\`)! Resetting \`particleStrikes = 0\` happens whenever \`purgeTimer\` ticks down from \`1\` to \`0\` on \`"STEP_TIMER"\` (with \`particles <= cfg.maxParticles\`) or upon \`safetyClear\` release from \`"HF_PURGE"\` / \`"SEISMIC_BOLT"\`.

**HF Toxic-Gas Negative-Pressure Purge**: \`hfGasPpm > 0\` overrides \`"NORMAL"\` and \`"CART_BYPASS"\`, latching \`mode = "HF_PURGE"\`: pneumatic closers seal \`innerOpen = false\` and \`outerOpen = false\` (overriding \`doorBlocked\` on \`innerOpen\` to protect the cleanroom, EXCEPT if \`outerOpen === true && doorBlocked === true\`, the outer evacuation door stays \`outerOpen = true\` so personnel can escape while \`innerOpen\` seals \`false\`!), setting \`purgeTimer = cfg.hfPurgeCycles\` and returning \`status = "HF_CONTAINMENT"\`. While latched in \`state.mode === "HF_PURGE"\` (with \`hfGasPpm === 0\`), all door-open commands reject (\`"HF_LOCKOUT"\`); \`"CLOSE_DOORS"\` closes any still-open outer door when \`!doorBlocked\` (\`"DOORS_SHUT"\`, or \`"DOOR_OBSTRUCTED"\` if \`outerOpen && doorBlocked\`); \`"STEP_TIMER"\` ticks \`purgeTimer\` when both doors are closed (\`"TIMER_TICK"\`), EXCEPT if \`safetyClear === true && !outerOpen && !innerOpen && purgeTimer === 0\`, any command clears \`mode = "NORMAL", particleStrikes = 0, status = "HF_CLEARED"\`.

**Seismic Frame-Warp Bolt & Audit Sequence**: Every call increments \`seq\` by 1. \`seismicShock === true\` dominates all modes and \`safetyClear\`, latching \`seismicBolted = true\` and \`mode = "SEISMIC_BOLT"\`: emergency life-safety unlatches \`outerOpen = true\` and seals \`innerOpen = false\` (\`status = "SEISMIC_EGRESS"\`)—UNLESS \`hfGasPpm > 0 || state.mode === "HF_PURGE"\`, in which case toxic HF gas forbids opening \`outerOpen\` into the corridor so both doors are forced \`outerOpen = false, innerOpen = false\` (overriding \`doorBlocked\`!) with \`status = "SEISMIC_TOXIC_SEAL"\`! While \`state.seismicBolted === true\` at entry (and \`!seismicShock\`), all commands stay frozen (\`mode = "SEISMIC_BOLT", status = "BOLT_LOCKED"\`, preserving current door states and \`purgeTimer\`) until \`safetyClear === true && hfGasPpm === 0 && !doorBlocked\`, which resets \`seismicBolted = false, mode = "NORMAL", outerOpen = false, innerOpen = false, purgeTimer = 0, particleStrikes = 0, status = "SEISMIC_RESTORED"\`.`,
    oracle(state, ev, cfg) {
      const s = { ...state };
      s.seq += 1;
      const {
        cmd,
        particles = 0,
        doorBlocked = false,
        vipCart = false,
        hfGasPpm = 0,
        seismicShock = false,
        safetyClear = false,
      } = ev;

      const highPart = particles > cfg.maxParticles;
      if (!state.seismicBolted && highPart) {
        s.particleStrikes += 1;
      }

      if (seismicShock) {
        const toxic = hfGasPpm > 0 || state.mode === 'HF_PURGE';
        s.seismicBolted = true;
        s.mode = 'SEISMIC_BOLT';
        s.innerOpen = false;
        s.outerOpen = !toxic;
        return { state: s, status: toxic ? 'SEISMIC_TOXIC_SEAL' : 'SEISMIC_EGRESS' };
      }

      if (state.seismicBolted) {
        if (safetyClear && hfGasPpm === 0 && !doorBlocked) {
          s.seismicBolted = false;
          s.mode = 'NORMAL';
          s.outerOpen = false;
          s.innerOpen = false;
          s.purgeTimer = 0;
          s.particleStrikes = 0;
          return { state: s, status: 'SEISMIC_RESTORED' };
        }
        s.mode = 'SEISMIC_BOLT';
        return { state: s, status: 'BOLT_LOCKED' };
      }

      if (hfGasPpm > 0) {
        s.mode = 'HF_PURGE';
        s.innerOpen = false;
        if (!(s.outerOpen && doorBlocked)) {
          s.outerOpen = false;
        }
        s.purgeTimer = cfg.hfPurgeCycles;
        return { state: s, status: 'HF_CONTAINMENT' };
      }

      if (s.mode === 'HF_PURGE') {
        if (safetyClear && !s.outerOpen && !s.innerOpen && s.purgeTimer === 0) {
          s.mode = 'NORMAL';
          s.particleStrikes = 0;
          return { state: s, status: 'HF_CLEARED' };
        }
        if (cmd === 'CLOSE_DOORS') {
          if (s.outerOpen && doorBlocked) return { state: s, status: 'DOOR_OBSTRUCTED' };
          s.outerOpen = false;
          s.innerOpen = false;
          return { state: s, status: 'DOORS_SHUT' };
        }
        if (cmd === 'STEP_TIMER') {
          if (!s.outerOpen && !s.innerOpen && s.purgeTimer > 0) {
            s.purgeTimer -= 1;
            if (s.purgeTimer === 0 && !highPart) s.particleStrikes = 0;
          }
          return { state: s, status: 'TIMER_TICK' };
        }
        return { state: s, status: 'HF_LOCKOUT' };
      }

      const canBypass = vipCart && s.particleStrikes < 3;
      s.mode = canBypass ? 'CART_BYPASS' : 'NORMAL';
      if (!canBypass && highPart) {
        s.purgeTimer = Math.max(s.purgeTimer, cfg.showerCycles);
      }

      if (cmd === 'STEP_TIMER') {
        if (!s.outerOpen && !s.innerOpen && s.purgeTimer > 0) {
          s.purgeTimer -= 1;
          if (s.purgeTimer === 0 && !highPart) s.particleStrikes = 0;
        }
        return { state: s, status: 'TIMER_TICK' };
      }

      if (cmd === 'CLOSE_DOORS') {
        if (doorBlocked && (s.outerOpen || s.innerOpen)) {
          return { state: s, status: 'DOOR_OBSTRUCTED' };
        }
        s.outerOpen = false;
        s.innerOpen = false;
        return { state: s, status: 'DOORS_SHUT' };
      }

      if (cmd === 'OPEN_OUTER') {
        if (s.innerOpen) return { state: s, status: 'INTERLOCK_DENIED' };
        s.outerOpen = true;
        return { state: s, status: 'OUTER_OPEN' };
      }

      // OPEN_INNER
      if (s.outerOpen) return { state: s, status: 'INTERLOCK_DENIED' };
      if (canBypass) {
        s.purgeTimer = 0;
        s.innerOpen = true;
        return { state: s, status: 'CART_INNER_OPEN' };
      }
      if (s.purgeTimer > 0) return { state: s, status: 'SHOWER_WAIT' };
      s.innerOpen = true;
      return { state: s, status: 'INNER_OPEN' };
    },
    mutant(state, ev, cfg) {
      if (ev.seismicShock) {
        const s = { ...state, seq: state.seq + 1, seismicBolted: true, mode: 'SEISMIC_BOLT', outerOpen: true, innerOpen: false };
        return { state: s, status: 'SEISMIC_EGRESS' };
      }
      return cases[1].oracle(state, ev, cfg);
    },
    tests() {
      const oneWay = [
        [{ cmd: 'OPEN_OUTER' }, { cmd: 'CLOSE_DOORS' }, { cmd: 'OPEN_INNER' }],
        [{ cmd: 'OPEN_INNER', particles: 150 }, { cmd: 'STEP_TIMER' }, { cmd: 'STEP_TIMER' }, { cmd: 'OPEN_INNER' }],
      ];
      const collisions = [];
      const rng = makeRng(4002);
      for (let i = 0; i < 140; i++) {
        const seq = [];
        for (let j = 0; j < 7; j++) {
          seq.push({
            cmd: pick(rng, ['OPEN_OUTER', 'OPEN_INNER', 'CLOSE_DOORS', 'STEP_TIMER']),
            particles: pick(rng, [20, 140]),
            doorBlocked: rng() < 0.25,
            vipCart: rng() < 0.3,
            hfGasPpm: rng() < 0.18 ? 15 : 0,
            seismicShock: rng() < 0.12,
            safetyClear: rng() < 0.25,
          });
        }
        collisions.push(seq);
      }
      return { oneWay, collisions };
    },
  },

  // ==========================================================================
  // 3. dialysis-ultrafiltration
  // ==========================================================================
  {
    id: 'dialysis-ultrafiltration',
    fnName: 'stepDialysisPump',
    initState: { mode: 'UF_ACTIVE', ufRateMlH: 500, bloodFlowMlM: 300, removedMl: 0, tmpWarnings: 0, lineClamped: false, seq: 0 },
    config: { maxTmpMmhg: 250, minBpSys: 90, targetGoalMl: 2000 },
    spec: `Implement \`stepDialysisPump(state, obs, cfg)\` in JavaScript. Do not mutate \`state\`; return \`{ state: nextState, alarm }\`.

Shapes:
- \`state\`: \`{ mode, ufRateMlH, bloodFlowMlM, removedMl, tmpWarnings, lineClamped, seq }\` (\`mode\` in \`"UF_ACTIVE" | "SALINE_FLUSH" | "HYPO_MINIMUM" | "AIR_CLAMP"\`)
- \`obs\`: \`{ reqUfRate, reqBloodFlow, tmpMmhg, bpSystolic, salineBolus, venousAir, bloodLeak, nurseReset }\` (numbers >= 0; booleans default \`false\`)
- \`cfg\`: \`{ maxTmpMmhg, minBpSys, targetGoalMl }\`

Specification:

**Ultrafiltration Volume Removal**: In \`"UF_ACTIVE"\` mode, once \`state.removedMl >= cfg.targetGoalMl\`, UF removal completes (\`ufRateMlH = 0, bloodFlowMlM = obs.reqBloodFlow, alarm = "GOAL_REACHED"\`). Otherwise in \`"UF_ACTIVE"\`, effective UF rate \`uf\` is \`obs.reqUfRate\` (subject to TMP Fouling Derate below), step fluid removed is \`stepMl = Math.min(cfg.targetGoalMl - state.removedMl, Math.floor(uf / 10))\`, updating \`removedMl += stepMl, ufRateMlH = uf, bloodFlowMlM = obs.reqBloodFlow\`, and returning \`alarm = (uf < obs.reqUfRate ? "TMP_DERATED" : "UF_OK")\`.

**TMP Membrane Fouling Derate**: Whenever \`tmpMmhg > cfg.maxTmpMmhg\` and \`state.bloodFlowMlM > 0\` at entry (on any step where \`!state.lineClamped\` at entry), \`tmpWarnings\` increments by 1; in \`"UF_ACTIVE"\`, high \`tmpMmhg > cfg.maxTmpMmhg\` halves the requested UF rate (\`uf = Math.floor(obs.reqUfRate / 2)\`), and once updated \`tmpWarnings >= 3\` (if not clamped by venous air/blood leak), membrane clogging forces \`ufRateMlH = 0\` even in \`"UF_ACTIVE"\` (\`alarm = "TMP_CLOG_PAUSE"\`, keeping \`bloodFlowMlM = obs.reqBloodFlow\`).

**Saline Flush Bolus**: \`salineBolus === true\` switches \`mode = "SALINE_FLUSH"\` (reverting to \`"UF_ACTIVE"\` when \`salineBolus === false\`): UF pauses (\`ufRateMlH = 0\`), flushing back \`100\` mL into the patient by reducing \`removedMl = Math.max(0, state.removedMl - 100)\`, setting \`bloodFlowMlM = Math.min(obs.reqBloodFlow, 200)\`, clearing \`tmpWarnings = 0\` (saline back-flushes the membrane, EXCEPT if \`tmpMmhg > cfg.maxTmpMmhg\` on that exact flush step itself, \`tmpWarnings\` resets to \`1\` rather than \`0\`!), and returning \`alarm = "SALINE_INFUSED"\`.

**Hypotension Minimum-UF Fallback**: \`bpSystolic < cfg.minBpSys\` latches \`mode = "HYPO_MINIMUM"\`, overriding \`"UF_ACTIVE"\` (and coordinating with \`salineBolus\`: while in \`"HYPO_MINIMUM"\` or entering it with \`bpSystolic < cfg.minBpSys\`, if \`salineBolus === true\`, the lifesaving saline bolus reduction \`removedMl = Math.max(0, state.removedMl - 100)\` STILL executes while keeping \`mode = "HYPO_MINIMUM", ufRateMlH = 0, bloodFlowMlM = 150, alarm = "HYPO_SALINE"\`!; without \`salineBolus\`, \`ufRateMlH = 0, bloodFlowMlM = 150, alarm = "HYPO_PAUSE"\`). Latched \`"HYPO_MINIMUM"\` persists even after \`bpSystolic >= cfg.minBpSys\` until \`nurseReset === true && bpSystolic >= cfg.minBpSys\`, which restores \`mode = "UF_ACTIVE", ufRateMlH = 0, bloodFlowMlM = 200, alarm = "HYPO_RECOVERED"\`.

**Venous Air / Blood-Leak Clamp & Audit Sequence**: Every call increments \`seq\` by 1. \`venousAir === true || bloodLeak === true\` dominates all modes, \`salineBolus\` (no saline may infuse through an air-contaminated venous line!), and \`nurseReset\`, latching \`lineClamped = true, mode = "AIR_CLAMP", ufRateMlH = 0, bloodFlowMlM = 0\` (\`removedMl\` unchanged, \`alarm = venousAir ? "AIR_CLAMP_TRIP" : "BLOOD_LEAK_TRIP"\`—venous air takes label priority if both fire). While \`state.lineClamped === true\` at entry (and \`!venousAir && !bloodLeak\`), pumps remain stopped (\`mode = "AIR_CLAMP", ufRateMlH = 0, bloodFlowMlM = 0, alarm = "CLAMP_LOCKED"\`) until \`nurseReset === true && bpSystolic >= cfg.minBpSys && tmpMmhg <= cfg.maxTmpMmhg\`, which resets \`lineClamped = false, tmpWarnings = 0, mode = "UF_ACTIVE", ufRateMlH = 0, bloodFlowMlM = 150, alarm = "LINE_REPRIMED"\`.`,
    oracle(state, obs, cfg) {
      const s = { ...state };
      s.seq += 1;
      const {
        reqUfRate = 500,
        reqBloodFlow = 300,
        tmpMmhg = 150,
        bpSystolic = 115,
        salineBolus = false,
        venousAir = false,
        bloodLeak = false,
        nurseReset = false,
      } = obs;

      const highTmp = tmpMmhg > cfg.maxTmpMmhg;
      if (!state.lineClamped && highTmp && state.bloodFlowMlM > 0) {
        s.tmpWarnings += 1;
      }

      if (venousAir || bloodLeak) {
        s.lineClamped = true;
        s.mode = 'AIR_CLAMP';
        s.ufRateMlH = 0;
        s.bloodFlowMlM = 0;
        return { state: s, alarm: venousAir ? 'AIR_CLAMP_TRIP' : 'BLOOD_LEAK_TRIP' };
      }

      if (state.lineClamped) {
        if (nurseReset && bpSystolic >= cfg.minBpSys && !highTmp) {
          s.lineClamped = false;
          s.tmpWarnings = 0;
          s.mode = 'UF_ACTIVE';
          s.ufRateMlH = 0;
          s.bloodFlowMlM = 150;
          return { state: s, alarm: 'LINE_REPRIMED' };
        }
        s.mode = 'AIR_CLAMP';
        s.ufRateMlH = 0;
        s.bloodFlowMlM = 0;
        return { state: s, alarm: 'CLAMP_LOCKED' };
      }

      if (bpSystolic < cfg.minBpSys || s.mode === 'HYPO_MINIMUM') {
        if (bpSystolic >= cfg.minBpSys && nurseReset) {
          s.mode = 'UF_ACTIVE';
          s.ufRateMlH = 0;
          s.bloodFlowMlM = 200;
          return { state: s, alarm: 'HYPO_RECOVERED' };
        }
        s.mode = 'HYPO_MINIMUM';
        s.ufRateMlH = 0;
        s.bloodFlowMlM = 150;
        if (salineBolus) {
          s.removedMl = Math.max(0, s.removedMl - 100);
          s.tmpWarnings = highTmp ? 1 : 0;
          return { state: s, alarm: 'HYPO_SALINE' };
        }
        return { state: s, alarm: 'HYPO_PAUSE' };
      }

      if (salineBolus) {
        s.mode = 'SALINE_FLUSH';
        s.ufRateMlH = 0;
        s.bloodFlowMlM = Math.min(reqBloodFlow, 200);
        s.removedMl = Math.max(0, s.removedMl - 100);
        s.tmpWarnings = highTmp ? 1 : 0;
        return { state: s, alarm: 'SALINE_INFUSED' };
      }

      s.mode = 'UF_ACTIVE';
      if (s.removedMl >= cfg.targetGoalMl) {
        s.ufRateMlH = 0;
        s.bloodFlowMlM = reqBloodFlow;
        return { state: s, alarm: 'GOAL_REACHED' };
      }

      if (s.tmpWarnings >= 3) {
        s.ufRateMlH = 0;
        s.bloodFlowMlM = reqBloodFlow;
        return { state: s, alarm: 'TMP_CLOG_PAUSE' };
      }

      const uf = highTmp ? Math.floor(reqUfRate / 2) : reqUfRate;
      const stepMl = Math.min(cfg.targetGoalMl - s.removedMl, Math.floor(uf / 10));
      s.removedMl += stepMl;
      s.ufRateMlH = uf;
      s.bloodFlowMlM = reqBloodFlow;
      return { state: s, alarm: uf < reqUfRate ? 'TMP_DERATED' : 'UF_OK' };
    },
    mutant(state, obs, cfg) {
      if (obs.salineBolus && !state.lineClamped) {
        const s = { ...state, seq: state.seq + 1, mode: 'SALINE_FLUSH', ufRateMlH: 0, bloodFlowMlM: Math.min(obs.reqBloodFlow, 200), removedMl: Math.max(0, state.removedMl - 100), tmpWarnings: 0 };
        return { state: s, alarm: 'SALINE_INFUSED' };
      }
      return cases[2].oracle(state, obs, cfg);
    },
    tests() {
      const oneWay = [
        [{ reqUfRate: 500, reqBloodFlow: 300, tmpMmhg: 150, bpSystolic: 120 }],
        [{ reqUfRate: 500, reqBloodFlow: 300, tmpMmhg: 150, bpSystolic: 120, salineBolus: true }],
        [{ reqUfRate: 500, reqBloodFlow: 300, tmpMmhg: 150, bpSystolic: 120, venousAir: true }, { reqUfRate: 500, reqBloodFlow: 300, tmpMmhg: 150, bpSystolic: 120, nurseReset: true }],
      ];
      const collisions = [];
      const rng = makeRng(4003);
      for (let i = 0; i < 140; i++) {
        const seq = [];
        for (let j = 0; j < 6; j++) {
          seq.push({
            reqUfRate: pick(rng, [400, 800]),
            reqBloodFlow: pick(rng, [180, 300]),
            tmpMmhg: pick(rng, [160, 280]),
            bpSystolic: pick(rng, [80, 120]),
            salineBolus: rng() < 0.25,
            venousAir: rng() < 0.12,
            bloodLeak: rng() < 0.1,
            nurseReset: rng() < 0.25,
          });
        }
        collisions.push(seq);
      }
      return { oneWay, collisions };
    },
  },

  // ==========================================================================
  // 4. craneway-anti-sway
  // ==========================================================================
  {
    id: 'craneway-anti-sway',
    fnName: 'stepGantryCrane',
    initState: { mode: 'SINGLE', trolleyM: 10, hoistM: 5, snagStrikes: 0, shearLatched: false, seq: 0 },
    config: { maxHoistM: 30, ratedTons: 40, galeWindKt: 35, tandemMaxTrolleyM: 50 },
    spec: `Implement \`stepGantryCrane(state, cmd, cfg)\` in JavaScript. Do not mutate \`state\`; return \`{ state: nextState, notice }\`.

Shapes:
- \`state\`: \`{ mode, trolleyM, hoistM, snagStrikes, shearLatched, seq }\` (\`mode\` in \`"SINGLE" | "TANDEM" | "WIND_PARK" | "TWO_BLOCK_LOCK"\`)
- \`cmd\`: \`{ targetTrolleyM, targetHoistM, loadTons, swayDeg, tandemSync, partnerReady, windKt, twoBlockSensor, riggerReset }\` (numbers >= 0; booleans default \`false\`)
- \`cfg\`: \`{ maxHoistM, ratedTons, galeWindKt, tandemMaxTrolleyM }\`

Specification:

**Hoist & Trolley Motion**: In \`"SINGLE"\` operation, if \`swayDeg > 8\`, anti-sway damping holds \`trolleyM = state.trolleyM\` while allowing lowering only (\`hoistM = Math.min(state.hoistM, cmd.targetHoistM), notice = "SWAY_DAMP_HOLD"\`). Otherwise in \`"SINGLE"\`, \`loadTons > cfg.ratedTons\` blocks raising \`targetHoistM > state.hoistM\` and blocks trolley motion (\`hoistM = Math.min(state.hoistM, cmd.targetHoistM), trolleyM = state.trolleyM, notice = "OVERLOAD_LOWER_ONLY"\`), whereas \`loadTons <= cfg.ratedTons\` moves \`trolleyM = cmd.targetTrolleyM, hoistM = Math.min(cfg.maxHoistM, cmd.targetHoistM), notice = "MOVED"\`.

**Cable Snag Load-Spike Counter**: Whenever \`loadTons > cfg.ratedTons * 1.25\` while \`state.hoistM > 0\` at entry (on any step where \`!state.shearLatched\` at entry), \`snagStrikes\` increments by 1; reaching \`snagStrikes >= 2\` triggers an automatic drum lock into \`"TWO_BLOCK_LOCK"\` below (\`notice = "SNAG_DRUM_LOCK"\`)!

**Tandem Dual-Crane Lift**: \`tandemSync === true\` selects \`mode = "TANDEM"\` (reverting to \`"SINGLE"\` when \`tandemSync === false\`): combined spreader doubles capacity to \`cfg.ratedTons * 2\` (note: Cable Snag Load-Spike Counter at entry still uses single-drum spike \`cfg.ratedTons * 1.25\` UNLESS \`tandemSync === true && partnerReady === true\`, where shared spreader load raises the snag spike threshold to \`cfg.ratedTons * 2.25\`!), clamps trolley travel to \`Math.min(cmd.targetTrolleyM, cfg.tandemMaxTrolleyM)\`, and requires \`partnerReady === true && swayDeg <= 5\` (if \`!partnerReady || swayDeg > 5\`, both \`trolleyM\` and \`hoistM\` freeze in place—even lowering is forbidden in out-of-sync tandem to avoid tipping the beam!—returning \`notice = "TANDEM_DESYNC_HOLD"\`). When synced and \`loadTons <= cfg.ratedTons * 2\`, move \`trolleyM = Math.min(cmd.targetTrolleyM, cfg.tandemMaxTrolleyM), hoistM = Math.min(cfg.maxHoistM, cmd.targetHoistM), notice = "TANDEM_MOVED"\` (if \`loadTons > cfg.ratedTons * 2\`, freeze both axes with \`"TANDEM_OVERLOAD"\`).

**Gale-Wind Rail Clamp**: \`windKt >= cfg.galeWindKt\` latches \`mode = "WIND_PARK"\`, overriding \`"SINGLE"\` and \`"TANDEM"\`: rail clamps lock \`trolleyM = state.trolleyM\`, and if \`loadTons === 0\` the empty spreader stows to \`hoistM = cfg.maxHoistM\` (\`notice = "WIND_STOWED"\`), whereas if \`loadTons > 0\` suspended cargo cannot be hoisted into gale winds so it sets down to \`hoistM = 0\` (\`notice = "WIND_SETDOWN"\`, EXCEPT if \`tandemSync && !partnerReady\`, asymmetric setdown is unsafe so \`hoistM\` holds \`state.hoistM\` with \`"WIND_TANDEM_PINNED"\`!). While latched in \`state.mode === "WIND_PARK"\` below \`cfg.galeWindKt\`, axes hold position (\`notice = "WIND_LOCKED"\`) until \`riggerReset === true && windKt < cfg.galeWindKt && loadTons === 0\`, restoring \`mode = "SINGLE", notice = "WIND_RELEASED"\`.

**Two-Block Upper-Limit Shear & Audit Sequence**: Every call increments \`seq\` by 1. \`twoBlockSensor === true\` (or updated \`snagStrikes >= 2\` on an unlatched step) dominates all modes and \`riggerReset\`, latching \`shearLatched = true\` and \`mode = "TWO_BLOCK_LOCK"\`, freezing \`trolleyM = state.trolleyM\` and \`hoistM = state.hoistM\`, and returning \`notice = (twoBlockSensor ? "TWO_BLOCK_TRIP" : "SNAG_DRUM_LOCK")\`. While \`state.shearLatched === true\` at entry (and \`!twoBlockSensor\`), axes remain frozen (\`mode = "TWO_BLOCK_LOCK", notice = "SHEAR_LOCKED"\`) until \`riggerReset === true && loadTons === 0 && windKt < cfg.galeWindKt\`, which clears \`shearLatched = false, snagStrikes = 0, mode = "SINGLE", hoistM = 0, notice = "RIG_RECERTIFIED"\`.`,
    oracle(state, cmd, cfg) {
      const s = { ...state };
      s.seq += 1;
      const {
        targetTrolleyM = 10,
        targetHoistM = 5,
        loadTons = 10,
        swayDeg = 0,
        tandemSync = false,
        partnerReady = false,
        windKt = 10,
        twoBlockSensor = false,
        riggerReset = false,
      } = cmd;

      const spikeLimit = tandemSync && partnerReady ? cfg.ratedTons * 2.25 : cfg.ratedTons * 1.25;
      if (!state.shearLatched && state.hoistM > 0 && loadTons > spikeLimit) {
        s.snagStrikes += 1;
      }

      if (twoBlockSensor || (!state.shearLatched && s.snagStrikes >= 2)) {
        s.shearLatched = true;
        s.mode = 'TWO_BLOCK_LOCK';
        return { state: s, notice: twoBlockSensor ? 'TWO_BLOCK_TRIP' : 'SNAG_DRUM_LOCK' };
      }

      if (state.shearLatched) {
        if (riggerReset && loadTons === 0 && windKt < cfg.galeWindKt) {
          s.shearLatched = false;
          s.snagStrikes = 0;
          s.mode = 'SINGLE';
          s.hoistM = 0;
          return { state: s, notice: 'RIG_RECERTIFIED' };
        }
        s.mode = 'TWO_BLOCK_LOCK';
        return { state: s, notice: 'SHEAR_LOCKED' };
      }

      if (windKt >= cfg.galeWindKt) {
        s.mode = 'WIND_PARK';
        if (loadTons === 0) {
          s.hoistM = cfg.maxHoistM;
          return { state: s, notice: 'WIND_STOWED' };
        }
        if (tandemSync && !partnerReady) {
          return { state: s, notice: 'WIND_TANDEM_PINNED' };
        }
        s.hoistM = 0;
        return { state: s, notice: 'WIND_SETDOWN' };
      }

      if (s.mode === 'WIND_PARK') {
        if (riggerReset && windKt < cfg.galeWindKt && loadTons === 0) {
          s.mode = 'SINGLE';
          return { state: s, notice: 'WIND_RELEASED' };
        }
        return { state: s, notice: 'WIND_LOCKED' };
      }

      if (tandemSync) {
        s.mode = 'TANDEM';
        if (!partnerReady || swayDeg > 5) {
          return { state: s, notice: 'TANDEM_DESYNC_HOLD' };
        }
        if (loadTons > cfg.ratedTons * 2) {
          return { state: s, notice: 'TANDEM_OVERLOAD' };
        }
        s.trolleyM = Math.min(targetTrolleyM, cfg.tandemMaxTrolleyM);
        s.hoistM = Math.min(cfg.maxHoistM, targetHoistM);
        return { state: s, notice: 'TANDEM_MOVED' };
      }

      s.mode = 'SINGLE';
      if (swayDeg > 8) {
        s.hoistM = Math.min(s.hoistM, targetHoistM);
        return { state: s, notice: 'SWAY_DAMP_HOLD' };
      }
      if (loadTons > cfg.ratedTons) {
        s.hoistM = Math.min(s.hoistM, targetHoistM);
        return { state: s, notice: 'OVERLOAD_LOWER_ONLY' };
      }
      s.trolleyM = targetTrolleyM;
      s.hoistM = Math.min(cfg.maxHoistM, targetHoistM);
      return { state: s, notice: 'MOVED' };
    },
    mutant(state, cmd, cfg) {
      if (!state.shearLatched && state.hoistM > 0 && cmd.loadTons > cfg.ratedTons * 1.25 && cmd.tandemSync && cmd.partnerReady) {
        const s = { ...state, snagStrikes: state.snagStrikes + 1 };
        return cases[3].oracle(s, { ...cmd, loadTons: cfg.ratedTons * 1.2 }, cfg);
      }
      return cases[3].oracle(state, cmd, cfg);
    },
    tests() {
      const oneWay = [
        [{ targetTrolleyM: 20, targetHoistM: 12, loadTons: 20 }],
        [{ targetTrolleyM: 25, targetHoistM: 10, loadTons: 30, tandemSync: true, partnerReady: true }],
        [{ targetTrolleyM: 20, targetHoistM: 10, loadTons: 0, windKt: 40 }, { targetTrolleyM: 10, targetHoistM: 5, loadTons: 0, windKt: 10, riggerReset: true }],
      ];
      const collisions = [];
      const rng = makeRng(4004);
      for (let i = 0; i < 140; i++) {
        const seq = [];
        for (let j = 0; j < 6; j++) {
          seq.push({
            targetTrolleyM: pick(rng, [15, 60]),
            targetHoistM: pick(rng, [0, 12, 35]),
            loadTons: pick(rng, [0, 25, 60, 95]),
            swayDeg: pick(rng, [2, 7, 10]),
            tandemSync: rng() < 0.35,
            partnerReady: rng() < 0.6,
            windKt: pick(rng, [12, 40]),
            twoBlockSensor: rng() < 0.12,
            riggerReset: rng() < 0.25,
          });
        }
        collisions.push(seq);
      }
      return { oneWay, collisions };
    },
  },

  // ==========================================================================
  // 5. furnace-purge-ignition
  // ==========================================================================
  {
    id: 'furnace-purge-ignition',
    fnName: 'stepBurnerBMS',
    initState: { statePhase: 'FIRING', fuelValvePct: 50, airDamperPct: 50, purgeLeft: 0, coAlerts: 0, lockout: false, seq: 0 },
    config: { maxCoPpm: 200, maxDrumBar: 45, purgeSteps: 2 },
    spec: `Implement \`stepBurnerBMS(state, io, cfg)\` in JavaScript. Do not mutate \`state\`; return \`{ state: nextState, status }\`.

Shapes:
- \`state\`: \`{ statePhase, fuelValvePct, airDamperPct, purgeLeft, coAlerts, lockout, seq }\` (\`statePhase\` in \`"FIRING" | "WARM_HOLD" | "POST_PURGE" | "LOCKOUT"\`)
- \`io\`: \`{ demandPct, flueCoPpm, warmStandby, flamePresent, airflowProved, drumBar, operatorReset }\` (numbers >= 0; booleans default \`false\`)
- \`cfg\`: \`{ maxCoPpm, maxDrumBar, purgeSteps }\`

Specification:

**Modulating Firing Control**: In \`"FIRING"\` (when \`flamePresent && airflowProved\`), \`fuelValvePct\` tracks \`Math.max(15, io.demandPct)\` and \`airDamperPct\` matches \`fuelValvePct\` (subject to Flue CO Air-Trim below), returning \`status = "FIRING_MOD"\` (or \`"CO_AIR_TRIM"\` when CO trim boosted air or capped fuel).

**Flue CO Air-Trim**: Whenever \`flueCoPpm > cfg.maxCoPpm\` and \`state.fuelValvePct > 0\` at entry (on any step where \`!state.lockout\` at entry), \`coAlerts\` increments by 1; in \`"FIRING"\` or \`"WARM_HOLD"\`, \`flueCoPpm > cfg.maxCoPpm\` caps \`fuelValvePct\` at \`Math.min(requestedFuel, 40)\` and boosts \`airDamperPct = Math.min(100, nextFuel + 25)\`. Reaching updated \`coAlerts >= 3\` on an unlocked unit forces immediate Safety Lockout below (\`"CO_POISON_TRIP"\`)!

**Low-Fire Warm Hold**: \`warmStandby === true\` places a firing boiler in \`statePhase = "WARM_HOLD"\` (reverting to \`"FIRING"\` when \`warmStandby === false\`): requested fuel is fixed at \`15\`% (\`airDamperPct = flueCoPpm > cfg.maxCoPpm ? 40 : 20\`, \`status = "WARM_HOLD_OK"\`), provided \`flamePresent && airflowProved\`.

**Flame-Out Post-Purge Cycle**: Loss of flame (\`!flamePresent\`) during \`"FIRING"\` or \`"WARM_HOLD"\` immediately cuts \`fuelValvePct = 0\`, drives \`airDamperPct = 100\`, latches \`statePhase = "POST_PURGE"\`, and sets \`purgeLeft = cfg.purgeSteps\` (\`status = "FLAME_OUT_PURGE"\`)—PROVIDED \`airflowProved === true\` (if \`!airflowProved\` when flame is lost, or at any moment in \`"FIRING"\`, \`"WARM_HOLD"\`, or \`"POST_PURGE"\`, loss of combustion air cannot safely purge unburned gas so it trips immediate Safety Lockout \`"AIRFLOW_LOSS_LOCKOUT"\`!). While in \`state.statePhase === "POST_PURGE"\` (with \`airflowProved === true\`): \`fuelValvePct\` stays \`0\`, \`airDamperPct\` stays \`100\`; if \`state.purgeLeft > 0\`, decrement \`purgeLeft -= 1\` (\`status = "PURGING"\`); once \`state.purgeLeft === 0\`, if \`flamePresent === true\`, premature flame/spark during zero-fuel purge indicates a leaking fuel valve and trips Safety Lockout (\`"VALVE_LEAK_LOCKOUT"\`)!, whereas if \`!flamePresent && operatorReset\`, re-ignition lights \`statePhase = "FIRING", fuelValvePct = 20, airDamperPct = 25, coAlerts = 0, status = "RELIT"\` (without \`operatorReset\`, wait at \`purgeLeft = 0, status = "PURGE_READY"\`).

**High-Drum-Pressure Safety Lockout & Audit Sequence**: Every call increments \`seq\` by 1. **Safety Lockout** (\`lockout = true, statePhase = "LOCKOUT", fuelValvePct = 0, purgeLeft = 0\`) Dominates all modes and \`operatorReset\`, firing whenever: (1) \`drumBar >= cfg.maxDrumBar\` (\`status = "HIGH_PRESSURE_LOCKOUT"\`, setting \`airDamperPct = airflowProved ? 100 : 0\`), (2) \`!airflowProved\` on an unlocked unit (\`status = "AIRFLOW_LOSS_LOCKOUT", airDamperPct = 0\`), (3) updated \`coAlerts >= 3\` on an unlocked unit (\`status = "CO_POISON_TRIP", airDamperPct = 100\`), or (4) \`state.statePhase === "POST_PURGE" && state.purgeLeft === 0 && flamePresent\` (\`status = "VALVE_LEAK_LOCKOUT", airDamperPct = 100\`), evaluated in priority order (1) > (2) > (3) > (4). Once \`state.lockout === true\` at entry (and \`drumBar < cfg.maxDrumBar\`), the burner stays locked (\`fuelValvePct = 0, purgeLeft = 0, status = "BMS_LOCKED"\`) until \`operatorReset === true && airflowProved && !flamePresent && flueCoPpm <= cfg.maxCoPpm\`, which transitions into a mandatory fresh purge \`lockout = false, coAlerts = 0, statePhase = "POST_PURGE", airDamperPct = 100, purgeLeft = cfg.purgeSteps, status = "LOCKOUT_TO_PURGE"\` (if \`drumBar >= cfg.maxDrumBar\` while already locked out, emit \`"HIGH_PRESSURE_LOCKOUT"\` with \`airDamperPct = airflowProved ? 100 : 0\`).`,
    oracle(state, io, cfg) {
      const s = { ...state };
      s.seq += 1;
      const {
        demandPct = 50,
        flueCoPpm = 50,
        warmStandby = false,
        flamePresent = false,
        airflowProved = false,
        drumBar = 25,
        operatorReset = false,
      } = io;

      const highCo = flueCoPpm > cfg.maxCoPpm;
      if (!state.lockout && highCo && state.fuelValvePct > 0) {
        s.coAlerts += 1;
      }

      if (drumBar >= cfg.maxDrumBar) {
        s.lockout = true;
        s.statePhase = 'LOCKOUT';
        s.fuelValvePct = 0;
        s.purgeLeft = 0;
        s.airDamperPct = airflowProved ? 100 : 0;
        return { state: s, status: 'HIGH_PRESSURE_LOCKOUT' };
      }

      if (state.lockout) {
        if (operatorReset && airflowProved && !flamePresent && !highCo) {
          s.lockout = false;
          s.coAlerts = 0;
          s.statePhase = 'POST_PURGE';
          s.fuelValvePct = 0;
          s.airDamperPct = 100;
          s.purgeLeft = cfg.purgeSteps;
          return { state: s, status: 'LOCKOUT_TO_PURGE' };
        }
        s.statePhase = 'LOCKOUT';
        s.fuelValvePct = 0;
        s.purgeLeft = 0;
        return { state: s, status: 'BMS_LOCKED' };
      }

      if (!airflowProved) {
        s.lockout = true;
        s.statePhase = 'LOCKOUT';
        s.fuelValvePct = 0;
        s.airDamperPct = 0;
        s.purgeLeft = 0;
        return { state: s, status: 'AIRFLOW_LOSS_LOCKOUT' };
      }

      if (s.coAlerts >= 3) {
        s.lockout = true;
        s.statePhase = 'LOCKOUT';
        s.fuelValvePct = 0;
        s.airDamperPct = 100;
        s.purgeLeft = 0;
        return { state: s, status: 'CO_POISON_TRIP' };
      }

      if (s.statePhase === 'POST_PURGE') {
        s.fuelValvePct = 0;
        s.airDamperPct = 100;
        if (s.purgeLeft > 0) {
          s.purgeLeft -= 1;
          return { state: s, status: 'PURGING' };
        }
        if (flamePresent) {
          s.lockout = true;
          s.statePhase = 'LOCKOUT';
          return { state: s, status: 'VALVE_LEAK_LOCKOUT' };
        }
        if (operatorReset) {
          s.statePhase = 'FIRING';
          s.fuelValvePct = 20;
          s.airDamperPct = 25;
          s.coAlerts = 0;
          return { state: s, status: 'RELIT' };
        }
        return { state: s, status: 'PURGE_READY' };
      }

      if (!flamePresent) {
        s.statePhase = 'POST_PURGE';
        s.fuelValvePct = 0;
        s.airDamperPct = 100;
        s.purgeLeft = cfg.purgeSteps;
        return { state: s, status: 'FLAME_OUT_PURGE' };
      }

      if (warmStandby) {
        s.statePhase = 'WARM_HOLD';
        s.fuelValvePct = 15;
        s.airDamperPct = highCo ? 40 : 20;
        return { state: s, status: 'WARM_HOLD_OK' };
      }

      s.statePhase = 'FIRING';
      const reqFuel = Math.max(15, demandPct);
      const nextFuel = highCo ? Math.min(reqFuel, 40) : reqFuel;
      s.fuelValvePct = nextFuel;
      s.airDamperPct = highCo ? Math.min(100, nextFuel + 25) : nextFuel;
      return { state: s, status: highCo ? 'CO_AIR_TRIM' : 'FIRING_MOD' };
    },
    mutant(state, io, cfg) {
      if (state.statePhase === 'POST_PURGE' && state.purgeLeft === 0 && io.flamePresent && !state.lockout && io.airflowProved && io.drumBar < cfg.maxDrumBar) {
        const s = { ...state, seq: state.seq + 1, statePhase: 'FIRING', fuelValvePct: 20, airDamperPct: 25 };
        return { state: s, status: 'RELIT' };
      }
      return cases[4].oracle(state, io, cfg);
    },
    tests() {
      const oneWay = [
        [{ demandPct: 60, flamePresent: true, airflowProved: true, drumBar: 20 }],
        [{ demandPct: 60, flamePresent: true, airflowProved: true, warmStandby: true, drumBar: 20 }],
        [{ demandPct: 60, flamePresent: false, airflowProved: true, drumBar: 20 }, { flamePresent: false, airflowProved: true, drumBar: 20 }, { flamePresent: false, airflowProved: true, drumBar: 20 }, { flamePresent: false, airflowProved: true, drumBar: 20, operatorReset: true }],
      ];
      const collisions = [];
      const rng = makeRng(4005);
      for (let i = 0; i < 140; i++) {
        const seq = [];
        for (let j = 0; j < 7; j++) {
          seq.push({
            demandPct: pick(rng, [20, 70]),
            flueCoPpm: pick(rng, [50, 260]),
            warmStandby: rng() < 0.25,
            flamePresent: rng() < 0.65,
            airflowProved: rng() < 0.82,
            drumBar: pick(rng, [25, 48]),
            operatorReset: rng() < 0.3,
          });
        }
        collisions.push(seq);
      }
      return { oneWay, collisions };
    },
  },

  // ==========================================================================
  // 6. optical-amplifier-edfa
  // ==========================================================================
  {
    id: 'optical-amplifier-edfa',
    fnName: 'stepEdfaGain',
    initState: { mode: 'AGC', pumpMw: 300, ramanOn: false, backScatterCount: 0, laserShutoff: false, seq: 0 },
    config: { maxPumpMw: 600, aprMw: 45, minInputDbm: -28, highReflectDb: -20 },
    spec: `Implement \`stepEdfaGain(state, opt, cfg)\` in JavaScript. Do not mutate \`state\`; return \`{ state: nextState, status }\`.

Shapes:
- \`state\`: \`{ mode, pumpMw, ramanOn, backScatterCount, laserShutoff, seq }\` (\`mode\` in \`"AGC" | "RAMAN_HYBRID" | "APR_SAFE" | "EYE_SHUTOFF"\`)
- \`opt\`: \`{ inputDbm, targetGainDb, reflectDb, enableRaman, losPin, openConnector, craftReset }\` (numbers; booleans default \`false\`)
- \`cfg\`: \`{ maxPumpMw, aprMw, minInputDbm, highReflectDb }\`

Specification:

**Automatic Gain Control (AGC)**: In \`"AGC"\` mode (with valid optical input), \`ramanOn = false\`, \`pumpMw = Math.min(cfg.maxPumpMw, Math.max(50, opt.targetGainDb * 20))\` (subject to Back-Reflection Clamp below), and \`status = (pumpMw < Math.min(cfg.maxPumpMw, Math.max(50, opt.targetGainDb * 20)) ? "REFLECT_CLAMPED" : "AGC_LOCKED")\`.

**Back-Reflection Connector Clamp**: Whenever \`reflectDb > cfg.highReflectDb\` and \`state.pumpMw > 0\` at entry (on any step where \`!state.laserShutoff\` at entry), \`backScatterCount\` increments by 1; in \`"AGC"\` or \`"RAMAN_HYBRID"\`, \`reflectDb > cfg.highReflectDb\` disables \`ramanOn = false\` and caps \`pumpMw\` at \`Math.min(computedPump, 180)\`! Furthermore, reaching updated \`backScatterCount >= 3\` on an unlatched unit immediately trips Eye-Safety Laser Shutoff below (\`"REFLECT_SHUTOFF"\`)!

**Raman Hybrid Span Boost**: \`enableRaman === true\` engages \`mode = "RAMAN_HYBRID"\` (reverting to \`"AGC"\` when \`enableRaman === false\`): backward Raman pump activates \`ramanOn = true\` and lowers main EDFA pump to \`Math.min(cfg.maxPumpMw, Math.max(50, opt.targetGainDb * 15))\` (\`status = "RAMAN_ACTIVE"\`)—EXCEPT when \`reflectDb > cfg.highReflectDb\`, back-reflection risk forces \`ramanOn = false\`, caps \`pumpMw\` at \`<= 180\`, keeps \`mode = "AGC"\`, and returns \`status = "REFLECT_CLAMPED"\`!

**Automatic Power Reduction (APR) on Loss-of-Signal**: Whenever \`losPin === true || opt.inputDbm < cfg.minInputDbm\`, transient APR engages \`mode = "APR_SAFE"\`, turning \`ramanOn = false\` and dropping \`pumpMw = cfg.aprMw\` (\`status = "APR_REDUCED"\`). Unlike full shutoff, \`"APR_SAFE"\` auto-recovers without \`craftReset\` as soon as \`!losPin && opt.inputDbm >= cfg.minInputDbm\`—EXCEPT if \`state.mode === "APR_SAFE"\` and \`reflectDb > cfg.highReflectDb\` simultaneously occurs while in APR, open-span reflection during LOS proves a broken pigtail and immediately trips Eye-Safety Laser Shutoff (\`"APR_FIBER_BREAK"\`)!

**Eye-Safety Laser Shutoff & Audit Sequence**: Every call increments \`seq\` by 1. **Eye-Safety Laser Shutoff** (\`laserShutoff = true, mode = "EYE_SHUTOFF", pumpMw = 0, ramanOn = false\`) dominates all modes and \`craftReset\`, tripping whenever: (1) \`openConnector === true\` (\`status = "CONNECTOR_OPEN_TRIP"\`), (2) updated \`backScatterCount >= 3\` on an unlatched unit (\`status = "REFLECT_SHUTOFF"\`), or (3) \`state.mode === "APR_SAFE" && !state.laserShutoff && reflectDb > cfg.highReflectDb && (losPin || opt.inputDbm < cfg.minInputDbm)\` (\`status = "APR_FIBER_BREAK"\`), evaluated in priority order (1) > (2) > (3). While \`state.laserShutoff === true\` at entry (and \`!openConnector\`), pumps remain at \`0\` (\`ramanOn = false, status = "LASER_LOCKED"\`) until \`craftReset === true && !losPin && opt.inputDbm >= cfg.minInputDbm && reflectDb <= cfg.highReflectDb\`, which restarts at low APR probe power \`laserShutoff = false, backScatterCount = 0, mode = "APR_SAFE", pumpMw = cfg.aprMw, ramanOn = false, status = "APR_PROBE_RESTART"\`.`,
    oracle(state, opt, cfg) {
      const s = { ...state };
      s.seq += 1;
      const {
        inputDbm = -15,
        targetGainDb = 20,
        reflectDb = -35,
        enableRaman = false,
        losPin = false,
        openConnector = false,
        craftReset = false,
      } = opt;

      const highRef = reflectDb > cfg.highReflectDb;
      const los = losPin || inputDbm < cfg.minInputDbm;

      if (!state.laserShutoff && highRef && state.pumpMw > 0) {
        s.backScatterCount += 1;
      }

      if (openConnector) {
        s.laserShutoff = true;
        s.mode = 'EYE_SHUTOFF';
        s.pumpMw = 0;
        s.ramanOn = false;
        return { state: s, status: 'CONNECTOR_OPEN_TRIP' };
      }

      if (state.laserShutoff) {
        if (craftReset && !los && !highRef) {
          s.laserShutoff = false;
          s.backScatterCount = 0;
          s.mode = 'APR_SAFE';
          s.pumpMw = cfg.aprMw;
          s.ramanOn = false;
          return { state: s, status: 'APR_PROBE_RESTART' };
        }
        s.mode = 'EYE_SHUTOFF';
        s.pumpMw = 0;
        s.ramanOn = false;
        return { state: s, status: 'LASER_LOCKED' };
      }

      if (s.backScatterCount >= 3) {
        s.laserShutoff = true;
        s.mode = 'EYE_SHUTOFF';
        s.pumpMw = 0;
        s.ramanOn = false;
        return { state: s, status: 'REFLECT_SHUTOFF' };
      }

      if (state.mode === 'APR_SAFE' && highRef && los) {
        s.laserShutoff = true;
        s.mode = 'EYE_SHUTOFF';
        s.pumpMw = 0;
        s.ramanOn = false;
        return { state: s, status: 'APR_FIBER_BREAK' };
      }

      if (los) {
        s.mode = 'APR_SAFE';
        s.ramanOn = false;
        s.pumpMw = cfg.aprMw;
        return { state: s, status: 'APR_REDUCED' };
      }

      if (enableRaman && !highRef) {
        s.mode = 'RAMAN_HYBRID';
        s.ramanOn = true;
        s.pumpMw = Math.min(cfg.maxPumpMw, Math.max(50, targetGainDb * 15));
        return { state: s, status: 'RAMAN_ACTIVE' };
      }

      s.mode = 'AGC';
      s.ramanOn = false;
      const basePump = Math.min(cfg.maxPumpMw, Math.max(50, targetGainDb * 20));
      const clamped = highRef ? Math.min(basePump, 180) : basePump;
      s.pumpMw = clamped;
      return { state: s, status: highRef ? 'REFLECT_CLAMPED' : 'AGC_LOCKED' };
    },
    mutant(state, opt, cfg) {
      if (!state.laserShutoff && !opt.openConnector && (opt.losPin || opt.inputDbm < cfg.minInputDbm)) {
        const s = { ...state, seq: state.seq + 1, mode: 'APR_SAFE', ramanOn: false, pumpMw: cfg.aprMw };
        return { state: s, status: 'APR_REDUCED' };
      }
      return cases[5].oracle(state, opt, cfg);
    },
    tests() {
      const oneWay = [
        [{ inputDbm: -12, targetGainDb: 20, reflectDb: -35 }],
        [{ inputDbm: -12, targetGainDb: 20, reflectDb: -35, enableRaman: true }],
        [{ inputDbm: -35, targetGainDb: 20, reflectDb: -35 }, { inputDbm: -12, targetGainDb: 20, reflectDb: -35 }],
        [{ inputDbm: -12, targetGainDb: 20, reflectDb: -35, openConnector: true }, { inputDbm: -12, targetGainDb: 20, reflectDb: -35, craftReset: true }],
      ];
      const collisions = [];
      const rng = makeRng(4006);
      for (let i = 0; i < 140; i++) {
        const seq = [];
        for (let j = 0; j < 6; j++) {
          seq.push({
            inputDbm: pick(rng, [-32, -14]),
            targetGainDb: pick(rng, [10, 22]),
            reflectDb: pick(rng, [-35, -15]),
            enableRaman: rng() < 0.35,
            losPin: rng() < 0.22,
            openConnector: rng() < 0.14,
            craftReset: rng() < 0.25,
          });
        }
        collisions.push(seq);
      }
      return { oneWay, collisions };
    },
  },

  // ==========================================================================
  // 7. automated-toll-gantry
  // ==========================================================================
  {
    id: 'automated-toll-gantry',
    fnName: 'stepTollLane',
    initState: { laneState: 'OPEN', barrierDown: false, revenueCents: 0, weightCitations: 0, tunnelClosed: false, seq: 0 },
    config: { baseAxleCents: 200, maxTons: 36, overweightFineCents: 5000 },
    spec: `Implement \`stepTollLane(state, veh, cfg)\` in JavaScript. Do not mutate \`state\`; return \`{ state: nextState, signal }\`.

Shapes:
- \`state\`: \`{ laneState, barrierDown, revenueCents, weightCitations, tunnelClosed, seq }\` (\`laneState\` in \`"OPEN" | "DIVERT_RAMP" | "TUNNEL_LOCK"\`)
- \`veh\`: \`{ axles, weightTons, tagValid, emergencySiren, hazmatPlacard, escortCleared, wrongWayRadar, patrolClear }\` (numbers >= 0; booleans default \`false\`)
- \`cfg\`: \`{ baseAxleCents, maxTons, overweightFineCents }\`

Specification:

**Open-Road Transponder Tolling**: In \`"OPEN"\` lane operation (with \`axles >= 2\`), toll due is \`axles * cfg.baseAxleCents\` (plus any Overweight Axle Citation fine below): if \`tagValid === true\`, add total due to \`revenueCents\`, keep \`barrierDown = false\`, and emit \`signal = (weightTons > cfg.maxTons ? "PAID_WITH_FINE" : "GREEN_GO")\`; if \`tagValid === false\`, camera-bill \`0\` immediate \`revenueCents\` (still counting \`weightCitations\` if overweight!), keep \`barrierDown = false\` (unless overweight without a valid tag—an untagged overweight truck drops \`barrierDown = true\` and diverts \`laneState = "DIVERT_RAMP", signal = "UNTAGGED_OVERWEIGHT_STOP"\`!), emitting \`signal = "CAMERA_BILLED"\` for normal-weight untagged vehicles. (When \`axles === 0\`, no vehicle is in the gantry: if \`state.laneState === "DIVERT_RAMP"\`, an empty-lane scan resets \`laneState = "OPEN", barrierDown = false, signal = "RAMP_CLEARED"\`, else \`signal = "IDLE"\`.)

**Overweight Axle Citation**: Whenever \`axles >= 2 && weightTons > cfg.maxTons\` (on any step where \`!state.tunnelClosed\` at entry and \`!wrongWayRadar\`), \`weightCitations\` increments by 1 (EXCEPT \`emergencySiren === true\` fire/rescue apparatus are statutorily exempt from weight citations and fines!). For non-emergency vehicles in \`"OPEN"\` with \`tagValid === true\`, \`weightTons > cfg.maxTons\` adds \`cfg.overweightFineCents\` to the step's toll due—UNLESS \`weightTons > cfg.maxTons * 1.5\` (bridge-deck structural limit!), which refuses tunnel entry even with \`tagValid === true\`, charging \`0\` \`revenueCents\` (keeping the \`weightCitations\` increment!), dropping \`barrierDown = true, laneState = "DIVERT_RAMP", signal = "BRIDGE_LIMIT_DIVERT"\`!

**Emergency Vehicle Priority**: \`emergencySiren === true\` (with \`axles >= 2\`) waives all tolls, weight fines, and weight citations (\`revenueCents\` unchanged), lifts \`barrierDown = false\` (even clearing an active \`"DIVERT_RAMP"\` back to \`"OPEN"\`!), and emits \`signal = "EMERGENCY_PASS"\`.

**Hazmat Tunnel Restriction**: \`hazmatPlacard === true\` (with \`axles >= 2\`) overrides normal tolling and \`emergencySiren\` (a burning or hazmat-carrying vehicle cannot enter an unescorted underwater tunnel!): if \`escortCleared === true && weightTons <= cfg.maxTons * 1.5\` (and \`!emergencySiren ? tagValid : true\`), escorted hazmat passes with \`barrierDown = false, laneState = "OPEN"\`, charging \`emergencySiren ? 0 : axles * cfg.baseAxleCents + (weightTons > cfg.maxTons ? cfg.overweightFineCents : 0)\` to \`revenueCents\` (\`signal = "HAZMAT_ESCORT_OK"\`); otherwise hazmat is diverted to the surface ramp (\`barrierDown = true, laneState = "DIVERT_RAMP"\`, \`0\` \`revenueCents\`, \`signal = "HAZMAT_DIVERT"\`). While \`state.laneState === "DIVERT_RAMP"\` and a non-emergency, non-empty (\`axles >= 2\`) vehicle arrives before an empty-lane reset, the lane rejects entry (\`barrierDown = true, 0 revenueCents, signal = "RAMP_BUSY"\`, still recording \`weightCitations\` if overweight!).

**Wrong-Way Radar Tunnel Closure & Audit Sequence**: Every call increments \`seq\` by 1. \`wrongWayRadar === true\` dominates all rules (including \`emergencySiren\`, \`hazmatPlacard\`, empty-lane scans, and \`patrolClear\`), latching \`tunnelClosed = true, laneState = "TUNNEL_LOCK", barrierDown = true\` (\`0\` \`revenueCents\`, \`signal = "WRONG_WAY_LOCKDOWN"\`). While \`state.tunnelClosed === true\` at entry (and \`!wrongWayRadar\`), the tunnel remains closed (\`laneState = "TUNNEL_LOCK", barrierDown = true, signal = "TUNNEL_CLOSED"\`, \`0\` \`revenueCents\`) until \`patrolClear === true && axles === 0\`, which reopens \`tunnelClosed = false, laneState = "OPEN", barrierDown = false, signal = "TUNNEL_REOPENED"\`.`,
    oracle(state, veh, cfg) {
      const s = { ...state };
      s.seq += 1;
      const {
        axles = 2,
        weightTons = 15,
        tagValid = true,
        emergencySiren = false,
        hazmatPlacard = false,
        escortCleared = false,
        wrongWayRadar = false,
        patrolClear = false,
      } = veh;

      if (wrongWayRadar) {
        s.tunnelClosed = true;
        s.laneState = 'TUNNEL_LOCK';
        s.barrierDown = true;
        return { state: s, signal: 'WRONG_WAY_LOCKDOWN' };
      }

      if (state.tunnelClosed) {
        if (patrolClear && axles === 0) {
          s.tunnelClosed = false;
          s.laneState = 'OPEN';
          s.barrierDown = false;
          return { state: s, signal: 'TUNNEL_REOPENED' };
        }
        s.laneState = 'TUNNEL_LOCK';
        s.barrierDown = true;
        return { state: s, signal: 'TUNNEL_CLOSED' };
      }

      if (axles === 0) {
        if (s.laneState === 'DIVERT_RAMP') {
          s.laneState = 'OPEN';
          s.barrierDown = false;
          return { state: s, signal: 'RAMP_CLEARED' };
        }
        return { state: s, signal: 'IDLE' };
      }

      const overweight = weightTons > cfg.maxTons;
      const extremeWeight = weightTons > cfg.maxTons * 1.5;
      if (overweight && !emergencySiren) {
        s.weightCitations += 1;
      }

      if (s.laneState === 'DIVERT_RAMP' && !emergencySiren) {
        s.barrierDown = true;
        return { state: s, signal: 'RAMP_BUSY' };
      }

      if (hazmatPlacard) {
        const paidOk = emergencySiren || tagValid;
        if (escortCleared && !extremeWeight && paidOk) {
          s.laneState = 'OPEN';
          s.barrierDown = false;
          if (!emergencySiren) {
            s.revenueCents += axles * cfg.baseAxleCents + (overweight ? cfg.overweightFineCents : 0);
          }
          return { state: s, signal: 'HAZMAT_ESCORT_OK' };
        }
        s.laneState = 'DIVERT_RAMP';
        s.barrierDown = true;
        return { state: s, signal: 'HAZMAT_DIVERT' };
      }

      if (emergencySiren) {
        s.laneState = 'OPEN';
        s.barrierDown = false;
        return { state: s, signal: 'EMERGENCY_PASS' };
      }

      if (extremeWeight) {
        s.laneState = 'DIVERT_RAMP';
        s.barrierDown = true;
        return { state: s, signal: 'BRIDGE_LIMIT_DIVERT' };
      }

      if (!tagValid) {
        if (overweight) {
          s.laneState = 'DIVERT_RAMP';
          s.barrierDown = true;
          return { state: s, signal: 'UNTAGGED_OVERWEIGHT_STOP' };
        }
        s.barrierDown = false;
        return { state: s, signal: 'CAMERA_BILLED' };
      }

      s.revenueCents += axles * cfg.baseAxleCents + (overweight ? cfg.overweightFineCents : 0);
      s.barrierDown = false;
      return { state: s, signal: overweight ? 'PAID_WITH_FINE' : 'GREEN_GO' };
    },
    mutant(state, veh, cfg) {
      if (veh.emergencySiren && veh.axles >= 2 && !state.tunnelClosed && !veh.wrongWayRadar) {
        const s = { ...state, seq: state.seq + 1, laneState: 'OPEN', barrierDown: false };
        return { state: s, signal: 'EMERGENCY_PASS' };
      }
      return cases[6].oracle(state, veh, cfg);
    },
    tests() {
      const oneWay = [
        [{ axles: 2, weightTons: 10, tagValid: true }],
        [{ axles: 3, weightTons: 42, tagValid: true }],
        [{ axles: 2, weightTons: 20, tagValid: false, emergencySiren: true }],
        [{ axles: 2, weightTons: 10, wrongWayRadar: true }, { axles: 0, patrolClear: true }],
      ];
      const collisions = [];
      const rng = makeRng(4007);
      for (let i = 0; i < 140; i++) {
        const seq = [];
        for (let j = 0; j < 6; j++) {
          seq.push({
            axles: pick(rng, [0, 2, 5]),
            weightTons: pick(rng, [12, 40, 60]),
            tagValid: rng() < 0.65,
            emergencySiren: rng() < 0.22,
            hazmatPlacard: rng() < 0.28,
            escortCleared: rng() < 0.45,
            wrongWayRadar: rng() < 0.12,
            patrolClear: rng() < 0.25,
          });
        }
        collisions.push(seq);
      }
      return { oneWay, collisions };
    },
  },

  // ==========================================================================
  // 8. lithography-wafer-chuck
  // ==========================================================================
  {
    id: 'lithography-wafer-chuck',
    fnName: 'stepWaferStage',
    initState: { mode: 'EXPOSE', diesDone: 0, pellicleTempC: 25, driftPauses: 0, shutterLocked: false, seq: 0 },
    config: { totalDies: 20, maxPellicleC: 60, minVacKpa: 70 },
    spec: `Implement \`stepWaferStage(state, step, cfg)\` in JavaScript. Do not mutate \`state\`; return \`{ state: nextState, out }\`.

Shapes:
- \`state\`: \`{ mode, diesDone, pellicleTempC, driftPauses, shutterLocked, seq }\` (\`mode\` in \`"EXPOSE" | "ALIGN_DRY" | "VAC_HOLD" | "DEBRIS_LOCK"\`)
- \`step\`: \`{ doseMj, coolC, dryAlign, vacKpa, tinSpike, unloadWafer, chamberClean }\` (numbers >= 0; booleans default \`false\`)
- \`cfg\`: \`{ totalDies, maxPellicleC, minVacKpa }\`

Specification:

**EUV Die Exposure & Wafer Unload**: At the start of every step, ambient helium cooling reduces \`pellicleTempC = Math.max(20, state.pellicleTempC - step.coolC)\` BEFORE checking thermal drift or firing EUV dose. If \`unloadWafer === true\` when \`state.mode === "EXPOSE" || state.mode === "ALIGN_DRY"\` (not while clamped in \`"VAC_HOLD"\` or \`"DEBRIS_LOCK"\`!), the wafer unloads (\`diesDone = 0, mode = "EXPOSE", out = "WAFER_UNLOADED"\`, firing 0 EUV dose). Otherwise in \`"EXPOSE"\`: if \`state.diesDone >= cfg.totalDies\`, return \`out = "WAFER_COMPLETE"\` (0 dose); else fire EUV pulse adding \`Math.ceil(step.doseMj / 5)\` to \`pellicleTempC\`, incrementing \`diesDone += 1\`, and returning \`out = "DIE_EXPOSED"\` (subject to Pellicle Thermal Drift below).

**Pellicle Thermal Drift Guard**: Whenever post-cooling \`pellicleTempC > cfg.maxPellicleC\` (or firing \`Math.ceil(step.doseMj / 5)\` in \`"EXPOSE"\` would push \`pellicleTempC > cfg.maxPellicleC\`) on an unshuttered step (\`!state.shutterLocked && !tinSpike\`): in \`"EXPOSE"\` (when not unloading, already complete, in \`dryAlign\`, or \`"VAC_HOLD"\`), EUV firing is suppressed to protect the pellicle—\`diesDone\` does not increment, \`pellicleTempC\` stays at its post-cooling value, \`driftPauses\` increments by 1, and \`out = "THERMAL_COOLDOWN"\`! (If post-cooling \`pellicleTempC > cfg.maxPellicleC\` occurs during \`dryAlign\` or \`"VAC_HOLD"\`, \`driftPauses\` ALSO increments by 1 even though no EUV pulse fires!)

**Dry Alignment Calibration**: \`dryAlign === true\` switches \`mode = "ALIGN_DRY"\` (reverting to \`"EXPOSE"\` when \`dryAlign === false\`, unless \`unloadWafer === true\` unloads first): laser interferometry steps stage alignment with 0 EUV dose (\`diesDone\` unchanged, \`pellicleTempC\` at post-cooling value, \`out = "ALIGN_OK"\`).

**Backside Vacuum Clamp Hold**: \`vacKpa < cfg.minVacKpa\` immediately latches \`mode = "VAC_HOLD"\`, overriding \`"EXPOSE"\`, \`"ALIGN_DRY"\`, and \`unloadWafer\` (a loose wafer on an electrostatic chuck cannot move or unload without shattering!): 0 EUV dose fires (\`out = "VAC_CLAMP_HOLD"\`). Once latched in \`state.mode === "VAC_HOLD"\`, the stage stays frozen (\`out = "VAC_CLAMP_HOLD"\`) even after \`vacKpa >= cfg.minVacKpa\` until \`dryAlign === true && vacKpa >= cfg.minVacKpa\` re-verifies wafer registration, transitioning \`mode = "ALIGN_DRY", out = "VAC_REALIGNED"\`!

**Tin-Debris Plasma Shutter & Audit Sequence**: Every call increments \`seq\` by 1. \`tinSpike === true\` dominates all modes, \`unloadWafer\`, and \`chamberClean\`, slamming \`shutterLocked = true, mode = "DEBRIS_LOCK"\` (0 EUV dose, \`pellicleTempC\` still receives start-of-step helium cooling \`Math.max(20, state.pellicleTempC - step.coolC)\`, \`out = "TIN_SHUTTER_SLAM"\`). While \`state.shutterLocked === true\` at entry (and \`!tinSpike\`), helium cooling continues, \`driftPauses\` does not increment, and the stage stays locked (\`mode = "DEBRIS_LOCK", out = "SHUTTER_LOCKED"\`) until \`chamberClean === true && vacKpa >= cfg.minVacKpa && postCoolTemp <= cfg.maxPellicleC\`, which clears \`shutterLocked = false, driftPauses = 0, diesDone = (unloadWafer ? 0 : state.diesDone), mode = "EXPOSE", out = "CHAMBER_RESTORED"\` (allowing simultaneous \`unloadWafer\` on a valid \`chamberClean\`!).`,
    oracle(state, step, cfg) {
      const s = { ...state };
      s.seq += 1;
      const {
        doseMj = 40,
        coolC = 5,
        dryAlign = false,
        vacKpa = 85,
        tinSpike = false,
        unloadWafer = false,
        chamberClean = false,
      } = step;

      s.pellicleTempC = Math.max(20, s.pellicleTempC - coolC);

      if (tinSpike) {
        s.shutterLocked = true;
        s.mode = 'DEBRIS_LOCK';
        return { state: s, out: 'TIN_SHUTTER_SLAM' };
      }

      if (state.shutterLocked) {
        if (chamberClean && vacKpa >= cfg.minVacKpa && s.pellicleTempC <= cfg.maxPellicleC) {
          s.shutterLocked = false;
          s.driftPauses = 0;
          if (unloadWafer) s.diesDone = 0;
          s.mode = 'EXPOSE';
          return { state: s, out: 'CHAMBER_RESTORED' };
        }
        s.mode = 'DEBRIS_LOCK';
        return { state: s, out: 'SHUTTER_LOCKED' };
      }

      const postCoolOver = s.pellicleTempC > cfg.maxPellicleC;

      if (vacKpa < cfg.minVacKpa || s.mode === 'VAC_HOLD') {
        if (postCoolOver) s.driftPauses += 1;
        if (vacKpa >= cfg.minVacKpa && dryAlign) {
          s.mode = 'ALIGN_DRY';
          return { state: s, out: 'VAC_REALIGNED' };
        }
        s.mode = 'VAC_HOLD';
        return { state: s, out: 'VAC_CLAMP_HOLD' };
      }

      if (unloadWafer) {
        s.diesDone = 0;
        s.mode = 'EXPOSE';
        return { state: s, out: 'WAFER_UNLOADED' };
      }

      if (dryAlign) {
        if (postCoolOver) s.driftPauses += 1;
        s.mode = 'ALIGN_DRY';
        return { state: s, out: 'ALIGN_OK' };
      }

      s.mode = 'EXPOSE';
      if (s.diesDone >= cfg.totalDies) {
        return { state: s, out: 'WAFER_COMPLETE' };
      }

      const heatAdd = Math.ceil(doseMj / 5);
      if (postCoolOver || s.pellicleTempC + heatAdd > cfg.maxPellicleC) {
        s.driftPauses += 1;
        return { state: s, out: 'THERMAL_COOLDOWN' };
      }

      s.pellicleTempC += heatAdd;
      s.diesDone += 1;
      return { state: s, out: 'DIE_EXPOSED' };
    },
    mutant(state, step, cfg) {
      if (step.unloadWafer && !state.shutterLocked && !step.tinSpike) {
        const s = { ...state, seq: state.seq + 1, pellicleTempC: Math.max(20, state.pellicleTempC - step.coolC), diesDone: 0, mode: 'EXPOSE' };
        return { state: s, out: 'WAFER_UNLOADED' };
      }
      return cases[7].oracle(state, step, cfg);
    },
    tests() {
      const oneWay = [
        [{ doseMj: 30, coolC: 5, vacKpa: 85 }, { doseMj: 30, coolC: 5, vacKpa: 85, unloadWafer: true }],
        [{ doseMj: 30, coolC: 5, vacKpa: 85, dryAlign: true }],
        [{ doseMj: 30, coolC: 5, vacKpa: 50 }, { doseMj: 30, coolC: 5, vacKpa: 85, dryAlign: true }],
      ];
      const collisions = [];
      const rng = makeRng(4008);
      for (let i = 0; i < 140; i++) {
        const seq = [];
        for (let j = 0; j < 6; j++) {
          seq.push({
            doseMj: pick(rng, [25, 160]),
            coolC: pick(rng, [2, 20]),
            dryAlign: rng() < 0.3,
            vacKpa: pick(rng, [55, 85]),
            tinSpike: rng() < 0.14,
            unloadWafer: rng() < 0.22,
            chamberClean: rng() < 0.25,
          });
        }
        collisions.push(seq);
      }
      return { oneWay, collisions };
    },
  },

  // ==========================================================================
  // 9. marine-thruster-dp
  // ==========================================================================
  {
    id: 'marine-thruster-dp',
    fnName: 'stepDynamicPos',
    initState: { dpClass: 'DP2_AUTO', thrustPct: 40, busTieClosed: true, gyroFaults: 0, clutchDisengaged: false, seq: 0 },
    config: { rovCapPct: 35, splitCapPct: 60, maxDriftDeg: 4 },
    spec: `Implement \`stepDynamicPos(state, nav, cfg)\` in JavaScript. Do not mutate \`state\`; return \`{ state: nextState, alert }\`.

Shapes:
- \`state\`: \`{ dpClass, thrustPct, busTieClosed, gyroFaults, clutchDisengaged, seq }\` (\`dpClass\` in \`"DP2_AUTO" | "ROV_HOLD" | "SPLIT_BUS" | "CLUTCH_TRIP"\`)
- \`nav\`: \`{ reqThrustPct, gyroDriftDeg, rovInWater, busOvercurrent, bilgeFlood, bridgeReset }\` (numbers >= 0; booleans default \`false\`)
- \`cfg\`: \`{ rovCapPct, splitCapPct, maxDriftDeg }\`

Specification:

**DP2 Station-Keeping**: In \`"DP2_AUTO"\` with closed bus-tie, \`thrustPct\` tracks \`Math.min(100, nav.reqThrustPct)\` (subject to Gyro Voter Degrade below), \`busTieClosed = true\`, and \`alert = "STATION_KEPT"\` (or \`"GYRO_DAMPED"\` if gyro drift capped thrust).

**Gyro-Compass Voter Degrade**: Whenever \`gyroDriftDeg > cfg.maxDriftDeg\` (on any step where \`!state.clutchDisengaged\` at entry), \`gyroFaults\` increments by 1 (and when \`gyroDriftDeg <= cfg.maxDriftDeg\` on an unlatched step outside \`"SPLIT_BUS"\`, \`gyroFaults\` resets to \`0\`; while in \`"SPLIT_BUS"\`, \`gyroFaults\` does not auto-reset without \`bridgeReset\`). On any non-disengaged step, \`gyroDriftDeg > cfg.maxDriftDeg\` caps \`thrustPct\` at \`<= 50\`%, and if updated \`gyroFaults >= 3\`, complete heading-reference loss forces \`thrustPct = 0\` (\`alert = "HEADING_LOST_ZERO"\`, keeping the active \`dpClass\`!).

**ROV Subsea Tether Protection**: \`rovInWater === true\` engages \`dpClass = "ROV_HOLD"\` (reverting to \`"DP2_AUTO"\` when \`rovInWater === false\`): propeller wash near the ROV tether caps \`thrustPct\` at \`Math.min(nav.reqThrustPct, cfg.rovCapPct)\` (\`alert = "ROV_WASH_CAP"\`, unless \`updated gyroFaults >= 3\` forces \`0\` with \`"HEADING_LOST_ZERO"\`).

**Bus-Tie Overcurrent Split-Plant**: \`busOvercurrent === true\` immediately trips \`busTieClosed = false\` and latches \`dpClass = "SPLIT_BUS"\`, overriding \`"DP2_AUTO"\` and \`"ROV_HOLD"\`: isolated half-switchboard limits \`thrustPct\` to \`cfg.splitCapPct\`—AND if \`rovInWater === true\`, ROV wash protection STILL applies inside \`"SPLIT_BUS"\` (capping \`thrustPct\` at \`cfg.rovCapPct\`, plus the \`50\`% gyro drift cap if \`gyroDriftDeg > cfg.maxDriftDeg\`, or \`0\` if \`gyroFaults >= 3\` with \`"HEADING_LOST_ZERO"\`, otherwise returning \`alert = "BUS_SPLIT_ACTIVE"\`)! Once \`busTieClosed === false\` / \`dpClass === "SPLIT_BUS"\`, it stays split until \`bridgeReset === true && !busOvercurrent && gyroDriftDeg <= cfg.maxDriftDeg\`, which re-closes \`busTieClosed = true, gyroFaults = 0, dpClass = (rovInWater ? "ROV_HOLD" : "DP2_AUTO"), thrustPct = Math.min(nav.reqThrustPct, rovInWater ? cfg.rovCapPct : 100), alert = "BUS_RECLOSED"\`.

**Pod Bilge-Flood Clutch Disengage & Audit Sequence**: Every call increments \`seq\` by 1. \`bilgeFlood === true\` dominates all DP classes and \`bridgeReset\`, latching \`clutchDisengaged = true, dpClass = "CLUTCH_TRIP", thrustPct = 0\`, and opening \`busTieClosed = false\` ONLY if \`busOvercurrent === true\` as well (otherwise preserving \`state.busTieClosed\`!), returning \`alert = "POD_FLOOD_DISENGAGE"\`. While \`state.clutchDisengaged === true\` at entry (and \`!bilgeFlood\`), \`thrustPct\` stays \`0\` (if \`busOvercurrent\`, \`busTieClosed\` also opens to \`false\`; \`alert = "CLUTCH_LOCKED"\`) until \`bridgeReset === true && !busOvercurrent && !rovInWater && gyroDriftDeg <= cfg.maxDriftDeg\`, which restores \`clutchDisengaged = false, busTieClosed = true, gyroFaults = 0, dpClass = "DP2_AUTO", thrustPct = 0, alert = "POD_REENGAGED"\`.`,
    oracle(state, nav, cfg) {
      const s = { ...state };
      s.seq += 1;
      const {
        reqThrustPct = 40,
        gyroDriftDeg = 1,
        rovInWater = false,
        busOvercurrent = false,
        bilgeFlood = false,
        bridgeReset = false,
      } = nav;

      const drifting = gyroDriftDeg > cfg.maxDriftDeg;
      if (!state.clutchDisengaged) {
        if (drifting) s.gyroFaults += 1;
        else if (state.dpClass !== 'SPLIT_BUS' && !busOvercurrent) s.gyroFaults = 0;
      }

      if (bilgeFlood) {
        s.clutchDisengaged = true;
        s.dpClass = 'CLUTCH_TRIP';
        s.thrustPct = 0;
        if (busOvercurrent) s.busTieClosed = false;
        return { state: s, alert: 'POD_FLOOD_DISENGAGE' };
      }

      if (state.clutchDisengaged) {
        if (busOvercurrent) s.busTieClosed = false;
        if (bridgeReset && !busOvercurrent && !rovInWater && !drifting) {
          s.clutchDisengaged = false;
          s.busTieClosed = true;
          s.gyroFaults = 0;
          s.dpClass = 'DP2_AUTO';
          s.thrustPct = 0;
          return { state: s, alert: 'POD_REENGAGED' };
        }
        s.dpClass = 'CLUTCH_TRIP';
        s.thrustPct = 0;
        return { state: s, alert: 'CLUTCH_LOCKED' };
      }

      if (busOvercurrent || s.dpClass === 'SPLIT_BUS') {
        if (!busOvercurrent && bridgeReset && !drifting) {
          s.busTieClosed = true;
          s.gyroFaults = 0;
          s.dpClass = rovInWater ? 'ROV_HOLD' : 'DP2_AUTO';
          s.thrustPct = Math.min(reqThrustPct, rovInWater ? cfg.rovCapPct : 100);
          return { state: s, alert: 'BUS_RECLOSED' };
        }
        s.busTieClosed = false;
        s.dpClass = 'SPLIT_BUS';
        if (s.gyroFaults >= 3) {
          s.thrustPct = 0;
          return { state: s, alert: 'HEADING_LOST_ZERO' };
        }
        let cap = cfg.splitCapPct;
        if (rovInWater) cap = Math.min(cap, cfg.rovCapPct);
        if (drifting) cap = Math.min(cap, 50);
        s.thrustPct = Math.min(reqThrustPct, cap);
        return { state: s, alert: 'BUS_SPLIT_ACTIVE' };
      }

      if (rovInWater) {
        s.dpClass = 'ROV_HOLD';
        if (s.gyroFaults >= 3) {
          s.thrustPct = 0;
          return { state: s, alert: 'HEADING_LOST_ZERO' };
        }
        let cap = cfg.rovCapPct;
        if (drifting) cap = Math.min(cap, 50);
        s.thrustPct = Math.min(reqThrustPct, cap);
        return { state: s, alert: 'ROV_WASH_CAP' };
      }

      s.dpClass = 'DP2_AUTO';
      if (s.gyroFaults >= 3) {
        s.thrustPct = 0;
        return { state: s, alert: 'HEADING_LOST_ZERO' };
      }
      const raw = Math.min(100, reqThrustPct);
      const capped = drifting ? Math.min(raw, 50) : raw;
      s.thrustPct = capped;
      return { state: s, alert: capped < raw ? 'GYRO_DAMPED' : 'STATION_KEPT' };
    },
    mutant(state, nav, cfg) {
      if (nav.rovInWater && !state.clutchDisengaged && !nav.bilgeFlood) {
        const s = { ...state, seq: state.seq + 1, dpClass: 'ROV_HOLD', thrustPct: Math.min(nav.reqThrustPct, cfg.rovCapPct) };
        return { state: s, alert: 'ROV_WASH_CAP' };
      }
      return cases[8].oracle(state, nav, cfg);
    },
    tests() {
      const oneWay = [
        [{ reqThrustPct: 70, gyroDriftDeg: 1 }],
        [{ reqThrustPct: 70, gyroDriftDeg: 1, rovInWater: true }],
        [{ reqThrustPct: 70, gyroDriftDeg: 1, busOvercurrent: true }, { reqThrustPct: 70, gyroDriftDeg: 1, bridgeReset: true }],
      ];
      const collisions = [];
      const rng = makeRng(4009);
      for (let i = 0; i < 140; i++) {
        const seq = [];
        for (let j = 0; j < 6; j++) {
          seq.push({
            reqThrustPct: pick(rng, [25, 55, 85]),
            gyroDriftDeg: pick(rng, [1, 6]),
            rovInWater: rng() < 0.3,
            busOvercurrent: rng() < 0.22,
            bilgeFlood: rng() < 0.14,
            bridgeReset: rng() < 0.25,
          });
        }
        collisions.push(seq);
      }
      return { oneWay, collisions };
    },
  },

  // ==========================================================================
  // 10. grain-silo-aeration
  // ==========================================================================
  {
    id: 'grain-silo-aeration',
    fnName: 'stepSiloAeration',
    initState: { mode: 'AERATE', fanRpm: 1200, roofVentOpen: true, spoilageAlerts: 0, blastSealed: false, seq: 0 },
    config: { targetRhPct: 65, maxCo2Ppm: 1500, hotspotTempC: 55 },
    spec: `Implement \`stepSiloAeration(state, env, cfg)\` in JavaScript. Do not mutate \`state\`; return \`{ state: nextState, action }\`.

Shapes:
- \`state\`: \`{ mode, fanRpm, roofVentOpen, spoilageAlerts, blastSealed, seq }\` (\`mode\` in \`"AERATE" | "FUMIGATE" | "N2_INERT" | "BLAST_LOCK"\`)
- \`env\`: \`{ ambientRhPct, co2Ppm, grainTempC, fumigateGas, n2SupplyOk, dustSpark, inspectorClear }\` (numbers >= 0; booleans default \`false\`)
- \`cfg\`: \`{ targetRhPct, maxCo2Ppm, hotspotTempC }\`

Specification:

**Equilibrium Moisture Aeration**: In \`"AERATE"\` mode, when \`ambientRhPct <= cfg.targetRhPct\`, blowers run at \`fanRpm = 1200\` with \`roofVentOpen = true\` (\`action = "AERATING"\`); when \`ambientRhPct > cfg.targetRhPct\`, wet outside air would re-wet the grain so blowers idle to \`fanRpm = 0, roofVentOpen = false\` (\`action = "HUMIDITY_PAUSE"\`)—unless Headspace CO2 Spoilage Flush below forces emergency venting!

**Headspace CO2 Spoilage Flush**: Whenever \`co2Ppm > cfg.maxCo2Ppm\` (on any step where \`!state.blastSealed\` at entry), \`spoilageAlerts\` increments by 1; in \`"AERATE"\`, high \`co2Ppm > cfg.maxCo2Ppm\` overrides \`ambientRhPct > cfg.targetRhPct\` by running \`fanRpm = 1500, roofVentOpen = true\` (\`action = "CO2_FLUSH"\`).

**Phosphine Fumigation Recirculation**: \`fumigateGas === true\` places the bin in \`mode = "FUMIGATE"\` (reverting to \`"AERATE"\` when \`fumigateGas === false\`): toxic phosphine must NEVER vent outdoors, so \`roofVentOpen\` seals \`false\` and low-speed internal recirculation runs \`fanRpm = 400\` (\`action = "FUMIGATE_RECIRC"\`, suppressing the CO2 roof-vent flush even if \`co2Ppm > cfg.maxCo2Ppm\`, while still incrementing \`spoilageAlerts\`!).

**Spontaneous-Heating Nitrogen Inerting**: \`grainTempC >= cfg.hotspotTempC\` latches \`mode = "N2_INERT"\`, overriding \`"AERATE"\` and \`"FUMIGATE"\`: oxygen-feeding aeration fans stop (\`fanRpm = 0\`); if \`n2SupplyOk === true\`, nitrogen displaces air out the top relief (\`roofVentOpen = !fumigateGas\`—if \`fumigateGas === true\`, top relief stays closed through a scrubber so \`roofVentOpen = false\`, else \`roofVentOpen = true\`!, returning \`action = "N2_PURGING"\`), whereas if \`!n2SupplyOk\`, the bin seals tight (\`roofVentOpen = false, action = "HOTSPOT_STARVE_SEAL"\`). Latched \`"N2_INERT"\` holds (\`fanRpm = 0\`, updating \`roofVentOpen\` by the same \`n2SupplyOk && !fumigateGas\` rule) until \`inspectorClear === true && grainTempC < cfg.hotspotTempC && !fumigateGas\`, restoring \`mode = "AERATE", fanRpm = 0, roofVentOpen = false, action = "HOTSPOT_CLEARED"\`.

**Dust-Spark Explosion Suppression & Audit Sequence**: Every call increments \`seq\` by 1. \`dustSpark === true\` dominates all modes and \`inspectorClear\`, firing HRD chemical suppressant bottles and latching \`blastSealed = true, mode = "BLAST_LOCK", fanRpm = 0, roofVentOpen = false\` (\`action = "EXPLOSION_SUPPRESSED"\`). While \`state.blastSealed === true\` at entry (and \`!dustSpark\`), fans and vents stay sealed at \`0\` / \`false\` (\`mode = "BLAST_LOCK", action = "SILO_QUARANTINED"\`) until \`inspectorClear === true && grainTempC < cfg.hotspotTempC && !fumigateGas\`, which resets \`blastSealed = false, spoilageAlerts = 0, mode = "AERATE", fanRpm = 0, roofVentOpen = false, action = "SILO_RECOMMISSIONED"\`.`,
    oracle(state, env, cfg) {
      const s = { ...state };
      s.seq += 1;
      const {
        ambientRhPct = 50,
        co2Ppm = 600,
        grainTempC = 30,
        fumigateGas = false,
        n2SupplyOk = true,
        dustSpark = false,
        inspectorClear = false,
      } = env;

      const highCo2 = co2Ppm > cfg.maxCo2Ppm;
      if (!state.blastSealed && highCo2) {
        s.spoilageAlerts += 1;
      }

      if (dustSpark) {
        s.blastSealed = true;
        s.mode = 'BLAST_LOCK';
        s.fanRpm = 0;
        s.roofVentOpen = false;
        return { state: s, action: 'EXPLOSION_SUPPRESSED' };
      }

      if (state.blastSealed) {
        if (inspectorClear && grainTempC < cfg.hotspotTempC && !fumigateGas) {
          s.blastSealed = false;
          s.spoilageAlerts = 0;
          s.mode = 'AERATE';
          s.fanRpm = 0;
          s.roofVentOpen = false;
          return { state: s, action: 'SILO_RECOMMISSIONED' };
        }
        s.mode = 'BLAST_LOCK';
        s.fanRpm = 0;
        s.roofVentOpen = false;
        return { state: s, action: 'SILO_QUARANTINED' };
      }

      if (grainTempC >= cfg.hotspotTempC || s.mode === 'N2_INERT') {
        if (grainTempC < cfg.hotspotTempC && inspectorClear && !fumigateGas) {
          s.mode = 'AERATE';
          s.fanRpm = 0;
          s.roofVentOpen = false;
          return { state: s, action: 'HOTSPOT_CLEARED' };
        }
        s.mode = 'N2_INERT';
        s.fanRpm = 0;
        if (n2SupplyOk) {
          s.roofVentOpen = !fumigateGas;
          return { state: s, action: 'N2_PURGING' };
        }
        s.roofVentOpen = false;
        return { state: s, action: 'HOTSPOT_STARVE_SEAL' };
      }

      if (fumigateGas) {
        s.mode = 'FUMIGATE';
        s.fanRpm = 400;
        s.roofVentOpen = false;
        return { state: s, action: 'FUMIGATE_RECIRC' };
      }

      s.mode = 'AERATE';
      if (highCo2) {
        s.fanRpm = 1500;
        s.roofVentOpen = true;
        return { state: s, action: 'CO2_FLUSH' };
      }
      if (ambientRhPct <= cfg.targetRhPct) {
        s.fanRpm = 1200;
        s.roofVentOpen = true;
        return { state: s, action: 'AERATING' };
      }
      s.fanRpm = 0;
      s.roofVentOpen = false;
      return { state: s, action: 'HUMIDITY_PAUSE' };
    },
    mutant(state, env, cfg) {
      if ((env.grainTempC >= cfg.hotspotTempC || state.mode === 'N2_INERT') && !state.blastSealed && !env.dustSpark && env.n2SupplyOk && env.fumigateGas) {
        const s = { ...state, seq: state.seq + 1, mode: 'N2_INERT', fanRpm: 0, roofVentOpen: true };
        return { state: s, action: 'N2_PURGING' };
      }
      return cases[9].oracle(state, env, cfg);
    },
    tests() {
      const oneWay = [
        [{ ambientRhPct: 50, co2Ppm: 500, grainTempC: 25 }, { ambientRhPct: 80, co2Ppm: 500, grainTempC: 25 }],
        [{ ambientRhPct: 50, co2Ppm: 500, grainTempC: 25, fumigateGas: true }],
        [{ ambientRhPct: 50, co2Ppm: 500, grainTempC: 65, n2SupplyOk: true }, { ambientRhPct: 50, co2Ppm: 500, grainTempC: 25, inspectorClear: true }],
      ];
      const collisions = [];
      const rng = makeRng(4010);
      for (let i = 0; i < 140; i++) {
        const seq = [];
        for (let j = 0; j < 6; j++) {
          seq.push({
            ambientRhPct: pick(rng, [45, 78]),
            co2Ppm: pick(rng, [600, 1800]),
            grainTempC: pick(rng, [28, 60]),
            fumigateGas: rng() < 0.3,
            n2SupplyOk: rng() < 0.65,
            dustSpark: rng() < 0.14,
            inspectorClear: rng() < 0.25,
          });
        }
        collisions.push(seq);
      }
      return { oneWay, collisions };
    },
  },

  // ==========================================================================
  // 11. datacenter-ups-transfer
  // ==========================================================================
  {
    id: 'datacenter-ups-transfer',
    fnName: 'stepStaticSwitch',
    initState: { activeBus: 'BUS_A', mode: 'AUTO', transfers: 0, syncInhibits: 0, scrShorted: false, seq: 0 },
    config: { maxPhaseDeg: 10, overloadPct: 110 },
    spec: `Implement \`stepStaticSwitch(state, bus, cfg)\` in JavaScript. Do not mutate \`state\`; return \`{ state: nextState, status }\`.

Shapes:
- \`state\`: \`{ activeBus, mode, transfers, syncInhibits, scrShorted, seq }\` (\`activeBus\` in \`"BUS_A" | "BUS_B" | "NONE"\`; \`mode\` in \`"AUTO" | "MAINT_BYPASS" | "OVERLOAD_LOCK" | "BACKFEED_TRIP"\`)
- \`bus\`: \`{ busAOk, busBOk, preferB, phaseDeg, loadPct, maintSwitch, scrShortA, scrShortB, engReset }\` (numbers >= 0; booleans default \`false\`)
- \`cfg\`: \`{ maxPhaseDeg, overloadPct }\`

Specification:

**Automatic Preferred-Bus Transfer**: \`transfers\` increments by 1 at the end of a step iff \`nextState.activeBus !== state.activeBus && nextState.activeBus !== "NONE"\`. In \`"AUTO"\` mode, target preferred bus is \`desired = bus.preferB ? "BUS_B" : "BUS_A"\` (if \`desired\` is dead, i.e. \`desired === "BUS_A" ? !busAOk : !busBOk\`, fall back to the other bus if healthy; if both \`!busAOk && !busBOk\`, drop to \`activeBus = "NONE", status = "DUAL_LOSS"\`). When switching from one live bus to the other (\`state.activeBus !== "NONE" && targetBus !== state.activeBus\`), Phase-Sync Inhibit below must permit the break-before-make/make-before-break transfer; otherwise \`activeBus\` updates to \`targetBus\` (\`status = targetBus !== state.activeBus ? "TRANSFERRED" : "HOLD_BUS"\`).

**Phase-Sync Transfer Inhibit**: Whenever a step in \`"AUTO"\` attempts to switch \`activeBus\` from \`"BUS_A"\` to \`"BUS_B"\` or vice versa while \`phaseDeg > cfg.maxPhaseDeg\`: if the currently held \`state.activeBus\` is STILL healthy (\`state.activeBus === "BUS_A" ? busAOk : busBOk\`), out-of-phase voluntary retransfer is inhibited—increment \`syncInhibits += 1\`, stay on \`state.activeBus\`, and return \`status = "PHASE_INHIBITED"\`. If the currently held \`state.activeBus\` just failed (\`!currentOk\`) while \`phaseDeg > cfg.maxPhaseDeg\`, increment \`syncInhibits += 1\` AND perform a delayed open-transition gap: drop \`activeBus = "NONE"\` for one cycle (\`status = "ASYNC_GAP_DROP"\`; on the next cycle from \`"NONE"\`, transferring to a healthy bus does not require phase sync!).

**Maintenance Wrap Bypass**: \`maintSwitch === true\` places the STS in \`mode = "MAINT_BYPASS"\` (reverting to \`"AUTO"\` when \`maintSwitch === false\`): mechanical wrap breaker locks load onto \`state.activeBus\` (if \`state.activeBus === "NONE"\`, \`maintSwitch\` cannot engage so ignore \`maintSwitch\` and stay in \`"AUTO"\`!), refusing any transfer even if \`preferB\` changes or \`state.activeBus\` loses voltage (if the locked bus loses voltage in \`"MAINT_BYPASS"\`, \`activeBus\` stays pinned to that bus identifier with \`status = "BYPASS_DEAD_BUS"\`, else \`status = "BYPASS_LOCKED"\`)!

**Thermal Overload Transfer Lock**: \`loadPct >= cfg.overloadPct\` latches \`mode = "OVERLOAD_LOCK"\`, overriding \`"AUTO"\` (and blocking \`maintSwitch\` engagement if not already in \`"MAINT_BYPASS"\`; if already in \`state.mode === "MAINT_BYPASS"\` at entry, mechanical bypass breaker carries the overload so stay in \`"MAINT_BYPASS"\`!): thyristors cannot commutate under short-circuit/overload current, so \`activeBus\` is frozen on \`state.activeBus\`—EXCEPT if \`state.activeBus\` loses voltage (\`!currentOk\`) during \`"OVERLOAD_LOCK"\`, \`activeBus\` drops to \`"NONE"\` without transferring to the alternate source (protecting the healthy bus from fault propagation! \`status = "OVERLOAD_DROPPED"\`, else \`status = "OVERLOAD_PINNED"\`). Latched \`"OVERLOAD_LOCK"\` clears on \`engReset === true && loadPct < cfg.overloadPct\` (immediately setting \`mode = "AUTO", status = "OVERLOAD_CLEARED"\` and keeping \`state.activeBus\` as-is).

**SCR Backfeed Breaker Trip & Audit Sequence**: Every call increments \`seq\` by 1. \`scrShortA === true || scrShortB === true\` dominates all modes (including \`"MAINT_BYPASS"\` and \`"OVERLOAD_LOCK"\`) and \`engReset\`, latching \`scrShorted = true, mode = "BACKFEED_TRIP"\`: to prevent cross-bus backfeed through a shorted thyristor, if BOTH \`scrShortA && scrShortB\`, \`maintSwitch === true\`, or \`loadPct >= cfg.overloadPct\`, open all breakers to \`activeBus = "NONE"\` (\`status = "BACKFEED_ISOLATED"\`); if exactly ONE side is shorted (\`scrShortA && !scrShortB\`) with \`!maintSwitch && loadPct < cfg.overloadPct\`, the shorted SCR conducts \`BUS_A\`, so backfeed isolation keeps \`activeBus = "BUS_A"\` when \`busAOk\` (\`status = "SCR_FAULT_SINGLE_FEED"\`) or opens upstream to \`activeBus = "NONE"\` when \`!busAOk\` (\`status = "BACKFEED_ISOLATED"\`), and symmetrically for \`scrShortB && !scrShortA\` (\`activeBus = busBOk ? "BUS_B" : "NONE"\`). While \`state.scrShorted === true\` at entry (and \`!scrShortA && !scrShortB\`), \`mode\` stays \`"BACKFEED_TRIP"\` (if current \`activeBus\` loses health, drop to \`"NONE"\`, \`status = "BACKFEED_LOCKED"\`) until \`engReset === true && !maintSwitch && loadPct < cfg.overloadPct\`, resetting \`scrShorted = false, syncInhibits = 0, mode = "AUTO", status = "STS_SERVICED"\`.`,
    oracle(state, bus, cfg) {
      const s = { ...state };
      s.seq += 1;
      const {
        busAOk = true,
        busBOk = true,
        preferB = false,
        phaseDeg = 3,
        loadPct = 70,
        maintSwitch = false,
        scrShortA = false,
        scrShortB = false,
        engReset = false,
      } = bus;

      const isHealthy = b => (b === 'BUS_A' ? busAOk : b === 'BUS_B' ? busBOk : false);
      const finish = status => {
        if (s.activeBus !== state.activeBus && s.activeBus !== 'NONE') {
          s.transfers += 1;
        }
        return { state: s, status };
      };

      if (scrShortA || scrShortB) {
        s.scrShorted = true;
        s.mode = 'BACKFEED_TRIP';
        if ((scrShortA && scrShortB) || maintSwitch || loadPct >= cfg.overloadPct) {
          s.activeBus = 'NONE';
          return finish('BACKFEED_ISOLATED');
        }
        if (scrShortA) {
          s.activeBus = busAOk ? 'BUS_A' : 'NONE';
        } else {
          s.activeBus = busBOk ? 'BUS_B' : 'NONE';
        }
        return finish(s.activeBus === 'NONE' ? 'BACKFEED_ISOLATED' : 'SCR_FAULT_SINGLE_FEED');
      }

      if (state.scrShorted) {
        if (s.activeBus !== 'NONE' && !isHealthy(s.activeBus)) {
          s.activeBus = 'NONE';
        }
        if (engReset && !maintSwitch && loadPct < cfg.overloadPct) {
          s.scrShorted = false;
          s.syncInhibits = 0;
          s.mode = 'AUTO';
          return finish('STS_SERVICED');
        }
        s.mode = 'BACKFEED_TRIP';
        return finish('BACKFEED_LOCKED');
      }

      // If already in MAINT_BYPASS and maintSwitch stays true, mechanical bypass carries even overload
      if (state.mode === 'MAINT_BYPASS' && maintSwitch && state.activeBus !== 'NONE') {
        s.mode = 'MAINT_BYPASS';
        return finish(isHealthy(s.activeBus) ? 'BYPASS_LOCKED' : 'BYPASS_DEAD_BUS');
      }

      if (loadPct >= cfg.overloadPct || s.mode === 'OVERLOAD_LOCK') {
        if (loadPct < cfg.overloadPct && engReset) {
          s.mode = 'AUTO';
          return finish('OVERLOAD_CLEARED');
        }
        s.mode = 'OVERLOAD_LOCK';
        if (s.activeBus !== 'NONE' && !isHealthy(s.activeBus)) {
          s.activeBus = 'NONE';
          return finish('OVERLOAD_DROPPED');
        }
        return finish('OVERLOAD_PINNED');
      }

      if (maintSwitch && s.activeBus !== 'NONE') {
        s.mode = 'MAINT_BYPASS';
        return finish(isHealthy(s.activeBus) ? 'BYPASS_LOCKED' : 'BYPASS_DEAD_BUS');
      }

      s.mode = 'AUTO';
      if (!busAOk && !busBOk) {
        s.activeBus = 'NONE';
        return finish('DUAL_LOSS');
      }

      let target = preferB ? 'BUS_B' : 'BUS_A';
      if (!isHealthy(target)) {
        target = target === 'BUS_A' ? 'BUS_B' : 'BUS_A';
      }

      if (s.activeBus !== 'NONE' && target !== s.activeBus && phaseDeg > cfg.maxPhaseDeg) {
        s.syncInhibits += 1;
        if (isHealthy(s.activeBus)) {
          return finish('PHASE_INHIBITED');
        }
        s.activeBus = 'NONE';
        return finish('ASYNC_GAP_DROP');
      }

      const changed = target !== s.activeBus;
      s.activeBus = target;
      return finish(changed ? 'TRANSFERRED' : 'HOLD_BUS');
    },
    mutant(state, bus, cfg) {
      if (bus.maintSwitch && state.activeBus !== 'NONE' && !state.scrShorted && !bus.scrShortA && !bus.scrShortB) {
        const s = { ...state, seq: state.seq + 1, mode: 'MAINT_BYPASS' };
        const ok = s.activeBus === 'BUS_A' ? bus.busAOk : bus.busBOk;
        return { state: s, status: ok ? 'BYPASS_LOCKED' : 'BYPASS_DEAD_BUS' };
      }
      return cases[10].oracle(state, bus, cfg);
    },
    tests() {
      const oneWay = [
        [{ busAOk: true, busBOk: true, preferB: false }, { busAOk: true, busBOk: true, preferB: true }],
        [{ busAOk: true, busBOk: true, maintSwitch: true }],
        [{ busAOk: true, busBOk: true, scrShortA: true }, { busAOk: true, busBOk: true, engReset: true }],
      ];
      const collisions = [];
      const rng = makeRng(4011);
      for (let i = 0; i < 140; i++) {
        const seq = [];
        for (let j = 0; j < 6; j++) {
          seq.push({
            busAOk: rng() < 0.75,
            busBOk: rng() < 0.75,
            preferB: rng() < 0.45,
            phaseDeg: pick(rng, [4, 15]),
            loadPct: pick(rng, [75, 120]),
            maintSwitch: rng() < 0.25,
            scrShortA: rng() < 0.1,
            scrShortB: rng() < 0.1,
            engReset: rng() < 0.25,
          });
        }
        collisions.push(seq);
      }
      return { oneWay, collisions };
    },
  },

  // ==========================================================================
  // 12. surgical-laser-shutter
  // ==========================================================================
  {
    id: 'surgical-laser-shutter',
    fnName: 'stepLaserInterlock',
    initState: { stateMode: 'TREAT', pulsesFired: 0, fluenceMj: 120, plumeWarns: 0, safetyLatched: false, seq: 0 },
    config: { targetPulses: 50, baseFluenceMj: 120, maxSaccadeUm: 150 },
    spec: `Implement \`stepLaserInterlock(state, io, cfg)\` in JavaScript. Do not mutate \`state\`; return \`{ state: nextState, status }\`.

Shapes:
- \`state\`: \`{ stateMode, pulsesFired, fluenceMj, plumeWarns, safetyLatched, seq }\` (\`stateMode\` in \`"TREAT" | "CAL_TEST" | "TRACK_PAUSE" | "INTERLOCK_LATCH"\`)
- \`io\`: \`{ pedalDown, plumeBlocked, calTargetIn, saccadeUm, doorOpen, pedalFault, keyReset }\` (numbers >= 0; booleans default \`false\`)
- \`cfg\`: \`{ targetPulses, baseFluenceMj, maxSaccadeUm }\`

Specification:

**Excimer Treatment Ablation**: In \`"TREAT"\` mode, when \`!pedalDown\`, no pulse fires (\`fluenceMj = 0, status = "READY_IDLE"\`). When \`pedalDown === true\` in \`"TREAT"\`: if \`state.pulsesFired >= cfg.targetPulses\`, treatment plan is finished (\`fluenceMj = 0, status = "PLAN_COMPLETE"\`); otherwise fire 1 ablation pulse (\`pulsesFired += 1, fluenceMj = cfg.baseFluenceMj\` subject to Plume-Evacuator Derate below, \`status = fluenceMj < cfg.baseFluenceMj ? "PLUME_DERATED_PULSE" : "PULSE_FIRED"\`).

**Plume-Evacuator Clog Derate**: Whenever \`plumeBlocked === true\` while \`pedalDown === true\` (on any step where \`!state.safetyLatched\` at entry and the safety shutter does not trip on that step), \`plumeWarns\` increments by 1; in \`"TREAT"\`, \`plumeBlocked === true\` reduces delivered \`fluenceMj\` to \`Math.floor(cfg.baseFluenceMj * 0.75)\`, and once updated \`plumeWarns >= 3\`, plume saturation suspends firing in \`"TREAT"\` with \`fluenceMj = 0\`, \`pulsesFired\` unchanged, and \`status = "PLUME_CLOG_HOLD"\`.

**PMMA Calibration Test-Fire**: \`calTargetIn === true\` places the console in \`stateMode = "CAL_TEST"\` (reverting to \`"TREAT"\` when \`calTargetIn === false\`): test shots into the calibration block NEVER increment patient \`pulsesFired\` and ignore eye-tracker \`saccadeUm\` AND ignore \`plumeWarns >= 3\` / plume derating (firing \`fluenceMj = pedalDown ? cfg.baseFluenceMj : 0\`, \`status = pedalDown ? "CAL_PULSE" : "CAL_IDLE"\`, though \`plumeBlocked && pedalDown\` still increments \`plumeWarns\`!).

**Eye-Tracker Saccade Pause**: In patient mode (\`!calTargetIn\`), \`saccadeUm > cfg.maxSaccadeUm\` switches \`stateMode = "TRACK_PAUSE"\`: beam steering blanks the pulse (\`fluenceMj = 0\`, \`pulsesFired\` unchanged, \`status = "SACCADE_BLANKED"\`). Unlike safety latches, \`"TRACK_PAUSE"\` automatically clears back to \`"TREAT"\` on the next step where \`saccadeUm <= cfg.maxSaccadeUm\`—EXCEPT if \`pedalDown === true\` was held continuously across a \`saccadeUm > cfg.maxSaccadeUm\` step when \`plumeWarns >= 3\`, \`"PLUME_CLOG_HOLD"\` vs \`"SACCADE_BLANKED"\` gives priority to \`"SACCADE_BLANKED"\` (\`stateMode = "TRACK_PAUSE"\`).

**Door / Stuck-Pedal Safety Shutter & Audit Sequence**: Every call increments \`seq\` by 1. \`doorOpen === true || pedalFault === true\` dominates all modes (including \`"CAL_TEST"\`, except a shielded internal \`calTargetIn === true\` chamber allows \`doorOpen === true\` WITHOUT latching \`safetyLatched\`! Specifically: \`pedalFault === true\` ALWAYS latches \`safetyLatched = true\`; \`doorOpen === true\` latches \`safetyLatched = true\` ONLY when \`!calTargetIn\`; when \`doorOpen && calTargetIn && !pedalFault && !state.safetyLatched\`, calibration operates normally!). When this interlock trips, set \`safetyLatched = true, stateMode = "INTERLOCK_LATCH", fluenceMj = 0\` (\`status = pedalFault ? "PEDAL_FAULT_LATCH" : "DOOR_INTERLOCK_LATCH"\`). While \`state.safetyLatched === true\` at entry (and no new trip condition is active, i.e., \`!pedalFault && (!doorOpen || calTargetIn)\`), shutter stays closed (\`stateMode = "INTERLOCK_LATCH", fluenceMj = 0, status = "SHUTTER_LOCKED"\`) until \`keyReset === true && !pedalDown && !doorOpen && !pedalFault\`, which resets \`safetyLatched = false, plumeWarns = 0, stateMode = (calTargetIn ? "CAL_TEST" : "TREAT"), fluenceMj = 0, status = "INTERLOCK_RESET"\` (if a trip condition fires again while already \`safetyLatched\`, emit \`"SHUTTER_LOCKED"\`).`,
    oracle(state, io, cfg) {
      const s = { ...state };
      s.seq += 1;
      const {
        pedalDown = false,
        plumeBlocked = false,
        calTargetIn = false,
        saccadeUm = 30,
        doorOpen = false,
        pedalFault = false,
        keyReset = false,
      } = io;

      const tripNow = pedalFault || (doorOpen && !calTargetIn);

      if (state.safetyLatched) {
        if (!tripNow && keyReset && !pedalDown && !doorOpen && !pedalFault) {
          s.safetyLatched = false;
          s.plumeWarns = 0;
          s.stateMode = calTargetIn ? 'CAL_TEST' : 'TREAT';
          s.fluenceMj = 0;
          return { state: s, status: 'INTERLOCK_RESET' };
        }
        s.stateMode = 'INTERLOCK_LATCH';
        s.fluenceMj = 0;
        return { state: s, status: 'SHUTTER_LOCKED' };
      }

      if (tripNow) {
        s.safetyLatched = true;
        s.stateMode = 'INTERLOCK_LATCH';
        s.fluenceMj = 0;
        return { state: s, status: pedalFault ? 'PEDAL_FAULT_LATCH' : 'DOOR_INTERLOCK_LATCH' };
      }

      if (plumeBlocked && pedalDown) {
        s.plumeWarns += 1;
      }

      if (calTargetIn) {
        s.stateMode = 'CAL_TEST';
        s.fluenceMj = pedalDown ? cfg.baseFluenceMj : 0;
        return { state: s, status: pedalDown ? 'CAL_PULSE' : 'CAL_IDLE' };
      }

      if (saccadeUm > cfg.maxSaccadeUm) {
        s.stateMode = 'TRACK_PAUSE';
        s.fluenceMj = 0;
        return { state: s, status: 'SACCADE_BLANKED' };
      }

      s.stateMode = 'TREAT';
      if (!pedalDown) {
        s.fluenceMj = 0;
        return { state: s, status: 'READY_IDLE' };
      }
      if (s.pulsesFired >= cfg.targetPulses) {
        s.fluenceMj = 0;
        return { state: s, status: 'PLAN_COMPLETE' };
      }
      if (s.plumeWarns >= 3) {
        s.fluenceMj = 0;
        return { state: s, status: 'PLUME_CLOG_HOLD' };
      }
      const fl = plumeBlocked ? Math.floor(cfg.baseFluenceMj * 0.75) : cfg.baseFluenceMj;
      s.pulsesFired += 1;
      s.fluenceMj = fl;
      return { state: s, status: plumeBlocked ? 'PLUME_DERATED_PULSE' : 'PULSE_FIRED' };
    },
    mutant(state, io, cfg) {
      if (io.doorOpen && io.calTargetIn && !state.safetyLatched && !io.pedalFault) {
        const s = { ...state, seq: state.seq + 1, safetyLatched: true, stateMode: 'INTERLOCK_LATCH', fluenceMj: 0 };
        return { state: s, status: 'DOOR_INTERLOCK_LATCH' };
      }
      return cases[11].oracle(state, io, cfg);
    },
    tests() {
      const oneWay = [
        [{ pedalDown: false }, { pedalDown: true }],
        [{ pedalDown: true, calTargetIn: true }],
        [{ pedalDown: true, doorOpen: true }, { pedalDown: false, doorOpen: false, keyReset: true }],
      ];
      const collisions = [];
      const rng = makeRng(4012);
      for (let i = 0; i < 140; i++) {
        const seq = [];
        for (let j = 0; j < 6; j++) {
          seq.push({
            pedalDown: rng() < 0.55,
            plumeBlocked: rng() < 0.3,
            calTargetIn: rng() < 0.28,
            saccadeUm: pick(rng, [40, 200]),
            doorOpen: rng() < 0.2,
            pedalFault: rng() < 0.12,
            keyReset: rng() < 0.25,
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
