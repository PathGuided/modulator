// Ten multi-cycle protocol, hardware-interlock, and distributed lifecycle controllers
// with #private timer-wheel & Moore-posture host guards (205 multi-cycle traces per task = 2,050 traces total).
import assert from 'node:assert/strict';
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

function evalHost(hostCode, className) {
  const ctx = vm.createContext({ Map, Set, Array, Object, Math, Number, String, Boolean, Error, structuredClone });
  new vm.Script(hostCode).runInContext(ctx);
  return vm.runInContext(className, ctx);
}

const TIMER_METHODS = `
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

// ---------------------------------------------------------------------------
// 10 Host Hardware / Kernel Classes (#private timer wheel + Moore interlocks)
// ---------------------------------------------------------------------------

const HOST_DMA = `
class DmaBus {
  ${TIMER_METHODS}
  #clockOn = false;
  #busMaster = false;
  #violations = 0;

  setClock(on) {
    const b = Boolean(on);
    if (b === this.#clockOn || (!b && this.#busMaster)) this.#violations += 1;
    this.#clockOn = b;
  }
  setBusMaster(on) {
    const b = Boolean(on);
    if (b === this.#busMaster || (b && !this.#clockOn)) this.#violations += 1;
    this.#busMaster = b;
  }
  status() {
    return { activeTimers: this.activeTimers(), clockOn: this.#clockOn, busMaster: this.#busMaster, violations: this.#violations };
  }
}
globalThis.DmaBus = DmaBus;
`.trim();

const HOST_KAFKA = `
class CoordinatorSocket {
  ${TIMER_METHODS}
  #joined = false;
  #fetching = false;
  #violations = 0;

  setJoined(on) {
    const b = Boolean(on);
    if (b === this.#joined || (!b && this.#fetching)) this.#violations += 1;
    this.#joined = b;
  }
  setFetching(on) {
    const b = Boolean(on);
    if (b === this.#fetching || (b && !this.#joined)) this.#violations += 1;
    this.#fetching = b;
  }
  status() {
    return { activeTimers: this.activeTimers(), joined: this.#joined, fetching: this.#fetching, violations: this.#violations };
  }
}
globalThis.CoordinatorSocket = CoordinatorSocket;
`.trim();

const HOST_ELEVATOR = `
class HoistHardware {
  ${TIMER_METHODS}
  #doorsLocked = false;
  #brakeReleased = false;
  #violations = 0;

  setDoorsLocked(locked) {
    const b = Boolean(locked);
    if (b === this.#doorsLocked || (!b && this.#brakeReleased)) this.#violations += 1;
    this.#doorsLocked = b;
  }
  setBrakeReleased(rel) {
    const b = Boolean(rel);
    if (b === this.#brakeReleased || (b && !this.#doorsLocked)) this.#violations += 1;
    this.#brakeReleased = b;
  }
  status() {
    return { activeTimers: this.activeTimers(), doorsLocked: this.#doorsLocked, brakeReleased: this.#brakeReleased, violations: this.#violations };
  }
}
globalThis.HoistHardware = HoistHardware;
`.trim();

const HOST_OAUTH = `
class TokenVaultBus {
  ${TIMER_METHODS}
  #mounted = false;
  #refreshLock = false;
  #violations = 0;

  setMounted(on) {
    const b = Boolean(on);
    if (b === this.#mounted || (!b && this.#refreshLock)) this.#violations += 1;
    this.#mounted = b;
  }
  setRefreshLock(on) {
    const b = Boolean(on);
    if (b === this.#refreshLock || (b && !this.#mounted)) this.#violations += 1;
    this.#refreshLock = b;
  }
  status() {
    return { activeTimers: this.activeTimers(), mounted: this.#mounted, refreshLock: this.#refreshLock, violations: this.#violations };
  }
}
globalThis.TokenVaultBus = TokenVaultBus;
`.trim();

const HOST_NVME = `
class FlashDieBus {
  ${TIMER_METHODS}
  #pumpOn = false;
  #eraseHv = false;
  #violations = 0;

  setChargePump(on) {
    const b = Boolean(on);
    if (b === this.#pumpOn || (!b && this.#eraseHv)) this.#violations += 1;
    this.#pumpOn = b;
  }
  setEraseHv(on) {
    const b = Boolean(on);
    if (b === this.#eraseHv || (b && !this.#pumpOn)) this.#violations += 1;
    this.#eraseHv = b;
  }
  status() {
    return { activeTimers: this.activeTimers(), pumpOn: this.#pumpOn, eraseHv: this.#eraseHv, violations: this.#violations };
  }
}
globalThis.FlashDieBus = FlashDieBus;
`.trim();

const HOST_BGP = `
class RouterRibHook {
  ${TIMER_METHODS}
  #tcpUp = false;
  #ribInstalled = false;
  #violations = 0;

  setTcpUp(up) {
    const b = Boolean(up);
    if (b === this.#tcpUp) this.#violations += 1;
    this.#tcpUp = b;
  }
  setRibInstalled(inst) {
    const b = Boolean(inst);
    // Installing RIB requires tcpUp === true; however, keeping RIB installed after TCP drops (Graceful Restart) and later flushing setRibInstalled(false) is allowed!
    if (b === this.#ribInstalled || (b && !this.#tcpUp)) this.#violations += 1;
    this.#ribInstalled = b;
  }
  status() {
    return { activeTimers: this.activeTimers(), tcpUp: this.#tcpUp, ribInstalled: this.#ribInstalled, violations: this.#violations };
  }
}
globalThis.RouterRibHook = RouterRibHook;
`.trim();

const HOST_GPU = `
class GpuContextDriver {
  ${TIMER_METHODS}
  #boundTenant = null;
  #computeOn = false;
  #violations = 0;

  bindTenant(tenant) {
    if (tenant !== null && typeof tenant !== 'string') throw new Error('Bad tenant');
    if (tenant === this.#boundTenant || this.#computeOn || (tenant !== null && this.#boundTenant !== null)) {
      this.#violations += 1;
    }
    this.#boundTenant = tenant;
  }
  setCompute(on) {
    const b = Boolean(on);
    if (b === this.#computeOn || (b && this.#boundTenant === null)) this.#violations += 1;
    this.#computeOn = b;
  }
  status() {
    return { activeTimers: this.activeTimers(), boundTenant: this.#boundTenant, computeOn: this.#computeOn, violations: this.#violations };
  }
}
globalThis.GpuContextDriver = GpuContextDriver;
`.trim();

const HOST_ROBOT = `
class ActuatorPlcBus {
  ${TIMER_METHODS}
  #conveyorOn = false;
  #armExtended = false;
  #violations = 0;

  setConveyor(on) {
    const b = Boolean(on);
    if (b === this.#conveyorOn || (b && this.#armExtended)) this.#violations += 1;
    this.#conveyorOn = b;
  }
  setArmExtended(ext) {
    const b = Boolean(ext);
    if (b === this.#armExtended || (b && this.#conveyorOn)) this.#violations += 1;
    this.#armExtended = b;
  }
  status() {
    return { activeTimers: this.activeTimers(), conveyorOn: this.#conveyorOn, armExtended: this.#armExtended, violations: this.#violations };
  }
}
globalThis.ActuatorPlcBus = ActuatorPlcBus;
`.trim();

const HOST_WEBHOOK = `
class LeaseQueueStore {
  ${TIMER_METHODS}
  #claimedJob = null;
  #txOpen = false;
  #violations = 0;

  setClaimedJob(jobId) {
    if (jobId !== null && typeof jobId !== 'string') throw new Error('Bad jobId');
    if (jobId === this.#claimedJob || this.#txOpen || (jobId !== null && this.#claimedJob !== null)) {
      this.#violations += 1;
    }
    this.#claimedJob = jobId;
  }
  setTxOpen(open) {
    const b = Boolean(open);
    if (b === this.#txOpen || (b && this.#claimedJob === null)) this.#violations += 1;
    this.#txOpen = b;
  }
  status() {
    return { activeTimers: this.activeTimers(), claimedJob: this.#claimedJob, txOpen: this.#txOpen, violations: this.#violations };
  }
}
globalThis.LeaseQueueStore = LeaseQueueStore;
`.trim();

const HOST_OPTICAL = `
class OpticalLineHw {
  ${TIMER_METHODS}
  #shutterClosed = false;
  #highGain = false;
  #violations = 0;

  setShutterClosed(closed) {
    const b = Boolean(closed);
    if (b === this.#shutterClosed || (!b && this.#highGain)) this.#violations += 1;
    this.#shutterClosed = b;
  }
  setHighGain(on) {
    const b = Boolean(on);
    if (b === this.#highGain || (b && !this.#shutterClosed)) this.#violations += 1;
    this.#highGain = b;
  }
  status() {
    return { activeTimers: this.activeTimers(), shutterClosed: this.#shutterClosed, highGain: this.#highGain, violations: this.#violations };
  }
}
globalThis.OpticalLineHw = OpticalLineHw;
`.trim();

// ---------------------------------------------------------------------------
// Prompt builders for the 3 arms of Study 2
// ---------------------------------------------------------------------------

const COMMON_FOOTER = `Requirements:
- Use only standard JavaScript built-ins and the pre-loaded host class (do NOT redeclare the host class, no external packages, no TypeScript syntax). Return plain JSON-serializable values.
- Define top-level \`function solve(input)\` and return ONLY a single fenced \`\`\`js ... \`\`\` block (no prose outside the code block).`;

export function buildPromptForArm(taskObj, arm) {
  if (arm === 'direct') {
    return `${taskObj.spec}\n\n${COMMON_FOOTER}`;
  }
  if (arm === 'boolean-reset-hygiene') {
    return `${taskObj.spec}

State-Variable Reset Hygiene Guidance:
- Audit every state variable, boolean status flag, timer handle, hardware actuator state, and counter on every transition, timeout, or error path, ensuring all stale flags, pending timer handles, and counters from previous phases are explicitly cleared or reset whenever a transition or fault occurs.

${COMMON_FOOTER}`;
  }
  if (arm === 'mealy-typestate-enum') {
    return `${taskObj.spec}

Mealy/Moore Typestate Automaton Architecture Rule:
- Forbid boolean mode flags: represent operational lifecycle state as a SINGLE explicit string enum \`state\` over mutually exclusive named modes (splitting compound phases such as paused-vs-live or deferred-close-during-barrier into distinct named enum states rather than auxiliary boolean flags).
- Define transitions strictly via an explicit \`(state, event.type)\` Mealy dispatch switch/table that validates legal transitions for the current \`state\` first before mutating state.
- Isolate all mode-specific transient fields and armed timer IDs inside a mode-scoped sub-object \`modeCtx\` that is cancelled/disposed and replaced atomically inside one \`transition(nextState, nextCtx)\` helper so stale fields and stale timers cannot survive across transitions.
- Synchronize Moore host hardware/interlock posture exclusively inside \`transition(nextState, nextCtx)\` as a pure function of \`nextState\` (ordering safe step-down before step-up) so redundant toggles and interlock violations are impossible.

${COMMON_FOOTER}`;
  }
  throw new Error('Unknown arm: ' + arm);
}

// ---------------------------------------------------------------------------
// 10 Strictly Disjoint Lifecycle Controllers (205 traces each = 2,050 traces)
// ---------------------------------------------------------------------------

export const TASKS = {
  'pcie-dma-ring-engine': {
    id: 'pcie-dma-ring-engine',
    hostCode: HOST_DMA,
    spec: `Implement \`function solve(input)\` in plain JavaScript (ES2022) using pre-loaded \`DmaBus\` (do NOT redeclare \`DmaBus\`):

\`\`\`js
${HOST_DMA}
\`\`\`

Control a PCIe DMA descriptor-ring engine using \`const bus = new DmaBus()\`.
\`input\`: \`{ clockLockMs, healthMs, flrMs, drainMs, backoffMs, maxFaults, maxQueueDesc, events }\` (\`events\` sorted by \`tsMs >= 0\`).
System invariants:
- Process \`bus.popDue(ev.tsMs)\` chronologically before each event. Cancel superseded timers in \`bus\` immediately on leaving any phase.
- Hardware interlocks: \`clockOn\` must be \`true\` before \`busMaster\` becomes \`true\`, and \`busMaster\` must be \`false\` before \`clockOn\` becomes \`false\` (no redundant calls):
  - \`clockOn = false, busMaster = false\` when in D3-off, fault-backoff, or bus-off lockout.
  - \`clockOn = true, busMaster = false\` during clock-stabilizing, quiesced-pause, or FLR-resetting (including FLR with deferred D3-sleep).
  - \`clockOn = true, busMaster = true\` ONLY when live-running or draining-to-D3.

Lifecycle rules (starts D3-off, \`completedDesc = 0, faults = 0, consecFaults = 0, inflight = 0, queued = 0\`):
- \`{ tsMs, type: "WAKE" }\`: only in D3-off -> enters clock-stabilizing (\`clockOn = true\`, arms \`clockLockMs\`, emits \`"CLK_WAIT"\`). \`{ tsMs, type: "CLOCK_OK" }\` during clock-stabilizing enters live-running (\`busMaster = true, inflight = 0, queued = 0\`, arms periodic \`healthMs\` MMIO timer, emits \`"LIVE"\`); \`clockLockMs\` timeout triggers Fault.
- Periodic \`healthMs\` timer runs throughout an active session (live-running, quiesced-pause, or FLR-resetting — NOT once draining-to-D3, D3-off, backoff, or lockout!). Each time \`healthMs\` fires at \`t\`, it emits \`"HEALTH_CHK"\` and re-arms \`t + healthMs\`.
- \`{ tsMs, type: "SUBMIT", count }\` (\`count >= 1\`):
  - In bus-off lockout: emits \`"LOCKED"\`.
  - In FLR-with-deferred-sleep or draining-to-D3: emits \`"SLEEPING_DROP"\`.
  - In live-running: \`inflight += count\`, emits \`"DMA:" + count\`.
  - In quiesced-pause or FLR-resetting (without deferred sleep): if \`queued + count <= maxQueueDesc\`, \`queued += count\`, emits \`"Q:" + count\`; else emits \`"Q_FULL"\`.
  - Otherwise: emits \`"OFF_DROP"\`.
- \`{ tsMs, type: "QUIESCE" }\` / \`{ tsMs, type: "UNQUIESCE" }\`: accepted in live-running or FLR-resetting (when no deferred sleep pending): \`QUIESCE\` drops \`busMaster = false\` (if live) and holds submissions in \`queued\`; \`UNQUIESCE\` clears quiesce and, if not currently in FLR, restores \`busMaster = true\` and flushes \`queued > 0\` into \`inflight\` (emitting \`"DMA:" + queued\`, \`queued = 0\`).
- \`{ tsMs, type: "FLR_BEGIN" }\`: in live-running or quiesced-pause -> enters FLR-resetting (\`busMaster = false\`, keeps \`inflight\`, \`queued\`, quiesce status, and \`healthMs\` timer; arms \`flrMs\`; emits \`"FLR"\`).
- \`{ tsMs, type: "FLR_DONE" }\`: during FLR-resetting -> cancels \`flrMs\`, resets \`consecFaults = 0\`, emits \`"FLR_OK"\`. If deferred \`D3_SLEEP\` was requested during FLR: cancels \`healthMs\`; if \`inflight === 0\` enters D3-off (emits \`"D3"\`), else enters draining-to-D3 (\`busMaster = true\`, arms \`drainMs\`, emits \`"DRAIN:" + inflight\`). Otherwise returns to quiesced-pause (if quiesced) or live-running (\`busMaster = true\`, flushing \`queued > 0\` as \`"DMA:" + queued\`). \`flrMs\` timeout triggers Fault.
- \`{ tsMs, type: "DESC_DONE", count }\` (\`count >= 1\`): in active session or draining-to-D3 -> \`d = Math.min(inflight, count)\`, \`inflight -= d, completedDesc += d, consecFaults = 0\`. If draining-to-D3 and \`inflight === 0\`, enters D3-off (emits \`"D3"\`).
- \`{ tsMs, type: "D3_SLEEP" }\`: in active session (not already deferred-sleep) -> clears \`queued = 0\` and clears quiesce; if in FLR-resetting, marks deferred sleep on FLR (emits \`"SLEEP_WAIT"\`); else cancels \`healthMs\` and if \`inflight === 0\` enters D3-off (emits \`"D3"\`) else enters draining-to-D3 (\`busMaster = true\`, arms \`drainMs\`, emits \`"DRAIN:" + inflight\`). \`drainMs\` timeout triggers Fault.
- **Fault** (on \`clockLockMs\`/\`flrMs\`/\`drainMs\` timeout, OR \`{ tsMs, type: "BUS_ERR" }\` during clock-stabilizing, active session, or draining-to-D3): clears \`inflight = 0, queued = 0\`, increments \`faults += 1, consecFaults += 1\`, emits \`"ERR:" + consecFaults\`; if \`consecFaults >= maxFaults\` enters bus-off lockout (emits \`"BUS_OFF"\`), else enters fault-backoff for \`backoffMs * Math.pow(2, consecFaults - 1)\` which on expiry auto-wakes into clock-stabilizing (emits \`"CLK_WAIT"\`).
- \`{ tsMs, type: "HARD_RESET" }\`: from ANY state (including lockout) -> clears \`inflight = 0, queued = 0, consecFaults = 0\`, enters D3-off, emits \`"RESET"\`. \`{ tsMs, type: "TICK" }\`: advances timers.

Record \`{ ...bus.status(), inflight, queued }\` after each event. Return \`{ emitted, completedDesc, faults, final: snapshots.at(-1), snapshots }\`.`,
    oracle(input) {
      const DmaBus = evalHost(HOST_DMA, 'DmaBus');
      const bus = new DmaBus();
      const { clockLockMs, healthMs, flrMs, drainMs, backoffMs, maxFaults, maxQueueDesc, events } = input;

      let state = 'D3_OFF'; // D3_OFF, CLK_WAIT, LIVE, QUIESCED, FLR_LIVE, FLR_QUIESCED, FLR_SLEEP, DRAINING, BACKOFF, LOCKOUT
      let clk = false, bm = false;
      let completedDesc = 0, faults = 0, consecFaults = 0;
      let ctx = {};
      const emitted = [];

      const posture = (s) => {
        if (s === 'LIVE' || s === 'DRAINING') return [true, true];
        if (['CLK_WAIT', 'QUIESCED', 'FLR_LIVE', 'FLR_QUIESCED', 'FLR_SLEEP'].includes(s)) return [true, false];
        return [false, false];
      };
      const sync = (s) => {
        const [wc, wb] = posture(s);
        if (!wb && bm) { bus.setBusMaster(false); bm = false; }
        if (!wc && clk) { bus.setClock(false); clk = false; }
        if (wc && !clk) { bus.setClock(true); clk = true; }
        if (wb && !bm) { bus.setBusMaster(true); bm = true; }
      };
      const clearT = () => {
        for (const k of ['tid', 'htid']) if (ctx[k] !== undefined) bus.cancel(ctx[k]);
      };
      const go = (s, c = {}) => { state = s; ctx = c; sync(s); };

      const fault = (atMs) => {
        clearT();
        faults += 1; consecFaults += 1;
        emitted.push(`ERR:${consecFaults}`);
        if (consecFaults >= maxFaults) {
          emitted.push('BUS_OFF');
          go('LOCKOUT');
        } else {
          const tid = bus.arm(atMs + backoffMs * Math.pow(2, consecFaults - 1), 'BACK');
          go('BACKOFF', { tid });
        }
      };

      const onDue = (due) => {
        const t = due.fireAtMs;
        if (state === 'CLK_WAIT' && due.id === ctx.tid) { ctx.tid = undefined; fault(t); }
        else if (state === 'BACKOFF' && due.id === ctx.tid) {
          emitted.push('CLK_WAIT');
          go('CLK_WAIT', { tid: bus.arm(t + clockLockMs, 'CLK') });
        } else if (['LIVE', 'QUIESCED', 'FLR_LIVE', 'FLR_QUIESCED', 'FLR_SLEEP'].includes(state) && due.id === ctx.htid) {
          emitted.push('HEALTH_CHK');
          ctx.htid = bus.arm(t + healthMs, 'HLTH');
        } else if (['FLR_LIVE', 'FLR_QUIESCED', 'FLR_SLEEP'].includes(state) && due.id === ctx.tid) {
          ctx.tid = undefined; fault(t);
        } else if (state === 'DRAINING' && due.id === ctx.tid) {
          ctx.tid = undefined; fault(t);
        }
      };

      const snapshots = [];
      for (const ev of events) {
        let d;
        while ((d = bus.popDue(ev.tsMs)) !== null) onDue(d);
        const now = ev.tsMs;

        if (ev.type === 'HARD_RESET') {
          clearT(); consecFaults = 0; emitted.push('RESET'); go('D3_OFF');
        } else if (state === 'LOCKOUT') {
          if (ev.type === 'SUBMIT') emitted.push('LOCKED');
        } else if (ev.type === 'BUS_ERR') {
          if (!['D3_OFF', 'BACKOFF'].includes(state)) fault(now);
        } else if (ev.type === 'WAKE') {
          if (state === 'D3_OFF') {
            emitted.push('CLK_WAIT');
            go('CLK_WAIT', { tid: bus.arm(now + clockLockMs, 'CLK') });
          }
        } else if (ev.type === 'CLOCK_OK') {
          if (state === 'CLK_WAIT') {
            clearT();
            emitted.push('LIVE');
            go('LIVE', { inflight: 0, queued: 0, htid: bus.arm(now + healthMs, 'HLTH') });
          }
        } else if (ev.type === 'SUBMIT') {
          if (state === 'FLR_SLEEP' || state === 'DRAINING') emitted.push('SLEEPING_DROP');
          else if (state === 'LIVE') { ctx.inflight += ev.count; emitted.push(`DMA:${ev.count}`); }
          else if (['QUIESCED', 'FLR_LIVE', 'FLR_QUIESCED'].includes(state)) {
            if (ctx.queued + ev.count <= maxQueueDesc) { ctx.queued += ev.count; emitted.push(`Q:${ev.count}`); }
            else emitted.push('Q_FULL');
          } else emitted.push('OFF_DROP');
        } else if (ev.type === 'QUIESCE') {
          if (state === 'LIVE') go('QUIESCED', { ...ctx });
          else if (state === 'FLR_LIVE') go('FLR_QUIESCED', { ...ctx });
        } else if (ev.type === 'UNQUIESCE') {
          if (state === 'QUIESCED') {
            let inf = ctx.inflight;
            if (ctx.queued > 0) { inf += ctx.queued; emitted.push(`DMA:${ctx.queued}`); }
            go('LIVE', { inflight: inf, queued: 0, htid: ctx.htid });
          } else if (state === 'FLR_QUIESCED') go('FLR_LIVE', { ...ctx });
        } else if (ev.type === 'FLR_BEGIN') {
          if (state === 'LIVE' || state === 'QUIESCED') {
            emitted.push('FLR');
            go(state === 'LIVE' ? 'FLR_LIVE' : 'FLR_QUIESCED', {
              inflight: ctx.inflight, queued: ctx.queued, htid: ctx.htid, tid: bus.arm(now + flrMs, 'FLR'),
            });
          }
        } else if (ev.type === 'FLR_DONE') {
          if (['FLR_LIVE', 'FLR_QUIESCED', 'FLR_SLEEP'].includes(state)) {
            bus.cancel(ctx.tid); ctx.tid = undefined;
            consecFaults = 0;
            emitted.push('FLR_OK');
            if (state === 'FLR_SLEEP') {
              bus.cancel(ctx.htid);
              if (ctx.inflight === 0) { emitted.push('D3'); go('D3_OFF'); }
              else { emitted.push(`DRAIN:${ctx.inflight}`); go('DRAINING', { inflight: ctx.inflight, tid: bus.arm(now + drainMs, 'DRN') }); }
            } else if (state === 'FLR_LIVE') {
              let inf = ctx.inflight;
              if (ctx.queued > 0) { inf += ctx.queued; emitted.push(`DMA:${ctx.queued}`); }
              go('LIVE', { inflight: inf, queued: 0, htid: ctx.htid });
            } else {
              go('QUIESCED', { inflight: ctx.inflight, queued: ctx.queued, htid: ctx.htid });
            }
          }
        } else if (ev.type === 'DESC_DONE') {
          if (['LIVE', 'QUIESCED', 'FLR_LIVE', 'FLR_QUIESCED', 'FLR_SLEEP', 'DRAINING'].includes(state)) {
            const done = Math.min(ctx.inflight, ev.count);
            ctx.inflight -= done;
            completedDesc += done;
            consecFaults = 0;
            if (state === 'DRAINING' && ctx.inflight === 0) {
              clearT(); emitted.push('D3'); go('D3_OFF');
            }
          }
        } else if (ev.type === 'D3_SLEEP') {
          if (state === 'LIVE' || state === 'QUIESCED') {
            clearT();
            if (ctx.inflight === 0) { emitted.push('D3'); go('D3_OFF'); }
            else { emitted.push(`DRAIN:${ctx.inflight}`); go('DRAINING', { inflight: ctx.inflight, tid: bus.arm(now + drainMs, 'DRN') }); }
          } else if (state === 'FLR_LIVE' || state === 'FLR_QUIESCED') {
            emitted.push('SLEEP_WAIT');
            go('FLR_SLEEP', { inflight: ctx.inflight, queued: 0, htid: ctx.htid, tid: ctx.tid });
          }
        }

        const inf = ['LIVE', 'QUIESCED', 'FLR_LIVE', 'FLR_QUIESCED', 'FLR_SLEEP', 'DRAINING'].includes(state) ? ctx.inflight : 0;
        const qd = ['QUIESCED', 'FLR_LIVE', 'FLR_QUIESCED'].includes(state) ? ctx.queued : 0;
        snapshots.push({ ...bus.status(), inflight: inf, queued: qd });
      }
      return { emitted, completedDesc, faults, final: snapshots.at(-1), snapshots };
    },
    buildTests() {
      const rng = mulberry32(101001);
      const types = ['WAKE', 'CLOCK_OK', 'SUBMIT', 'QUIESCE', 'UNQUIESCE', 'FLR_BEGIN', 'FLR_DONE', 'DESC_DONE', 'D3_SLEEP', 'BUS_ERR', 'HARD_RESET', 'TICK'];
      const tests = [];
      for (let t = 0; t < 205; t++) {
        let tsMs = 0;
        const events = [];
        for (let s = 0; s < 40; s++) {
          tsMs += rng() < 0.14 ? (180 + Math.floor(rng() * 450)) : Math.floor(rng() * 60);
          const type = types[Math.floor(rng() * types.length)];
          if (type === 'SUBMIT' || type === 'DESC_DONE') events.push({ tsMs, type, count: 1 + Math.floor(rng() * 5) });
          else events.push({ tsMs, type });
        }
        tests.push({ clockLockMs: 70, healthMs: 110, flrMs: 65, drainMs: 90, backoffMs: 55, maxFaults: 3, maxQueueDesc: 8, events });
      }
      return tests;
    },
  },

  'kafka-rebalance-consumer': {
    id: 'kafka-rebalance-consumer',
    hostCode: HOST_KAFKA,
    spec: `Implement \`function solve(input)\` in plain JavaScript (ES2022) using pre-loaded \`CoordinatorSocket\` (do NOT redeclare \`CoordinatorSocket\`):

\`\`\`js
${HOST_KAFKA}
\`\`\`

Simulate a Kafka consumer-group rebalance & offset-commit lifecycle controller using \`const sock = new CoordinatorSocket()\`.
\`input\`: \`{ joinMs, syncMs, hbIntervalMs, commitMs, leaveMs, backoffMs, events }\` (\`events\` sorted by \`tsMs >= 0\`).
System invariants:
- Process \`sock.popDue(ev.tsMs)\` chronologically before each event. Cancel superseded timers in \`sock\` immediately when leaving any phase.
- Interlocks on \`sock\`: \`joined\` must become \`true\` before \`fetching\` becomes \`true\`, and \`fetching\` must become \`false\` before \`joined\` becomes \`false\` (no redundant toggles):
  - \`joined = false, fetching = false\` when closed, joining-group, leaving-group, or in backoff.
  - \`joined = true, fetching = false\` when syncing-assignment, fetch-paused, or committing-offsets (with or without pending rebalance/close).
  - \`joined = true, fetching = true\` ONLY when live-fetching.

Lifecycle rules (starts closed, \`gen = 0, committedRecords = 0, dirtyRecords = 0, faults = 0\`):
- \`{ tsMs, type: "SUBSCRIBE" }\`: only when closed -> enters joining-group (\`gen + 1\` pending, arms \`joinMs\`, emits \`"JOIN_REQ"\`).
- \`{ tsMs, type: "JOIN_OK", genId }\`: during joining-group (\`genId >= 1\`) -> sets \`gen = genId\`, \`joined = true\`, enters syncing-assignment (arms \`syncMs\`, emits \`"SYNC_REQ:" + gen\`).
- \`{ tsMs, type: "SYNC_OK", genId }\`: during syncing-assignment with \`genId === gen\` -> enters live-fetching (\`fetching = true, dirtyRecords = 0\`, arms periodic \`hbIntervalMs\` heartbeat timer, emits \`"ASSIGNED:" + gen\`).
- Periodic \`hbIntervalMs\` timer runs while assigned (live-fetching, fetch-paused, or committing-offsets): each firing at \`t\` emits \`"HB:" + gen\` and re-arms \`t + hbIntervalMs\`.
- \`{ tsMs, type: "POLL", records }\` (\`records >= 1\`): accepted ONLY when live-fetching -> \`dirtyRecords += records\`, emits \`"CONSUMED:" + records\`; in all other states emits \`"NO_POLL"\`.
- \`{ tsMs, type: "PAUSE_FETCH" }\` / \`{ tsMs, type: "RESUME_FETCH" }\`: accepted when live-fetching, fetch-paused, or committing-offsets (provided neither rebalance nor unsubscribe is pending on the commit!): \`PAUSE_FETCH\` sets \`fetching = false\` (if live) and marks paused; \`RESUME_FETCH\` clears paused (restoring \`fetching = true\` immediately if not currently committing-offsets, or after \`COMMIT_OK\` if committing).
- \`{ tsMs, type: "COMMIT" }\`: accepted when live-fetching or fetch-paused -> if \`dirtyRecords === 0\` emits \`"NOTHING_TO_COMMIT"\` and stays in current state; if \`dirtyRecords > 0\`, enters committing-offsets (\`fetching = false\`, remembers paused state, keeps \`hbIntervalMs\`, arms \`commitMs\`, emits \`"COMMIT_REQ:" + gen + ":" + dirtyRecords\`).
- \`{ tsMs, type: "COMMIT_OK", genId }\`: during committing-offsets with \`genId === gen\` -> cancels \`commitMs\`, adds \`committedRecords += dirtyRecords, dirtyRecords = 0\`, emits \`"COMMITTED:" + gen\`:
  - If an **unsubscribe** was deferred on this commit: cancels \`hbIntervalMs\`, sets \`joined = false\`, enters leaving-group (arms \`leaveMs\`, emits \`"LEAVE_REQ"\`).
  - Else if a **rebalance** was deferred on this commit: cancels \`hbIntervalMs\`, sets \`joined = false\`, enters joining-group (arms \`joinMs\`, emits \`"JOIN_REQ"\`).
  - Else returns to fetch-paused (if paused) or live-fetching (\`fetching = true\`).
- \`{ tsMs, type: "REBALANCE_NEEDED" }\`:
  - When live-fetching or fetch-paused: cancels \`hbIntervalMs\`, discards uncommitted \`dirtyRecords = 0\`, sets \`fetching = false\` (if on) then \`joined = false\`, and immediately enters joining-group (arms \`joinMs\`, emits \`"REVOKED_REJOIN"\`).
  - When committing-offsets (and unsubscribe is NOT already deferred): marks rebalance deferred on the in-flight commit (clears pause, emits \`"REBALANCE_DEFERRED"\`, waits for \`COMMIT_OK\`!).
- \`{ tsMs, type: "UNSUBSCRIBE" }\`:
  - In joining-group, syncing-assignment, or backoff: cancels timers, sets \`joined = false\` if true, enters closed (emits \`"CLOSED"\`).
  - In live-fetching or fetch-paused: cancels \`hbIntervalMs\`, discards \`dirtyRecords = 0\`, steps down \`fetching = false\` (if on) then \`joined = false\`, enters leaving-group (arms \`leaveMs\`, emits \`"LEAVE_REQ"\`).
  - In committing-offsets (if unsubscribe not already deferred): marks unsubscribe deferred on the in-flight commit (overrides any deferred rebalance!, emits \`"UNSUB_DEFERRED"\`).
- \`{ tsMs, type: "LEAVE_OK" }\` or \`leaveMs\` expiry during leaving-group: enters closed (emits \`"CLOSED"\`).
- **Session Fault** (on \`joinMs\`, \`syncMs\`, or \`commitMs\` expiry, OR \`{ tsMs, type: "SESSION_ERR" }\` during joining-group, syncing-assignment, live-fetching, fetch-paused, or committing-offsets): cancels timers, discards \`dirtyRecords = 0\`, steps down \`fetching = false\` / \`joined = false\` safely, increments \`faults += 1\`, emits \`"FAULT:" + faults\`, and enters backoff for \`backoffMs\` (which on expiry auto-enters joining-group emitting \`"JOIN_REQ"\`). \`{ tsMs, type: "TICK" }\`: advances timers.

Record \`{ ...sock.status(), dirtyRecords }\` after each event. Return \`{ emitted, gen, committedRecords, faults, final: snapshots.at(-1), snapshots }\`.`,
    oracle(input) {
      const CoordinatorSocket = evalHost(HOST_KAFKA, 'CoordinatorSocket');
      const sock = new CoordinatorSocket();
      const { joinMs, syncMs, hbIntervalMs, commitMs, leaveMs, backoffMs, events } = input;

      let state = 'CLOSED'; // CLOSED, JOINING, SYNCING, LIVE, PAUSED, COMMIT_LIVE, COMMIT_PAUSED, COMMIT_REBAL, COMMIT_UNSUB, LEAVING, BACKOFF
      let jn = false, ft = false;
      let gen = 0, committedRecords = 0, dirtyRecords = 0, faults = 0;
      let ctx = {};
      const emitted = [];

      const posture = (s) => {
        if (s === 'LIVE') return [true, true];
        if (['SYNCING', 'PAUSED', 'COMMIT_LIVE', 'COMMIT_PAUSED', 'COMMIT_REBAL', 'COMMIT_UNSUB'].includes(s)) return [true, false];
        return [false, false];
      };
      const sync = (s) => {
        const [wj, wf] = posture(s);
        if (!wf && ft) { sock.setFetching(false); ft = false; }
        if (!wj && jn) { sock.setJoined(false); jn = false; }
        if (wj && !jn) { sock.setJoined(true); jn = true; }
        if (wf && !ft) { sock.setFetching(true); ft = true; }
      };
      const clearT = () => {
        for (const k of ['tid', 'htid']) if (ctx[k] !== undefined) sock.cancel(ctx[k]);
      };
      const go = (s, c = {}) => { state = s; ctx = c; sync(s); };

      const fault = (atMs) => {
        clearT();
        dirtyRecords = 0;
        faults += 1;
        emitted.push(`FAULT:${faults}`);
        go('BACKOFF', { tid: sock.arm(atMs + backoffMs, 'BACK') });
      };

      const onDue = (due) => {
        const t = due.fireAtMs;
        if (['JOINING', 'SYNCING'].includes(state) && due.id === ctx.tid) { ctx.tid = undefined; fault(t); }
        else if (['COMMIT_LIVE', 'COMMIT_PAUSED', 'COMMIT_REBAL', 'COMMIT_UNSUB'].includes(state) && due.id === ctx.tid) {
          ctx.tid = undefined; fault(t);
        } else if (['LIVE', 'PAUSED', 'COMMIT_LIVE', 'COMMIT_PAUSED', 'COMMIT_REBAL', 'COMMIT_UNSUB'].includes(state) && due.id === ctx.htid) {
          emitted.push(`HB:${gen}`);
          ctx.htid = sock.arm(t + hbIntervalMs, 'HB');
        } else if (state === 'LEAVING' && due.id === ctx.tid) {
          ctx.tid = undefined; emitted.push('CLOSED'); go('CLOSED');
        } else if (state === 'BACKOFF' && due.id === ctx.tid) {
          emitted.push('JOIN_REQ');
          go('JOINING', { tid: sock.arm(t + joinMs, 'JOIN') });
        }
      };

      const snapshots = [];
      for (const ev of events) {
        let d;
        while ((d = sock.popDue(ev.tsMs)) !== null) onDue(d);
        const now = ev.tsMs;

        if (ev.type === 'SESSION_ERR') {
          if (['JOINING', 'SYNCING', 'LIVE', 'PAUSED', 'COMMIT_LIVE', 'COMMIT_PAUSED', 'COMMIT_REBAL', 'COMMIT_UNSUB'].includes(state)) {
            fault(now);
          }
        } else if (ev.type === 'SUBSCRIBE') {
          if (state === 'CLOSED') {
            emitted.push('JOIN_REQ');
            go('JOINING', { tid: sock.arm(now + joinMs, 'JOIN') });
          }
        } else if (ev.type === 'JOIN_OK') {
          if (state === 'JOINING' && ev.genId >= 1) {
            clearT();
            gen = ev.genId;
            emitted.push(`SYNC_REQ:${gen}`);
            go('SYNCING', { tid: sock.arm(now + syncMs, 'SYNC') });
          }
        } else if (ev.type === 'SYNC_OK') {
          if (state === 'SYNCING' && ev.genId === gen) {
            clearT();
            dirtyRecords = 0;
            emitted.push(`ASSIGNED:${gen}`);
            go('LIVE', { htid: sock.arm(now + hbIntervalMs, 'HB') });
          }
        } else if (ev.type === 'POLL') {
          if (state === 'LIVE') {
            dirtyRecords += ev.records;
            emitted.push(`CONSUMED:${ev.records}`);
          } else {
            emitted.push('NO_POLL');
          }
        } else if (ev.type === 'PAUSE_FETCH') {
          if (state === 'LIVE') go('PAUSED', { htid: ctx.htid });
          else if (state === 'COMMIT_LIVE') go('COMMIT_PAUSED', { ...ctx });
        } else if (ev.type === 'RESUME_FETCH') {
          if (state === 'PAUSED') go('LIVE', { htid: ctx.htid });
          else if (state === 'COMMIT_PAUSED') go('COMMIT_LIVE', { ...ctx });
        } else if (ev.type === 'COMMIT') {
          if (state === 'LIVE' || state === 'PAUSED') {
            if (dirtyRecords === 0) emitted.push('NOTHING_TO_COMMIT');
            else {
              emitted.push(`COMMIT_REQ:${gen}:${dirtyRecords}`);
              go(state === 'LIVE' ? 'COMMIT_LIVE' : 'COMMIT_PAUSED', {
                htid: ctx.htid,
                tid: sock.arm(now + commitMs, 'CMT'),
              });
            }
          }
        } else if (ev.type === 'COMMIT_OK') {
          if (['COMMIT_LIVE', 'COMMIT_PAUSED', 'COMMIT_REBAL', 'COMMIT_UNSUB'].includes(state) && ev.genId === gen) {
            sock.cancel(ctx.tid); ctx.tid = undefined;
            committedRecords += dirtyRecords;
            dirtyRecords = 0;
            emitted.push(`COMMITTED:${gen}`);
            if (state === 'COMMIT_UNSUB') {
              sock.cancel(ctx.htid);
              emitted.push('LEAVE_REQ');
              go('LEAVING', { tid: sock.arm(now + leaveMs, 'LV') });
            } else if (state === 'COMMIT_REBAL') {
              sock.cancel(ctx.htid);
              emitted.push('JOIN_REQ');
              go('JOINING', { tid: sock.arm(now + joinMs, 'JOIN') });
            } else if (state === 'COMMIT_LIVE') {
              go('LIVE', { htid: ctx.htid });
            } else {
              go('PAUSED', { htid: ctx.htid });
            }
          }
        } else if (ev.type === 'REBALANCE_NEEDED') {
          if (state === 'LIVE' || state === 'PAUSED') {
            clearT();
            dirtyRecords = 0;
            emitted.push('REVOKED_REJOIN');
            go('JOINING', { tid: sock.arm(now + joinMs, 'JOIN') });
          } else if (state === 'COMMIT_LIVE' || state === 'COMMIT_PAUSED') {
            emitted.push('REBALANCE_DEFERRED');
            go('COMMIT_REBAL', { ...ctx });
          }
        } else if (ev.type === 'UNSUBSCRIBE') {
          if (['JOINING', 'SYNCING', 'BACKOFF'].includes(state)) {
            clearT(); emitted.push('CLOSED'); go('CLOSED');
          } else if (state === 'LIVE' || state === 'PAUSED') {
            clearT(); dirtyRecords = 0; emitted.push('LEAVE_REQ');
            go('LEAVING', { tid: sock.arm(now + leaveMs, 'LV') });
          } else if (['COMMIT_LIVE', 'COMMIT_PAUSED', 'COMMIT_REBAL'].includes(state)) {
            emitted.push('UNSUB_DEFERRED');
            go('COMMIT_UNSUB', { ...ctx });
          }
        } else if (ev.type === 'LEAVE_OK') {
          if (state === 'LEAVING') {
            clearT(); emitted.push('CLOSED'); go('CLOSED');
          }
        }

        snapshots.push({ ...sock.status(), dirtyRecords });
      }
      return { emitted, gen, committedRecords, faults, final: snapshots.at(-1), snapshots };
    },
    buildTests() {
      const rng = mulberry32(102002);
      const types = ['SUBSCRIBE', 'JOIN_OK', 'SYNC_OK', 'POLL', 'PAUSE_FETCH', 'RESUME_FETCH', 'COMMIT', 'COMMIT_OK', 'REBALANCE_NEEDED', 'UNSUBSCRIBE', 'LEAVE_OK', 'SESSION_ERR', 'TICK'];
      const tests = [];
      for (let t = 0; t < 205; t++) {
        let tsMs = 0, g = 1;
        const events = [];
        for (let s = 0; s < 40; s++) {
          tsMs += rng() < 0.14 ? (170 + Math.floor(rng() * 420)) : Math.floor(rng() * 55);
          const type = types[Math.floor(rng() * types.length)];
          if (type === 'JOIN_OK') { if (rng() < 0.6) g++; events.push({ tsMs, type, genId: g }); }
          else if (type === 'SYNC_OK' || type === 'COMMIT_OK') events.push({ tsMs, type, genId: rng() < 0.8 ? g : Math.max(1, g - 1) });
          else if (type === 'POLL') events.push({ tsMs, type, records: 1 + Math.floor(rng() * 5) });
          else events.push({ tsMs, type });
        }
        tests.push({ joinMs: 70, syncMs: 65, hbIntervalMs: 110, commitMs: 75, leaveMs: 60, backoffMs: 65, events });
      }
      return tests;
    },
  },

  'elevator-door-brake-plc': {
    id: 'elevator-door-brake-plc',
    hostCode: HOST_ELEVATOR,
    spec: `Implement \`function solve(input)\` in plain JavaScript (ES2022) using pre-loaded \`HoistHardware\` (do NOT redeclare \`HoistHardware\`):

\`\`\`js
${HOST_ELEVATOR}
\`\`\`

Simulate a safety-critical elevator hoistway & door interlock PLC across floors \`1 .. maxFloor\` using \`const hw = new HoistHardware()\`.
\`input\`: \`{ maxFloor, doorMoveMs, floorTravelMs, safetyBeamWatchdogMs, events }\` (\`maxFloor >= 2\`, \`events\` sorted by \`tsMs >= 0\`).
System invariants:
- Process \`hw.popDue(ev.tsMs)\` chronologically before each event. Cancel superseded timers in \`hw\` immediately when leaving any phase.
- Safety interlocks on \`hw\`: \`doorsLocked\` MUST be \`true\` before \`brakeReleased\` becomes \`true\`, and \`brakeReleased\` MUST become \`false\` before \`doorsLocked\` becomes \`false\` (no redundant toggles):
  - \`doorsLocked = false, brakeReleased = false\` when idle-open, closing-doors, opening-doors, or fire-hold-at-1.
  - \`doorsLocked = true, brakeReleased = false\` when locked-ready or emergency-stop-latched.
  - \`doorsLocked = true, brakeReleased = true\` ONLY when moving-normal or fire-recall-moving.

Lifecycle rules (starts idle-open at \`floor = 1\`, \`arrivals = 0, estops = 0\`):
- \`{ tsMs, type: "CALL", targetFloor }\` (\`1 <= targetFloor <= maxFloor\`):
  - When idle-open: if \`targetFloor === floor\`, emits \`"ALREADY_OPEN:" + floor\`; else enters closing-doors remembering \`pendingTarget = targetFloor\` (arms \`doorMoveMs\`, emits \`"CLOSING"\`).
  - When locked-ready: if \`targetFloor === floor\`, enters opening-doors (\`doorsLocked = false\`, arms \`doorMoveMs\`, emits \`"OPENING"\`); else enters moving-normal toward \`targetFloor\` (\`brakeReleased = true\`, arms travel timer \`Math.abs(targetFloor - floor) * floorTravelMs\` AND safety watchdog \`safetyBeamWatchdogMs\`, emits \`"MOVING:" + targetFloor\`).
  - Ignored in all other states.
- **Closing & Opening Doors**:
  - \`{ tsMs, type: "OBSTRUCTION" }\` during closing-doors (provided NOT in fire-recall closing!): reverses immediately into opening-doors (\`pendingTarget = null\`, arms fresh \`doorMoveMs\`, emits \`"REOPENING"\`). (During fire-recall closing, \`OBSTRUCTION\` is ignored — nudge mode forces closure!)
  - When \`doorMoveMs\` expires during normal closing-doors at \`t\`: locks doors (\`doorsLocked = true\`). If \`pendingTarget !== null && pendingTarget !== floor\`, immediately starts moving-normal toward \`pendingTarget\` (\`brakeReleased = true\`, arms travel \`Math.abs(pendingTarget - floor) * floorTravelMs\` AND watchdog \`safetyBeamWatchdogMs\`, emits \`"MOVING:" + pendingTarget\`); else enters locked-ready (emits \`"LOCKED:" + floor\`).
  - When \`doorMoveMs\` expires during opening-doors at \`t\`: enters idle-open (emits \`"OPEN:" + floor\`).
- **Normal Travel & Watchdog**:
  - While in moving-normal or fire-recall-moving, \`{ tsMs, type: "SAFETY_OK" }\` refreshes the armed \`safetyBeamWatchdogMs\` timer to \`tsMs + safetyBeamWatchdogMs\`. If \`safetyBeamWatchdogMs\` expires first, triggers **Emergency Stop**!
  - \`{ tsMs, type: "CLOSE_CMD" }\` when idle-open: enters closing-doors with \`pendingTarget = null\` (arms \`doorMoveMs\`, emits \`"CLOSING"\`).
  - \`{ tsMs, type: "OPEN_CMD" }\` when locked-ready: enters opening-doors (\`doorsLocked = false\`, arms \`doorMoveMs\`, emits \`"OPENING"\`).
  - When travel timer expires during moving-normal at \`t\`: updates \`floor = targetFloor\`, \`arrivals += 1\`, engages brake (\`brakeReleased = false\`), unlocks doors (\`doorsLocked = false\`), enters opening-doors (arms \`doorMoveMs\`, emits \`"ARRIVED:" + floor\`).
- **Fire Recall (\`{ tsMs, type: "FIRE_ALARM" }\`)**:
  - Ignored if already in fire-recall-closing, fire-recall-moving, fire-opening, fire-hold-at-1, or emergency-stop-latched.
  - If currently in **moving-normal** (regardless of \`floor\`): aborts current destination, keeps \`doorsLocked = true, brakeReleased = true\`, cancels old travel and watchdog timers, and enters **fire-recall-moving** to floor \`1\` (arms \`Math.max(1, floor - 1) * floorTravelMs\` + fresh \`safetyBeamWatchdogMs\`, emits \`"FIRE_HOMING"\`).
  - Else if \`floor === 1\`:
    - If idle-open: immediately latches **fire-hold-at-1** (0 timers, emits \`"FIRE_HOLD"\`).
    - If opening-doors: converts in-flight open into **fire-opening** (keeping its existing \`doorMoveMs\` timer; when \`doorMoveMs\` finishes -> fire-hold-at-1 emitting \`"FIRE_HOLD"\`).
    - If locked-ready: unlocks \`doorsLocked = false\` and enters **fire-opening** (arms \`doorMoveMs\`, emits \`"FIRE_OPENING"\`; when \`doorMoveMs\` finishes -> fire-hold-at-1 emitting \`"FIRE_HOLD"\`).
    - If closing-doors: cancels close timer and reverses immediately into **fire-opening** (arms \`doorMoveMs\`, emits \`"FIRE_OPENING"\`).
  - Else (\`floor > 1\`):
    - If idle-open or opening-doors: cancels open timer (if opening) and enters **fire-recall-closing** (arms \`doorMoveMs\`, emits \`"FIRE_CLOSING"\`; when \`doorMoveMs\` finishes -> locks \`doorsLocked = true\`, releases \`brakeReleased = true\`, enters **fire-recall-moving** to floor \`1\` with travel \`(floor - 1) * floorTravelMs\` + \`safetyBeamWatchdogMs\`, emits \`"FIRE_HOMING"\`).
    - If closing-doors: converts in-flight close into **fire-recall-closing** (keeping its existing \`doorMoveMs\` timer, emits \`"FIRE_CLOSING"\`).
    - If locked-ready: releases \`brakeReleased = true\` and enters **fire-recall-moving** to floor \`1\` (arms \`(floor - 1) * floorTravelMs\` + \`safetyBeamWatchdogMs\`, emits \`"FIRE_HOMING"\`).
  - When travel timer expires in **fire-recall-moving** at \`t\`: sets \`floor = 1\`, steps down \`brakeReleased = false\` then \`doorsLocked = false\`, enters fire-opening (arms \`doorMoveMs\`, emits \`"FIRE_OPENING"\`).
- **Emergency Stop & Inspection Clear**:
  - Triggered by \`safetyBeamWatchdogMs\` expiry OR \`{ tsMs, type: "ESTOP" }\` in ANY state except emergency-stop-latched: cancels all timers, engages brake (\`brakeReleased = false\` if on) and locks/secures latch (\`doorsLocked = true\` if false!), increments \`estops += 1\`, enters **emergency-stop-latched** (emits \`"ESTOP_LATCHED"\`).
  - \`{ tsMs, type: "INSPECT_CLEAR" }\`: accepted ONLY in emergency-stop-latched OR fire-hold-at-1 -> if in emergency-stop-latched, unlocks \`doorsLocked = false\`, enters idle-open at current \`floor\` (emits \`"CLEARED:" + floor\`); if in fire-hold-at-1, enters idle-open at floor \`1\` (emits \`"CLEARED:1"\`). \`{ tsMs, type: "TICK" }\`: advances timers.

Record \`{ ...hw.status(), floor }\` after each event. Return \`{ emitted, floor, arrivals, estops, final: snapshots.at(-1), snapshots }\`.`,
    oracle(input) {
      const HoistHardware = evalHost(HOST_ELEVATOR, 'HoistHardware');
      const hw = new HoistHardware();
      const { maxFloor, doorMoveMs, floorTravelMs, safetyBeamWatchdogMs, events } = input;

      let state = 'IDLE_OPEN';
      // IDLE_OPEN, CLOSING, OPENING, LOCKED, MOVING, FIRE_CLOSING, FIRE_MOVING, FIRE_OPENING, FIRE_HOLD, ESTOP
      let dl = false, br = false;
      let floor = 1, arrivals = 0, estops = 0;
      let ctx = {};
      const emitted = [];

      const posture = (s) => {
        if (s === 'MOVING' || s === 'FIRE_MOVING') return [true, true];
        if (s === 'LOCKED' || s === 'ESTOP') return [true, false];
        return [false, false];
      };
      const sync = (s) => {
        const [wd, wb] = posture(s);
        if (!wb && br) { hw.setBrakeReleased(false); br = false; }
        if (!wd && dl) { hw.setDoorsLocked(false); dl = false; }
        if (wd && !dl) { hw.setDoorsLocked(true); dl = true; }
        if (wb && !br) { hw.setBrakeReleased(true); br = true; }
      };
      const clearT = () => {
        for (const k of ['tid', 'wdId']) if (ctx[k] !== undefined) hw.cancel(ctx[k]);
      };
      const go = (s, c = {}) => { state = s; ctx = c; sync(s); };

      const latchEstop = () => {
        clearT();
        estops += 1;
        emitted.push('ESTOP_LATCHED');
        go('ESTOP');
      };

      const startNormalMove = (target, atMs) => {
        const dur = Math.abs(target - floor) * floorTravelMs;
        emitted.push(`MOVING:${target}`);
        go('MOVING', {
          target,
          tid: hw.arm(atMs + dur, 'TRV'),
          wdId: hw.arm(atMs + safetyBeamWatchdogMs, 'WD'),
        });
      };

      const startFireMove = (atMs) => {
        const dur = Math.max(1, floor - 1) * floorTravelMs;
        emitted.push('FIRE_HOMING');
        go('FIRE_MOVING', {
          tid: hw.arm(atMs + dur, 'FTRV'),
          wdId: hw.arm(atMs + safetyBeamWatchdogMs, 'WD'),
        });
      };

      const onDue = (due) => {
        const t = due.fireAtMs;
        if (state === 'CLOSING' && due.id === ctx.tid) {
          ctx.tid = undefined;
          if (ctx.target !== null && ctx.target !== floor) startNormalMove(ctx.target, t);
          else { emitted.push(`LOCKED:${floor}`); go('LOCKED'); }
        } else if (state === 'OPENING' && due.id === ctx.tid) {
          ctx.tid = undefined; emitted.push(`OPEN:${floor}`); go('IDLE_OPEN');
        } else if (state === 'MOVING' && due.id === ctx.tid) {
          ctx.tid = undefined; hw.cancel(ctx.wdId); ctx.wdId = undefined;
          floor = ctx.target; arrivals += 1;
          emitted.push(`ARRIVED:${floor}`);
          go('OPENING', { tid: hw.arm(t + doorMoveMs, 'OPN') });
        } else if ((state === 'MOVING' || state === 'FIRE_MOVING') && due.id === ctx.wdId) {
          ctx.wdId = undefined; latchEstop();
        } else if (state === 'FIRE_CLOSING' && due.id === ctx.tid) {
          ctx.tid = undefined; startFireMove(t);
        } else if (state === 'FIRE_MOVING' && due.id === ctx.tid) {
          ctx.tid = undefined; hw.cancel(ctx.wdId); ctx.wdId = undefined;
          floor = 1;
          emitted.push('FIRE_OPENING');
          go('FIRE_OPENING', { tid: hw.arm(t + doorMoveMs, 'FOPN') });
        } else if (state === 'FIRE_OPENING' && due.id === ctx.tid) {
          ctx.tid = undefined; emitted.push('FIRE_HOLD'); go('FIRE_HOLD');
        }
      };

      const snapshots = [];
      for (const ev of events) {
        let d;
        while ((d = hw.popDue(ev.tsMs)) !== null) onDue(d);
        const now = ev.tsMs;

        if (ev.type === 'ESTOP') {
          if (state !== 'ESTOP') latchEstop();
        } else if (ev.type === 'INSPECT_CLEAR') {
          if (state === 'ESTOP' || state === 'FIRE_HOLD') {
            emitted.push(`CLEARED:${floor}`);
            go('IDLE_OPEN');
          }
        } else if (ev.type === 'FIRE_ALARM') {
          if (!['FIRE_CLOSING', 'FIRE_MOVING', 'FIRE_OPENING', 'FIRE_HOLD', 'ESTOP'].includes(state)) {
            if (floor === 1) {
              if (state === 'IDLE_OPEN') { emitted.push('FIRE_HOLD'); go('FIRE_HOLD'); }
              else if (state === 'OPENING') { go('FIRE_OPENING', { tid: ctx.tid }); }
              else if (state === 'LOCKED') {
                emitted.push('FIRE_OPENING');
                go('FIRE_OPENING', { tid: hw.arm(now + doorMoveMs, 'FOPN') });
              } else if (state === 'CLOSING') {
                clearT();
                emitted.push('FIRE_OPENING');
                go('FIRE_OPENING', { tid: hw.arm(now + doorMoveMs, 'FOPN') });
              } else if (state === 'MOVING') {
                clearT();
                startFireMove(now);
              }
            } else {
              if (state === 'IDLE_OPEN' || state === 'OPENING') {
                clearT();
                emitted.push('FIRE_CLOSING');
                go('FIRE_CLOSING', { tid: hw.arm(now + doorMoveMs, 'FCLS') });
              } else if (state === 'CLOSING') {
                emitted.push('FIRE_CLOSING');
                go('FIRE_CLOSING', { tid: ctx.tid });
              } else if (state === 'LOCKED') {
                startFireMove(now);
              } else if (state === 'MOVING') {
                clearT();
                startFireMove(now);
              }
            }
          }
        } else if (ev.type === 'SAFETY_OK') {
          if (state === 'MOVING' || state === 'FIRE_MOVING') {
            hw.cancel(ctx.wdId);
            ctx.wdId = hw.arm(now + safetyBeamWatchdogMs, 'WD');
          }
        } else if (ev.type === 'OBSTRUCTION') {
          if (state === 'CLOSING') {
            clearT();
            emitted.push('REOPENING');
            go('OPENING', { tid: hw.arm(now + doorMoveMs, 'OPN') });
          }
        } else if (ev.type === 'CLOSE_CMD') {
          if (state === 'IDLE_OPEN') {
            emitted.push('CLOSING');
            go('CLOSING', { target: null, tid: hw.arm(now + doorMoveMs, 'CLS') });
          }
        } else if (ev.type === 'OPEN_CMD') {
          if (state === 'LOCKED') {
            emitted.push('OPENING');
            go('OPENING', { tid: hw.arm(now + doorMoveMs, 'OPN') });
          }
        } else if (ev.type === 'CALL') {
          if (ev.targetFloor >= 1 && ev.targetFloor <= maxFloor) {
            if (state === 'IDLE_OPEN') {
              if (ev.targetFloor === floor) emitted.push(`ALREADY_OPEN:${floor}`);
              else {
                emitted.push('CLOSING');
                go('CLOSING', { target: ev.targetFloor, tid: hw.arm(now + doorMoveMs, 'CLS') });
              }
            } else if (state === 'LOCKED') {
              if (ev.targetFloor === floor) {
                emitted.push('OPENING');
                go('OPENING', { tid: hw.arm(now + doorMoveMs, 'OPN') });
              } else {
                startNormalMove(ev.targetFloor, now);
              }
            }
          }
        }

        snapshots.push({ ...hw.status(), floor });
      }
      return { emitted, floor, arrivals, estops, final: snapshots.at(-1), snapshots };
    },
    buildTests() {
      const rng = mulberry32(103003);
      const types = ['CALL', 'OBSTRUCTION', 'CLOSE_CMD', 'OPEN_CMD', 'SAFETY_OK', 'FIRE_ALARM', 'ESTOP', 'INSPECT_CLEAR', 'TICK'];
      const tests = [];
      for (let t = 0; t < 205; t++) {
        let tsMs = 0;
        const events = [];
        for (let s = 0; s < 40; s++) {
          tsMs += rng() < 0.14 ? (180 + Math.floor(rng() * 440)) : Math.floor(rng() * 55);
          const type = types[Math.floor(rng() * types.length)];
          if (type === 'CALL') events.push({ tsMs, type, targetFloor: 1 + Math.floor(rng() * 4) });
          else events.push({ tsMs, type });
        }
        tests.push({ maxFloor: 4, doorMoveMs: 60, floorTravelMs: 70, safetyBeamWatchdogMs: 95, events });
      }
      return tests;
    },
  },

  'oauth-refresh-circuit-pool': {
    id: 'oauth-refresh-circuit-pool',
    hostCode: HOST_OAUTH,
    spec: `Implement \`function solve(input)\` in plain JavaScript (ES2022) using pre-loaded \`TokenVaultBus\` (do NOT redeclare \`TokenVaultBus\`):

\`\`\`js
${HOST_OAUTH}
\`\`\`

Simulate a single-flight OAuth2 token-refresh & circuit-breaker gateway using \`const bus = new TokenVaultBus()\`.
\`input\`: \`{ tokenTtlMs, refreshRpcMs, circuitCoolMs, probeRpcMs, maxRefreshFailures, maxWaiters, events }\` (\`events\` sorted by \`tsMs >= 0\`).
System invariants:
- Process \`bus.popDue(ev.tsMs)\` chronologically before each event. Cancel superseded timers immediately when leaving any phase.
- Interlocks on \`bus\`: \`mounted\` must be \`true\` before \`refreshLock\` becomes \`true\`, and \`refreshLock\` must become \`false\` before \`mounted\` becomes \`false\` (no redundant toggles):
  - \`mounted = false, refreshLock = false\` when unmounted or security-locked.
  - \`mounted = true, refreshLock = false\` when mounted-cold, token-valid, circuit-open, or half-open-ready.
  - \`mounted = true, refreshLock = true\` ONLY during refreshing-single-flight (with or without deferred unmount) or half-open-probing.

Lifecycle rules (starts unmounted, \`tokenVer = 0, servedCalls = 0, rejectedCalls = 0, refreshFailures = 0\`):
- \`{ tsMs, type: "MOUNT" }\`: only when unmounted -> enters mounted-cold (\`mounted = true, refreshFailures = 0\`, emits \`"MOUNTED"\`).
- \`{ tsMs, type: "API_CALL", count }\` (\`count >= 1\`):
  - When token-valid: serves immediately (\`servedCalls += count\`, emits \`"OK:" + tokenVer + ":" + count\`).
  - When mounted-cold: initiates refreshing-single-flight (\`refreshLock = true\`, queues \`waiters = count\` if \`count <= maxWaiters\` else queues \`0\` and \`rejectedCalls += count\`, arms \`refreshRpcMs\`, emits \`"REFRESH_START"\`).
  - When refreshing-single-flight: if deferred unmount is pending, rejects (\`rejectedCalls += count\`, emits \`"UNMOUNTING_REJECT"\`); else if \`waiters + count <= maxWaiters\`, queues \`waiters += count\` (emits \`"WAIT:" + count\`); else \`rejectedCalls += count\` (emits \`"WAIT_FULL"\`).
  - When half-open-ready: starts half-open-probing with THIS request (\`refreshLock = true, probeWaiters = count\`, arms \`probeRpcMs\`, emits \`"PROBE_START"\`)!
  - In all other states (unmounted, refreshing-with-unmount, circuit-open, already half-open-probing, or security-locked): \`rejectedCalls += count\`, emits \`"UNAVAILABLE"\`.
- **Token TTL & Refresh Single-Flight**:
  - While token-valid, a \`tokenTtlMs\` expiry timer is armed. When \`tokenTtlMs\` expires at \`t\`, token becomes expired -> enters mounted-cold (emits \`"TOKEN_EXPIRED"\`)!
  - \`{ tsMs, type: "PROACTIVE_REFRESH" }\`: accepted when token-valid -> cancels \`tokenTtlMs\`, enters refreshing-single-flight (\`refreshLock = true, waiters = 0\`, arms \`refreshRpcMs\`, emits \`"REFRESH_START"\`).
  - \`{ tsMs, type: "REFRESH_OK" }\`:
    - During refreshing-single-flight: cancels \`refreshRpcMs\`, \`refreshFailures = 0\`, \`tokenVer += 1\`. If deferred unmount was requested: rejects any \`waiters\` (\`rejectedCalls += waiters\`), steps down \`refreshLock = false\` then \`mounted = false\`, enters unmounted (emits \`"UNMOUNTED"\`). Otherwise flushes \`waiters\` (\`servedCalls += waiters\`), steps down \`refreshLock = false\`, arms \`tokenTtlMs\`, enters token-valid (emits \`"TOKEN_READY:" + tokenVer + ":" + waiters\`).
    - During half-open-probing: cancels \`probeRpcMs\`, \`refreshFailures = 0, tokenVer += 1, servedCalls += probeWaiters\`, steps down \`refreshLock = false\`, arms \`tokenTtlMs\`, enters token-valid (emits \`"PROBE_OK:" + tokenVer + ":" + probeWaiters\`).
  - **Refresh / Probe Failure** (on \`refreshRpcMs\`/\`probeRpcMs\` timeout at \`t\`, OR \`{ tsMs, type: "REFRESH_ERR" }\` during refreshing-single-flight or half-open-probing):
    - Rejects queued \`waiters\` / \`probeWaiters\` (\`rejectedCalls += w\`).
    - If deferred unmount was pending on refreshing-single-flight: steps down \`refreshLock = false\` then \`mounted = false\`, enters unmounted (emits \`"UNMOUNTED"\`).
    - Else increments \`refreshFailures += 1\`, steps down \`refreshLock = false\`:
      - If in half-open-probing OR \`refreshFailures >= maxRefreshFailures\`: enters **circuit-open** (arms \`circuitCoolMs\`, emits \`"CIRCUIT_OPEN:" + refreshFailures\`). When \`circuitCoolMs\` expires at \`t_c\`, enters **half-open-ready** (0 timers, emits \`"HALF_OPEN"\`).
      - Else returns to mounted-cold (emits \`"REFRESH_FAIL:" + refreshFailures\`).
- \`{ tsMs, type: "UNMOUNT" }\`:
  - In mounted-cold, token-valid, circuit-open, or half-open-ready: cancels timers, sets \`mounted = false\`, enters unmounted (emits \`"UNMOUNTED"\`).
  - In refreshing-single-flight (if not already deferred-unmount): marks deferred unmount on the in-flight refresh (emits \`"UNMOUNT_WAIT"\`).
  - In half-open-probing: aborts probe immediately (\`rejectedCalls += probeWaiters\`, cancels \`probeRpcMs\`, steps down \`refreshLock = false\` then \`mounted = false\`, enters unmounted, emits \`"UNMOUNTED"\`).
- \`{ tsMs, type: "SECURITY_ALERT" }\`: from ANY state except security-locked -> cancels all timers, rejects any in-flight \`waiters\`/\`probeWaiters\` (\`rejectedCalls += w\`), steps down \`refreshLock = false\` / \`mounted = false\` safely, enters **security-locked** (emits \`"COMPROMISED"\`).
- \`{ tsMs, type: "ADMIN_ROTATE" }\`: ONLY in security-locked -> resets \`refreshFailures = 0\`, enters unmounted (emits \`"ROTATED"\`). \`{ tsMs, type: "TICK" }\`: advances timers.

Record \`bus.status()\` after each event. Return \`{ emitted, tokenVer, servedCalls, rejectedCalls, final: snapshots.at(-1), snapshots }\`.`,
    oracle(input) {
      const TokenVaultBus = evalHost(HOST_OAUTH, 'TokenVaultBus');
      const bus = new TokenVaultBus();
      const { tokenTtlMs, refreshRpcMs, circuitCoolMs, probeRpcMs, maxRefreshFailures, maxWaiters, events } = input;

      let state = 'UNMOUNTED';
      // UNMOUNTED, COLD, VALID, REFRESH, REFRESH_UNMOUNT, CIRCUIT_OPEN, HALF_OPEN, PROBING, LOCKED
      let mnt = false, rlk = false;
      let tokenVer = 0, servedCalls = 0, rejectedCalls = 0, refreshFailures = 0;
      let ctx = {};
      const emitted = [];

      const posture = (s) => {
        if (['REFRESH', 'REFRESH_UNMOUNT', 'PROBING'].includes(s)) return [true, true];
        if (['COLD', 'VALID', 'CIRCUIT_OPEN', 'HALF_OPEN'].includes(s)) return [true, false];
        return [false, false];
      };
      const sync = (s) => {
        const [wm, wr] = posture(s);
        if (!wr && rlk) { bus.setRefreshLock(false); rlk = false; }
        if (!wm && mnt) { bus.setMounted(false); mnt = false; }
        if (wm && !mnt) { bus.setMounted(true); mnt = true; }
        if (wr && !rlk) { bus.setRefreshLock(true); rlk = true; }
      };
      const clearT = () => { if (ctx.tid !== undefined) bus.cancel(ctx.tid); };
      const go = (s, c = {}) => { state = s; ctx = c; sync(s); };

      const failRefresh = (atMs) => {
        clearT();
        const w = ctx.waiters ?? 0;
        rejectedCalls += w;
        if (state === 'REFRESH_UNMOUNT') {
          emitted.push('UNMOUNTED');
          go('UNMOUNTED');
          return;
        }
        refreshFailures += 1;
        if (state === 'PROBING' || refreshFailures >= maxRefreshFailures) {
          emitted.push(`CIRCUIT_OPEN:${refreshFailures}`);
          go('CIRCUIT_OPEN', { tid: bus.arm(atMs + circuitCoolMs, 'COOL') });
        } else {
          emitted.push(`REFRESH_FAIL:${refreshFailures}`);
          go('COLD');
        }
      };

      const onDue = (due) => {
        const t = due.fireAtMs;
        if (state === 'VALID' && due.id === ctx.tid) {
          ctx.tid = undefined; emitted.push('TOKEN_EXPIRED'); go('COLD');
        } else if (['REFRESH', 'REFRESH_UNMOUNT', 'PROBING'].includes(state) && due.id === ctx.tid) {
          ctx.tid = undefined; failRefresh(t);
        } else if (state === 'CIRCUIT_OPEN' && due.id === ctx.tid) {
          ctx.tid = undefined; emitted.push('HALF_OPEN'); go('HALF_OPEN');
        }
      };

      const snapshots = [];
      for (const ev of events) {
        let d;
        while ((d = bus.popDue(ev.tsMs)) !== null) onDue(d);
        const now = ev.tsMs;

        if (ev.type === 'SECURITY_ALERT') {
          if (state !== 'LOCKED') {
            clearT();
            if (['REFRESH', 'REFRESH_UNMOUNT', 'PROBING'].includes(state)) rejectedCalls += (ctx.waiters ?? 0);
            emitted.push('COMPROMISED');
            go('LOCKED');
          }
        } else if (ev.type === 'ADMIN_ROTATE') {
          if (state === 'LOCKED') {
            refreshFailures = 0; emitted.push('ROTATED'); go('UNMOUNTED');
          }
        } else if (ev.type === 'MOUNT') {
          if (state === 'UNMOUNTED') {
            refreshFailures = 0; emitted.push('MOUNTED'); go('COLD');
          }
        } else if (ev.type === 'API_CALL') {
          const c = ev.count;
          if (state === 'VALID') {
            servedCalls += c; emitted.push(`OK:${tokenVer}:${c}`);
          } else if (state === 'COLD') {
            let w = 0;
            if (c <= maxWaiters) w = c;
            else rejectedCalls += c;
            emitted.push('REFRESH_START');
            go('REFRESH', { waiters: w, tid: bus.arm(now + refreshRpcMs, 'REF') });
          } else if (state === 'REFRESH') {
            if (ctx.waiters + c <= maxWaiters) { ctx.waiters += c; emitted.push(`WAIT:${c}`); }
            else { rejectedCalls += c; emitted.push('WAIT_FULL'); }
          } else if (state === 'REFRESH_UNMOUNT') {
            rejectedCalls += c; emitted.push('UNMOUNTING_REJECT');
          } else if (state === 'HALF_OPEN') {
            emitted.push('PROBE_START');
            go('PROBING', { waiters: c, tid: bus.arm(now + probeRpcMs, 'PRB') });
          } else {
            rejectedCalls += c; emitted.push('UNAVAILABLE');
          }
        } else if (ev.type === 'PROACTIVE_REFRESH') {
          if (state === 'VALID') {
            clearT();
            emitted.push('REFRESH_START');
            go('REFRESH', { waiters: 0, tid: bus.arm(now + refreshRpcMs, 'REF') });
          }
        } else if (ev.type === 'REFRESH_OK') {
          if (state === 'REFRESH' || state === 'REFRESH_UNMOUNT') {
            clearT();
            refreshFailures = 0; tokenVer += 1;
            if (state === 'REFRESH_UNMOUNT') {
              rejectedCalls += ctx.waiters;
              emitted.push('UNMOUNTED');
              go('UNMOUNTED');
            } else {
              servedCalls += ctx.waiters;
              emitted.push(`TOKEN_READY:${tokenVer}:${ctx.waiters}`);
              go('VALID', { tid: bus.arm(now + tokenTtlMs, 'TTL') });
            }
          } else if (state === 'PROBING') {
            clearT();
            refreshFailures = 0; tokenVer += 1;
            servedCalls += ctx.waiters;
            emitted.push(`PROBE_OK:${tokenVer}:${ctx.waiters}`);
            go('VALID', { tid: bus.arm(now + tokenTtlMs, 'TTL') });
          }
        } else if (ev.type === 'REFRESH_ERR') {
          if (['REFRESH', 'REFRESH_UNMOUNT', 'PROBING'].includes(state)) failRefresh(now);
        } else if (ev.type === 'UNMOUNT') {
          if (['COLD', 'VALID', 'CIRCUIT_OPEN', 'HALF_OPEN'].includes(state)) {
            clearT(); emitted.push('UNMOUNTED'); go('UNMOUNTED');
          } else if (state === 'REFRESH') {
            emitted.push('UNMOUNT_WAIT');
            go('REFRESH_UNMOUNT', { waiters: ctx.waiters, tid: ctx.tid });
          } else if (state === 'PROBING') {
            clearT(); rejectedCalls += ctx.waiters; emitted.push('UNMOUNTED'); go('UNMOUNTED');
          }
        }

        snapshots.push(bus.status());
      }
      return { emitted, tokenVer, servedCalls, rejectedCalls, final: snapshots.at(-1), snapshots };
    },
    buildTests() {
      const rng = mulberry32(104004);
      const types = ['MOUNT', 'API_CALL', 'PROACTIVE_REFRESH', 'REFRESH_OK', 'REFRESH_ERR', 'UNMOUNT', 'SECURITY_ALERT', 'ADMIN_ROTATE', 'TICK'];
      const tests = [];
      for (let t = 0; t < 205; t++) {
        let tsMs = 0;
        const events = [];
        for (let s = 0; s < 40; s++) {
          tsMs += rng() < 0.14 ? (170 + Math.floor(rng() * 440)) : Math.floor(rng() * 55);
          const type = types[Math.floor(rng() * types.length)];
          if (type === 'API_CALL') events.push({ tsMs, type, count: 1 + Math.floor(rng() * 5) });
          else events.push({ tsMs, type });
        }
        tests.push({ tokenTtlMs: 160, refreshRpcMs: 70, circuitCoolMs: 90, probeRpcMs: 65, maxRefreshFailures: 2, maxWaiters: 8, events });
      }
      return tests;
    },
  },

  'nvme-wear-gc-controller': {
    id: 'nvme-wear-gc-controller',
    hostCode: HOST_NVME,
    spec: `Implement \`function solve(input)\` in plain JavaScript (ES2022) using pre-loaded \`FlashDieBus\` (do NOT redeclare \`FlashDieBus\`):

\`\`\`js
${HOST_NVME}
\`\`\`

Control an NVMe flash die across charge-pump warmup, program writes, read-preemptible garbage-collection (GC) high-voltage erases, cache flush barriers, thermal throttling, and read-only end-of-life (EOL) using \`const die = new FlashDieBus()\`.
\`input\`: \`{ pumpWarmMs, eraseMs, flushMs, coolMs, maxBadBlocks, maxDirtyPages, events }\` (\`maxBadBlocks >= 1\`, \`events\` sorted by \`tsMs >= 0\`).
System invariants:
- Process \`die.popDue(ev.tsMs)\` chronologically before each event. Cancel superseded timers immediately when leaving any phase.
- High-voltage interlocks on \`die\`: \`pumpOn\` must be \`true\` before \`eraseHv\` becomes \`true\`, and \`eraseHv\` must become \`false\` before \`pumpOn\` becomes \`false\` (no redundant toggles):
  - \`pumpOn = false, eraseHv = false\` in standby, thermal-cooldown, or read-only-EOL.
  - \`pumpOn = true, eraseHv = false\` in pump-warming, active-ready, gc-suspended, or flushing-cache.
  - \`pumpOn = true, eraseHv = true\` ONLY during gc-erasing (with or without deferred standby).

Lifecycle rules (starts standby, \`writtenPages = 0, erasedBlocks = 0, badBlocks = 0, dirtyPages = 0\`):
- \`{ tsMs, type: "WAKE_DIE" }\`: only in standby -> enters pump-warming (\`pumpOn = true\`, arms \`pumpWarmMs\`, emits \`"PUMP_WARM"\`). When \`pumpWarmMs\` expires at \`t\`, enters active-ready (\`dirtyPages = 0\`, emits \`"READY"\`)!
- \`{ tsMs, type: "HOST_WRITE", pages }\` (\`pages >= 1\`):
  - In read-only-EOL: emits \`"EROFS"\`.
  - Else in active-ready: if \`dirtyPages + pages <= maxDirtyPages\`, \`dirtyPages += pages, writtenPages += pages\`, emits \`"PROG:" + pages\`; else emits \`"DIRTY_FULL"\`.
  - Else (standby, warming, gc-erasing, gc-suspended, flushing, thermal-cooldown): emits \`"BUSY_WRITE"\`.
- \`{ tsMs, type: "GC_START" }\`: only in active-ready -> raises \`eraseHv = true\`, enters gc-erasing (arms \`eraseMs\` at \`eraseEndMs = tsMs + eraseMs\`, emits \`"GC_HV_ON"\`).
- \`{ tsMs, type: "HOST_READ_PREEMPT" }\` / \`{ tsMs, type: "READ_DONE" }\`:
  - \`HOST_READ_PREEMPT\` during gc-erasing (provided deferred standby is NOT pending!): drops \`eraseHv = false\` (keeping \`pumpOn = true\`!), cancels \`eraseMs\` capturing \`remEraseMs = eraseEndMs - tsMs\` (\`> 0\`), enters gc-suspended (emits \`"GC_SUSPENDED"\`).
  - \`READ_DONE\` during gc-suspended: raises \`eraseHv = true\`, re-arms \`eraseMs\` for \`eraseEndMs = tsMs + remEraseMs\`, returns to gc-erasing (emits \`"GC_RESUMED"\`).
- When \`eraseMs\` expires during gc-erasing at \`t\`: drops \`eraseHv = false\`, increments \`erasedBlocks += 1\`, emits \`"GC_DONE:" + erasedBlocks\`:
  - If deferred \`STANDBY\` was pending on this erase: if \`dirtyPages === 0\`, drops \`pumpOn = false\` and enters standby (emits \`"STANDBY"\`); else enters flushing-cache (arms \`flushMs\`, emits \`"FLUSHING:" + dirtyPages\`).
  - Otherwise returns to active-ready!
- \`{ tsMs, type: "ERASE_FAIL" }\`: during gc-erasing or gc-suspended -> cancels timers, drops \`eraseHv = false\` (if on), increments \`badBlocks += 1\`, emits \`"BAD_BLOCK:" + badBlocks\`:
  - If \`badBlocks >= maxBadBlocks\`: discards \`dirtyPages = 0\`, drops \`pumpOn = false\`, enters permanent **read-only-EOL** (emits \`"EOL_READONLY"\`).
  - Else if deferred \`STANDBY\` was pending: if \`dirtyPages === 0\` drops \`pumpOn = false\` -> standby (emits \`"STANDBY"\`); else enters flushing-cache (arms \`flushMs\`, emits \`"FLUSHING:" + dirtyPages\`).
  - Else returns to active-ready.
- \`{ tsMs, type: "FLUSH" }\`: only in active-ready with \`dirtyPages > 0\` -> enters flushing-cache (arms \`flushMs\`, emits \`"FLUSHING:" + dirtyPages\`; when \`flushMs\` expires at \`t\`, sets \`dirtyPages = 0\`, emits \`"FLUSH_OK"\`, and if flushing was for \`STANDBY\` drops \`pumpOn = false\` -> standby emitting \`"STANDBY"\`, else returns to active-ready!).
- \`{ tsMs, type: "STANDBY" }\`:
  - In pump-warming: cancels \`pumpWarmMs\`, drops \`pumpOn = false\`, enters standby (emits \`"STANDBY"\`).
  - In active-ready: if \`dirtyPages === 0\`, drops \`pumpOn = false\`, enters standby (emits \`"STANDBY"\`); else enters flushing-cache-for-standby (arms \`flushMs\`, emits \`"FLUSHING:" + dirtyPages\`).
  - In gc-erasing (if not already deferred-standby): marks deferred standby on the erase (emits \`"STANDBY_WAIT"\`).
  - In gc-suspended: aborts suspended GC without erasing (keeps \`badBlocks\` unchanged!), and if \`dirtyPages === 0\` drops \`pumpOn = false\` -> standby (emits \`"STANDBY"\`), else enters flushing-cache-for-standby (arms \`flushMs\`, emits \`"FLUSHING:" + dirtyPages\`).
- \`{ tsMs, type: "OVERHEAT" }\`: in pump-warming, active-ready, gc-erasing, gc-suspended, or flushing-cache -> cancels timers, discards \`dirtyPages = 0\`, steps down \`eraseHv = false\` / \`pumpOn = false\` safely, enters **thermal-cooldown** (arms \`coolMs\`, emits \`"THROTTLED"\`; when \`coolMs\` expires at \`t\`, enters standby emitting \`"COOLED"\`). \`{ tsMs, type: "TICK" }\`: advances timers.

Record \`{ ...die.status(), dirtyPages }\` after each event. Return \`{ emitted, writtenPages, erasedBlocks, badBlocks, final: snapshots.at(-1), snapshots }\`.`,
    oracle(input) {
      const FlashDieBus = evalHost(HOST_NVME, 'FlashDieBus');
      const die = new FlashDieBus();
      const { pumpWarmMs, eraseMs, flushMs, coolMs, maxBadBlocks, maxDirtyPages, events } = input;

      let state = 'STANDBY';
      // STANDBY, WARMING, READY, GC_ERASE, GC_ERASE_STBY, GC_SUSP, FLUSH_READY, FLUSH_STBY, COOLDOWN, EOL
      let pmp = false, hv = false;
      let writtenPages = 0, erasedBlocks = 0, badBlocks = 0, dirtyPages = 0;
      let ctx = {};
      const emitted = [];

      const posture = (s) => {
        if (s === 'GC_ERASE' || s === 'GC_ERASE_STBY') return [true, true];
        if (['WARMING', 'READY', 'GC_SUSP', 'FLUSH_READY', 'FLUSH_STBY'].includes(s)) return [true, false];
        return [false, false];
      };
      const sync = (s) => {
        const [wp, wh] = posture(s);
        if (!wh && hv) { die.setEraseHv(false); hv = false; }
        if (!wp && pmp) { die.setChargePump(false); pmp = false; }
        if (wp && !pmp) { die.setChargePump(true); pmp = true; }
        if (wh && !hv) { die.setEraseHv(true); hv = true; }
      };
      const clearT = () => { if (ctx.tid !== undefined) die.cancel(ctx.tid); };
      const go = (s, c = {}) => { state = s; ctx = c; sync(s); };

      const finishToStandbyOrFlush = (atMs) => {
        if (dirtyPages === 0) {
          emitted.push('STANDBY'); go('STANDBY');
        } else {
          emitted.push(`FLUSHING:${dirtyPages}`);
          go('FLUSH_STBY', { tid: die.arm(atMs + flushMs, 'FLS') });
        }
      };

      const onDue = (due) => {
        const t = due.fireAtMs;
        if (state === 'WARMING' && due.id === ctx.tid) {
          ctx.tid = undefined; dirtyPages = 0; emitted.push('READY'); go('READY');
        } else if ((state === 'GC_ERASE' || state === 'GC_ERASE_STBY') && due.id === ctx.tid) {
          ctx.tid = undefined;
          erasedBlocks += 1;
          emitted.push(`GC_DONE:${erasedBlocks}`);
          if (state === 'GC_ERASE_STBY') finishToStandbyOrFlush(t);
          else go('READY');
        } else if ((state === 'FLUSH_READY' || state === 'FLUSH_STBY') && due.id === ctx.tid) {
          ctx.tid = undefined;
          dirtyPages = 0;
          emitted.push('FLUSH_OK');
          if (state === 'FLUSH_STBY') { emitted.push('STANDBY'); go('STANDBY'); }
          else go('READY');
        } else if (state === 'COOLDOWN' && due.id === ctx.tid) {
          ctx.tid = undefined; emitted.push('COOLED'); go('STANDBY');
        }
      };

      const snapshots = [];
      for (const ev of events) {
        let d;
        while ((d = die.popDue(ev.tsMs)) !== null) onDue(d);
        const now = ev.tsMs;

        if (ev.type === 'OVERHEAT') {
          if (['WARMING', 'READY', 'GC_ERASE', 'GC_ERASE_STBY', 'GC_SUSP', 'FLUSH_READY', 'FLUSH_STBY'].includes(state)) {
            clearT(); dirtyPages = 0; emitted.push('THROTTLED');
            go('COOLDOWN', { tid: die.arm(now + coolMs, 'COOL') });
          }
        } else if (ev.type === 'WAKE_DIE') {
          if (state === 'STANDBY') {
            emitted.push('PUMP_WARM');
            go('WARMING', { tid: die.arm(now + pumpWarmMs, 'WRM') });
          }
        } else if (ev.type === 'HOST_WRITE') {
          if (state === 'EOL') emitted.push('EROFS');
          else if (state === 'READY') {
            if (dirtyPages + ev.pages <= maxDirtyPages) {
              dirtyPages += ev.pages; writtenPages += ev.pages; emitted.push(`PROG:${ev.pages}`);
            } else emitted.push('DIRTY_FULL');
          } else emitted.push('BUSY_WRITE');
        } else if (ev.type === 'GC_START') {
          if (state === 'READY') {
            const endAt = now + eraseMs;
            emitted.push('GC_HV_ON');
            go('GC_ERASE', { endAt, tid: die.arm(endAt, 'ERS') });
          }
        } else if (ev.type === 'HOST_READ_PREEMPT') {
          if (state === 'GC_ERASE') {
            clearT();
            emitted.push('GC_SUSPENDED');
            go('GC_SUSP', { remMs: ctx.endAt - now });
          }
        } else if (ev.type === 'READ_DONE') {
          if (state === 'GC_SUSP') {
            const endAt = now + ctx.remMs;
            emitted.push('GC_RESUMED');
            go('GC_ERASE', { endAt, tid: die.arm(endAt, 'ERS') });
          }
        } else if (ev.type === 'ERASE_FAIL') {
          if (['GC_ERASE', 'GC_ERASE_STBY', 'GC_SUSP'].includes(state)) {
            const wasStby = state === 'GC_ERASE_STBY';
            clearT();
            badBlocks += 1;
            emitted.push(`BAD_BLOCK:${badBlocks}`);
            if (badBlocks >= maxBadBlocks) {
              dirtyPages = 0; emitted.push('EOL_READONLY'); go('EOL');
            } else if (wasStby) {
              finishToStandbyOrFlush(now);
            } else {
              go('READY');
            }
          }
        } else if (ev.type === 'FLUSH') {
          if (state === 'READY' && dirtyPages > 0) {
            emitted.push(`FLUSHING:${dirtyPages}`);
            go('FLUSH_READY', { tid: die.arm(now + flushMs, 'FLR') });
          }
        } else if (ev.type === 'STANDBY') {
          if (state === 'WARMING') { clearT(); emitted.push('STANDBY'); go('STANDBY'); }
          else if (state === 'READY' || state === 'GC_SUSP') { clearT(); finishToStandbyOrFlush(now); }
          else if (state === 'GC_ERASE') { emitted.push('STANDBY_WAIT'); go('GC_ERASE_STBY', { ...ctx }); }
        }

        snapshots.push({ ...die.status(), dirtyPages });
      }
      return { emitted, writtenPages, erasedBlocks, badBlocks, final: snapshots.at(-1), snapshots };
    },
    buildTests() {
      const rng = mulberry32(105005);
      const types = ['WAKE_DIE', 'HOST_WRITE', 'GC_START', 'HOST_READ_PREEMPT', 'READ_DONE', 'ERASE_FAIL', 'FLUSH', 'STANDBY', 'OVERHEAT', 'TICK'];
      const tests = [];
      for (let t = 0; t < 205; t++) {
        let tsMs = 0;
        const events = [];
        for (let s = 0; s < 40; s++) {
          tsMs += rng() < 0.14 ? (170 + Math.floor(rng() * 430)) : Math.floor(rng() * 55);
          const type = types[Math.floor(rng() * types.length)];
          if (type === 'HOST_WRITE') events.push({ tsMs, type, pages: 1 + Math.floor(rng() * 4) });
          else events.push({ tsMs, type });
        }
        tests.push({ pumpWarmMs: 60, eraseMs: 95, flushMs: 70, coolMs: 85, maxBadBlocks: 3, maxDirtyPages: 8, events });
      }
      return tests;
    },
  },

  'bgp-bfd-graceful-session': {
    id: 'bgp-bfd-graceful-session',
    hostCode: HOST_BGP,
    spec: `Implement \`function solve(input)\` in plain JavaScript (ES2022) using pre-loaded \`RouterRibHook\` (do NOT redeclare \`RouterRibHook\`):

\`\`\`js
${HOST_BGP}
\`\`\`

Simulate a BGP + BFD fast-liveness & RFC 4724 Graceful-Restart peer state machine using \`const hook = new RouterRibHook()\`.
\`input\`: \`{ connectMs, holdMs, bfdMs, stalePathMs, dampMs, maxFlaps, events }\` (\`maxFlaps >= 1\`, \`events\` sorted by \`tsMs >= 0\`).
System invariants:
- Process \`hook.popDue(ev.tsMs)\` chronologically before each event. Cancel superseded timers immediately when leaving any phase.
- Interlocks on \`hook\`: \`setRibInstalled(true)\` is ONLY allowed while \`tcpUp === true\` (no redundant calls to \`setTcpUp\` or \`setRibInstalled\`). However, during **Graceful Restart**, \`setTcpUp(false)\` IS allowed while \`ribInstalled\` remains \`true\` (preserving forwarding across peer restart!), and \`setRibInstalled(false)\` may later flush stale routes even while \`tcpUp === false\`!

Lifecycle rules (starts idle, \`prefixes = 0, flaps = 0, updatesAccepted = 0\`):
- \`{ tsMs, type: "START" }\`: only when idle -> enters connect-wait (arms \`connectMs\`, emits \`"SYN"\`).
- \`{ tsMs, type: "TCP_OPEN" }\`:
  - In connect-wait: sets \`tcpUp = true\`, enters awaiting-initial-EoR (arms \`holdMs\`, \`prefixes = 0\`, emits \`"OPEN_EST"\`).
  - In **graceful-stale-wait** (keeping \`ribInstalled = true\` AND keeping the running \`stalePathMs\` deadline timer!): sets \`tcpUp = true\`, enters **graceful-resyncing** (arms \`holdMs\` alongside the remaining \`stalePathMs\` timer!, \`newPrefixes = 0\`, emits \`"GR_RECONNECTED"\`).
- **Syncing & Established with BFD**:
  - \`{ tsMs, type: "UPDATE", count }\` (\`count >= 1\`):
    - In awaiting-initial-EoR: \`prefixes += count, updatesAccepted += count\`, refreshes \`holdMs\` to \`tsMs + holdMs\`, emits \`"STAGE:" + prefixes\`.
    - In graceful-resyncing: \`newPrefixes += count, updatesAccepted += count\`, refreshes \`holdMs\` to \`tsMs + holdMs\`, emits \`"GR_STAGE:" + newPrefixes\`.
    - In established-live: \`prefixes += count, updatesAccepted += count\`, refreshes \`holdMs\` to \`tsMs + holdMs\`, emits \`"LIVE_UPD:" + prefixes\`.
  - \`{ tsMs, type: "END_OF_RIB" }\`:
    - In awaiting-initial-EoR: installs RIB (\`ribInstalled = true\`), refreshes \`holdMs\` to \`tsMs + holdMs\`, ALSO arms fast BFD liveness timer \`bfdMs\` at \`tsMs + bfdMs\`, enters **established-live** (emits \`"RIB_UP:" + prefixes\`).
    - In graceful-resyncing: cancels \`stalePathMs\`!, replaces \`prefixes = newPrefixes\` (keeping \`ribInstalled = true\` without toggling!), refreshes \`holdMs\` to \`tsMs + holdMs\`, arms \`bfdMs\` at \`tsMs + bfdMs\`, enters **established-live** (emits \`"GR_COMPLETE:" + prefixes\`).
  - In established-live: \`{ tsMs, type: "KEEPALIVE" }\` refreshes \`holdMs\` to \`tsMs + holdMs\`; \`{ tsMs, type: "BFD_ECHO" }\` refreshes \`bfdMs\` to \`tsMs + bfdMs\`.
- **Graceful Restart Notification (\`{ tsMs, type: "PEER_GR_RESTART" }\`)**:
  - Accepted ONLY in established-live: cancels \`holdMs\` and \`bfdMs\`, drops \`tcpUp = false\` while keeping \`ribInstalled = true\` and preserving \`prefixes\`!, arms \`stalePathMs\`, and enters **graceful-stale-wait** (emits \`"GR_STALE:" + prefixes\`).
  - If \`stalePathMs\` expires while in graceful-stale-wait OR graceful-resyncing at \`t\`: flushes stale RIB (\`ribInstalled = false, prefixes = 0\`) and triggers **Session Flap** at \`t\`!
- **Hard Session Flap at \`t\`** (from \`connectMs\`/\`holdMs\`/\`bfdMs\`/\`stalePathMs\` expiry, OR \`{ tsMs, type: "LINK_FAIL" }\` in connect-wait, awaiting-initial-EoR, established-live, graceful-stale-wait, or graceful-resyncing):
  - Cancels all timers, flushes \`ribInstalled = false\` (if true) and \`tcpUp = false\` (if true), sets \`prefixes = 0\`, increments \`flaps += 1\`, emits \`"FLAP:" + flaps\`.
  - If \`flaps >= maxFlaps\`: enters **route-damped** (arms \`dampMs\`, emits \`"DAMPED"\`; when \`dampMs\` expires at \`t_d\`, resets \`flaps = 0\`, enters connect-wait arming \`t_d + connectMs\`, emits \`"SYN"\`).
  - Else enters connect-wait immediately (arms \`t + connectMs\`, emits \`"SYN"\`)!
- \`{ tsMs, type: "ADMIN_SHUT" }\`: from ANY state except idle -> cancels all timers, clears \`ribInstalled = false\` (if true), \`tcpUp = false\` (if true), \`prefixes = 0, flaps = 0\`, enters idle (emits \`"SHUT"\`). \`{ tsMs, type: "TICK" }\`: advances timers.

Record \`{ ...hook.status(), prefixes }\` after each event. Return \`{ emitted, updatesAccepted, flaps, final: snapshots.at(-1), snapshots }\`.`,
    oracle(input) {
      const RouterRibHook = evalHost(HOST_BGP, 'RouterRibHook');
      const hook = new RouterRibHook();
      const { connectMs, holdMs, bfdMs, stalePathMs, dampMs, maxFlaps, events } = input;

      let state = 'IDLE'; // IDLE, CONNECT, OPEN_EOR, LIVE, GR_WAIT, GR_SYNC, DAMPED
      let tcp = false, rib = false;
      let prefixes = 0, flaps = 0, updatesAccepted = 0;
      let ctx = {};
      const emitted = [];

      const posture = (s) => {
        if (s === 'OPEN_EOR') return [true, false];
        if (s === 'LIVE' || s === 'GR_SYNC') return [true, true];
        if (s === 'GR_WAIT') return [false, true];
        return [false, false]; // IDLE, CONNECT, DAMPED
      };
      const sync = (s) => {
        const [wt, wr] = posture(s);
        // If turning RIB on, TCP must become true first!
        if (wt && !tcp) { hook.setTcpUp(true); tcp = true; }
        if (wr && !rib) { hook.setRibInstalled(true); rib = true; }
        if (!wr && rib) { hook.setRibInstalled(false); rib = false; }
        if (!wt && tcp) { hook.setTcpUp(false); tcp = false; }
      };
      const clearT = () => {
        for (const k of ['tid', 'bfdId', 'staleId']) if (ctx[k] !== undefined) hook.cancel(ctx[k]);
      };
      const go = (s, c = {}) => { state = s; ctx = c; sync(s); };

      const flap = (atMs) => {
        clearT();
        prefixes = 0;
        flaps += 1;
        emitted.push(`FLAP:${flaps}`);
        if (flaps >= maxFlaps) {
          emitted.push('DAMPED');
          go('DAMPED', { tid: hook.arm(atMs + dampMs, 'DMP') });
        } else {
          emitted.push('SYN');
          go('CONNECT', { tid: hook.arm(atMs + connectMs, 'CON') });
        }
      };

      const onDue = (due) => {
        const t = due.fireAtMs;
        if (state === 'CONNECT' && due.id === ctx.tid) { ctx.tid = undefined; flap(t); }
        else if (['OPEN_EOR', 'LIVE', 'GR_SYNC'].includes(state) && due.id === ctx.tid) { ctx.tid = undefined; flap(t); }
        else if (state === 'LIVE' && due.id === ctx.bfdId) { ctx.bfdId = undefined; flap(t); }
        else if ((state === 'GR_WAIT' || state === 'GR_SYNC') && due.id === ctx.staleId) { ctx.staleId = undefined; flap(t); }
        else if (state === 'DAMPED' && due.id === ctx.tid) {
          ctx.tid = undefined; flaps = 0; emitted.push('SYN');
          go('CONNECT', { tid: hook.arm(t + connectMs, 'CON') });
        }
      };

      const snapshots = [];
      for (const ev of events) {
        let d;
        while ((d = hook.popDue(ev.tsMs)) !== null) onDue(d);
        const now = ev.tsMs;

        if (ev.type === 'ADMIN_SHUT') {
          if (state !== 'IDLE') {
            clearT(); prefixes = 0; flaps = 0; emitted.push('SHUT'); go('IDLE');
          }
        } else if (ev.type === 'LINK_FAIL') {
          if (['CONNECT', 'OPEN_EOR', 'LIVE', 'GR_WAIT', 'GR_SYNC'].includes(state)) flap(now);
        } else if (ev.type === 'START') {
          if (state === 'IDLE') {
            emitted.push('SYN');
            go('CONNECT', { tid: hook.arm(now + connectMs, 'CON') });
          }
        } else if (ev.type === 'TCP_OPEN') {
          if (state === 'CONNECT') {
            clearT(); prefixes = 0; emitted.push('OPEN_EST');
            go('OPEN_EOR', { tid: hook.arm(now + holdMs, 'HLD') });
          } else if (state === 'GR_WAIT') {
            emitted.push('GR_RECONNECTED');
            go('GR_SYNC', { newPrefixes: 0, staleId: ctx.staleId, tid: hook.arm(now + holdMs, 'HLD') });
          }
        } else if (ev.type === 'UPDATE') {
          if (state === 'OPEN_EOR') {
            prefixes += ev.count; updatesAccepted += ev.count;
            hook.cancel(ctx.tid); ctx.tid = hook.arm(now + holdMs, 'HLD');
            emitted.push(`STAGE:${prefixes}`);
          } else if (state === 'GR_SYNC') {
            ctx.newPrefixes += ev.count; updatesAccepted += ev.count;
            hook.cancel(ctx.tid); ctx.tid = hook.arm(now + holdMs, 'HLD');
            emitted.push(`GR_STAGE:${ctx.newPrefixes}`);
          } else if (state === 'LIVE') {
            prefixes += ev.count; updatesAccepted += ev.count;
            hook.cancel(ctx.tid); ctx.tid = hook.arm(now + holdMs, 'HLD');
            emitted.push(`LIVE_UPD:${prefixes}`);
          }
        } else if (ev.type === 'END_OF_RIB') {
          if (state === 'OPEN_EOR') {
            clearT();
            emitted.push(`RIB_UP:${prefixes}`);
            go('LIVE', { tid: hook.arm(now + holdMs, 'HLD'), bfdId: hook.arm(now + bfdMs, 'BFD') });
          } else if (state === 'GR_SYNC') {
            prefixes = ctx.newPrefixes;
            clearT();
            emitted.push(`GR_COMPLETE:${prefixes}`);
            go('LIVE', { tid: hook.arm(now + holdMs, 'HLD'), bfdId: hook.arm(now + bfdMs, 'BFD') });
          }
        } else if (ev.type === 'KEEPALIVE') {
          if (state === 'LIVE') {
            hook.cancel(ctx.tid); ctx.tid = hook.arm(now + holdMs, 'HLD');
          }
        } else if (ev.type === 'BFD_ECHO') {
          if (state === 'LIVE') {
            hook.cancel(ctx.bfdId); ctx.bfdId = hook.arm(now + bfdMs, 'BFD');
          }
        } else if (ev.type === 'PEER_GR_RESTART') {
          if (state === 'LIVE') {
            clearT();
            emitted.push(`GR_STALE:${prefixes}`);
            go('GR_WAIT', { staleId: hook.arm(now + stalePathMs, 'STL') });
          }
        }

        snapshots.push({ ...hook.status(), prefixes });
      }
      return { emitted, updatesAccepted, flaps, final: snapshots.at(-1), snapshots };
    },
    buildTests() {
      const rng = mulberry32(106006);
      const types = ['START', 'TCP_OPEN', 'UPDATE', 'END_OF_RIB', 'KEEPALIVE', 'BFD_ECHO', 'PEER_GR_RESTART', 'LINK_FAIL', 'ADMIN_SHUT', 'TICK'];
      const tests = [];
      for (let t = 0; t < 205; t++) {
        let tsMs = 0;
        const events = [];
        for (let s = 0; s < 40; s++) {
          tsMs += rng() < 0.14 ? (175 + Math.floor(rng() * 430)) : Math.floor(rng() * 55);
          const type = types[Math.floor(rng() * types.length)];
          if (type === 'UPDATE') events.push({ tsMs, type, count: 1 + Math.floor(rng() * 5) });
          else events.push({ tsMs, type });
        }
        tests.push({ connectMs: 65, holdMs: 150, bfdMs: 75, stalePathMs: 170, dampMs: 110, maxFlaps: 3, events });
      }
      return tests;
    },
  },

  'gpu-mig-slice-scheduler': {
    id: 'gpu-mig-slice-scheduler',
    hostCode: HOST_GPU,
    spec: `Implement \`function solve(input)\` in plain JavaScript (ES2022) using pre-loaded \`GpuContextDriver\` (do NOT redeclare \`GpuContextDriver\`):

\`\`\`js
${HOST_GPU}
\`\`\`

Control a single-slice GPU context switcher across context binding, time-sliced kernel compute, recoverable page-fault stalls, VRAM preemption saves, ECC resets, and quarantine using \`const drv = new GpuContextDriver()\`.
\`input\`: \`{ bindMs, quantumMs, pageFaultMs, saveMs, resetMs, maxEccResets, events }\` (\`maxEccResets >= 1\`, \`events\` sorted by \`tsMs >= 0\`).
System invariants:
- Process \`drv.popDue(ev.tsMs)\` chronologically before each event. Cancel superseded timers immediately when leaving any phase.
- Interlocks on \`drv\`: \`boundTenant\` (\`string | null\`) must be bound before \`computeOn\` becomes \`true\`; \`computeOn\` MUST become \`false\` before \`bindTenant(null)\` or switching tenants; and \`bindTenant(null)\` must occur before binding a different tenant (no redundant calls).

Lifecycle rules (starts idle with \`boundTenant = null, computeOn = false\`, \`completedQuanta = 0, preemptSaves = 0, eccResets = 0\`, 1-slot \`nextWaiter = null\`):
- \`{ tsMs, type: "LAUNCH", tenant }\` (non-empty string \`tenant\`):
  - If quarantined or ECC-resetting: emits \`"GPU_UNAVAIL"\`.
  - Else if idle: binds \`drv.bindTenant(tenant)\`, enters binding-context (arms \`bindMs\`, emits \`"BINDING:" + tenant\`).
  - Else (currently binding, running, page-stalled, or preempt-saving): stores/overwrites single pending slot \`nextWaiter = tenant\` (provided \`tenant !== currentTenant\`; if \`tenant === currentTenant\` emits \`"ALREADY_ON_GPU"\`, else emits \`"QUEUED:" + tenant\`).
- When \`bindMs\` expires during binding-context at \`t\`: turns \`computeOn = true\`, enters **running-kernel** for \`currentTenant\` (arms quantum timer at \`quantumEndMs = t + quantumMs\`, emits \`"RUN:" + currentTenant\`).
- **Running Kernel, Page-Fault Stall, and Completion**:
  - \`{ tsMs, type: "KERNEL_DONE" }\`: accepted ONLY in running-kernel -> cancels \`quantumMs\`, \`completedQuanta += 1\`, steps down \`computeOn = false\` then \`bindTenant(null)\`, emits \`"DONE:" + currentTenant\`. If \`nextWaiter !== null\`, immediately pops \`w = nextWaiter; nextWaiter = null\`, binds \`w\`, and enters binding-context (arms \`tsMs + bindMs\`, emits \`"BINDING:" + w\`); else enters idle!
  - \`{ tsMs, type: "PAGE_FAULT" }\`: accepted ONLY in running-kernel -> drops \`computeOn = false\` (keeping \`currentTenant\` bound!), cancels \`quantumMs\` capturing \`remQuantumMs = quantumEndMs - tsMs\` (\`> 0\`), arms \`pageFaultMs\`, enters **page-stalled** (emits \`"PF_STALL:" + currentTenant\`).
  - \`{ tsMs, type: "PAGE_RESOLVED" }\`: accepted ONLY in page-stalled -> cancels \`pageFaultMs\`, turns \`computeOn = true\`, re-arms quantum timer for \`quantumEndMs = tsMs + remQuantumMs\`, returns to **running-kernel** (emits \`"PF_RESUME:" + currentTenant\`).
  - If \`pageFaultMs\` expires during page-stalled at \`t\`: triggers **ECC Reset** at \`t\`!
- **Quantum Expiry & Preempt Save**:
  - When \`quantumMs\` expires during running-kernel at \`t\`:
    - If \`nextWaiter === null\` (no competing tenant waiting!): \`completedQuanta += 1\`, immediately extends/re-arms another full \`quantumMs\` slice at \`t + quantumMs\` keeping \`computeOn = true\` (emits \`"RENEW_SLICE:" + currentTenant\`)!
    - If \`nextWaiter !== null\`: \`completedQuanta += 1\`, drops \`computeOn = false\` (keeping \`currentTenant\` bound while saving VRAM!), arms \`saveMs\` at \`t + saveMs\`, enters **preempt-saving** (emits \`"SAVING:" + currentTenant\`).
  - \`{ tsMs, type: "FORCE_PREEMPT" }\`: accepted in running-kernel or page-stalled -> cancels timers, drops \`computeOn = false\` (if on), arms \`saveMs\` at \`tsMs + saveMs\`, enters **preempt-saving** (emits \`"SAVING:" + currentTenant\`).
  - When \`saveMs\` expires during preempt-saving at \`t\`: increments \`preemptSaves += 1\`, unbinds \`bindTenant(null)\`, emits \`"SAVED:" + oldTenant\`. If \`nextWaiter !== null\`, pops \`w = nextWaiter; nextWaiter = null\`, binds \`w\`, and enters binding-context (arms \`t + bindMs\`, emits \`"BINDING:" + w\`); else enters idle.
- **ECC Reset & Quarantine**:
  - Triggered by \`pageFaultMs\` timeout at \`t\` OR \`{ tsMs, type: "ECC_ERR" }\` during binding-context, running-kernel, page-stalled, or preempt-saving:
    - Cancels timers, clears \`nextWaiter = null\`, steps down \`computeOn = false\` (if on) and \`bindTenant(null)\` (if bound), increments \`eccResets += 1\`, emits \`"ECC_TRAP:" + eccResets\`.
    - If \`eccResets >= maxEccResets\`: enters **quarantined** (0 timers, emits \`"QUARANTINED"\`).
    - Else enters **ECC-resetting** (arms \`resetMs\`; when \`resetMs\` expires at \`t_r\`, enters idle emitting \`"GPU_CLEAN"\`).
- \`{ tsMs, type: "ADMIN_CLEAR" }\`: ONLY when quarantined -> resets \`eccResets = 0\`, enters idle (emits \`"CLEARED"\`). \`{ tsMs, type: "TICK" }\`: advances timers.

Record \`drv.status()\` after each event. Return \`{ emitted, completedQuanta, preemptSaves, eccResets, final: snapshots.at(-1), snapshots }\`.`,
    oracle(input) {
      const GpuContextDriver = evalHost(HOST_GPU, 'GpuContextDriver');
      const drv = new GpuContextDriver();
      const { bindMs, quantumMs, pageFaultMs, saveMs, resetMs, maxEccResets, events } = input;

      let state = 'IDLE'; // IDLE, BINDING, RUNNING, STALLED, SAVING, RESETTING, QUARANTINED
      let bound = null, comp = false;
      let completedQuanta = 0, preemptSaves = 0, eccResets = 0;
      let nextWaiter = null;
      let ctx = {};
      const emitted = [];

      const sync = (wantTenant, wantComp) => {
        if (!wantComp && comp) { drv.setCompute(false); comp = false; }
        if (bound !== wantTenant) {
          if (bound !== null) { drv.bindTenant(null); bound = null; }
          if (wantTenant !== null) { drv.bindTenant(wantTenant); bound = wantTenant; }
        }
        if (wantComp && !comp) { drv.setCompute(true); comp = true; }
      };
      const clearT = () => { if (ctx.tid !== undefined) drv.cancel(ctx.tid); };
      const go = (s, c = {}) => {
        state = s; ctx = c;
        const t = ['BINDING', 'RUNNING', 'STALLED', 'SAVING'].includes(s) ? c.tenant : null;
        const cp = s === 'RUNNING';
        sync(t, cp);
      };

      const launchNextOrIdle = (atMs) => {
        if (nextWaiter !== null) {
          const w = nextWaiter; nextWaiter = null;
          emitted.push(`BINDING:${w}`);
          go('BINDING', { tenant: w, tid: drv.arm(atMs + bindMs, 'BND') });
        } else {
          go('IDLE');
        }
      };

      const eccTrap = (atMs) => {
        clearT();
        nextWaiter = null;
        eccResets += 1;
        emitted.push(`ECC_TRAP:${eccResets}`);
        if (eccResets >= maxEccResets) {
          emitted.push('QUARANTINED');
          go('QUARANTINED');
        } else {
          go('RESETTING', { tid: drv.arm(atMs + resetMs, 'RST') });
        }
      };

      const onDue = (due) => {
        const t = due.fireAtMs;
        if (state === 'BINDING' && due.id === ctx.tid) {
          ctx.tid = undefined;
          const endAt = t + quantumMs;
          emitted.push(`RUN:${ctx.tenant}`);
          go('RUNNING', { tenant: ctx.tenant, endAt, tid: drv.arm(endAt, 'QTM') });
        } else if (state === 'RUNNING' && due.id === ctx.tid) {
          ctx.tid = undefined;
          completedQuanta += 1;
          if (nextWaiter === null) {
            const endAt = t + quantumMs;
            emitted.push(`RENEW_SLICE:${ctx.tenant}`);
            ctx.endAt = endAt;
            ctx.tid = drv.arm(endAt, 'QTM');
          } else {
            emitted.push(`SAVING:${ctx.tenant}`);
            go('SAVING', { tenant: ctx.tenant, tid: drv.arm(t + saveMs, 'SAV') });
          }
        } else if (state === 'STALLED' && due.id === ctx.tid) {
          ctx.tid = undefined; eccTrap(t);
        } else if (state === 'SAVING' && due.id === ctx.tid) {
          ctx.tid = undefined;
          const oldT = ctx.tenant;
          preemptSaves += 1;
          emitted.push(`SAVED:${oldT}`);
          launchNextOrIdle(t);
        } else if (state === 'RESETTING' && due.id === ctx.tid) {
          ctx.tid = undefined; emitted.push('GPU_CLEAN'); go('IDLE');
        }
      };

      const snapshots = [];
      for (const ev of events) {
        let d;
        while ((d = drv.popDue(ev.tsMs)) !== null) onDue(d);
        const now = ev.tsMs;

        if (ev.type === 'ECC_ERR') {
          if (['BINDING', 'RUNNING', 'STALLED', 'SAVING'].includes(state)) eccTrap(now);
        } else if (ev.type === 'ADMIN_CLEAR') {
          if (state === 'QUARANTINED') {
            eccResets = 0; emitted.push('CLEARED'); go('IDLE');
          }
        } else if (ev.type === 'LAUNCH') {
          if (state === 'QUARANTINED' || state === 'RESETTING') emitted.push('GPU_UNAVAIL');
          else if (state === 'IDLE') {
            emitted.push(`BINDING:${ev.tenant}`);
            go('BINDING', { tenant: ev.tenant, tid: drv.arm(now + bindMs, 'BND') });
          } else {
            if (ev.tenant === ctx.tenant) emitted.push('ALREADY_ON_GPU');
            else { nextWaiter = ev.tenant; emitted.push(`QUEUED:${ev.tenant}`); }
          }
        } else if (ev.type === 'KERNEL_DONE') {
          if (state === 'RUNNING') {
            clearT();
            const oldT = ctx.tenant;
            completedQuanta += 1;
            emitted.push(`DONE:${oldT}`);
            launchNextOrIdle(now);
          }
        } else if (ev.type === 'PAGE_FAULT') {
          if (state === 'RUNNING') {
            clearT();
            emitted.push(`PF_STALL:${ctx.tenant}`);
            go('STALLED', { tenant: ctx.tenant, remMs: ctx.endAt - now, tid: drv.arm(now + pageFaultMs, 'PF') });
          }
        } else if (ev.type === 'PAGE_RESOLVED') {
          if (state === 'STALLED') {
            clearT();
            const endAt = now + ctx.remMs;
            emitted.push(`PF_RESUME:${ctx.tenant}`);
            go('RUNNING', { tenant: ctx.tenant, endAt, tid: drv.arm(endAt, 'QTM') });
          }
        } else if (ev.type === 'FORCE_PREEMPT') {
          if (state === 'RUNNING' || state === 'STALLED') {
            clearT();
            emitted.push(`SAVING:${ctx.tenant}`);
            go('SAVING', { tenant: ctx.tenant, tid: drv.arm(now + saveMs, 'SAV') });
          }
        }

        snapshots.push(drv.status());
      }
      return { emitted, completedQuanta, preemptSaves, eccResets, final: snapshots.at(-1), snapshots };
    },
    buildTests() {
      const rng = mulberry32(107007);
      const types = ['LAUNCH', 'KERNEL_DONE', 'PAGE_FAULT', 'PAGE_RESOLVED', 'FORCE_PREEMPT', 'ECC_ERR', 'ADMIN_CLEAR', 'TICK'];
      const tenants = ['T1', 'T2', 'T3'];
      const tests = [];
      for (let t = 0; t < 205; t++) {
        let tsMs = 0;
        const events = [];
        for (let s = 0; s < 40; s++) {
          tsMs += rng() < 0.14 ? (175 + Math.floor(rng() * 430)) : Math.floor(rng() * 55);
          const type = types[Math.floor(rng() * types.length)];
          if (type === 'LAUNCH') events.push({ tsMs, type, tenant: tenants[Math.floor(rng() * tenants.length)] });
          else events.push({ tsMs, type });
        }
        tests.push({ bindMs: 55, quantumMs: 110, pageFaultMs: 75, saveMs: 65, resetMs: 80, maxEccResets: 2, events });
      }
      return tests;
    },
  },

  'robotics-gripper-conveyor': {
    id: 'robotics-gripper-conveyor',
    hostCode: HOST_ROBOT,
    spec: `Implement \`function solve(input)\` in plain JavaScript (ES2022) using pre-loaded \`ActuatorPlcBus\` (do NOT redeclare \`ActuatorPlcBus\`):

\`\`\`js
${HOST_ROBOT}
\`\`\`

Control a robotic pick-and-place arm & indexing conveyor cell with light-curtain safety freeze using \`const plc = new ActuatorPlcBus()\`.
\`input\`: \`{ indexMaxMs, extendMs, gripMs, retractMs, events }\` (\`events\` sorted by \`tsMs >= 0\`).
System invariants:
- Process \`plc.popDue(ev.tsMs)\` chronologically before each event. Cancel superseded timers immediately when leaving any phase.
- Collision interlock on \`plc\`: \`conveyorOn\` and \`armExtended\` can NEVER both be \`true\` (stop conveyor before extending arm; retract arm before starting conveyor; no redundant calls):
  - \`conveyorOn = true, armExtended = false\` ONLY while conveyor-indexing (unfrozen).
  - \`conveyorOn = false, armExtended = true\` while extending-arm, grip-pressurizing, retracting-arm, or frozen-with-arm-extended (i.e. light-curtain frozen from extending-arm, grip-pressurizing, or retracting-arm!).
  - \`conveyorOn = false, armExtended = false\` when home-idle, part-staged, frozen-from-indexing, or estop-latched.

Lifecycle rules (starts home-idle, \`pickedParts = 0, jamFaults = 0\`):
- \`{ tsMs, type: "FEED_NEXT" }\`: only in home-idle -> starts conveyor (\`conveyorOn = true\`, arms \`indexMaxMs\` at \`endAt = tsMs + indexMaxMs\`, enters conveyor-indexing, emits \`"INDEXING"\`).
- \`{ tsMs, type: "PART_AT_GATE" }\`: only in conveyor-indexing (unfrozen) -> cancels \`indexMaxMs\`, stops conveyor (\`conveyorOn = false\`), enters part-staged (0 timers, emits \`"STAGED"\`). If \`indexMaxMs\` expires before \`PART_AT_GATE\`, stops \`conveyorOn = false\`, increments \`jamFaults += 1\`, returns to home-idle (emits \`"FEED_JAM"\`)!
- \`{ tsMs, type: "PICK" }\`: only in part-staged -> extends arm (\`armExtended = true\`, arms \`extendMs\` at \`endAt = tsMs + extendMs\`, enters extending-arm, emits \`"EXTENDING"\`).
- When \`extendMs\` expires during extending-arm at \`t\`: enters **grip-pressurizing** (keeps \`armExtended = true\`, arms \`gripMs\` at \`endAt = t + gripMs\`, emits \`"GRIPPING"\`).
- \`{ tsMs, type: "VACUUM_LOCKED" }\`: only in grip-pressurizing (unfrozen) -> cancels \`gripMs\`, enters **retracting-arm** (\`carrying = true, armExtended = true\`, arms \`retractMs\` at \`endAt = tsMs + retractMs\`, emits \`"RETRACT_LOADED"\`).
- If \`gripMs\` expires at \`t\` OR \`{ tsMs, type: "PART_SLIP" }\` arrives during grip-pressurizing (unfrozen): increments \`jamFaults += 1\`, enters **retracting-arm** unloaded (\`carrying = false, armExtended = true\`, arms \`retractMs\` at \`endAt = (t_or_tsMs) + retractMs\`, emits \`"RETRACT_EMPTY"\`).
- When \`retractMs\` expires during retracting-arm at \`t\`: retracts \`armExtended = false\`, if \`carrying === true\` increments \`pickedParts += 1\` and emits \`"PLACED:" + pickedParts\` else emits \`"HOME_EMPTY"\`, and enters home-idle!
- **Safety Light-Curtain Freeze (\`{ tsMs, type: "CURTAIN_BREAK" }\` / \`{ tsMs, type: "CURTAIN_CLEAR" }\`)**:
  - \`CURTAIN_BREAK\` in conveyor-indexing, extending-arm, grip-pressurizing, or retracting-arm: cancels the active phase timer capturing \`remMs = endAt - tsMs\` (\`> 0\`), stops \`conveyorOn = false\` if indexing (note: if in extending/gripping/retracting, \`armExtended\` stays \`true\` — mechanical brake holds arm in place until clear or safe-abort!), and enters frozen-curtain remembering the interrupted phase (and \`carrying\` if retracting), emitting \`"CURTAIN_HOLD"\`.
  - \`CURTAIN_CLEAR\` in frozen-curtain: restores the interrupted phase (turning \`conveyorOn = true\` if resuming conveyor-indexing!), re-arms its timer for \`endAt = tsMs + remMs\`, and emits \`"CURTAIN_RESUME"\`.
  - \`{ tsMs, type: "ABORT_CYCLE" }\`:
    - If currently in frozen-curtain: rejects with \`"CLEAR_CURTAIN_FIRST"\` (staying frozen).
    - Else if in conveyor-indexing or part-staged: cancels timer (if indexing), ensures \`conveyorOn = false\`, and returns immediately to home-idle (emits \`"CYCLE_ABORTED"\`).
    - Else if in extending-arm or grip-pressurizing: cancels timer and enters **retracting-arm** unloaded (\`carrying = false, armExtended = true\`, arms \`tsMs + retractMs\`, emits \`"RETRACT_EMPTY"\`).
    - Ignored in all other states (home-idle, retracting-arm, or estop-latched).
- \`{ tsMs, type: "ESTOP" }\`: from ANY state except estop-latched -> cancels timers, stops \`conveyorOn = false\` (if on) and emergency-retracts \`armExtended = false\` (if true), enters **estop-latched** (emits \`"ESTOP"\`).
- \`{ tsMs, type: "RESET_CELL" }\`: ONLY in estop-latched -> enters home-idle (emits \`"CELL_READY"\`). \`{ tsMs, type: "TICK" }\`: advances timers.

Record \`plc.status()\` after each event. Return \`{ emitted, pickedParts, jamFaults, final: snapshots.at(-1), snapshots }\`.`,
    oracle(input) {
      const ActuatorPlcBus = evalHost(HOST_ROBOT, 'ActuatorPlcBus');
      const plc = new ActuatorPlcBus();
      const { indexMaxMs, extendMs, gripMs, retractMs, events } = input;

      let state = 'HOME';
      // HOME, INDEXING, STAGED, EXTENDING, GRIPPING, RETRACTING, FROZEN_INDEX, FROZEN_ARM, ESTOP
      let conv = false, arm = false;
      let pickedParts = 0, jamFaults = 0;
      let ctx = {};
      const emitted = [];

      const posture = (s) => {
        if (s === 'INDEXING') return [true, false];
        if (['EXTENDING', 'GRIPPING', 'RETRACTING', 'FROZEN_ARM'].includes(s)) return [false, true];
        return [false, false];
      };
      const sync = (s) => {
        const [wc, wa] = posture(s);
        if (!wc && conv) { plc.setConveyor(false); conv = false; }
        if (!wa && arm) { plc.setArmExtended(false); arm = false; }
        if (wc && !conv) { plc.setConveyor(true); conv = true; }
        if (wa && !arm) { plc.setArmExtended(true); arm = true; }
      };
      const clearT = () => { if (ctx.tid !== undefined) plc.cancel(ctx.tid); };
      const go = (s, c = {}) => { state = s; ctx = c; sync(s); };

      const onDue = (due) => {
        const t = due.fireAtMs;
        if (state === 'INDEXING' && due.id === ctx.tid) {
          ctx.tid = undefined; jamFaults += 1; emitted.push('FEED_JAM'); go('HOME');
        } else if (state === 'EXTENDING' && due.id === ctx.tid) {
          ctx.tid = undefined;
          const endAt = t + gripMs;
          emitted.push('GRIPPING');
          go('GRIPPING', { endAt, tid: plc.arm(endAt, 'GRP') });
        } else if (state === 'GRIPPING' && due.id === ctx.tid) {
          ctx.tid = undefined;
          jamFaults += 1;
          const endAt = t + retractMs;
          emitted.push('RETRACT_EMPTY');
          go('RETRACTING', { carrying: false, endAt, tid: plc.arm(endAt, 'RET') });
        } else if (state === 'RETRACTING' && due.id === ctx.tid) {
          ctx.tid = undefined;
          if (ctx.carrying) { pickedParts += 1; emitted.push(`PLACED:${pickedParts}`); }
          else emitted.push('HOME_EMPTY');
          go('HOME');
        }
      };

      const snapshots = [];
      for (const ev of events) {
        let d;
        while ((d = plc.popDue(ev.tsMs)) !== null) onDue(d);
        const now = ev.tsMs;

        if (ev.type === 'ESTOP') {
          if (state !== 'ESTOP') { clearT(); emitted.push('ESTOP'); go('ESTOP'); }
        } else if (ev.type === 'RESET_CELL') {
          if (state === 'ESTOP') { emitted.push('CELL_READY'); go('HOME'); }
        } else if (ev.type === 'FEED_NEXT') {
          if (state === 'HOME') {
            const endAt = now + indexMaxMs;
            emitted.push('INDEXING');
            go('INDEXING', { endAt, tid: plc.arm(endAt, 'IDX') });
          }
        } else if (ev.type === 'PART_AT_GATE') {
          if (state === 'INDEXING') {
            clearT(); emitted.push('STAGED'); go('STAGED');
          }
        } else if (ev.type === 'PICK') {
          if (state === 'STAGED') {
            const endAt = now + extendMs;
            emitted.push('EXTENDING');
            go('EXTENDING', { endAt, tid: plc.arm(endAt, 'EXT') });
          }
        } else if (ev.type === 'VACUUM_LOCKED') {
          if (state === 'GRIPPING') {
            clearT();
            const endAt = now + retractMs;
            emitted.push('RETRACT_LOADED');
            go('RETRACTING', { carrying: true, endAt, tid: plc.arm(endAt, 'RET') });
          }
        } else if (ev.type === 'PART_SLIP') {
          if (state === 'GRIPPING') {
            clearT();
            jamFaults += 1;
            const endAt = now + retractMs;
            emitted.push('RETRACT_EMPTY');
            go('RETRACTING', { carrying: false, endAt, tid: plc.arm(endAt, 'RET') });
          }
        } else if (ev.type === 'CURTAIN_BREAK') {
          if (state === 'INDEXING') {
            clearT(); emitted.push('CURTAIN_HOLD');
            go('FROZEN_INDEX', { remMs: ctx.endAt - now });
          } else if (['EXTENDING', 'GRIPPING', 'RETRACTING'].includes(state)) {
            clearT(); emitted.push('CURTAIN_HOLD');
            go('FROZEN_ARM', { prev: state, carrying: ctx.carrying ?? false, remMs: ctx.endAt - now });
          }
        } else if (ev.type === 'CURTAIN_CLEAR') {
          if (state === 'FROZEN_INDEX') {
            const endAt = now + ctx.remMs;
            emitted.push('CURTAIN_RESUME');
            go('INDEXING', { endAt, tid: plc.arm(endAt, 'IDX') });
          } else if (state === 'FROZEN_ARM') {
            const endAt = now + ctx.remMs;
            emitted.push('CURTAIN_RESUME');
            go(ctx.prev, { carrying: ctx.carrying, endAt, tid: plc.arm(endAt, 'RES') });
          }
        } else if (ev.type === 'ABORT_CYCLE') {
          if (state === 'FROZEN_INDEX' || state === 'FROZEN_ARM') {
            emitted.push('CLEAR_CURTAIN_FIRST');
          } else if (state === 'INDEXING' || state === 'STAGED') {
            clearT(); emitted.push('CYCLE_ABORTED'); go('HOME');
          } else if (state === 'EXTENDING' || state === 'GRIPPING') {
            clearT();
            const endAt = now + retractMs;
            emitted.push('RETRACT_EMPTY');
            go('RETRACTING', { carrying: false, endAt, tid: plc.arm(endAt, 'RET') });
          }
        }

        snapshots.push(plc.status());
      }
      return { emitted, pickedParts, jamFaults, final: snapshots.at(-1), snapshots };
    },
    buildTests() {
      const rng = mulberry32(108008);
      const types = ['FEED_NEXT', 'PART_AT_GATE', 'PICK', 'VACUUM_LOCKED', 'PART_SLIP', 'CURTAIN_BREAK', 'CURTAIN_CLEAR', 'ABORT_CYCLE', 'ESTOP', 'RESET_CELL', 'TICK'];
      const tests = [];
      for (let t = 0; t < 205; t++) {
        let tsMs = 0;
        const events = [];
        for (let s = 0; s < 40; s++) {
          tsMs += rng() < 0.14 ? (170 + Math.floor(rng() * 410)) : Math.floor(rng() * 55);
          const type = types[Math.floor(rng() * types.length)];
          events.push({ tsMs, type });
        }
        tests.push({ indexMaxMs: 85, extendMs: 65, gripMs: 70, retractMs: 60, events });
      }
      return tests;
    },
  },

  'stripe-webhook-idempotency-worker': {
    id: 'stripe-webhook-idempotency-worker',
    hostCode: HOST_WEBHOOK,
    spec: `Implement \`function solve(input)\` in plain JavaScript (ES2022) using pre-loaded \`LeaseQueueStore\` (do NOT redeclare \`LeaseQueueStore\`):

\`\`\`js
${HOST_WEBHOOK}
\`\`\`

Simulate a transactional webhook delivery worker with visibility-lease renewal, HTTP 429 rate-limit snoozing, poison-pill DLQ, and graceful worker draining using \`const store = new LeaseQueueStore()\`.
\`input\`: \`{ leaseRenewMs, httpRpcMs, snoozeMs, maxAttempts, events }\` (\`maxAttempts >= 1\`, \`events\` sorted by \`tsMs >= 0\`).
System invariants:
- Process \`store.popDue(ev.tsMs)\` chronologically before each event. Cancel superseded timers immediately when leaving any phase.
- Interlocks on \`store\`: \`claimedJob\` (\`string | null\`) must be non-null before \`txOpen\` becomes \`true\`, and \`txOpen\` MUST become \`false\` before releasing \`setClaimedJob(null)\` or claiming another job (no redundant calls):
  - \`claimedJob = null, txOpen = false\` when idle, rate-snoozed, or worker-drained.
  - \`claimedJob = jobId, txOpen = false\` when claimed-preparing (before HTTP call).
  - \`claimedJob = jobId, txOpen = true\` while executing-http (with or without deferred worker drain).

Lifecycle rules (starts idle, \`delivered = 0, dlqCount = 0, leaseLosses = 0\`, attempt map \`attemptsByJob = Map()\`):
- \`{ tsMs, type: "POLL_JOB", jobId }\` (non-empty string \`jobId\`):
  - If worker-drained: emits \`"WORKER_STOPPED"\`.
  - Else if rate-snoozed: emits \`"SNOOZED_SKIP"\`.
  - Else if idle: claims \`store.setClaimedJob(jobId)\`, increments \`att = (attemptsByJob.get(jobId) ?? 0) + 1; attemptsByJob.set(jobId, att)\`. If \`att > maxAttempts\`, immediately dead-letters without opening tx (\`dlqCount += 1\`, releases \`setClaimedJob(null)\`, returns to idle, emits \`"DLQ:" + jobId\`); otherwise enters **claimed-preparing** (arms periodic lease-renewal timer \`leaseRenewMs\`, emits \`"CLAIMED:" + jobId + ":" + att\`).
  - Else (already holding a job): emits \`"SLOT_BUSY"\`.
- Periodic \`leaseRenewMs\` timer runs while holding \`claimedJob\` (claimed-preparing or executing-http): each firing at \`t\` emits \`"RENEW:" + claimedJob\` and re-arms \`t + leaseRenewMs\`.
- \`{ tsMs, type: "BEGIN_HTTP" }\`: only in claimed-preparing -> opens \`txOpen = true\`, arms \`httpRpcMs\` alongside \`leaseRenewMs\`, and enters **executing-http** (emits \`"HTTP_POST:" + jobId\`).
- \`{ tsMs, type: "HTTP_200" }\`: only in executing-http -> cancels \`httpRpcMs\` and \`leaseRenewMs\`, \`delivered += 1\`, closes \`txOpen = false\` then releases \`setClaimedJob(null)\`, emits \`"DELIVERED:" + jobId\`, and if deferred \`DRAIN_WORKER\` was pending enters **worker-drained** (emits \`"DRAINED"\`) else enters idle!
- \`{ tsMs, type: "HTTP_429" }\`: only in executing-http -> cancels \`httpRpcMs\` and \`leaseRenewMs\`, closes \`txOpen = false\` then releases \`setClaimedJob(null)\`, emits \`"RATE_LIMITED:" + jobId\`:
  - If deferred \`DRAIN_WORKER\` was pending: enters **worker-drained** immediately without snooze timer (emits \`"DRAINED"\`)!
  - Else enters **rate-snoozed** (arms \`snoozeMs\`; when \`snoozeMs\` expires at \`t\`, returns to idle emitting \`"SNOOZE_END"\`).
- **HTTP 500 / Timeout** (on \`httpRpcMs\` expiry at \`t\` OR \`{ tsMs, type: "HTTP_500" }\` during executing-http):
  - Cancels \`httpRpcMs\` and \`leaseRenewMs\`, closes \`txOpen = false\` then releases \`setClaimedJob(null)\`.
  - If \`attemptsByJob.get(jobId) >= maxAttempts\`: \`dlqCount += 1\`, emits \`"DLQ:" + jobId\`; else emits \`"RETRY_LATER:" + jobId\`.
  - If deferred \`DRAIN_WORKER\` was pending: enters **worker-drained** (emits \`"DRAINED"\`); else enters idle.
- \`{ tsMs, type: "LEASE_REVOKED" }\`: in claimed-preparing or executing-http -> cancels all timers, \`leaseLosses += 1\`, closes \`txOpen = false\` (if open) then releases \`setClaimedJob(null)\`, emits \`"FENCED:" + jobId\`; if deferred \`DRAIN_WORKER\` was pending enters **worker-drained** (emits \`"DRAINED"\`) else enters idle.
- \`{ tsMs, type: "DRAIN_WORKER" }\`:
  - In idle or rate-snoozed: cancels \`snoozeMs\` (if snoozed), enters **worker-drained** (emits \`"DRAINED"\`).
  - In claimed-preparing (HTTP not started yet!): cancels \`leaseRenewMs\`, rolls back attempt count \`attemptsByJob.set(jobId, att - 1)\` so the unstarted job isn't penalized!, releases \`setClaimedJob(null)\`, enters **worker-drained** (emits \`"DRAINED"\`).
  - In executing-http (if not already deferred-drain): marks deferred drain pending on the in-flight HTTP transaction (emits \`"DRAIN_WAIT:" + jobId\`).
- \`{ tsMs, type: "RESUME_WORKER" }\`: ONLY in worker-drained -> enters idle (emits \`"WORKER_READY"\`). \`{ tsMs, type: "TICK" }\`: advances timers.

Record \`store.status()\` after each event. Return \`{ emitted, delivered, dlqCount, leaseLosses, final: snapshots.at(-1), snapshots }\`.`,
    oracle(input) {
      const LeaseQueueStore = evalHost(HOST_WEBHOOK, 'LeaseQueueStore');
      const store = new LeaseQueueStore();
      const { leaseRenewMs, httpRpcMs, snoozeMs, maxAttempts, events } = input;

      let state = 'IDLE'; // IDLE, PREPARING, HTTP, HTTP_DRAIN, SNOOZED, DRAINED
      let claimed = null, tx = false;
      let delivered = 0, dlqCount = 0, leaseLosses = 0;
      const attempts = new Map();
      let ctx = {};
      const emitted = [];

      const sync = (wantJob, wantTx) => {
        if (!wantTx && tx) { store.setTxOpen(false); tx = false; }
        if (claimed !== wantJob) {
          if (claimed !== null) { store.setClaimedJob(null); claimed = null; }
          if (wantJob !== null) { store.setClaimedJob(wantJob); claimed = wantJob; }
        }
        if (wantTx && !tx) { store.setTxOpen(true); tx = true; }
      };
      const clearT = () => {
        for (const k of ['tid', 'leaseId']) if (ctx[k] !== undefined) store.cancel(ctx[k]);
      };
      const go = (s, c = {}) => {
        state = s; ctx = c;
        const jb = ['PREPARING', 'HTTP', 'HTTP_DRAIN'].includes(s) ? c.jobId : null;
        const to = s === 'HTTP' || s === 'HTTP_DRAIN';
        sync(jb, to);
      };

      const finishHttp = (draining) => {
        if (draining) { emitted.push('DRAINED'); go('DRAINED'); }
        else go('IDLE');
      };

      const fail500 = () => {
        const { jobId } = ctx;
        const draining = state === 'HTTP_DRAIN';
        clearT();
        if ((attempts.get(jobId) ?? 0) >= maxAttempts) {
          dlqCount += 1; emitted.push(`DLQ:${jobId}`);
        } else {
          emitted.push(`RETRY_LATER:${jobId}`);
        }
        finishHttp(draining);
      };

      const onDue = (due) => {
        const t = due.fireAtMs;
        if (['PREPARING', 'HTTP', 'HTTP_DRAIN'].includes(state) && due.id === ctx.leaseId) {
          emitted.push(`RENEW:${ctx.jobId}`);
          ctx.leaseId = store.arm(t + leaseRenewMs, 'LSE');
        } else if ((state === 'HTTP' || state === 'HTTP_DRAIN') && due.id === ctx.tid) {
          ctx.tid = undefined; fail500();
        } else if (state === 'SNOOZED' && due.id === ctx.tid) {
          ctx.tid = undefined; emitted.push('SNOOZE_END'); go('IDLE');
        }
      };

      const snapshots = [];
      for (const ev of events) {
        let d;
        while ((d = store.popDue(ev.tsMs)) !== null) onDue(d);
        const now = ev.tsMs;

        if (ev.type === 'POLL_JOB') {
          if (state === 'DRAINED') emitted.push('WORKER_STOPPED');
          else if (state === 'SNOOZED') emitted.push('SNOOZED_SKIP');
          else if (state === 'IDLE') {
            const att = (attempts.get(ev.jobId) ?? 0) + 1;
            attempts.set(ev.jobId, att);
            sync(ev.jobId, false);
            if (att > maxAttempts) {
              dlqCount += 1;
              emitted.push(`DLQ:${ev.jobId}`);
              go('IDLE');
            } else {
              emitted.push(`CLAIMED:${ev.jobId}:${att}`);
              go('PREPARING', { jobId: ev.jobId, leaseId: store.arm(now + leaseRenewMs, 'LSE') });
            }
          } else {
            emitted.push('SLOT_BUSY');
          }
        } else if (ev.type === 'BEGIN_HTTP') {
          if (state === 'PREPARING') {
            emitted.push(`HTTP_POST:${ctx.jobId}`);
            go('HTTP', { jobId: ctx.jobId, leaseId: ctx.leaseId, tid: store.arm(now + httpRpcMs, 'HTP') });
          }
        } else if (ev.type === 'HTTP_200') {
          if (state === 'HTTP' || state === 'HTTP_DRAIN') {
            const { jobId } = ctx;
            const draining = state === 'HTTP_DRAIN';
            clearT();
            delivered += 1;
            emitted.push(`DELIVERED:${jobId}`);
            finishHttp(draining);
          }
        } else if (ev.type === 'HTTP_429') {
          if (state === 'HTTP' || state === 'HTTP_DRAIN') {
            const { jobId } = ctx;
            const draining = state === 'HTTP_DRAIN';
            clearT();
            emitted.push(`RATE_LIMITED:${jobId}`);
            if (draining) { emitted.push('DRAINED'); go('DRAINED'); }
            else go('SNOOZED', { tid: store.arm(now + snoozeMs, 'SNZ') });
          }
        } else if (ev.type === 'HTTP_500') {
          if (state === 'HTTP' || state === 'HTTP_DRAIN') fail500();
        } else if (ev.type === 'LEASE_REVOKED') {
          if (['PREPARING', 'HTTP', 'HTTP_DRAIN'].includes(state)) {
            const { jobId } = ctx;
            const draining = state === 'HTTP_DRAIN';
            clearT();
            leaseLosses += 1;
            emitted.push(`FENCED:${jobId}`);
            finishHttp(draining);
          }
        } else if (ev.type === 'DRAIN_WORKER') {
          if (state === 'IDLE' || state === 'SNOOZED') {
            clearT(); emitted.push('DRAINED'); go('DRAINED');
          } else if (state === 'PREPARING') {
            const { jobId } = ctx;
            clearT();
            attempts.set(jobId, (attempts.get(jobId) ?? 1) - 1);
            emitted.push('DRAINED');
            go('DRAINED');
          } else if (state === 'HTTP') {
            emitted.push(`DRAIN_WAIT:${ctx.jobId}`);
            go('HTTP_DRAIN', { ...ctx });
          }
        } else if (ev.type === 'RESUME_WORKER') {
          if (state === 'DRAINED') { emitted.push('WORKER_READY'); go('IDLE'); }
        }

        snapshots.push(store.status());
      }
      return { emitted, delivered, dlqCount, leaseLosses, final: snapshots.at(-1), snapshots };
    },
    buildTests() {
      const rng = mulberry32(109009);
      const types = ['POLL_JOB', 'BEGIN_HTTP', 'HTTP_200', 'HTTP_429', 'HTTP_500', 'LEASE_REVOKED', 'DRAIN_WORKER', 'RESUME_WORKER', 'TICK'];
      const jobs = ['J1', 'J2', 'J3', 'J4'];
      const tests = [];
      for (let t = 0; t < 205; t++) {
        let tsMs = 0;
        const events = [];
        for (let s = 0; s < 40; s++) {
          tsMs += rng() < 0.14 ? (170 + Math.floor(rng() * 420)) : Math.floor(rng() * 55);
          const type = types[Math.floor(rng() * types.length)];
          if (type === 'POLL_JOB') events.push({ tsMs, type, jobId: jobs[Math.floor(rng() * jobs.length)] });
          else events.push({ tsMs, type });
        }
        tests.push({ leaseRenewMs: 95, httpRpcMs: 70, snoozeMs: 80, maxAttempts: 2, events });
      }
      return tests;
    },
  },

  'optical-dwdm-amplifier-link': {
    id: 'optical-dwdm-amplifier-link',
    hostCode: HOST_OPTICAL,
    spec: `Implement \`function solve(input)\` in plain JavaScript (ES2022) using pre-loaded \`OpticalLineHw\` (do NOT redeclare \`OpticalLineHw\`):

\`\`\`js
${HOST_OPTICAL}
\`\`\`

Control a DWDM optical line amplifier with ITU eye-safety shutter interlocks, Automatic Power Reduction (APR), bleed-down discharge before shutter opening, and Automatic Laser Shutdown (ALS) restarts using \`const hw = new OpticalLineHw()\`.
\`input\`: \`{ probeMs, aprHoldMs, bleedDownMs, alsCoolMs, osnrCheckMs, maxAlsPulses, events }\` (\`maxAlsPulses >= 1\`, \`events\` sorted by \`tsMs >= 0\`).
System invariants:
- Process \`hw.popDue(ev.tsMs)\` chronologically before each event. Cancel superseded timers immediately when leaving any phase.
- Eye-safety interlocks on \`hw\`: \`shutterClosed\` MUST be \`true\` before \`highGain\` becomes \`true\`, and \`highGain\` MUST become \`false\` before \`shutterClosed\` becomes \`false\` (no redundant toggles):
  - \`shutterClosed = false, highGain = false\` ONLY when shutter-open-maint.
  - \`shutterClosed = true, highGain = false\` when armed-dark, continuity-probing, apr-reduced-hold, bleed-down-opening, als-cooldown, or als-lockout.
  - \`shutterClosed = true, highGain = true\` ONLY when high-gain-active.

Lifecycle rules (starts shutter-open-maint, \`highGainEntries = 0, losTrips = 0, alsPulses = 0\`):
- \`{ tsMs, type: "CLOSE_SHUTTER" }\`: only in shutter-open-maint -> closes \`shutterClosed = true\`, enters **armed-dark** (\`alsPulses = 0\`, emits \`"ARMED_DARK"\`).
- \`{ tsMs, type: "SIGNAL_IN" }\`:
  - In armed-dark or als-cooldown: cancels \`alsCoolMs\` (if in als-cooldown), enters **continuity-probing** (arms \`probeMs\`, emits \`"PROBING"\`).
  - Ignored in other states.
- When \`probeMs\` expires during continuity-probing at \`t\`: raises \`highGain = true\`, resets \`alsPulses = 0\`, increments \`highGainEntries += 1\`, arms periodic \`osnrCheckMs\` monitor timer at \`t + osnrCheckMs\`, enters **high-gain-active** (emits \`"HIGH_GAIN:" + highGainEntries\`).
- Periodic \`osnrCheckMs\` runs ONLY while in high-gain-active: each firing at \`t\` emits \`"OSNR_SAMPLE"\` and re-arms \`t + osnrCheckMs\`.
- **Automatic Power Reduction (APR)**:
  - \`{ tsMs, type: "OSNR_DEGRADED" }\`: only in high-gain-active -> cancels \`osnrCheckMs\`, drops \`highGain = false\` (keeping \`shutterClosed = true\`!), arms \`aprHoldMs\`, enters **apr-reduced-hold** (emits \`"APR_HOLD"\`).
  - \`{ tsMs, type: "OSNR_RESTORED" }\`: only in apr-reduced-hold -> cancels \`aprHoldMs\`, raises \`highGain = true\`, increments \`highGainEntries += 1\`, arms \`osnrCheckMs\`, returns to **high-gain-active** (emits \`"HIGH_GAIN:" + highGainEntries\`).
  - If \`aprHoldMs\` expires during apr-reduced-hold at \`t\`: triggers **ALS Shutdown** at \`t\`!
- **Loss of Signal (LOS) & Automatic Laser Shutdown (ALS)**:
  - Triggered by \`aprHoldMs\` timeout at \`t\` OR \`{ tsMs, type: "LOS" }\` during continuity-probing, high-gain-active, or apr-reduced-hold:
    - Cancels timers, drops \`highGain = false\` (if on), increments \`losTrips += 1\`, emits \`"LOS_TRIP:" + losTrips\`, and enters **als-cooldown** (arms \`alsCoolMs\`).
  - When \`alsCoolMs\` expires during als-cooldown at \`t\`: increments \`alsPulses += 1\`:
    - If \`alsPulses > maxAlsPulses\`: enters **als-lockout** (0 timers, \`shutterClosed = true, highGain = false\`, emits \`"ALS_LOCKOUT"\`)!
    - Else emits \`"ALS_PULSE:" + alsPulses\` and automatically enters **continuity-probing** (arms \`t + probeMs\`).
- **Safe Maintenance Shutter Open (\`{ tsMs, type: "OPEN_SHUTTER" }\`)**:
  - Ignored if already in shutter-open-maint or bleed-down-opening.
  - If currently in **high-gain-active**: cannot open shutter before capacitor bleed-down! Cancels \`osnrCheckMs\`, drops \`highGain = false\` (keeping \`shutterClosed = true\` during bleed-down!), arms \`bleedDownMs\`, and enters **bleed-down-opening** (emits \`"BLEEDING"\`; \`LOS\` is ignored during bleed-down-opening, and when \`bleedDownMs\` expires at \`t\`, opens \`shutterClosed = false\`, resets \`alsPulses = 0\`, enters shutter-open-maint emitting \`"SHUTTER_OPEN"\`).
  - In any other closed-shutter state (armed-dark, continuity-probing, apr-reduced-hold, als-cooldown, OR als-lockout — opening shutter for maintenance clears ALS lockout too!): cancels timers, opens \`shutterClosed = false\`, resets \`alsPulses = 0\`, and enters **shutter-open-maint** immediately (emits \`"SHUTTER_OPEN"\`). \`{ tsMs, type: "TICK" }\`: advances timers.

Record \`hw.status()\` after each event. Return \`{ emitted, highGainEntries, losTrips, final: snapshots.at(-1), snapshots }\`.`,
    oracle(input) {
      const OpticalLineHw = evalHost(HOST_OPTICAL, 'OpticalLineHw');
      const hw = new OpticalLineHw();
      const { probeMs, aprHoldMs, bleedDownMs, alsCoolMs, osnrCheckMs, maxAlsPulses, events } = input;

      let state = 'OPEN_MAINT';
      // OPEN_MAINT, ARMED_DARK, PROBING, HIGH_GAIN, APR_HOLD, BLEEDING, ALS_COOL, ALS_LOCKOUT
      let sc = false, hg = false;
      let highGainEntries = 0, losTrips = 0, alsPulses = 0;
      let ctx = {};
      const emitted = [];

      const posture = (s) => {
        if (s === 'OPEN_MAINT') return [false, false];
        if (s === 'HIGH_GAIN') return [true, true];
        return [true, false];
      };
      const sync = (s) => {
        const [ws, wh] = posture(s);
        if (!wh && hg) { hw.setHighGain(false); hg = false; }
        if (!ws && sc) { hw.setShutterClosed(false); sc = false; }
        if (ws && !sc) { hw.setShutterClosed(true); sc = true; }
        if (wh && !hg) { hw.setHighGain(true); hg = true; }
      };
      const clearT = () => { if (ctx.tid !== undefined) hw.cancel(ctx.tid); };
      const go = (s, c = {}) => { state = s; ctx = c; sync(s); };

      const enterHighGain = (atMs) => {
        alsPulses = 0;
        highGainEntries += 1;
        emitted.push(`HIGH_GAIN:${highGainEntries}`);
        go('HIGH_GAIN', { tid: hw.arm(atMs + osnrCheckMs, 'OSNR') });
      };

      const tripLos = (atMs) => {
        clearT();
        losTrips += 1;
        emitted.push(`LOS_TRIP:${losTrips}`);
        go('ALS_COOL', { tid: hw.arm(atMs + alsCoolMs, 'ALS') });
      };

      const onDue = (due) => {
        const t = due.fireAtMs;
        if (state === 'PROBING' && due.id === ctx.tid) {
          ctx.tid = undefined; enterHighGain(t);
        } else if (state === 'HIGH_GAIN' && due.id === ctx.tid) {
          emitted.push('OSNR_SAMPLE');
          ctx.tid = hw.arm(t + osnrCheckMs, 'OSNR');
        } else if (state === 'APR_HOLD' && due.id === ctx.tid) {
          ctx.tid = undefined; tripLos(t);
        } else if (state === 'ALS_COOL' && due.id === ctx.tid) {
          ctx.tid = undefined;
          alsPulses += 1;
          if (alsPulses > maxAlsPulses) {
            emitted.push('ALS_LOCKOUT'); go('ALS_LOCKOUT');
          } else {
            emitted.push(`ALS_PULSE:${alsPulses}`);
            go('PROBING', { tid: hw.arm(t + probeMs, 'PRB') });
          }
        } else if (state === 'BLEEDING' && due.id === ctx.tid) {
          ctx.tid = undefined; alsPulses = 0; emitted.push('SHUTTER_OPEN'); go('OPEN_MAINT');
        }
      };

      const snapshots = [];
      for (const ev of events) {
        let d;
        while ((d = hw.popDue(ev.tsMs)) !== null) onDue(d);
        const now = ev.tsMs;

        if (ev.type === 'CLOSE_SHUTTER') {
          if (state === 'OPEN_MAINT') {
            alsPulses = 0; emitted.push('ARMED_DARK'); go('ARMED_DARK');
          }
        } else if (ev.type === 'SIGNAL_IN') {
          if (state === 'ARMED_DARK' || state === 'ALS_COOL') {
            clearT();
            emitted.push('PROBING');
            go('PROBING', { tid: hw.arm(now + probeMs, 'PRB') });
          }
        } else if (ev.type === 'OSNR_DEGRADED') {
          if (state === 'HIGH_GAIN') {
            clearT();
            emitted.push('APR_HOLD');
            go('APR_HOLD', { tid: hw.arm(now + aprHoldMs, 'APR') });
          }
        } else if (ev.type === 'OSNR_RESTORED') {
          if (state === 'APR_HOLD') {
            clearT(); enterHighGain(now);
          }
        } else if (ev.type === 'LOS') {
          if (['PROBING', 'HIGH_GAIN', 'APR_HOLD'].includes(state)) tripLos(now);
        } else if (ev.type === 'OPEN_SHUTTER') {
          if (state === 'HIGH_GAIN') {
            clearT();
            emitted.push('BLEEDING');
            go('BLEEDING', { tid: hw.arm(now + bleedDownMs, 'BLD') });
          } else if (!['OPEN_MAINT', 'BLEEDING'].includes(state)) {
            clearT();
            alsPulses = 0;
            emitted.push('SHUTTER_OPEN');
            go('OPEN_MAINT');
          }
        }

        snapshots.push(hw.status());
      }
      return { emitted, highGainEntries, losTrips, final: snapshots.at(-1), snapshots };
    },
    buildTests() {
      const rng = mulberry32(110010);
      const types = ['CLOSE_SHUTTER', 'SIGNAL_IN', 'OSNR_DEGRADED', 'OSNR_RESTORED', 'LOS', 'OPEN_SHUTTER', 'TICK'];
      const tests = [];
      for (let t = 0; t < 205; t++) {
        let tsMs = 0;
        const events = [];
        for (let s = 0; s < 40; s++) {
          tsMs += rng() < 0.14 ? (170 + Math.floor(rng() * 420)) : Math.floor(rng() * 55);
          const type = types[Math.floor(rng() * types.length)];
          events.push({ tsMs, type });
        }
        tests.push({ probeMs: 60, aprHoldMs: 85, bleedDownMs: 65, alsCoolMs: 75, osnrCheckMs: 110, maxAlsPulses: 2, events });
      }
      return tests;
    },
  },
};

export const TASK_IDS = Object.keys(TASKS);
assert.equal(TASK_IDS.length, 10, 'Expected 10 tasks in mealy-typestate-automaton');
