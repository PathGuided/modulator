// Controllers 1-5 for harel-hierarchical-statecharts (205 multi-cycle traces each = 1,025 traces).
// Strictly disjoint from mealy-typestate-automaton (PR #441) and scratch calibration (CryoChamberHw, SubseaBopPod).
import vm from 'node:vm';

export function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export const TIMER_WHEEL = `
  #timers = new Map();
  #nextId = 1;
  arm(fireAtMs, tag) {
    const id = this.#nextId++;
    this.#timers.set(id, { id, fireAtMs, tag });
    return id;
  }
  cancel(id) {
    return this.#timers.delete(id);
  }
  popDue(upToMs) {
    let best = null;
    for (const t of this.#timers.values()) {
      if (t.fireAtMs <= upToMs) {
        if (!best || t.fireAtMs < best.fireAtMs || (t.fireAtMs === best.fireAtMs && t.id < best.id)) best = t;
      }
    }
    if (!best) return null;
    this.#timers.delete(best.id);
    return { ...best };
  }
  activeTimers() {
    return this.#timers.size;
  }
`.trim();

function makeHostCtor(hostCode, className) {
  const ctx = vm.createContext({ Map, Set, Array, Object, Math, Number, String, Boolean, Error, structuredClone });
  new vm.Script(hostCode).runInContext(ctx);
  return ctx[className];
}

// ============================================================================
// 1. autoclave-sterilization-vessel (Mutual-Exclusion Fork under chamberSealed)
// ============================================================================
const HOST_AUTOCLAVE = `
class AutoclaveVesselHw {
  ${TIMER_WHEEL}
  #chamberSealed = false;
  #steamValveOn = false;
  #exhaustVentOn = false;
  #violations = 0;

  setChamberSealed(on) {
    const b = Boolean(on);
    if (b === this.#chamberSealed || (!b && (this.#steamValveOn || this.#exhaustVentOn))) this.#violations += 1;
    this.#chamberSealed = b;
  }
  setSteamValve(on) {
    const b = Boolean(on);
    if (b === this.#steamValveOn || (b && (!this.#chamberSealed || this.#exhaustVentOn))) this.#violations += 1;
    this.#steamValveOn = b;
  }
  setExhaustVent(on) {
    const b = Boolean(on);
    if (b === this.#exhaustVentOn || (b && (!this.#chamberSealed || this.#steamValveOn))) this.#violations += 1;
    this.#exhaustVentOn = b;
  }
  status() {
    return {
      activeTimers: this.activeTimers(),
      chamberSealed: this.#chamberSealed,
      steamValveOn: this.#steamValveOn,
      exhaustVentOn: this.#exhaustVentOn,
      violations: this.#violations,
    };
  }
}
globalThis.AutoclaveVesselHw = AutoclaveVesselHw;
`.trim();

const AutoclaveCtor = makeHostCtor(HOST_AUTOCLAVE, 'AutoclaveVesselHw');

const TASK_AUTOCLAVE = {
  id: 'autoclave-sterilization-vessel',
  hostCode: HOST_AUTOCLAVE,
  spec: `Implement \`function solve(input)\` controlling a pre-loaded \`AutoclaveVesselHw\` steam-sterilization vessel across multi-cycle pre-vacuum, steam ramp, sterilization soak, depressurization exhaust, dry hold, deferred abort, and over-temperature lockout.

Pre-loaded host class (\`AutoclaveVesselHw\` is pre-defined on \`globalThis\`; inside \`solve(input)\` instantiate \`const hw = new AutoclaveVesselHw();\` — \`hw\` is NOT pre-instantiated globally, and do NOT redeclare \`class AutoclaveVesselHw\`):
- \`hw.arm(fireAtMs, tag) -> timerId\`, \`hw.cancel(timerId) -> boolean\`, \`hw.popDue(upToMs) -> { id, fireAtMs, tag } | null\` (lowest \`fireAtMs\`, tie-break lowest \`id\`).
- Moore hardware interlocks (any redundant call setting an actuator to its current boolean value OR any prerequisite/exclusivity breach increments \`violations\`):
  - \`hw.setChamberSealed(on)\`: cannot set \`false\` while \`steamValveOn\` or \`exhaustVentOn\` is \`true\`.
  - \`hw.setSteamValve(on)\`: requires \`chamberSealed === true && exhaustVentOn === false\` to set \`true\`.
  - \`hw.setExhaustVent(on)\`: requires \`chamberSealed === true && steamValveOn === false\` to set \`true\`.
- \`hw.status() -> { activeTimers, chamberSealed, steamValveOn, exhaustVentOn, violations }\`.

Input shape:
\`{ preVacMs, rampMs, soakMs, exhaustMs, dryMs, pressureLogMs, maxTempGlitches, events: Array<{ tsMs, type }> }\`

Lifecycle & Rules:
1. Coarse states:
   - \`IDLE_OPEN\` (initial): \`(chamberSealed=false, steamValveOn=false, exhaustVentOn=false)\`, 0 active timers.
   - \`ENGAGED\` (cycle index \`cycle = 1, 2, ...\` incremented on each entry from \`IDLE_OPEN\`):
     - Runs a continuous periodic pressure-logger timer armed at \`now + pressureLogMs\` on \`ENGAGED\` entry, re-arming at \`due.fireAtMs + pressureLogMs\` and emitting \`"PLOG:<cycle>"\` on every fire **uninterrupted across all \`ENGAGED\` sub-modes**.
     - Session fields: \`tempGlitches = 0\`, \`abortPending = false\`.
     - Sub-modes inside \`ENGAGED\`:
       - \`PRE_VAC\`: \`(chamberSealed=true, steamValveOn=false, exhaustVentOn=true)\`. Armed with \`now + preVacMs\`; on fire -> enter \`STEAM_RAMP\` (arming \`due.fireAtMs + rampMs\`) and emit \`"RAMP_START:<cycle>"\`.
       - \`STEAM_RAMP\` (pressurized; cannot unseal directly): \`(chamberSealed=true, steamValveOn=true, exhaustVentOn=false)\`. Armed with \`now + rampMs\`; on fire:
         - If \`abortPending\`: enter \`FAST_EXHAUST\` (arming \`due.fireAtMs + exhaustMs\`) and emit \`"ABORT_EXHAUST:<cycle>"\`.
         - Else: enter \`STERILIZE_SOAK\` (arming \`due.fireAtMs + soakMs\`) and emit \`"SOAK_START:<cycle>"\`.
       - \`STERILIZE_SOAK\` (pressurized; cannot unseal directly): \`(chamberSealed=true, steamValveOn=true, exhaustVentOn=false)\`. Armed with \`now + soakMs\`; on fire -> enter \`FAST_EXHAUST\` (arming \`due.fireAtMs + exhaustMs\`) and emit \`abortPending ? "ABORT_EXHAUST:<cycle>" : "EXHAUST_START:<cycle>"\`.
       - \`FAST_EXHAUST\` (non-interruptible depressurization): \`(chamberSealed=true, steamValveOn=false, exhaustVentOn=true)\`. Armed with \`now + exhaustMs\`; on fire:
         - If \`abortPending\`: exit \`ENGAGED\` to \`IDLE_OPEN\` (cancelling all timers including pressure logger, actuators all \`false\`) and emit \`"UNSEALED_ABORT:<cycle>"\`.
         - Else: enter \`DRY_HOLD\` (arming \`due.fireAtMs + dryMs\`) and emit \`"DRY_START:<cycle>"\`.
       - \`DRY_HOLD\`: \`(chamberSealed=true, steamValveOn=false, exhaustVentOn=false)\`. Armed with \`now + dryMs\`; on fire -> exit \`ENGAGED\` to \`IDLE_OPEN\` (cancelling all timers, actuators all \`false\`) and emit \`"CYCLE_COMPLETE:<cycle>"\`.
   - \`INTERLOCK_TRIPPED\`: \`(chamberSealed=false, steamValveOn=false, exhaustVentOn=false)\`, 0 active timers.

2. For each \`ev\` in \`input.events\`, first drain \`while ((due = hw.popDue(ev.tsMs)) !== null)\` chronologically, then handle \`ev\` at \`now = ev.tsMs\`:
   - \`"BEGIN_CYCLE"\`: only in \`IDLE_OPEN\`. Increment \`cycle\`, set \`tempGlitches = 0, abortPending = false\`, arm periodic pressure logger at \`now + pressureLogMs\`, enter \`ENGAGED / PRE_VAC\` (arming \`now + preVacMs\`), emit \`"SEALED:<cycle>"\`.
   - \`"EXTEND_SOAK"\`: only in \`ENGAGED / STERILIZE_SOAK\` when \`!abortPending\`. Re-arm soak timer to \`now + soakMs\` (cancelling old soak timer; pressure logger continues uninterrupted!) and emit \`"SOAK_EXTENDED:<cycle>"\`.
   - \`"TEMP_GLITCH"\`: only in \`ENGAGED\` when sub-mode is \`STEAM_RAMP\` or \`STERILIZE_SOAK\`. Increment \`tempGlitches\`:
     - If \`tempGlitches > maxTempGlitches\`: immediately exit \`ENGAGED\` to \`INTERLOCK_TRIPPED\` (cancelling all timers, stepping actuators safely to \`false\`) and emit \`"OVER_TEMP_LOCKOUT:<cycle>"\`.
     - Else if sub-mode is \`STERILIZE_SOAK\`: drop back to \`STEAM_RAMP\` (arming \`now + rampMs\`, pressure logger uninterrupted) and emit \`"RE_RAMP:<tempGlitches>"\`.
     - Else (\`STEAM_RAMP\`): re-arm \`STEAM_RAMP\` timer to \`now + rampMs\` and emit \`"RE_RAMP:<tempGlitches>"\`.
   - \`"ABORT_CYCLE"\`:
     - In \`ENGAGED / PRE_VAC\` or \`ENGAGED / DRY_HOLD\`: immediately exit \`ENGAGED\` to \`IDLE_OPEN\` (cancelling all timers, actuators all \`false\`) and emit \`"UNSEALED_ABORT:<cycle>"\`.
     - In \`ENGAGED / STEAM_RAMP\`, \`STERILIZE_SOAK\`, or \`FAST_EXHAUST\`: if \`!abortPending\`, set \`abortPending = true\` and emit \`"ABORT_QUEUED:<cycle>"\` (remains in current sub-mode until its timer transitions to/finishes \`FAST_EXHAUST\`).
   - \`"DOOR_FAULT"\`: in any \`ENGAGED\` sub-mode, immediately exit \`ENGAGED\` to \`INTERLOCK_TRIPPED\` (cancelling all timers, actuators all \`false\`) and emit \`"FAULT_TRIP:<cycle>"\`.
   - \`"TECH_RESET"\`: only in \`INTERLOCK_TRIPPED\`, transition to \`IDLE_OPEN\` and emit \`"RESET_OK"\`.
   - \`"TICK"\`: no-op after draining due timers.

   Push \`hw.status()\` onto \`snapshots\` after each event.

Return \`{ emitted, cycles: cycle, final: snapshots.at(-1), snapshots }\`.`,
  oracle(input) {
    const hw = new AutoclaveCtor();
    const { preVacMs, rampMs, soakMs, exhaustMs, dryMs, pressureLogMs, maxTempGlitches, events } = input;
    let outer = 'IDLE_OPEN';
    let cycle = 0;
    let plogTid = null;
    let tempGlitches = 0;
    let abortPending = false;
    let subMode = null;
    let subTid = null;
    let cs = false, sv = false, evOn = false;
    const emitted = [];

    const project = () => {
      if (outer !== 'ENGAGED') return [false, false, false];
      if (subMode === 'PRE_VAC' || subMode === 'FAST_EXHAUST') return [true, false, true];
      if (subMode === 'STEAM_RAMP' || subMode === 'STERILIZE_SOAK') return [true, true, false];
      if (subMode === 'DRY_HOLD') return [true, false, false];
      return [false, false, false];
    };
    const sync = () => {
      const [wcs, wsv, wev] = project();
      if (!wsv && sv) { hw.setSteamValve(false); sv = false; }
      if (!wev && evOn) { hw.setExhaustVent(false); evOn = false; }
      if (!wcs && cs) { hw.setChamberSealed(false); cs = false; }
      if (wcs && !cs) { hw.setChamberSealed(true); cs = true; }
      if (wsv && !sv) { hw.setSteamValve(true); sv = true; }
      if (wev && !evOn) { hw.setExhaustVent(true); evOn = true; }
    };
    const clearSub = () => { if (subTid !== null) { hw.cancel(subTid); subTid = null; } };
    const exitEngaged = (nextOuter) => {
      clearSub();
      if (plogTid !== null) { hw.cancel(plogTid); plogTid = null; }
      subMode = null;
      abortPending = false;
      tempGlitches = 0;
      outer = nextOuter;
      sync();
    };
    const setSub = (m, tid = null) => { clearSub(); subMode = m; subTid = tid; sync(); };

    const onDue = (due) => {
      const t = due.fireAtMs;
      if (outer !== 'ENGAGED') return;
      if (due.id === plogTid) {
        emitted.push(`PLOG:${cycle}`);
        plogTid = hw.arm(t + pressureLogMs, 'PLOG');
        return;
      }
      if (due.id === subTid) {
        subTid = null;
        if (subMode === 'PRE_VAC') {
          emitted.push(`RAMP_START:${cycle}`);
          setSub('STEAM_RAMP', hw.arm(t + rampMs, 'RAMP'));
        } else if (subMode === 'STEAM_RAMP') {
          if (abortPending) {
            emitted.push(`ABORT_EXHAUST:${cycle}`);
            setSub('FAST_EXHAUST', hw.arm(t + exhaustMs, 'EXH'));
          } else {
            emitted.push(`SOAK_START:${cycle}`);
            setSub('STERILIZE_SOAK', hw.arm(t + soakMs, 'SOAK'));
          }
        } else if (subMode === 'STERILIZE_SOAK') {
          emitted.push(abortPending ? `ABORT_EXHAUST:${cycle}` : `EXHAUST_START:${cycle}`);
          setSub('FAST_EXHAUST', hw.arm(t + exhaustMs, 'EXH'));
        } else if (subMode === 'FAST_EXHAUST') {
          if (abortPending) {
            const c = cycle;
            exitEngaged('IDLE_OPEN');
            emitted.push(`UNSEALED_ABORT:${c}`);
          } else {
            emitted.push(`DRY_START:${cycle}`);
            setSub('DRY_HOLD', hw.arm(t + dryMs, 'DRY'));
          }
        } else if (subMode === 'DRY_HOLD') {
          const c = cycle;
          exitEngaged('IDLE_OPEN');
          emitted.push(`CYCLE_COMPLETE:${c}`);
        }
      }
    };

    const snapshots = [];
    for (const ev of events) {
      let d;
      while ((d = hw.popDue(ev.tsMs)) !== null) onDue(d);
      const now = ev.tsMs;
      if (ev.type === 'BEGIN_CYCLE') {
        if (outer === 'IDLE_OPEN') {
          cycle += 1;
          outer = 'ENGAGED';
          tempGlitches = 0;
          abortPending = false;
          plogTid = hw.arm(now + pressureLogMs, 'PLOG');
          setSub('PRE_VAC', hw.arm(now + preVacMs, 'PV'));
          emitted.push(`SEALED:${cycle}`);
        }
      } else if (ev.type === 'EXTEND_SOAK') {
        if (outer === 'ENGAGED' && subMode === 'STERILIZE_SOAK' && !abortPending) {
          setSub('STERILIZE_SOAK', hw.arm(now + soakMs, 'SOAK'));
          emitted.push(`SOAK_EXTENDED:${cycle}`);
        }
      } else if (ev.type === 'TEMP_GLITCH') {
        if (outer === 'ENGAGED' && (subMode === 'STEAM_RAMP' || subMode === 'STERILIZE_SOAK')) {
          tempGlitches += 1;
          if (tempGlitches > maxTempGlitches) {
            const c = cycle;
            exitEngaged('INTERLOCK_TRIPPED');
            emitted.push(`OVER_TEMP_LOCKOUT:${c}`);
          } else {
            setSub('STEAM_RAMP', hw.arm(now + rampMs, 'RAMP'));
            emitted.push(`RE_RAMP:${tempGlitches}`);
          }
        }
      } else if (ev.type === 'ABORT_CYCLE') {
        if (outer === 'ENGAGED') {
          if (subMode === 'PRE_VAC' || subMode === 'DRY_HOLD') {
            const c = cycle;
            exitEngaged('IDLE_OPEN');
            emitted.push(`UNSEALED_ABORT:${c}`);
          } else if (!abortPending) {
            abortPending = true;
            emitted.push(`ABORT_QUEUED:${cycle}`);
          }
        }
      } else if (ev.type === 'DOOR_FAULT') {
        if (outer === 'ENGAGED') {
          const c = cycle;
          exitEngaged('INTERLOCK_TRIPPED');
          emitted.push(`FAULT_TRIP:${c}`);
        }
      } else if (ev.type === 'TECH_RESET') {
        if (outer === 'INTERLOCK_TRIPPED') {
          outer = 'IDLE_OPEN';
          sync();
          emitted.push('RESET_OK');
        }
      }
      snapshots.push(hw.status());
    }
    return { emitted, cycles: cycle, final: snapshots.at(-1), snapshots };
  },
  buildTests() {
    const rng = mulberry32(310001);
    const types = ['BEGIN_CYCLE', 'EXTEND_SOAK', 'TEMP_GLITCH', 'ABORT_CYCLE', 'DOOR_FAULT', 'TECH_RESET', 'TICK'];
    const tests = [];
    for (let t = 0; t < 205; t++) {
      let tsMs = 0;
      const events = [];
      for (let s = 0; s < 44; s++) {
        tsMs += rng() < 0.22 ? 80 + Math.floor(rng() * 230) : Math.floor(rng() * 45);
        events.push({ tsMs, type: types[Math.floor(rng() * types.length)] });
      }
      tests.push({ preVacMs: 50, rampMs: 65, soakMs: 85, exhaustMs: 60, dryMs: 55, pressureLogMs: 75, maxTempGlitches: 2, events });
    }
    return tests;
  },
};

// ============================================================================
// 2. raft-lease-quorum-node (3-Tier Cascaded Chain: socketBound -> leaseGranted -> acceptingWrites)
// ============================================================================
const HOST_RAFT = `
class QuorumChannelHw {
  ${TIMER_WHEEL}
  #socketBound = false;
  #leaseGranted = false;
  #acceptingWrites = false;
  #violations = 0;

  setSocketBound(on) {
    const b = Boolean(on);
    if (b === this.#socketBound || (!b && (this.#leaseGranted || this.#acceptingWrites))) this.#violations += 1;
    this.#socketBound = b;
  }
  setLeaseGranted(on) {
    const b = Boolean(on);
    if (b === this.#leaseGranted || (b && !this.#socketBound) || (!b && this.#acceptingWrites)) this.#violations += 1;
    this.#leaseGranted = b;
  }
  setAcceptingWrites(on) {
    const b = Boolean(on);
    if (b === this.#acceptingWrites || (b && (!this.#socketBound || !this.#leaseGranted))) this.#violations += 1;
    this.#acceptingWrites = b;
  }
  status() {
    return {
      activeTimers: this.activeTimers(),
      socketBound: this.#socketBound,
      leaseGranted: this.#leaseGranted,
      acceptingWrites: this.#acceptingWrites,
      violations: this.#violations,
    };
  }
}
globalThis.QuorumChannelHw = QuorumChannelHw;
`.trim();

const RaftCtor = makeHostCtor(HOST_RAFT, 'QuorumChannelHw');

const TASK_RAFT = {
  id: 'raft-lease-quorum-node',
  hostCode: HOST_RAFT,
  spec: `Implement \`function solve(input)\` controlling a pre-loaded \`QuorumChannelHw\` Raft read/write lease node across multi-cycle follower sync, election voting, leader lease warmup, writable leadership, non-interruptible snapshot install / flush drain, and split-brain fencing lockout.

Pre-loaded host class (\`QuorumChannelHw\` is pre-defined on \`globalThis\`; inside \`solve(input)\` instantiate \`const ch = new QuorumChannelHw();\` — \`ch\` is NOT pre-instantiated globally, and do NOT redeclare \`class QuorumChannelHw\`):
- \`ch.arm(fireAtMs, tag) -> timerId\`, \`ch.cancel(timerId) -> boolean\`, \`ch.popDue(upToMs) -> { id, fireAtMs, tag } | null\`.
- 3-tier strict hardware/kernel interlock chain (redundant calls OR ordering violations increment \`violations\`):
  1. \`ch.setSocketBound(on)\`: cannot set \`false\` while \`leaseGranted\` or \`acceptingWrites\` is \`true\`.
  2. \`ch.setLeaseGranted(on)\`: requires \`socketBound === true\` to set \`true\`; cannot set \`false\` while \`acceptingWrites === true\`.
  3. \`ch.setAcceptingWrites(on)\`: requires \`socketBound === true && leaseGranted === true\` to set \`true\`.
- \`ch.status() -> { activeTimers, socketBound, leaseGranted, acceptingWrites, violations }\`.

Input shape:
\`{ electionMs, warmupMs, flushMs, snapshotMs, gossipPingMs, maxElectionTimeouts, events: Array<{ tsMs, type }> }\`

Lifecycle & Rules:
1. Coarse states:
   - \`OFFLINE\` (initial): \`(socketBound=false, leaseGranted=false, acceptingWrites=false)\`, 0 active timers.
   - \`MEMBER_ONLINE\` (incarnation \`termEpoch = 1, 2, ...\` incremented on each entry from \`OFFLINE\`):
     - Runs a continuous periodic gossip heartbeat armed at \`now + gossipPingMs\` on \`MEMBER_ONLINE\` entry, re-arming at \`due.fireAtMs + gossipPingMs\` and emitting \`"GOSSIP:<termEpoch>"\` on every fire **uninterrupted across all \`MEMBER_ONLINE\` sub-modes**.
     - Session fields: \`missedElections = 0\`, \`leavePending = false\`.
     - Sub-modes inside \`MEMBER_ONLINE\`:
       - \`FOLLOWER_SYNC\`: \`(socketBound=true, leaseGranted=false, acceptingWrites=false)\`. Armed with election timer \`now + electionMs\`; on fire:
         - Increment \`missedElections\`. If \`missedElections > maxElectionTimeouts\`, exit \`MEMBER_ONLINE\` to \`FENCED_OUT\` (cancelling all timers, actuators safely \`false\`) and emit \`"QUORUM_LOST:<termEpoch>"\`.
         - Else enter \`CANDIDATE_VOTE\` (arming \`due.fireAtMs + electionMs\`) and emit \`"START_ELECTION:<missedElections>"\`.
       - \`CANDIDATE_VOTE\`: \`(socketBound=true, leaseGranted=false, acceptingWrites=false)\`. Armed with \`now + electionMs\`; on fire:
         - Increment \`missedElections\`. If \`missedElections > maxElectionTimeouts\`, exit \`MEMBER_ONLINE\` to \`FENCED_OUT\` and emit \`"QUORUM_LOST:<termEpoch>"\`.
         - Else re-arm \`CANDIDATE_VOTE\` at \`due.fireAtMs + electionMs\` and emit \`"RETRY_ELECTION:<missedElections>"\`.
       - \`LEASE_WARMUP\`: \`(socketBound=true, leaseGranted=true, acceptingWrites=false)\`. Armed with \`now + warmupMs\`; on fire:
         - If \`leavePending\`: enter \`LEASE_FLUSH\` (arming \`due.fireAtMs + flushMs\`) and emit \`"FLUSHING:<termEpoch>"\`.
         - Else: enter \`LEADER_WRITABLE\` (no sub-mode timer) and emit \`"WRITES_OPEN:<termEpoch>"\`.
       - \`LEADER_WRITABLE\`: \`(socketBound=true, leaseGranted=true, acceptingWrites=true)\`. No sub-mode timer.
       - \`SNAPSHOT_STREAM\` (non-interruptible by \`LEAVE_CLUSTER\`): \`(socketBound=true, leaseGranted=true, acceptingWrites=false)\`. Armed with \`now + snapshotMs\`; on fire:
         - If \`leavePending\`: enter \`LEASE_FLUSH\` (arming \`due.fireAtMs + flushMs\`) and emit \`"FLUSHING:<termEpoch>"\`.
         - Else: enter \`LEADER_WRITABLE\` and emit \`"SNAPSHOT_DONE:<termEpoch>"\`.
       - \`LEASE_FLUSH\` (non-interruptible lease release barrier): \`(socketBound=true, leaseGranted=true, acceptingWrites=false)\`. Armed with \`now + flushMs\`; on fire:
         - If \`leavePending\`: exit \`MEMBER_ONLINE\` to \`OFFLINE\` (cancelling all timers including gossip, actuators safely \`false\`) and emit \`"LEFT_CLEAN:<termEpoch>"\`.
         - Else: reset \`missedElections = 0\`, enter \`FOLLOWER_SYNC\` (arming \`due.fireAtMs + electionMs\`), and emit \`"STEPPED_DOWN:<termEpoch>"\`.
   - \`FENCED_OUT\`: \`(socketBound=false, leaseGranted=false, acceptingWrites=false)\`, 0 active timers.

2. For each \`ev\` in \`input.events\`, first drain \`while ((due = ch.popDue(ev.tsMs)) !== null)\` chronologically, then handle \`ev\` at \`now = ev.tsMs\`:
   - \`"JOIN"\`: only in \`OFFLINE\`. Increment \`termEpoch\`, reset \`missedElections = 0, leavePending = false\`, arm gossip at \`now + gossipPingMs\`, enter \`MEMBER_ONLINE / FOLLOWER_SYNC\` (arming \`now + electionMs\`), emit \`"JOINED:<termEpoch>"\`.
   - \`"LEADER_HEARTBEAT"\`:
     - In \`MEMBER_ONLINE / FOLLOWER_SYNC\` or \`CANDIDATE_VOTE\`: reset \`missedElections = 0\`, enter \`FOLLOWER_SYNC\` (re-arming election timer \`now + electionMs\`, gossip uninterrupted), emit \`"HB_ACK:<termEpoch>"\`.
   - \`"QUORUM_GRANTED"\`:
     - Only in \`MEMBER_ONLINE / CANDIDATE_VOTE\` when \`!leavePending\`: reset \`missedElections = 0\`, enter \`LEASE_WARMUP\` (arming \`now + warmupMs\`), emit \`"WARMING:<termEpoch>"\`.
   - \`"BEGIN_SNAPSHOT"\`:
     - Only in \`MEMBER_ONLINE / LEADER_WRITABLE\` when \`!leavePending\`: enter \`SNAPSHOT_STREAM\` (arming \`now + snapshotMs\`), emit \`"SNAPSHOT_START:<termEpoch>"\`.
   - \`"HIGHER_TERM_SEEN"\`:
     - In \`MEMBER_ONLINE / LEASE_WARMUP\`, \`LEADER_WRITABLE\`, or \`SNAPSHOT_STREAM\`: reset \`missedElections = 0\`, enter \`LEASE_FLUSH\` (arming \`now + flushMs\`), emit \`"FLUSHING:<termEpoch>"\`.
   - \`"LEAVE_CLUSTER"\`:
     - In \`MEMBER_ONLINE / FOLLOWER_SYNC\` or \`CANDIDATE_VOTE\`: immediately exit \`MEMBER_ONLINE\` to \`OFFLINE\` (cancelling all timers, actuators \`false\`) and emit \`"LEFT_CLEAN:<termEpoch>"\`.
     - In \`MEMBER_ONLINE / LEADER_WRITABLE\`: set \`leavePending = true\`, enter \`LEASE_FLUSH\` (arming \`now + flushMs\`), and emit \`"FLUSHING:<termEpoch>"\`.
     - In \`MEMBER_ONLINE / LEASE_WARMUP\`, \`SNAPSHOT_STREAM\`, or \`LEASE_FLUSH\`: if \`!leavePending\`, set \`leavePending = true\` and emit \`"LEAVE_QUEUED:<termEpoch>"\`.
   - \`"FENCE_CONFLICT"\`: in any \`MEMBER_ONLINE\` sub-mode, immediately exit \`MEMBER_ONLINE\` to \`FENCED_OUT\` (cancelling all timers, stepping actuators down in reverse dependency order) and emit \`"FENCED:<termEpoch>"\`.
   - \`"ADMIN_UNFENCE"\`: only in \`FENCED_OUT\`, transition to \`OFFLINE\` and emit \`"UNFENCED"\`.
   - \`"TICK"\`: no-op after draining due timers.

   Push \`ch.status()\` onto \`snapshots\` after each event.

Return \`{ emitted, epochs: termEpoch, final: snapshots.at(-1), snapshots }\`.`,
  oracle(input) {
    const ch = new RaftCtor();
    const { electionMs, warmupMs, flushMs, snapshotMs, gossipPingMs, maxElectionTimeouts, events } = input;
    let outer = 'OFFLINE';
    let termEpoch = 0;
    let gossipTid = null;
    let missedElections = 0;
    let leavePending = false;
    let subMode = null;
    let subTid = null;
    let sb = false, lg = false, aw = false;
    const emitted = [];

    const project = () => {
      if (outer !== 'MEMBER_ONLINE') return [false, false, false];
      if (subMode === 'FOLLOWER_SYNC' || subMode === 'CANDIDATE_VOTE') return [true, false, false];
      if (subMode === 'LEASE_WARMUP' || subMode === 'SNAPSHOT_STREAM' || subMode === 'LEASE_FLUSH') return [true, true, false];
      if (subMode === 'LEADER_WRITABLE') return [true, true, true];
      return [false, false, false];
    };
    const sync = () => {
      const [wsb, wlg, waw] = project();
      if (!waw && aw) { ch.setAcceptingWrites(false); aw = false; }
      if (!wlg && lg) { ch.setLeaseGranted(false); lg = false; }
      if (!wsb && sb) { ch.setSocketBound(false); sb = false; }
      if (wsb && !sb) { ch.setSocketBound(true); sb = true; }
      if (wlg && !lg) { ch.setLeaseGranted(true); lg = true; }
      if (waw && !aw) { ch.setAcceptingWrites(true); aw = true; }
    };
    const clearSub = () => { if (subTid !== null) { ch.cancel(subTid); subTid = null; } };
    const exitOnline = (nextOuter) => {
      clearSub();
      if (gossipTid !== null) { ch.cancel(gossipTid); gossipTid = null; }
      subMode = null;
      leavePending = false;
      missedElections = 0;
      outer = nextOuter;
      sync();
    };
    const setSub = (m, tid = null) => { clearSub(); subMode = m; subTid = tid; sync(); };

    const onDue = (due) => {
      const t = due.fireAtMs;
      if (outer !== 'MEMBER_ONLINE') return;
      if (due.id === gossipTid) {
        emitted.push(`GOSSIP:${termEpoch}`);
        gossipTid = ch.arm(t + gossipPingMs, 'GOSSIP');
        return;
      }
      if (due.id === subTid) {
        subTid = null;
        if (subMode === 'FOLLOWER_SYNC') {
          missedElections += 1;
          if (missedElections > maxElectionTimeouts) {
            const e = termEpoch;
            exitOnline('FENCED_OUT');
            emitted.push(`QUORUM_LOST:${e}`);
          } else {
            emitted.push(`START_ELECTION:${missedElections}`);
            setSub('CANDIDATE_VOTE', ch.arm(t + electionMs, 'ELEC'));
          }
        } else if (subMode === 'CANDIDATE_VOTE') {
          missedElections += 1;
          if (missedElections > maxElectionTimeouts) {
            const e = termEpoch;
            exitOnline('FENCED_OUT');
            emitted.push(`QUORUM_LOST:${e}`);
          } else {
            emitted.push(`RETRY_ELECTION:${missedElections}`);
            setSub('CANDIDATE_VOTE', ch.arm(t + electionMs, 'ELEC'));
          }
        } else if (subMode === 'LEASE_WARMUP') {
          if (leavePending) {
            emitted.push(`FLUSHING:${termEpoch}`);
            setSub('LEASE_FLUSH', ch.arm(t + flushMs, 'FLUSH'));
          } else {
            emitted.push(`WRITES_OPEN:${termEpoch}`);
            setSub('LEADER_WRITABLE', null);
          }
        } else if (subMode === 'SNAPSHOT_STREAM') {
          if (leavePending) {
            emitted.push(`FLUSHING:${termEpoch}`);
            setSub('LEASE_FLUSH', ch.arm(t + flushMs, 'FLUSH'));
          } else {
            emitted.push(`SNAPSHOT_DONE:${termEpoch}`);
            setSub('LEADER_WRITABLE', null);
          }
        } else if (subMode === 'LEASE_FLUSH') {
          if (leavePending) {
            const e = termEpoch;
            exitOnline('OFFLINE');
            emitted.push(`LEFT_CLEAN:${e}`);
          } else {
            missedElections = 0;
            emitted.push(`STEPPED_DOWN:${termEpoch}`);
            setSub('FOLLOWER_SYNC', ch.arm(t + electionMs, 'ELEC'));
          }
        }
      }
    };

    const snapshots = [];
    for (const ev of events) {
      let d;
      while ((d = ch.popDue(ev.tsMs)) !== null) onDue(d);
      const now = ev.tsMs;
      if (ev.type === 'JOIN') {
        if (outer === 'OFFLINE') {
          termEpoch += 1;
          outer = 'MEMBER_ONLINE';
          missedElections = 0;
          leavePending = false;
          gossipTid = ch.arm(now + gossipPingMs, 'GOSSIP');
          setSub('FOLLOWER_SYNC', ch.arm(now + electionMs, 'ELEC'));
          emitted.push(`JOINED:${termEpoch}`);
        }
      } else if (ev.type === 'LEADER_HEARTBEAT') {
        if (outer === 'MEMBER_ONLINE' && (subMode === 'FOLLOWER_SYNC' || subMode === 'CANDIDATE_VOTE')) {
          missedElections = 0;
          setSub('FOLLOWER_SYNC', ch.arm(now + electionMs, 'ELEC'));
          emitted.push(`HB_ACK:${termEpoch}`);
        }
      } else if (ev.type === 'QUORUM_GRANTED') {
        if (outer === 'MEMBER_ONLINE' && subMode === 'CANDIDATE_VOTE' && !leavePending) {
          missedElections = 0;
          setSub('LEASE_WARMUP', ch.arm(now + warmupMs, 'WARM'));
          emitted.push(`WARMING:${termEpoch}`);
        }
      } else if (ev.type === 'BEGIN_SNAPSHOT') {
        if (outer === 'MEMBER_ONLINE' && subMode === 'LEADER_WRITABLE' && !leavePending) {
          setSub('SNAPSHOT_STREAM', hwArm(ch, now + snapshotMs, 'SNAP'));
          emitted.push(`SNAPSHOT_START:${termEpoch}`);
        }
      } else if (ev.type === 'HIGHER_TERM_SEEN') {
        if (outer === 'MEMBER_ONLINE' && ['LEASE_WARMUP', 'LEADER_WRITABLE', 'SNAPSHOT_STREAM'].includes(subMode)) {
          missedElections = 0;
          setSub('LEASE_FLUSH', ch.arm(now + flushMs, 'FLUSH'));
          emitted.push(`FLUSHING:${termEpoch}`);
        }
      } else if (ev.type === 'LEAVE_CLUSTER') {
        if (outer === 'MEMBER_ONLINE') {
          if (subMode === 'FOLLOWER_SYNC' || subMode === 'CANDIDATE_VOTE') {
            const e = termEpoch;
            exitOnline('OFFLINE');
            emitted.push(`LEFT_CLEAN:${e}`);
          } else if (subMode === 'LEADER_WRITABLE') {
            leavePending = true;
            setSub('LEASE_FLUSH', ch.arm(now + flushMs, 'FLUSH'));
            emitted.push(`FLUSHING:${termEpoch}`);
          } else if (!leavePending) {
            leavePending = true;
            emitted.push(`LEAVE_QUEUED:${termEpoch}`);
          }
        }
      } else if (ev.type === 'FENCE_CONFLICT') {
        if (outer === 'MEMBER_ONLINE') {
          const e = termEpoch;
          exitOnline('FENCED_OUT');
          emitted.push(`FENCED:${e}`);
        }
      } else if (ev.type === 'ADMIN_UNFENCE') {
        if (outer === 'FENCED_OUT') {
          outer = 'OFFLINE';
          sync();
          emitted.push('UNFENCED');
        }
      }
      snapshots.push(ch.status());
    }
    return { emitted, epochs: termEpoch, final: snapshots.at(-1), snapshots };
  },
  buildTests() {
    const rng = mulberry32(310002);
    const types = [
      'JOIN', 'LEADER_HEARTBEAT', 'QUORUM_GRANTED', 'BEGIN_SNAPSHOT',
      'HIGHER_TERM_SEEN', 'LEAVE_CLUSTER', 'FENCE_CONFLICT', 'ADMIN_UNFENCE', 'TICK',
    ];
    const tests = [];
    for (let t = 0; t < 205; t++) {
      let tsMs = 0;
      const events = [];
      for (let s = 0; s < 44; s++) {
        tsMs += rng() < 0.22 ? 75 + Math.floor(rng() * 210) : Math.floor(rng() * 45);
        events.push({ tsMs, type: types[Math.floor(rng() * types.length)] });
      }
      tests.push({ electionMs: 70, warmupMs: 55, flushMs: 50, snapshotMs: 80, gossipPingMs: 85, maxElectionTimeouts: 2, events });
    }
    return tests;
  },
};
function hwArm(h, t, tag) { return h.arm(t, tag); }

// ============================================================================
// 3. tokamak-magnet-quench-bus (Mutual-Exclusion Fork: cryoLoopOn -> dcBusCharged XOR dumpResistorClosed)
// ============================================================================
const HOST_TOKAMAK = `
class MagnetCoilBus {
  ${TIMER_WHEEL}
  #cryoLoopOn = false;
  #dcBusCharged = false;
  #dumpResistorClosed = false;
  #violations = 0;

  setCryoLoop(on) {
    const b = Boolean(on);
    if (b === this.#cryoLoopOn || (!b && (this.#dcBusCharged || this.#dumpResistorClosed))) this.#violations += 1;
    this.#cryoLoopOn = b;
  }
  setDcBusCharged(on) {
    const b = Boolean(on);
    if (b === this.#dcBusCharged || (b && (!this.#cryoLoopOn || this.#dumpResistorClosed))) this.#violations += 1;
    this.#dcBusCharged = b;
  }
  setDumpResistor(on) {
    const b = Boolean(on);
    if (b === this.#dumpResistorClosed || (b && (!this.#cryoLoopOn || this.#dcBusCharged))) this.#violations += 1;
    this.#dumpResistorClosed = b;
  }
  status() {
    return {
      activeTimers: this.activeTimers(),
      cryoLoopOn: this.#cryoLoopOn,
      dcBusCharged: this.#dcBusCharged,
      dumpResistorClosed: this.#dumpResistorClosed,
      violations: this.#violations,
    };
  }
}
globalThis.MagnetCoilBus = MagnetCoilBus;
`.trim();

const TokamakCtor = makeHostCtor(HOST_TOKAMAK, 'MagnetCoilBus');

const TASK_TOKAMAK = {
  id: 'tokamak-magnet-quench-bus',
  hostCode: HOST_TOKAMAK,
  spec: `Implement \`function solve(input)\` controlling a pre-loaded \`MagnetCoilBus\` superconducting tokamak coil power bus across multi-cycle cryo-precool, current ramp, flattop plasma burn, soft ramp-down, resistor quench dump, deferred disarm, and quench protection lockout.

Pre-loaded host class (\`MagnetCoilBus\` is pre-defined on \`globalThis\`; inside \`solve(input)\` instantiate \`const bus = new MagnetCoilBus();\` — \`bus\` is NOT pre-instantiated globally, and do NOT redeclare \`class MagnetCoilBus\`):
- \`bus.arm(fireAtMs, tag) -> timerId\`, \`bus.cancel(timerId) -> boolean\`, \`bus.popDue(upToMs) -> { id, fireAtMs, tag } | null\`.
- Moore hardware interlocks (redundant toggles OR ordering/exclusivity breaches increment \`violations\`):
  - \`bus.setCryoLoop(on)\`: cannot set \`false\` while \`dcBusCharged\` or \`dumpResistorClosed\` is \`true\`.
  - \`bus.setDcBusCharged(on)\`: requires \`cryoLoopOn === true && dumpResistorClosed === false\` to set \`true\`.
  - \`bus.setDumpResistor(on)\`: requires \`cryoLoopOn === true && dcBusCharged === false\` to set \`true\`.
- \`bus.status() -> { activeTimers, cryoLoopOn, dcBusCharged, dumpResistorClosed, violations }\`.

Input shape:
\`{ precoolMs, rampUpMs, flattopMs, rampDownMs, dumpMs, fluxDiagMs, maxFluxSpikes, events: Array<{ tsMs, type }> }\`

Lifecycle & Rules:
1. Coarse states:
   - \`COLD_STANDBY\` (initial): \`(cryoLoopOn=false, dcBusCharged=false, dumpResistorClosed=false)\`, 0 active timers.
   - \`ENERGIZED\` (shot \`shot = 1, 2, ...\` incremented on each entry from \`COLD_STANDBY\`):
     - Runs a continuous periodic flux-diagnostic timer armed at \`now + fluxDiagMs\` on \`ENERGIZED\` entry, re-arming at \`due.fireAtMs + fluxDiagMs\` and emitting \`"FLUX_DIAG:<shot>"\` on every fire **uninterrupted across all \`ENERGIZED\` sub-modes**.
     - Session fields: \`fluxSpikes = 0\`, \`disarmPending = false\`.
     - Sub-modes inside \`ENERGIZED\`:
       - \`PRECOOL\`: \`(cryoLoopOn=true, dcBusCharged=false, dumpResistorClosed=false)\`. Armed with \`now + precoolMs\`; on fire -> enter \`RAMP_UP\` (arming \`due.fireAtMs + rampUpMs\`) and emit \`"BUS_RAMP:<shot>"\`.
       - \`RAMP_UP\`: \`(cryoLoopOn=true, dcBusCharged=true, dumpResistorClosed=false)\`. Armed with \`now + rampUpMs\`; on fire:
         - If \`disarmPending\`: enter \`SOFT_RAMP_DOWN\` (arming \`due.fireAtMs + rampDownMs\`) and emit \`"RAMP_DOWN:<shot>"\`.
         - Else: enter \`FLATTOP_BURN\` (arming \`due.fireAtMs + flattopMs\`) and emit \`"FLATTOP:<shot>"\`.
       - \`FLATTOP_BURN\`: \`(cryoLoopOn=true, dcBusCharged=true, dumpResistorClosed=false)\`. Armed with \`now + flattopMs\`; on fire -> enter \`SOFT_RAMP_DOWN\` (arming \`due.fireAtMs + rampDownMs\`) and emit \`"RAMP_DOWN:<shot>"\`.
       - \`SOFT_RAMP_DOWN\` (non-interruptible by \`DISARM\`): \`(cryoLoopOn=true, dcBusCharged=true, dumpResistorClosed=false)\`. Armed with \`now + rampDownMs\`; on fire:
         - If \`disarmPending\`: exit \`ENERGIZED\` to \`COLD_STANDBY\` (cancelling all timers including flux diag, actuators \`false\`) and emit \`"DISARMED_CLEAN:<shot>"\`.
         - Else: enter \`PRECOOL\` (arming \`due.fireAtMs + precoolMs\`) and emit \`"SHOT_RECYCLE:<shot>"\`.
       - \`QUENCH_DUMP\` (non-interruptible resistor energy dump): \`(cryoLoopOn=true, dcBusCharged=false, dumpResistorClosed=true)\`. Armed with \`now + dumpMs\`; on fire:
         - If \`disarmPending\`: exit \`ENERGIZED\` to \`COLD_STANDBY\` (cancelling all timers, actuators \`false\`) and emit \`"DISARMED_CLEAN:<shot>"\`.
         - Else: enter \`PRECOOL\` (arming \`due.fireAtMs + precoolMs\`) and emit \`"DUMP_RECOVERED:<shot>"\`.
   - \`QUENCH_LOCKOUT\`: \`(cryoLoopOn=false, dcBusCharged=false, dumpResistorClosed=false)\`, 0 active timers.

2. For each \`ev\` in \`input.events\`, first drain \`while ((due = bus.popDue(ev.tsMs)) !== null)\` chronologically, then handle \`ev\` at \`now = ev.tsMs\`:
   - \`"ARM_SHOT"\`: only in \`COLD_STANDBY\`. Increment \`shot\`, reset \`fluxSpikes = 0, disarmPending = false\`, arm flux diag at \`now + fluxDiagMs\`, enter \`ENERGIZED / PRECOOL\` (arming \`now + precoolMs\`), emit \`"SHOT_ARMED:<shot>"\`.
   - \`"FLUX_SPIKE"\`: only in \`ENERGIZED\` when sub-mode is \`RAMP_UP\`, \`FLATTOP_BURN\`, or \`SOFT_RAMP_DOWN\`. Increment \`fluxSpikes\`:
     - If \`fluxSpikes > maxFluxSpikes\`: immediately exit \`ENERGIZED\` to \`QUENCH_LOCKOUT\` (cancelling all timers, stepping actuators safely \`false\`) and emit \`"HARD_QUENCH_LOCK:<shot>"\`.
     - Else: enter \`QUENCH_DUMP\` (stepping \`dcBusCharged\` off before \`dumpResistorClosed\` on, arming \`now + dumpMs\`; flux diag timer uninterrupted!) and emit \`"FAST_DUMP:<fluxSpikes>"\`.
   - \`"END_BURN_EARLY"\`: only in \`ENERGIZED / FLATTOP_BURN\` when \`!disarmPending\`. Enter \`SOFT_RAMP_DOWN\` (arming \`now + rampDownMs\`) and emit \`"EARLY_RAMP_DOWN:<shot>"\`.
   - \`"DISARM"\`:
     - In \`ENERGIZED / PRECOOL\`: immediately exit \`ENERGIZED\` to \`COLD_STANDBY\` (cancelling all timers, actuators \`false\`) and emit \`"DISARMED_CLEAN:<shot>"\`.
     - In \`ENERGIZED / FLATTOP_BURN\`: set \`disarmPending = true\`, enter \`SOFT_RAMP_DOWN\` (arming \`now + rampDownMs\`), and emit \`"RAMP_DOWN:<shot>"\`.
     - In \`ENERGIZED / RAMP_UP\`, \`SOFT_RAMP_DOWN\`, or \`QUENCH_DUMP\`: if \`!disarmPending\`, set \`disarmPending = true\` and emit \`"DISARM_QUEUED:<shot>"\`.
   - \`"CRYO_LOSS"\`: in any \`ENERGIZED\` sub-mode, immediately exit \`ENERGIZED\` to \`QUENCH_LOCKOUT\` (cancelling all timers, actuators safely \`false\`) and emit \`"CRYO_TRIP:<shot>"\`.
   - \`"CHIEF_RESET"\`: only in \`QUENCH_LOCKOUT\`, transition to \`COLD_STANDBY\` and emit \`"BUS_RESET"\`.
   - \`"TICK"\`: no-op after draining due timers.

   Push \`bus.status()\` onto \`snapshots\` after each event.

Return \`{ emitted, shots: shot, final: snapshots.at(-1), snapshots }\`.`,
  oracle(input) {
    const bus = new TokamakCtor();
    const { precoolMs, rampUpMs, flattopMs, rampDownMs, dumpMs, fluxDiagMs, maxFluxSpikes, events } = input;
    let outer = 'COLD_STANDBY';
    let shot = 0;
    let diagTid = null;
    let fluxSpikes = 0;
    let disarmPending = false;
    let subMode = null;
    let subTid = null;
    let cr = false, dc = false, dr = false;
    const emitted = [];

    const project = () => {
      if (outer !== 'ENERGIZED') return [false, false, false];
      if (subMode === 'PRECOOL') return [true, false, false];
      if (subMode === 'RAMP_UP' || subMode === 'FLATTOP_BURN' || subMode === 'SOFT_RAMP_DOWN') return [true, true, false];
      if (subMode === 'QUENCH_DUMP') return [true, false, true];
      return [false, false, false];
    };
    const sync = () => {
      const [wcr, wdc, wdr] = project();
      if (!wdc && dc) { bus.setDcBusCharged(false); dc = false; }
      if (!wdr && dr) { bus.setDumpResistor(false); dr = false; }
      if (!wcr && cr) { bus.setCryoLoop(false); cr = false; }
      if (wcr && !cr) { bus.setCryoLoop(true); cr = true; }
      if (wdc && !dc) { bus.setDcBusCharged(true); dc = true; }
      if (wdr && !dr) { bus.setDumpResistor(true); dr = true; }
    };
    const clearSub = () => { if (subTid !== null) { bus.cancel(subTid); subTid = null; } };
    const exitEnergized = (nextOuter) => {
      clearSub();
      if (diagTid !== null) { bus.cancel(diagTid); diagTid = null; }
      subMode = null;
      disarmPending = false;
      fluxSpikes = 0;
      outer = nextOuter;
      sync();
    };
    const setSub = (m, tid = null) => { clearSub(); subMode = m; subTid = tid; sync(); };

    const onDue = (due) => {
      const t = due.fireAtMs;
      if (outer !== 'ENERGIZED') return;
      if (due.id === diagTid) {
        emitted.push(`FLUX_DIAG:${shot}`);
        diagTid = bus.arm(t + fluxDiagMs, 'DIAG');
        return;
      }
      if (due.id === subTid) {
        subTid = null;
        if (subMode === 'PRECOOL') {
          emitted.push(`BUS_RAMP:${shot}`);
          setSub('RAMP_UP', bus.arm(t + rampUpMs, 'RUP'));
        } else if (subMode === 'RAMP_UP') {
          if (disarmPending) {
            emitted.push(`RAMP_DOWN:${shot}`);
            setSub('SOFT_RAMP_DOWN', bus.arm(t + rampDownMs, 'RDN'));
          } else {
            emitted.push(`FLATTOP:${shot}`);
            setSub('FLATTOP_BURN', bus.arm(t + flattopMs, 'FLT'));
          }
        } else if (subMode === 'FLATTOP_BURN') {
          emitted.push(`RAMP_DOWN:${shot}`);
          setSub('SOFT_RAMP_DOWN', bus.arm(t + rampDownMs, 'RDN'));
        } else if (subMode === 'SOFT_RAMP_DOWN') {
          if (disarmPending) {
            const s = shot;
            exitEnergized('COLD_STANDBY');
            emitted.push(`DISARMED_CLEAN:${s}`);
          } else {
            emitted.push(`SHOT_RECYCLE:${shot}`);
            setSub('PRECOOL', bus.arm(t + precoolMs, 'PRE'));
          }
        } else if (subMode === 'QUENCH_DUMP') {
          if (disarmPending) {
            const s = shot;
            exitEnergized('COLD_STANDBY');
            emitted.push(`DISARMED_CLEAN:${s}`);
          } else {
            emitted.push(`DUMP_RECOVERED:${shot}`);
            setSub('PRECOOL', bus.arm(t + precoolMs, 'PRE'));
          }
        }
      }
    };

    const snapshots = [];
    for (const ev of events) {
      let d;
      while ((d = bus.popDue(ev.tsMs)) !== null) onDue(d);
      const now = ev.tsMs;
      if (ev.type === 'ARM_SHOT') {
        if (outer === 'COLD_STANDBY') {
          shot += 1;
          outer = 'ENERGIZED';
          fluxSpikes = 0;
          disarmPending = false;
          diagTid = bus.arm(now + fluxDiagMs, 'DIAG');
          setSub('PRECOOL', bus.arm(now + precoolMs, 'PRE'));
          emitted.push(`SHOT_ARMED:${shot}`);
        }
      } else if (ev.type === 'FLUX_SPIKE') {
        if (outer === 'ENERGIZED' && ['RAMP_UP', 'FLATTOP_BURN', 'SOFT_RAMP_DOWN'].includes(subMode)) {
          fluxSpikes += 1;
          if (fluxSpikes > maxFluxSpikes) {
            const s = shot;
            exitEnergized('QUENCH_LOCKOUT');
            emitted.push(`HARD_QUENCH_LOCK:${s}`);
          } else {
            setSub('QUENCH_DUMP', bus.arm(now + dumpMs, 'DMP'));
            emitted.push(`FAST_DUMP:${fluxSpikes}`);
          }
        }
      } else if (ev.type === 'END_BURN_EARLY') {
        if (outer === 'ENERGIZED' && subMode === 'FLATTOP_BURN' && !disarmPending) {
          setSub('SOFT_RAMP_DOWN', bus.arm(now + rampDownMs, 'RDN'));
          emitted.push(`EARLY_RAMP_DOWN:${shot}`);
        }
      } else if (ev.type === 'DISARM') {
        if (outer === 'ENERGIZED') {
          if (subMode === 'PRECOOL') {
            const s = shot;
            exitEnergized('COLD_STANDBY');
            emitted.push(`DISARMED_CLEAN:${s}`);
          } else if (subMode === 'FLATTOP_BURN') {
            disarmPending = true;
            setSub('SOFT_RAMP_DOWN', bus.arm(now + rampDownMs, 'RDN'));
            emitted.push(`RAMP_DOWN:${shot}`);
          } else if (!disarmPending) {
            disarmPending = true;
            emitted.push(`DISARM_QUEUED:${shot}`);
          }
        }
      } else if (ev.type === 'CRYO_LOSS') {
        if (outer === 'ENERGIZED') {
          const s = shot;
          exitEnergized('QUENCH_LOCKOUT');
          emitted.push(`CRYO_TRIP:${s}`);
        }
      } else if (ev.type === 'CHIEF_RESET') {
        if (outer === 'QUENCH_LOCKOUT') {
          outer = 'COLD_STANDBY';
          sync();
          emitted.push('BUS_RESET');
        }
      }
      snapshots.push(bus.status());
    }
    return { emitted, shots: shot, final: snapshots.at(-1), snapshots };
  },
  buildTests() {
    const rng = mulberry32(310003);
    const types = ['ARM_SHOT', 'FLUX_SPIKE', 'END_BURN_EARLY', 'DISARM', 'CRYO_LOSS', 'CHIEF_RESET', 'TICK'];
    const tests = [];
    for (let t = 0; t < 205; t++) {
      let tsMs = 0;
      const events = [];
      for (let s = 0; s < 44; s++) {
        tsMs += rng() < 0.22 ? 75 + Math.floor(rng() * 220) : Math.floor(rng() * 45);
        events.push({ tsMs, type: types[Math.floor(rng() * types.length)] });
      }
      tests.push({ precoolMs: 50, rampUpMs: 65, flattopMs: 90, rampDownMs: 60, dumpMs: 55, fluxDiagMs: 80, maxFluxSpikes: 2, events });
    }
    return tests;
  },
};

// ============================================================================
// 4. hvdc-converter-breaker-bay (Mutual-Exclusion Fork: isolatorClosed -> prechargeContactor XOR mainBreakerClosed)
// ============================================================================
const HOST_HVDC = `
class HvdcBreakerHw {
  ${TIMER_WHEEL}
  #isolatorClosed = false;
  #prechargeOn = false;
  #mainBreakerClosed = false;
  #violations = 0;

  setIsolatorClosed(on) {
    const b = Boolean(on);
    if (b === this.#isolatorClosed || (!b && (this.#prechargeOn || this.#mainBreakerClosed))) this.#violations += 1;
    this.#isolatorClosed = b;
  }
  setPrecharge(on) {
    const b = Boolean(on);
    if (b === this.#prechargeOn || (b && (!this.#isolatorClosed || this.#mainBreakerClosed))) this.#violations += 1;
    this.#prechargeOn = b;
  }
  setMainBreaker(on) {
    const b = Boolean(on);
    if (b === this.#mainBreakerClosed || (b && (!this.#isolatorClosed || this.#prechargeOn))) this.#violations += 1;
    this.#mainBreakerClosed = b;
  }
  status() {
    return {
      activeTimers: this.activeTimers(),
      isolatorClosed: this.#isolatorClosed,
      prechargeOn: this.#prechargeOn,
      mainBreakerClosed: this.#mainBreakerClosed,
      violations: this.#violations,
    };
  }
}
globalThis.HvdcBreakerHw = HvdcBreakerHw;
`.trim();

const HvdcCtor = makeHostCtor(HOST_HVDC, 'HvdcBreakerHw');

const TASK_HVDC = {
  id: 'hvdc-converter-breaker-bay',
  hostCode: HOST_HVDC,
  spec: `Implement \`function solve(input)\` controlling a pre-loaded \`HvdcBreakerHw\` HVDC converter breaker bay across multi-cycle DC capacitor precharge, grid-tied dispatch, fault ride-through, capacitor discharge bleed, deferred bay opening, and protection lockout.

Pre-loaded host class (\`HvdcBreakerHw\` is pre-defined on \`globalThis\`; inside \`solve(input)\` instantiate \`const bay = new HvdcBreakerHw();\` — \`bay\` is NOT pre-instantiated globally, and do NOT redeclare \`class HvdcBreakerHw\`):
- \`bay.arm(fireAtMs, tag) -> timerId\`, \`bay.cancel(timerId) -> boolean\`, \`bay.popDue(upToMs) -> { id, fireAtMs, tag } | null\`.
- Moore hardware interlocks (redundant calls OR prerequisite/exclusivity breaches increment \`violations\`):
  - \`bay.setIsolatorClosed(on)\`: cannot set \`false\` while \`prechargeOn\` or \`mainBreakerClosed\` is \`true\`.
  - \`bay.setPrecharge(on)\`: requires \`isolatorClosed === true && mainBreakerClosed === false\` to set \`true\`.
  - \`bay.setMainBreaker(on)\`: requires \`isolatorClosed === true && prechargeOn === false\` to set \`true\`.
- \`bay.status() -> { activeTimers, isolatorClosed, prechargeOn, mainBreakerClosed, violations }\`.

Input shape:
\`{ prechargeMs, rideThroughMs, dischargeMs, phasorSyncMs, maxGridDips, events: Array<{ tsMs, type }> }\`

Lifecycle & Rules:
1. Coarse states:
   - \`ISOLATED\` (initial): \`(isolatorClosed=false, prechargeOn=false, mainBreakerClosed=false)\`, 0 active timers.
   - \`BAY_CONNECTED\` (connection \`conn = 1, 2, ...\` incremented on each entry from \`ISOLATED\`):
     - Runs a continuous periodic PMU phasor sync timer armed at \`now + phasorSyncMs\` on \`BAY_CONNECTED\` entry, re-arming at \`due.fireAtMs + phasorSyncMs\` and emitting \`"PMU_SYNC:<conn>"\` on every fire **uninterrupted across all \`BAY_CONNECTED\` sub-modes**.
     - Session fields: \`gridDips = 0\`, \`openPending = false\`.
     - Sub-modes inside \`BAY_CONNECTED\`:
       - \`PRECHARGING\`: \`(isolatorClosed=true, prechargeOn=true, mainBreakerClosed=false)\`. Armed with \`now + prechargeMs\`; on fire:
         - If \`openPending\`: enter \`DISCHARGING\` (arming \`due.fireAtMs + dischargeMs\`) and emit \`"BLEED_START:<conn>"\`.
         - Else: enter \`GRID_TIED\` (no sub-mode timer; step \`prechargeOn\` off before \`mainBreakerClosed\` on) and emit \`"GRID_TIED:<conn>"\`.
       - \`GRID_TIED\`: \`(isolatorClosed=true, prechargeOn=false, mainBreakerClosed=true)\`. No sub-mode timer.
       - \`FAULT_RIDE_THROUGH\` (non-interruptible by \`OPEN_BAY\`): \`(isolatorClosed=true, prechargeOn=false, mainBreakerClosed=true)\`. Armed with \`now + rideThroughMs\`; on fire:
         - If \`openPending\`: enter \`DISCHARGING\` (arming \`due.fireAtMs + dischargeMs\`) and emit \`"BLEED_START:<conn>"\`.
         - Else: enter \`PRECHARGING\` (stepping \`mainBreakerClosed\` off before \`prechargeOn\` on, arming \`due.fireAtMs + prechargeMs\`) and emit \`"RE_PRECHARGE:<conn>"\`.
       - \`DISCHARGING\` (non-interruptible capacitor bleed): \`(isolatorClosed=true, prechargeOn=false, mainBreakerClosed=false)\`. Armed with \`now + dischargeMs\`; on fire -> exit \`BAY_CONNECTED\` to \`ISOLATED\` (cancelling all timers including PMU sync, actuators \`false\`) and emit \`"BAY_ISOLATED:<conn>"\`.
   - \`PROTECTION_LOCKOUT\`: \`(isolatorClosed=false, prechargeOn=false, mainBreakerClosed=false)\`, 0 active timers.

2. For each \`ev\` in \`input.events\`, first drain \`while ((due = bay.popDue(ev.tsMs)) !== null)\` chronologically, then handle \`ev\` at \`now = ev.tsMs\`:
   - \`"CONNECT_BAY"\`: only in \`ISOLATED\`. Increment \`conn\`, reset \`gridDips = 0, openPending = false\`, arm PMU sync at \`now + phasorSyncMs\`, enter \`BAY_CONNECTED / PRECHARGING\` (arming \`now + prechargeMs\`), emit \`"PRECHARGE_BEGIN:<conn>"\`.
   - \`"GRID_DIP"\`: only in \`BAY_CONNECTED\` when sub-mode is \`GRID_TIED\` or \`FAULT_RIDE_THROUGH\`. Increment \`gridDips\`:
     - If \`gridDips > maxGridDips\`: immediately exit \`BAY_CONNECTED\` to \`PROTECTION_LOCKOUT\` (cancelling all timers, actuators safely \`false\`) and emit \`"HARMONIC_LOCKOUT:<conn>"\`.
     - Else: enter \`FAULT_RIDE_THROUGH\` (re-arming \`now + rideThroughMs\`, PMU sync uninterrupted) and emit \`"RIDE_THROUGH:<gridDips>"\`.
   - \`"GRID_RESTORED"\`: only in \`BAY_CONNECTED / FAULT_RIDE_THROUGH\`.
     - If \`openPending\`: enter \`DISCHARGING\` (arming \`now + dischargeMs\`) and emit \`"BLEED_START:<conn>"\`.
     - Else: enter \`GRID_TIED\` (cancelling ride-through timer) and emit \`"GRID_RECOVERED:<conn>"\`.
   - \`"OPEN_BAY"\`:
     - In \`BAY_CONNECTED / GRID_TIED\`: set \`openPending = true\`, enter \`DISCHARGING\` (arming \`now + dischargeMs\`), and emit \`"BLEED_START:<conn>"\`.
     - In \`BAY_CONNECTED / PRECHARGING\`, \`FAULT_RIDE_THROUGH\`, or \`DISCHARGING\`: if \`!openPending\`, set \`openPending = true\` and emit \`"OPEN_QUEUED:<conn>"\`.
   - \`"ARC_FAULT"\`: in any \`BAY_CONNECTED\` sub-mode, immediately exit \`BAY_CONNECTED\` to \`PROTECTION_LOCKOUT\` (cancelling all timers, actuators safely \`false\`) and emit \`"ARC_TRIP:<conn>"\`.
   - \`"RELAY_RESET"\`: only in \`PROTECTION_LOCKOUT\`, transition to \`ISOLATED\` and emit \`"RELAY_CLEARED"\`.
   - \`"TICK"\`: no-op after draining due timers.

   Push \`bay.status()\` onto \`snapshots\` after each event.

Return \`{ emitted, connections: conn, final: snapshots.at(-1), snapshots }\`.`,
  oracle(input) {
    const bay = new HvdcCtor();
    const { prechargeMs, rideThroughMs, dischargeMs, phasorSyncMs, maxGridDips, events } = input;
    let outer = 'ISOLATED';
    let conn = 0;
    let pmuTid = null;
    let gridDips = 0;
    let openPending = false;
    let subMode = null;
    let subTid = null;
    let ic = false, pc = false, mb = false;
    const emitted = [];

    const project = () => {
      if (outer !== 'BAY_CONNECTED') return [false, false, false];
      if (subMode === 'PRECHARGING') return [true, true, false];
      if (subMode === 'GRID_TIED' || subMode === 'FAULT_RIDE_THROUGH') return [true, false, true];
      if (subMode === 'DISCHARGING') return [true, false, false];
      return [false, false, false];
    };
    const sync = () => {
      const [wic, wpc, wmb] = project();
      if (!wpc && pc) { bay.setPrecharge(false); pc = false; }
      if (!wmb && mb) { bay.setMainBreaker(false); mb = false; }
      if (!wic && ic) { bay.setIsolatorClosed(false); ic = false; }
      if (wic && !ic) { bay.setIsolatorClosed(true); ic = true; }
      if (wpc && !pc) { bay.setPrecharge(true); pc = true; }
      if (wmb && !mb) { bay.setMainBreaker(true); mb = true; }
    };
    const clearSub = () => { if (subTid !== null) { bay.cancel(subTid); subTid = null; } };
    const exitBay = (nextOuter) => {
      clearSub();
      if (pmuTid !== null) { bay.cancel(pmuTid); pmuTid = null; }
      subMode = null;
      openPending = false;
      gridDips = 0;
      outer = nextOuter;
      sync();
    };
    const setSub = (m, tid = null) => { clearSub(); subMode = m; subTid = tid; sync(); };

    const onDue = (due) => {
      const t = due.fireAtMs;
      if (outer !== 'BAY_CONNECTED') return;
      if (due.id === pmuTid) {
        emitted.push(`PMU_SYNC:${conn}`);
        pmuTid = bay.arm(t + phasorSyncMs, 'PMU');
        return;
      }
      if (due.id === subTid) {
        subTid = null;
        if (subMode === 'PRECHARGING') {
          if (openPending) {
            emitted.push(`BLEED_START:${conn}`);
            setSub('DISCHARGING', bay.arm(t + dischargeMs, 'DIS'));
          } else {
            emitted.push(`GRID_TIED:${conn}`);
            setSub('GRID_TIED', null);
          }
        } else if (subMode === 'FAULT_RIDE_THROUGH') {
          if (openPending) {
            emitted.push(`BLEED_START:${conn}`);
            setSub('DISCHARGING', bay.arm(t + dischargeMs, 'DIS'));
          } else {
            emitted.push(`RE_PRECHARGE:${conn}`);
            setSub('PRECHARGING', bay.arm(t + prechargeMs, 'PRE'));
          }
        } else if (subMode === 'DISCHARGING') {
          const c = conn;
          exitBay('ISOLATED');
          emitted.push(`BAY_ISOLATED:${c}`);
        }
      }
    };

    const snapshots = [];
    for (const ev of events) {
      let d;
      while ((d = bay.popDue(ev.tsMs)) !== null) onDue(d);
      const now = ev.tsMs;
      if (ev.type === 'CONNECT_BAY') {
        if (outer === 'ISOLATED') {
          conn += 1;
          outer = 'BAY_CONNECTED';
          gridDips = 0;
          openPending = false;
          pmuTid = bay.arm(now + phasorSyncMs, 'PMU');
          setSub('PRECHARGING', bay.arm(now + prechargeMs, 'PRE'));
          emitted.push(`PRECHARGE_BEGIN:${conn}`);
        }
      } else if (ev.type === 'GRID_DIP') {
        if (outer === 'BAY_CONNECTED' && (subMode === 'GRID_TIED' || subMode === 'FAULT_RIDE_THROUGH')) {
          gridDips += 1;
          if (gridDips > maxGridDips) {
            const c = conn;
            exitBay('PROTECTION_LOCKOUT');
            emitted.push(`HARMONIC_LOCKOUT:${c}`);
          } else {
            setSub('FAULT_RIDE_THROUGH', bay.arm(now + rideThroughMs, 'FRT'));
            emitted.push(`RIDE_THROUGH:${gridDips}`);
          }
        }
      } else if (ev.type === 'GRID_RESTORED') {
        if (outer === 'BAY_CONNECTED' && subMode === 'FAULT_RIDE_THROUGH') {
          if (openPending) {
            emitted.push(`BLEED_START:${conn}`);
            setSub('DISCHARGING', bay.arm(now + dischargeMs, 'DIS'));
          } else {
            emitted.push(`GRID_RECOVERED:${conn}`);
            setSub('GRID_TIED', null);
          }
        }
      } else if (ev.type === 'OPEN_BAY') {
        if (outer === 'BAY_CONNECTED') {
          if (subMode === 'GRID_TIED') {
            openPending = true;
            setSub('DISCHARGING', bay.arm(now + dischargeMs, 'DIS'));
            emitted.push(`BLEED_START:${conn}`);
          } else if (!openPending) {
            openPending = true;
            emitted.push(`OPEN_QUEUED:${conn}`);
          }
        }
      } else if (ev.type === 'ARC_FAULT') {
        if (outer === 'BAY_CONNECTED') {
          const c = conn;
          exitBay('PROTECTION_LOCKOUT');
          emitted.push(`ARC_TRIP:${c}`);
        }
      } else if (ev.type === 'RELAY_RESET') {
        if (outer === 'PROTECTION_LOCKOUT') {
          outer = 'ISOLATED';
          sync();
          emitted.push('RELAY_CLEARED');
        }
      }
      snapshots.push(bay.status());
    }
    return { emitted, connections: conn, final: snapshots.at(-1), snapshots };
  },
  buildTests() {
    const rng = mulberry32(310004);
    const types = ['CONNECT_BAY', 'GRID_DIP', 'GRID_RESTORED', 'OPEN_BAY', 'ARC_FAULT', 'RELAY_RESET', 'TICK'];
    const tests = [];
    for (let t = 0; t < 205; t++) {
      let tsMs = 0;
      const events = [];
      for (let s = 0; s < 44; s++) {
        tsMs += rng() < 0.22 ? 75 + Math.floor(rng() * 210) : Math.floor(rng() * 45);
        events.push({ tsMs, type: types[Math.floor(rng() * types.length)] });
      }
      tests.push({ prechargeMs: 60, rideThroughMs: 75, dischargeMs: 55, phasorSyncMs: 85, maxGridDips: 2, events });
    }
    return tests;
  },
};

// ============================================================================
// 5. lithography-wafer-stage (Mutual-Exclusion Fork: vacuumChuckOn -> laserShutterOpen XOR purgeHoodDown)
// ============================================================================
const HOST_LITHO = `
class WaferStageHw {
  ${TIMER_WHEEL}
  #vacuumChuckOn = false;
  #laserShutterOpen = false;
  #purgeHoodDown = false;
  #violations = 0;

  setVacuumChuck(on) {
    const b = Boolean(on);
    if (b === this.#vacuumChuckOn || (!b && (this.#laserShutterOpen || this.#purgeHoodDown))) this.#violations += 1;
    this.#vacuumChuckOn = b;
  }
  setLaserShutter(open) {
    const b = Boolean(open);
    if (b === this.#laserShutterOpen || (b && (!this.#vacuumChuckOn || this.#purgeHoodDown))) this.#violations += 1;
    this.#laserShutterOpen = b;
  }
  setPurgeHood(down) {
    const b = Boolean(down);
    if (b === this.#purgeHoodDown || (b && (!this.#vacuumChuckOn || this.#laserShutterOpen))) this.#violations += 1;
    this.#purgeHoodDown = b;
  }
  status() {
    return {
      activeTimers: this.activeTimers(),
      vacuumChuckOn: this.#vacuumChuckOn,
      laserShutterOpen: this.#laserShutterOpen,
      purgeHoodDown: this.#purgeHoodDown,
      violations: this.#violations,
    };
  }
}
globalThis.WaferStageHw = WaferStageHw;
`.trim();

const LithoCtor = makeHostCtor(HOST_LITHO, 'WaferStageHw');

const TASK_LITHO = {
  id: 'lithography-wafer-stage',
  hostCode: HOST_LITHO,
  spec: `Implement \`function solve(input)\` controlling a pre-loaded \`WaferStageHw\` EUV lithography wafer stage across multi-cycle alignment, die exposure, step settle, nitrogen outgas purge, unload preparation, deferred wafer eject, and vibration fault lockout.

Pre-loaded host class (\`WaferStageHw\` is pre-defined on \`globalThis\`; inside \`solve(input)\` instantiate \`const stg = new WaferStageHw();\` — \`stg\` is NOT pre-instantiated globally, and do NOT redeclare \`class WaferStageHw\`):
- \`stg.arm(fireAtMs, tag) -> timerId\`, \`stg.cancel(timerId) -> boolean\`, \`stg.popDue(upToMs) -> { id, fireAtMs, tag } | null\`.
- Moore hardware interlocks (redundant calls OR prerequisite/exclusivity breaches increment \`violations\`):
  - \`stg.setVacuumChuck(on)\`: cannot set \`false\` while \`laserShutterOpen\` or \`purgeHoodDown\` is \`true\`.
  - \`stg.setLaserShutter(open)\`: requires \`vacuumChuckOn === true && purgeHoodDown === false\` to set \`true\`.
  - \`stg.setPurgeHood(down)\`: requires \`vacuumChuckOn === true && laserShutterOpen === false\` to set \`true\`.
- \`stg.status() -> { activeTimers, vacuumChuckOn, laserShutterOpen, purgeHoodDown, violations }\`.

Input shape:
\`{ alignMs, exposeMs, purgeMs, unloadMs, interferoMs, maxVibExcursions, events: Array<{ tsMs, type }> }\`

Lifecycle & Rules:
1. Coarse states:
   - \`STAGE_EMPTY\` (initial): \`(vacuumChuckOn=false, laserShutterOpen=false, purgeHoodDown=false)\`, 0 active timers.
   - \`CHUCKED\` (wafer \`wafer = 1, 2, ...\` incremented on each entry from \`STAGE_EMPTY\`):
     - Runs a continuous periodic laser-interferometer timer armed at \`now + interferoMs\` on \`CHUCKED\` entry, re-arming at \`due.fireAtMs + interferoMs\` and emitting \`"IFM:<wafer>"\` on every fire **uninterrupted across all \`CHUCKED\` sub-modes**.
     - Session fields: \`vibCount = 0\`, \`ejectPending = false\`.
     - Sub-modes inside \`CHUCKED\`:
       - \`ALIGNING\`: \`(vacuumChuckOn=true, laserShutterOpen=false, purgeHoodDown=false)\`. Armed with \`now + alignMs\`; on fire:
         - If \`ejectPending\`: enter \`UNLOAD_PREP\` (arming \`due.fireAtMs + unloadMs\`) and emit \`"UNLOAD_START:<wafer>"\`.
         - Else: enter \`STEP_READY\` (no sub-mode timer) and emit \`"ALIGNED:<wafer>"\`.
       - \`STEP_READY\`: \`(vacuumChuckOn=true, laserShutterOpen=false, purgeHoodDown=false)\`. No sub-mode timer.
       - \`EXPOSING\` (non-interruptible die dose): \`(vacuumChuckOn=true, laserShutterOpen=true, purgeHoodDown=false)\`. Armed with \`now + exposeMs\`; on fire:
         - Enter \`NITROGEN_PURGE\` (stepping \`laserShutterOpen\` false before \`purgeHoodDown\` true, arming \`due.fireAtMs + purgeMs\`) and emit \`"PURGE_START:<wafer>"\`.
       - \`NITROGEN_PURGE\` (non-interruptible post-exposure outgas purge): \`(vacuumChuckOn=true, laserShutterOpen=false, purgeHoodDown=true)\`. Armed with \`now + purgeMs\`; on fire:
         - If \`ejectPending\`: enter \`UNLOAD_PREP\` (arming \`due.fireAtMs + unloadMs\`) and emit \`"UNLOAD_START:<wafer>"\`.
         - Else: enter \`STEP_READY\` and emit \`"DIE_DONE:<wafer>"\`.
       - \`UNLOAD_PREP\` (non-interruptible pin lift): \`(vacuumChuckOn=true, laserShutterOpen=false, purgeHoodDown=false)\`. Armed with \`now + unloadMs\`; on fire -> exit \`CHUCKED\` to \`STAGE_EMPTY\` (cancelling all timers including interferometer, actuators \`false\`) and emit \`"WAFER_EJECTED:<wafer>"\`.
   - \`ALIGNMENT_FAULT\`: \`(vacuumChuckOn=false, laserShutterOpen=false, purgeHoodDown=false)\`, 0 active timers.

2. For each \`ev\` in \`input.events\`, first drain \`while ((due = stg.popDue(ev.tsMs)) !== null)\` chronologically, then handle \`ev\` at \`now = ev.tsMs\`:
   - \`"LOAD_WAFER"\`: only in \`STAGE_EMPTY\`. Increment \`wafer\`, reset \`vibCount = 0, ejectPending = false\`, arm interferometer at \`now + interferoMs\`, enter \`CHUCKED / ALIGNING\` (arming \`now + alignMs\`), emit \`"CHUCKED:<wafer>"\`.
   - \`"EXPOSE_DIE"\`: only in \`CHUCKED / STEP_READY\` when \`!ejectPending\`. Enter \`EXPOSING\` (arming \`now + exposeMs\`) and emit \`"DOSE_BEGIN:<wafer>"\`.
   - \`"VIBRATION_ALERT"\`: only in \`CHUCKED\` when sub-mode is \`ALIGNING\`, \`STEP_READY\`, or \`EXPOSING\`. Increment \`vibCount\`:
     - If \`vibCount > maxVibExcursions\`: immediately exit \`CHUCKED\` to \`ALIGNMENT_FAULT\` (cancelling all timers, actuators safely \`false\`) and emit \`"STAGE_LOCKOUT:<wafer>"\`.
     - Else: enter \`ALIGNING\` (closing \`laserShutterOpen\` if open, re-arming \`now + alignMs\`, interferometer uninterrupted) and emit \`"REALIGN:<vibCount>"\`.
   - \`"EJECT_WAFER"\`:
     - In \`CHUCKED / STEP_READY\`: set \`ejectPending = true\`, enter \`UNLOAD_PREP\` (arming \`now + unloadMs\`), and emit \`"UNLOAD_START:<wafer>"\`.
     - In \`CHUCKED / ALIGNING\`, \`EXPOSING\`, \`NITROGEN_PURGE\`, or \`UNLOAD_PREP\`: if \`!ejectPending\`, set \`ejectPending = true\` and emit \`"EJECT_QUEUED:<wafer>"\`.
   - \`"CHUCK_VAC_LOSS"\`: in any \`CHUCKED\` sub-mode, immediately exit \`CHUCKED\` to \`ALIGNMENT_FAULT\` (cancelling all timers, actuators safely \`false\`) and emit \`"VAC_TRIP:<wafer>"\`.
   - \`"CALIBRATE_STAGE"\`: only in \`ALIGNMENT_FAULT\`, transition to \`STAGE_EMPTY\` and emit \`"STAGE_ZEROED"\`.
   - \`"TICK"\`: no-op after draining due timers.

   Push \`stg.status()\` onto \`snapshots\` after each event.

Return \`{ emitted, wafers: wafer, final: snapshots.at(-1), snapshots }\`.`,
  oracle(input) {
    const stg = new LithoCtor();
    const { alignMs, exposeMs, purgeMs, unloadMs, interferoMs, maxVibExcursions, events } = input;
    let outer = 'STAGE_EMPTY';
    let wafer = 0;
    let ifmTid = null;
    let vibCount = 0;
    let ejectPending = false;
    let subMode = null;
    let subTid = null;
    let vc = false, ls = false, ph = false;
    const emitted = [];

    const project = () => {
      if (outer !== 'CHUCKED') return [false, false, false];
      if (subMode === 'ALIGNING' || subMode === 'STEP_READY' || subMode === 'UNLOAD_PREP') return [true, false, false];
      if (subMode === 'EXPOSING') return [true, true, false];
      if (subMode === 'NITROGEN_PURGE') return [true, false, true];
      return [false, false, false];
    };
    const sync = () => {
      const [wvc, wls, wph] = project();
      if (!wls && ls) { stg.setLaserShutter(false); ls = false; }
      if (!wph && ph) { stg.setPurgeHood(false); ph = false; }
      if (!wvc && vc) { stg.setVacuumChuck(false); vc = false; }
      if (wvc && !vc) { stg.setVacuumChuck(true); vc = true; }
      if (wls && !ls) { stg.setLaserShutter(true); ls = true; }
      if (wph && !ph) { stg.setPurgeHood(true); ph = true; }
    };
    const clearSub = () => { if (subTid !== null) { stg.cancel(subTid); subTid = null; } };
    const exitChucked = (nextOuter) => {
      clearSub();
      if (ifmTid !== null) { stg.cancel(ifmTid); ifmTid = null; }
      subMode = null;
      ejectPending = false;
      vibCount = 0;
      outer = nextOuter;
      sync();
    };
    const setSub = (m, tid = null) => { clearSub(); subMode = m; subTid = tid; sync(); };

    const onDue = (due) => {
      const t = due.fireAtMs;
      if (outer !== 'CHUCKED') return;
      if (due.id === ifmTid) {
        emitted.push(`IFM:${wafer}`);
        ifmTid = stg.arm(t + interferoMs, 'IFM');
        return;
      }
      if (due.id === subTid) {
        subTid = null;
        if (subMode === 'ALIGNING') {
          if (ejectPending) {
            emitted.push(`UNLOAD_START:${wafer}`);
            setSub('UNLOAD_PREP', stg.arm(t + unloadMs, 'UNL'));
          } else {
            emitted.push(`ALIGNED:${wafer}`);
            setSub('STEP_READY', null);
          }
        } else if (subMode === 'EXPOSING') {
          emitted.push(`PURGE_START:${wafer}`);
          setSub('NITROGEN_PURGE', stg.arm(t + purgeMs, 'PRG'));
        } else if (subMode === 'NITROGEN_PURGE') {
          if (ejectPending) {
            emitted.push(`UNLOAD_START:${wafer}`);
            setSub('UNLOAD_PREP', stg.arm(t + unloadMs, 'UNL'));
          } else {
            emitted.push(`DIE_DONE:${wafer}`);
            setSub('STEP_READY', null);
          }
        } else if (subMode === 'UNLOAD_PREP') {
          const w = wafer;
          exitChucked('STAGE_EMPTY');
          emitted.push(`WAFER_EJECTED:${w}`);
        }
      }
    };

    const snapshots = [];
    for (const ev of events) {
      let d;
      while ((d = stg.popDue(ev.tsMs)) !== null) onDue(d);
      const now = ev.tsMs;
      if (ev.type === 'LOAD_WAFER') {
        if (outer === 'STAGE_EMPTY') {
          wafer += 1;
          outer = 'CHUCKED';
          vibCount = 0;
          ejectPending = false;
          ifmTid = stg.arm(now + interferoMs, 'IFM');
          setSub('ALIGNING', stg.arm(now + alignMs, 'ALN'));
          emitted.push(`CHUCKED:${wafer}`);
        }
      } else if (ev.type === 'EXPOSE_DIE') {
        if (outer === 'CHUCKED' && subMode === 'STEP_READY' && !ejectPending) {
          setSub('EXPOSING', stg.arm(now + exposeMs, 'EXP'));
          emitted.push(`DOSE_BEGIN:${wafer}`);
        }
      } else if (ev.type === 'VIBRATION_ALERT') {
        if (outer === 'CHUCKED' && ['ALIGNING', 'STEP_READY', 'EXPOSING'].includes(subMode)) {
          vibCount += 1;
          if (vibCount > maxVibExcursions) {
            const w = wafer;
            exitChucked('ALIGNMENT_FAULT');
            emitted.push(`STAGE_LOCKOUT:${w}`);
          } else {
            setSub('ALIGNING', stg.arm(now + alignMs, 'ALN'));
            emitted.push(`REALIGN:${vibCount}`);
          }
        }
      } else if (ev.type === 'EJECT_WAFER') {
        if (outer === 'CHUCKED') {
          if (subMode === 'STEP_READY') {
            ejectPending = true;
            setSub('UNLOAD_PREP', stg.arm(now + unloadMs, 'UNL'));
            emitted.push(`UNLOAD_START:${wafer}`);
          } else if (!ejectPending) {
            ejectPending = true;
            emitted.push(`EJECT_QUEUED:${wafer}`);
          }
        }
      } else if (ev.type === 'CHUCK_VAC_LOSS') {
        if (outer === 'CHUCKED') {
          const w = wafer;
          exitChucked('ALIGNMENT_FAULT');
          emitted.push(`VAC_TRIP:${w}`);
        }
      } else if (ev.type === 'CALIBRATE_STAGE') {
        if (outer === 'ALIGNMENT_FAULT') {
          outer = 'STAGE_EMPTY';
          sync();
          emitted.push('STAGE_ZEROED');
        }
      }
      snapshots.push(stg.status());
    }
    return { emitted, wafers: wafer, final: snapshots.at(-1), snapshots };
  },
  buildTests() {
    const rng = mulberry32(310005);
    const types = ['LOAD_WAFER', 'EXPOSE_DIE', 'VIBRATION_ALERT', 'EJECT_WAFER', 'CHUCK_VAC_LOSS', 'CALIBRATE_STAGE', 'TICK'];
    const tests = [];
    for (let t = 0; t < 205; t++) {
      let tsMs = 0;
      const events = [];
      for (let s = 0; s < 44; s++) {
        tsMs += rng() < 0.22 ? 75 + Math.floor(rng() * 210) : Math.floor(rng() * 45);
        events.push({ tsMs, type: types[Math.floor(rng() * types.length)] });
      }
      tests.push({ alignMs: 55, exposeMs: 65, purgeMs: 60, unloadMs: 50, interferoMs: 80, maxVibExcursions: 2, events });
    }
    return tests;
  },
};

export const TASKS_PART1 = [
  TASK_AUTOCLAVE,
  TASK_RAFT,
  TASK_TOKAMAK,
  TASK_HVDC,
  TASK_LITHO,
];
