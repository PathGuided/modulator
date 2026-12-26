// Controllers 6-10 for harel-hierarchical-statecharts (205 multi-cycle traces each = 1,025 traces).
import vm from 'node:vm';
import { mulberry32, TIMER_WHEEL } from './tasks-part1.mjs';

function makeHostCtor(hostCode, className) {
  const ctx = vm.createContext({ Map, Set, Array, Object, Math, Number, String, Boolean, Error, structuredClone });
  new vm.Script(hostCode).runInContext(ctx);
  return ctx[className];
}

// ============================================================================
// 6. hyperbaric-airlock-transfer (Mutual-Exclusion Fork: sealsInflated -> compressorsOn XOR decompValveOpen)
// ============================================================================
const HOST_AIRLOCK = `
class AirlockHatchHw {
  ${TIMER_WHEEL}
  #sealsInflated = false;
  #compressorsOn = false;
  #decompValveOpen = false;
  #violations = 0;

  setSealsInflated(on) {
    const b = Boolean(on);
    if (b === this.#sealsInflated || (!b && (this.#compressorsOn || this.#decompValveOpen))) this.#violations += 1;
    this.#sealsInflated = b;
  }
  setCompressors(on) {
    const b = Boolean(on);
    if (b === this.#compressorsOn || (b && (!this.#sealsInflated || this.#decompValveOpen))) this.#violations += 1;
    this.#compressorsOn = b;
  }
  setDecompValve(open) {
    const b = Boolean(open);
    if (b === this.#decompValveOpen || (b && (!this.#sealsInflated || this.#compressorsOn))) this.#violations += 1;
    this.#decompValveOpen = b;
  }
  status() {
    return {
      activeTimers: this.activeTimers(),
      sealsInflated: this.#sealsInflated,
      compressorsOn: this.#compressorsOn,
      decompValveOpen: this.#decompValveOpen,
      violations: this.#violations,
    };
  }
}
globalThis.AirlockHatchHw = AirlockHatchHw;
`.trim();

const AirlockCtor = makeHostCtor(HOST_AIRLOCK, 'AirlockHatchHw');

const TASK_AIRLOCK = {
  id: 'hyperbaric-airlock-transfer',
  hostCode: HOST_AIRLOCK,
  spec: `Implement \`function solve(input)\` controlling a pre-loaded \`AirlockHatchHw\` hyperbaric saturation diving airlock across multi-cycle pressurization, depth hold, O2 scrub re-compression, staged decompression, deferred surface exit, and CO2 life-support lockout.

Pre-loaded host class (\`AirlockHatchHw\` is pre-defined on \`globalThis\`; inside \`solve(input)\` instantiate \`const lock = new AirlockHatchHw();\` — \`lock\` is NOT pre-instantiated globally, and do NOT redeclare \`class AirlockHatchHw\`):
- \`lock.arm(fireAtMs, tag) -> timerId\`, \`lock.cancel(timerId) -> boolean\`, \`lock.popDue(upToMs) -> { id, fireAtMs, tag } | null\`.
- Moore hardware interlocks (redundant toggles OR ordering/exclusivity breaches increment \`violations\`):
  - \`lock.setSealsInflated(on)\`: cannot set \`false\` while \`compressorsOn\` or \`decompValveOpen\` is \`true\`.
  - \`lock.setCompressors(on)\`: requires \`sealsInflated === true && decompValveOpen === false\` to set \`true\`.
  - \`lock.setDecompValve(open)\`: requires \`sealsInflated === true && compressorsOn === false\` to set \`true\`.
- \`lock.status() -> { activeTimers, sealsInflated, compressorsOn, decompValveOpen, violations }\`.

Input shape:
\`{ pressMs, scrubMs, decompMs, equalizeMs, o2MonitorMs, maxCo2Alerts, events: Array<{ tsMs, type }> }\`

Lifecycle & Rules:
1. Coarse states:
   - \`HATCH_OPEN\` (initial): \`(sealsInflated=false, compressorsOn=false, decompValveOpen=false)\`, 0 active timers.
   - \`SEALED_DIVE\` (dive \`dive = 1, 2, ...\` incremented on each entry from \`HATCH_OPEN\`):
     - Runs a continuous periodic O2 monitor timer armed at \`now + o2MonitorMs\` on \`SEALED_DIVE\` entry, re-arming at \`due.fireAtMs + o2MonitorMs\` and emitting \`"O2_SCAN:<dive>"\` on every fire **uninterrupted across all \`SEALED_DIVE\` sub-modes**.
     - Session fields: \`co2Alerts = 0\`, \`surfacePending = false\`.
     - Sub-modes inside \`SEALED_DIVE\`:
       - \`PRESSURIZING\`: \`(sealsInflated=true, compressorsOn=true, decompValveOpen=false)\`. Armed with \`now + pressMs\`; on fire:
         - If \`surfacePending\`: enter \`DECOMPRESSING\` (stepping \`compressorsOn\` off before \`decompValveOpen\` on, arming \`due.fireAtMs + decompMs\`) and emit \`"DECOMP_BEGIN:<dive>"\`.
         - Else: enter \`AT_DEPTH\` (no sub-mode timer) and emit \`"DEPTH_REACHED:<dive>"\`.
       - \`AT_DEPTH\`: \`(sealsInflated=true, compressorsOn=false, decompValveOpen=false)\`. No sub-mode timer.
       - \`SCRUB_BOOST\` (non-interruptible by \`SURFACE_EXIT\`): \`(sealsInflated=true, compressorsOn=true, decompValveOpen=false)\`. Armed with \`now + scrubMs\`; on fire:
         - If \`surfacePending\`: enter \`DECOMPRESSING\` (arming \`due.fireAtMs + decompMs\`) and emit \`"DECOMP_BEGIN:<dive>"\`.
         - Else: enter \`AT_DEPTH\` and emit \`"SCRUB_DONE:<dive>"\`.
       - \`DECOMPRESSING\` (non-interruptible staged decompression): \`(sealsInflated=true, compressorsOn=false, decompValveOpen=true)\`. Armed with \`now + decompMs\`; on fire -> enter \`EQUALIZING\` (arming \`due.fireAtMs + equalizeMs\`) and emit \`"EQUALIZE_BEGIN:<dive>"\`.
       - \`EQUALIZING\` (non-interruptible seal settle): \`(sealsInflated=true, compressorsOn=false, decompValveOpen=false)\`. Armed with \`now + equalizeMs\`; on fire -> exit \`SEALED_DIVE\` to \`HATCH_OPEN\` (cancelling all timers including O2 monitor, actuators \`false\`) and emit \`"HATCH_UNSEALED:<dive>"\`.
   - \`EMERGENCY_LOCK\`: \`(sealsInflated=false, compressorsOn=false, decompValveOpen=false)\`, 0 active timers.

2. For each \`ev\` in \`input.events\`, first drain \`while ((due = lock.popDue(ev.tsMs)) !== null)\` chronologically, then handle \`ev\` at \`now = ev.tsMs\`:
   - \`"START_DIVE"\`: only in \`HATCH_OPEN\`. Increment \`dive\`, reset \`co2Alerts = 0, surfacePending = false\`, arm O2 monitor at \`now + o2MonitorMs\`, enter \`SEALED_DIVE / PRESSURIZING\` (arming \`now + pressMs\`), emit \`"DIVE_SEALED:<dive>"\`.
   - \`"RUN_SCRUB"\`: only in \`SEALED_DIVE / AT_DEPTH\` when \`!surfacePending\`. Enter \`SCRUB_BOOST\` (arming \`now + scrubMs\`) and emit \`"SCRUB_START:<dive>"\`.
   - \`"CO2_SPIKE"\`: only in \`SEALED_DIVE\` when sub-mode is \`PRESSURIZING\`, \`AT_DEPTH\`, or \`SCRUB_BOOST\`. Increment \`co2Alerts\`:
     - If \`co2Alerts > maxCo2Alerts\`: immediately exit \`SEALED_DIVE\` to \`EMERGENCY_LOCK\` (cancelling all timers, actuators safely \`false\`) and emit \`"LIFE_SUPPORT_LOCK:<dive>"\`.
     - Else: enter \`SCRUB_BOOST\` (re-arming \`now + scrubMs\`, O2 monitor uninterrupted) and emit \`"CO2_SCRUB:<co2Alerts>"\`.
   - \`"SURFACE_EXIT"\`:
     - In \`SEALED_DIVE / AT_DEPTH\`: set \`surfacePending = true\`, enter \`DECOMPRESSING\` (arming \`now + decompMs\`), and emit \`"DECOMP_BEGIN:<dive>"\`.
     - In \`SEALED_DIVE / PRESSURIZING\`, \`SCRUB_BOOST\`, \`DECOMPRESSING\`, or \`EQUALIZING\`: if \`!surfacePending\`, set \`surfacePending = true\` and emit \`"SURFACE_QUEUED:<dive>"\`.
   - \`"SEAL_RUPTURE"\`: in any \`SEALED_DIVE\` sub-mode, immediately exit \`SEALED_DIVE\` to \`EMERGENCY_LOCK\` (cancelling all timers, actuators safely \`false\`) and emit \`"RUPTURE_TRIP:<dive>"\`.
   - \`"SUPERVISOR_CLEAR"\`: only in \`EMERGENCY_LOCK\`, transition to \`HATCH_OPEN\` and emit \`"LOCK_CLEARED"\`.
   - \`"TICK"\`: no-op after draining due timers.

   Push \`lock.status()\` onto \`snapshots\` after each event.

Return \`{ emitted, dives: dive, final: snapshots.at(-1), snapshots }\`.`,
  oracle(input) {
    const lock = new AirlockCtor();
    const { pressMs, scrubMs, decompMs, equalizeMs, o2MonitorMs, maxCo2Alerts, events } = input;
    let outer = 'HATCH_OPEN';
    let dive = 0;
    let o2Tid = null;
    let co2Alerts = 0;
    let surfacePending = false;
    let subMode = null;
    let subTid = null;
    let si = false, co = false, dv = false;
    const emitted = [];

    const project = () => {
      if (outer !== 'SEALED_DIVE') return [false, false, false];
      if (subMode === 'PRESSURIZING' || subMode === 'SCRUB_BOOST') return [true, true, false];
      if (subMode === 'AT_DEPTH' || subMode === 'EQUALIZING') return [true, false, false];
      if (subMode === 'DECOMPRESSING') return [true, false, true];
      return [false, false, false];
    };
    const sync = () => {
      const [wsi, wco, wdv] = project();
      if (!wco && co) { lock.setCompressors(false); co = false; }
      if (!wdv && dv) { lock.setDecompValve(false); dv = false; }
      if (!wsi && si) { lock.setSealsInflated(false); si = false; }
      if (wsi && !si) { lock.setSealsInflated(true); si = true; }
      if (wco && !co) { lock.setCompressors(true); co = true; }
      if (wdv && !dv) { lock.setDecompValve(true); dv = true; }
    };
    const clearSub = () => { if (subTid !== null) { lock.cancel(subTid); subTid = null; } };
    const exitDive = (nextOuter) => {
      clearSub();
      if (o2Tid !== null) { lock.cancel(o2Tid); o2Tid = null; }
      subMode = null;
      surfacePending = false;
      co2Alerts = 0;
      outer = nextOuter;
      sync();
    };
    const setSub = (m, tid = null) => { clearSub(); subMode = m; subTid = tid; sync(); };

    const onDue = (due) => {
      const t = due.fireAtMs;
      if (outer !== 'SEALED_DIVE') return;
      if (due.id === o2Tid) {
        emitted.push(`O2_SCAN:${dive}`);
        o2Tid = lock.arm(t + o2MonitorMs, 'O2');
        return;
      }
      if (due.id === subTid) {
        subTid = null;
        if (subMode === 'PRESSURIZING') {
          if (surfacePending) {
            emitted.push(`DECOMP_BEGIN:${dive}`);
            setSub('DECOMPRESSING', lock.arm(t + decompMs, 'DEC'));
          } else {
            emitted.push(`DEPTH_REACHED:${dive}`);
            setSub('AT_DEPTH', null);
          }
        } else if (subMode === 'SCRUB_BOOST') {
          if (surfacePending) {
            emitted.push(`DECOMP_BEGIN:${dive}`);
            setSub('DECOMPRESSING', lock.arm(t + decompMs, 'DEC'));
          } else {
            emitted.push(`SCRUB_DONE:${dive}`);
            setSub('AT_DEPTH', null);
          }
        } else if (subMode === 'DECOMPRESSING') {
          emitted.push(`EQUALIZE_BEGIN:${dive}`);
          setSub('EQUALIZING', lock.arm(t + equalizeMs, 'EQ'));
        } else if (subMode === 'EQUALIZING') {
          const d = dive;
          exitDive('HATCH_OPEN');
          emitted.push(`HATCH_UNSEALED:${d}`);
        }
      }
    };

    const snapshots = [];
    for (const ev of events) {
      let d;
      while ((d = lock.popDue(ev.tsMs)) !== null) onDue(d);
      const now = ev.tsMs;
      if (ev.type === 'START_DIVE') {
        if (outer === 'HATCH_OPEN') {
          dive += 1;
          outer = 'SEALED_DIVE';
          co2Alerts = 0;
          surfacePending = false;
          o2Tid = lock.arm(now + o2MonitorMs, 'O2');
          setSub('PRESSURIZING', lock.arm(now + pressMs, 'PRS'));
          emitted.push(`DIVE_SEALED:${dive}`);
        }
      } else if (ev.type === 'RUN_SCRUB') {
        if (outer === 'SEALED_DIVE' && subMode === 'AT_DEPTH' && !surfacePending) {
          setSub('SCRUB_BOOST', lock.arm(now + scrubMs, 'SCR'));
          emitted.push(`SCRUB_START:${dive}`);
        }
      } else if (ev.type === 'CO2_SPIKE') {
        if (outer === 'SEALED_DIVE' && ['PRESSURIZING', 'AT_DEPTH', 'SCRUB_BOOST'].includes(subMode)) {
          co2Alerts += 1;
          if (co2Alerts > maxCo2Alerts) {
            const d = dive;
            exitDive('EMERGENCY_LOCK');
            emitted.push(`LIFE_SUPPORT_LOCK:${d}`);
          } else {
            setSub('SCRUB_BOOST', lock.arm(now + scrubMs, 'SCR'));
            emitted.push(`CO2_SCRUB:${co2Alerts}`);
          }
        }
      } else if (ev.type === 'SURFACE_EXIT') {
        if (outer === 'SEALED_DIVE') {
          if (subMode === 'AT_DEPTH') {
            surfacePending = true;
            setSub('DECOMPRESSING', lock.arm(now + decompMs, 'DEC'));
            emitted.push(`DECOMP_BEGIN:${dive}`);
          } else if (!surfacePending) {
            surfacePending = true;
            emitted.push(`SURFACE_QUEUED:${dive}`);
          }
        }
      } else if (ev.type === 'SEAL_RUPTURE') {
        if (outer === 'SEALED_DIVE') {
          const d = dive;
          exitDive('EMERGENCY_LOCK');
          emitted.push(`RUPTURE_TRIP:${d}`);
        }
      } else if (ev.type === 'SUPERVISOR_CLEAR') {
        if (outer === 'EMERGENCY_LOCK') {
          outer = 'HATCH_OPEN';
          sync();
          emitted.push('LOCK_CLEARED');
        }
      }
      snapshots.push(lock.status());
    }
    return { emitted, dives: dive, final: snapshots.at(-1), snapshots };
  },
  buildTests() {
    const rng = mulberry32(310006);
    const types = ['START_DIVE', 'RUN_SCRUB', 'CO2_SPIKE', 'SURFACE_EXIT', 'SEAL_RUPTURE', 'SUPERVISOR_CLEAR', 'TICK'];
    const tests = [];
    for (let t = 0; t < 205; t++) {
      let tsMs = 0;
      const events = [];
      for (let s = 0; s < 44; s++) {
        tsMs += rng() < 0.22 ? 75 + Math.floor(rng() * 215) : Math.floor(rng() * 45);
        events.push({ tsMs, type: types[Math.floor(rng() * types.length)] });
      }
      tests.push({ pressMs: 60, scrubMs: 55, decompMs: 75, equalizeMs: 45, o2MonitorMs: 80, maxCo2Alerts: 2, events });
    }
    return tests;
  },
};

// ============================================================================
// 7. rdma-qp-memory-registration (3-Tier Cascaded Chain: pdAllocated -> mrPinned -> qpRtsEnabled)
// ============================================================================
const HOST_RDMA = `
class RdmaNicContext {
  ${TIMER_WHEEL}
  #pdAllocated = false;
  #mrPinned = false;
  #qpRtsEnabled = false;
  #violations = 0;

  setPdAllocated(on) {
    const b = Boolean(on);
    if (b === this.#pdAllocated || (!b && (this.#mrPinned || this.#qpRtsEnabled))) this.#violations += 1;
    this.#pdAllocated = b;
  }
  setMrPinned(on) {
    const b = Boolean(on);
    if (b === this.#mrPinned || (b && !this.#pdAllocated) || (!b && this.#qpRtsEnabled)) this.#violations += 1;
    this.#mrPinned = b;
  }
  setQpRtsEnabled(on) {
    const b = Boolean(on);
    if (b === this.#qpRtsEnabled || (b && (!this.#pdAllocated || !this.#mrPinned))) this.#violations += 1;
    this.#qpRtsEnabled = b;
  }
  status() {
    return {
      activeTimers: this.activeTimers(),
      pdAllocated: this.#pdAllocated,
      mrPinned: this.#mrPinned,
      qpRtsEnabled: this.#qpRtsEnabled,
      violations: this.#violations,
    };
  }
}
globalThis.RdmaNicContext = RdmaNicContext;
`.trim();

const RdmaCtor = makeHostCtor(HOST_RDMA, 'RdmaNicContext');

const TASK_RDMA = {
  id: 'rdma-qp-memory-registration',
  hostCode: HOST_RDMA,
  spec: `Implement \`function solve(input)\` controlling a pre-loaded \`RdmaNicContext\` InfiniBand/RoCEv2 Queue Pair & Memory Registration controller across multi-cycle MR pinning, RTR handshake, RTS streaming, RNR backoff, send-queue flush drain, deferred PD detach, and QP error lockout.

Pre-loaded host class (\`RdmaNicContext\` is pre-defined on \`globalThis\`; inside \`solve(input)\` instantiate \`const nic = new RdmaNicContext();\` — \`nic\` is NOT pre-instantiated globally, and do NOT redeclare \`class RdmaNicContext\`):
- \`nic.arm(fireAtMs, tag) -> timerId\`, \`nic.cancel(timerId) -> boolean\`, \`nic.popDue(upToMs) -> { id, fireAtMs, tag } | null\`.
- 3-tier strict resource interlock chain (redundant calls OR ordering violations increment \`violations\`):
  1. \`nic.setPdAllocated(on)\`: cannot set \`false\` while \`mrPinned\` or \`qpRtsEnabled\` is \`true\`.
  2. \`nic.setMrPinned(on)\`: requires \`pdAllocated === true\` to set \`true\`; cannot set \`false\` while \`qpRtsEnabled === true\`.
  3. \`nic.setQpRtsEnabled(on)\`: requires \`pdAllocated === true && mrPinned === true\` to set \`true\`.
- \`nic.status() -> { activeTimers, pdAllocated, mrPinned, qpRtsEnabled, violations }\`.

Input shape:
\`{ pinMs, rtrMs, rnrBackoffMs, sqFlushMs, cqPollMs, maxRnrNaks, events: Array<{ tsMs, type }> }\`

Lifecycle & Rules:
1. Coarse states:
   - \`DETACHED\` (initial): \`(pdAllocated=false, mrPinned=false, qpRtsEnabled=false)\`, 0 active timers.
   - \`PD_ATTACHED\` (context generation \`gen = 1, 2, ...\` incremented on each entry from \`DETACHED\`):
     - Runs a continuous periodic completion-queue keepalive timer armed at \`now + cqPollMs\` on \`PD_ATTACHED\` entry, re-arming at \`due.fireAtMs + cqPollMs\` and emitting \`"CQ_POLL:<gen>"\` on every fire **uninterrupted across all \`PD_ATTACHED\` sub-modes**.
     - Session fields: \`rnrCount = 0\`, \`detachPending = false\`.
     - Sub-modes inside \`PD_ATTACHED\`:
       - \`PINNING_MR\`: \`(pdAllocated=true, mrPinned=false, qpRtsEnabled=false)\`. Armed with \`now + pinMs\`; on fire:
         - If \`detachPending\`: exit \`PD_ATTACHED\` to \`DETACHED\` (cancelling all timers including CQ poll, actuators \`false\`) and emit \`"PD_DETACHED:<gen>"\`.
         - Else: enter \`RTR_HANDSHAKE\` (arming \`due.fireAtMs + rtrMs\`) and emit \`"MR_READY:<gen>"\`.
       - \`RTR_HANDSHAKE\`: \`(pdAllocated=true, mrPinned=true, qpRtsEnabled=false)\`. Armed with \`now + rtrMs\`; on fire:
         - If \`detachPending\`: enter \`FLUSHING_SQ\` (arming \`due.fireAtMs + sqFlushMs\`) and emit \`"SQ_FLUSH:<gen>"\`.
         - Else: enter \`RTS_STREAMING\` (no sub-mode timer) and emit \`"QP_RTS:<gen>"\`.
       - \`RTS_STREAMING\`: \`(pdAllocated=true, mrPinned=true, qpRtsEnabled=true)\`. No sub-mode timer.
       - \`RNR_BACKOFF\` (non-interruptible by \`DETACH_PD\`): \`(pdAllocated=true, mrPinned=true, qpRtsEnabled=false)\`. Armed with \`now + rnrBackoffMs\`; on fire:
         - If \`detachPending\`: enter \`FLUSHING_SQ\` (arming \`due.fireAtMs + sqFlushMs\`) and emit \`"SQ_FLUSH:<gen>"\`.
         - Else: enter \`RTS_STREAMING\` and emit \`"RNR_RESUMED:<gen>"\`.
       - \`FLUSHING_SQ\` (non-interruptible DMA drain before unpinning MR): \`(pdAllocated=true, mrPinned=true, qpRtsEnabled=false)\`. Armed with \`now + sqFlushMs\`; on fire:
         - If \`detachPending\`: exit \`PD_ATTACHED\` to \`DETACHED\` (cancelling all timers including CQ poll, stepping \`mrPinned\` off before \`pdAllocated\` off) and emit \`"PD_DETACHED:<gen>"\`.
         - Else: reset \`rnrCount = 0\`, enter \`PINNING_MR\` (stepping \`mrPinned\` off, arming \`due.fireAtMs + pinMs\`), and emit \`"MR_REPIN:<gen>"\`.
   - \`QP_ERROR_LOCKED\`: \`(pdAllocated=false, mrPinned=false, qpRtsEnabled=false)\`, 0 active timers.

2. For each \`ev\` in \`input.events\`, first drain \`while ((due = nic.popDue(ev.tsMs)) !== null)\` chronologically, then handle \`ev\` at \`now = ev.tsMs\`:
   - \`"ATTACH_PD"\`: only in \`DETACHED\`. Increment \`gen\`, reset \`rnrCount = 0, detachPending = false\`, arm CQ poll at \`now + cqPollMs\`, enter \`PD_ATTACHED / PINNING_MR\` (arming \`now + pinMs\`), emit \`"PD_OPEN:<gen>"\`.
   - \`"RNR_NAK"\`: only in \`PD_ATTACHED\` when sub-mode is \`RTS_STREAMING\` or \`RNR_BACKOFF\`. Increment \`rnrCount\`:
     - If \`rnrCount > maxRnrNaks\`: immediately exit \`PD_ATTACHED\` to \`QP_ERROR_LOCKED\` (cancelling all timers, stepping actuators safely \`false\`) and emit \`"QP_ERR_LOCK:<gen>"\`.
     - Else: enter \`RNR_BACKOFF\` (re-arming \`now + rnrBackoffMs\`, CQ poll uninterrupted) and emit \`"RNR_WAIT:<rnrCount>"\`.
   - \`"REKEY_MR"\`: only in \`PD_ATTACHED / RTS_STREAMING\` when \`!detachPending\`. Enter \`FLUSHING_SQ\` (arming \`now + sqFlushMs\`) and emit \`"SQ_FLUSH:<gen>"\`.
   - \`"DETACH_PD"\`:
     - In \`PD_ATTACHED / RTS_STREAMING\`: set \`detachPending = true\`, enter \`FLUSHING_SQ\` (arming \`now + sqFlushMs\`), and emit \`"SQ_FLUSH:<gen>"\`.
     - In \`PD_ATTACHED / PINNING_MR\`, \`RTR_HANDSHAKE\`, \`RNR_BACKOFF\`, or \`FLUSHING_SQ\`: if \`!detachPending\`, set \`detachPending = true\` and emit \`"DETACH_QUEUED:<gen>"\`.
   - \`"PCI_LINK_DOWN"\`: in any \`PD_ATTACHED\` sub-mode, immediately exit \`PD_ATTACHED\` to \`QP_ERROR_LOCKED\` (cancelling all timers, stepping actuators down in reverse order) and emit \`"LINK_DOWN_TRIP:<gen>"\`.
   - \`"RESET_NIC"\`: only in \`QP_ERROR_LOCKED\`, transition to \`DETACHED\` and emit \`"NIC_CLEARED"\`.
   - \`"TICK"\`: no-op after draining due timers.

   Push \`nic.status()\` onto \`snapshots\` after each event.

Return \`{ emitted, generations: gen, final: snapshots.at(-1), snapshots }\`.`,
  oracle(input) {
    const nic = new RdmaCtor();
    const { pinMs, rtrMs, rnrBackoffMs, sqFlushMs, cqPollMs, maxRnrNaks, events } = input;
    let outer = 'DETACHED';
    let gen = 0;
    let cqTid = null;
    let rnrCount = 0;
    let detachPending = false;
    let subMode = null;
    let subTid = null;
    let pd = false, mr = false, rts = false;
    const emitted = [];

    const project = () => {
      if (outer !== 'PD_ATTACHED') return [false, false, false];
      if (subMode === 'PINNING_MR') return [true, false, false];
      if (subMode === 'RTR_HANDSHAKE' || subMode === 'RNR_BACKOFF' || subMode === 'FLUSHING_SQ') return [true, true, false];
      if (subMode === 'RTS_STREAMING') return [true, true, true];
      return [false, false, false];
    };
    const sync = () => {
      const [wpd, wmr, wrts] = project();
      if (!wrts && rts) { nic.setQpRtsEnabled(false); rts = false; }
      if (!wmr && mr) { nic.setMrPinned(false); mr = false; }
      if (!wpd && pd) { nic.setPdAllocated(false); pd = false; }
      if (wpd && !pd) { nic.setPdAllocated(true); pd = true; }
      if (wmr && !mr) { nic.setMrPinned(true); mr = true; }
      if (wrts && !rts) { nic.setQpRtsEnabled(true); rts = true; }
    };
    const clearSub = () => { if (subTid !== null) { nic.cancel(subTid); subTid = null; } };
    const exitPd = (nextOuter) => {
      clearSub();
      if (cqTid !== null) { nic.cancel(cqTid); cqTid = null; }
      subMode = null;
      detachPending = false;
      rnrCount = 0;
      outer = nextOuter;
      sync();
    };
    const setSub = (m, tid = null) => { clearSub(); subMode = m; subTid = tid; sync(); };

    const onDue = (due) => {
      const t = due.fireAtMs;
      if (outer !== 'PD_ATTACHED') return;
      if (due.id === cqTid) {
        emitted.push(`CQ_POLL:${gen}`);
        cqTid = nic.arm(t + cqPollMs, 'CQ');
        return;
      }
      if (due.id === subTid) {
        subTid = null;
        if (subMode === 'PINNING_MR') {
          if (detachPending) {
            const g = gen;
            exitPd('DETACHED');
            emitted.push(`PD_DETACHED:${g}`);
          } else {
            emitted.push(`MR_READY:${gen}`);
            setSub('RTR_HANDSHAKE', nic.arm(t + rtrMs, 'RTR'));
          }
        } else if (subMode === 'RTR_HANDSHAKE') {
          if (detachPending) {
            emitted.push(`SQ_FLUSH:${gen}`);
            setSub('FLUSHING_SQ', nic.arm(t + sqFlushMs, 'FLS'));
          } else {
            emitted.push(`QP_RTS:${gen}`);
            setSub('RTS_STREAMING', null);
          }
        } else if (subMode === 'RNR_BACKOFF') {
          if (detachPending) {
            emitted.push(`SQ_FLUSH:${gen}`);
            setSub('FLUSHING_SQ', nic.arm(t + sqFlushMs, 'FLS'));
          } else {
            emitted.push(`RNR_RESUMED:${gen}`);
            setSub('RTS_STREAMING', null);
          }
        } else if (subMode === 'FLUSHING_SQ') {
          if (detachPending) {
            const g = gen;
            exitPd('DETACHED');
            emitted.push(`PD_DETACHED:${g}`);
          } else {
            rnrCount = 0;
            emitted.push(`MR_REPIN:${gen}`);
            setSub('PINNING_MR', nic.arm(t + pinMs, 'PIN'));
          }
        }
      }
    };

    const snapshots = [];
    for (const ev of events) {
      let d;
      while ((d = nic.popDue(ev.tsMs)) !== null) onDue(d);
      const now = ev.tsMs;
      if (ev.type === 'ATTACH_PD') {
        if (outer === 'DETACHED') {
          gen += 1;
          outer = 'PD_ATTACHED';
          rnrCount = 0;
          detachPending = false;
          cqTid = nic.arm(now + cqPollMs, 'CQ');
          setSub('PINNING_MR', nic.arm(now + pinMs, 'PIN'));
          emitted.push(`PD_OPEN:${gen}`);
        }
      } else if (ev.type === 'RNR_NAK') {
        if (outer === 'PD_ATTACHED' && (subMode === 'RTS_STREAMING' || subMode === 'RNR_BACKOFF')) {
          rnrCount += 1;
          if (rnrCount > maxRnrNaks) {
            const g = gen;
            exitPd('QP_ERROR_LOCKED');
            emitted.push(`QP_ERR_LOCK:${g}`);
          } else {
            setSub('RNR_BACKOFF', nic.arm(now + rnrBackoffMs, 'RNR'));
            emitted.push(`RNR_WAIT:${rnrCount}`);
          }
        }
      } else if (ev.type === 'REKEY_MR') {
        if (outer === 'PD_ATTACHED' && subMode === 'RTS_STREAMING' && !detachPending) {
          setSub('FLUSHING_SQ', nic.arm(now + sqFlushMs, 'FLS'));
          emitted.push(`SQ_FLUSH:${gen}`);
        }
      } else if (ev.type === 'DETACH_PD') {
        if (outer === 'PD_ATTACHED') {
          if (subMode === 'RTS_STREAMING') {
            detachPending = true;
            setSub('FLUSHING_SQ', nic.arm(now + sqFlushMs, 'FLS'));
            emitted.push(`SQ_FLUSH:${gen}`);
          } else if (!detachPending) {
            detachPending = true;
            emitted.push(`DETACH_QUEUED:${gen}`);
          }
        }
      } else if (ev.type === 'PCI_LINK_DOWN') {
        if (outer === 'PD_ATTACHED') {
          const g = gen;
          exitPd('QP_ERROR_LOCKED');
          emitted.push(`LINK_DOWN_TRIP:${g}`);
        }
      } else if (ev.type === 'RESET_NIC') {
        if (outer === 'QP_ERROR_LOCKED') {
          outer = 'DETACHED';
          sync();
          emitted.push('NIC_CLEARED');
        }
      }
      snapshots.push(nic.status());
    }
    return { emitted, generations: gen, final: snapshots.at(-1), snapshots };
  },
  buildTests() {
    const rng = mulberry32(310007);
    const types = ['ATTACH_PD', 'RNR_NAK', 'REKEY_MR', 'DETACH_PD', 'PCI_LINK_DOWN', 'RESET_NIC', 'TICK'];
    const tests = [];
    for (let t = 0; t < 205; t++) {
      let tsMs = 0;
      const events = [];
      for (let s = 0; s < 44; s++) {
        tsMs += rng() < 0.22 ? 75 + Math.floor(rng() * 215) : Math.floor(rng() * 45);
        events.push({ tsMs, type: types[Math.floor(rng() * types.length)] });
      }
      tests.push({ pinMs: 55, rtrMs: 60, rnrBackoffMs: 70, sqFlushMs: 50, cqPollMs: 85, maxRnrNaks: 2, events });
    }
    return tests;
  },
};

// ============================================================================
// 8. battery-bess-thermal-rack (Mutual-Exclusion Fork: coolantPumpOn -> contactorClosed XOR balancerOn)
// ============================================================================
const HOST_BESS = `
class BessRackHw {
  ${TIMER_WHEEL}
  #coolantPumpOn = false;
  #contactorClosed = false;
  #balancerOn = false;
  #violations = 0;

  setCoolantPump(on) {
    const b = Boolean(on);
    if (b === this.#coolantPumpOn || (!b && (this.#contactorClosed || this.#balancerOn))) this.#violations += 1;
    this.#coolantPumpOn = b;
  }
  setContactorClosed(on) {
    const b = Boolean(on);
    if (b === this.#contactorClosed || (b && (!this.#coolantPumpOn || this.#balancerOn))) this.#violations += 1;
    this.#contactorClosed = b;
  }
  setBalancer(on) {
    const b = Boolean(on);
    if (b === this.#balancerOn || (b && (!this.#coolantPumpOn || this.#contactorClosed))) this.#violations += 1;
    this.#balancerOn = b;
  }
  status() {
    return {
      activeTimers: this.activeTimers(),
      coolantPumpOn: this.#coolantPumpOn,
      contactorClosed: this.#contactorClosed,
      balancerOn: this.#balancerOn,
      violations: this.#violations,
    };
  }
}
globalThis.BessRackHw = BessRackHw;
`.trim();

const BessCtor = makeHostCtor(HOST_BESS, 'BessRackHw');

const TASK_BESS = {
  id: 'battery-bess-thermal-rack',
  hostCode: HOST_BESS,
  spec: `Implement \`function solve(input)\` controlling a pre-loaded \`BessRackHw\` grid-scale battery energy-storage rack across multi-cycle thermal precool, inverter dispatch, peak-shave boost, passive cell balancing, post-contactor thermal cooldown, deferred standby shutdown, and thermal runaway isolation.

Pre-loaded host class (\`BessRackHw\` is pre-defined on \`globalThis\`; inside \`solve(input)\` instantiate \`const rack = new BessRackHw();\` — \`rack\` is NOT pre-instantiated globally, and do NOT redeclare \`class BessRackHw\`):
- \`rack.arm(fireAtMs, tag) -> timerId\`, \`rack.cancel(timerId) -> boolean\`, \`rack.popDue(upToMs) -> { id, fireAtMs, tag } | null\`.
- Moore hardware interlocks (redundant calls OR prerequisite/exclusivity breaches increment \`violations\`):
  - \`rack.setCoolantPump(on)\`: cannot set \`false\` while \`contactorClosed\` or \`balancerOn\` is \`true\`.
  - \`rack.setContactorClosed(on)\`: requires \`coolantPumpOn === true && balancerOn === false\` to set \`true\`.
  - \`rack.setBalancer(on)\`: requires \`coolantPumpOn === true && contactorClosed === false\` to set \`true\`.
- \`rack.status() -> { activeTimers, coolantPumpOn, contactorClosed, balancerOn, violations }\`.

Input shape:
\`{ precoolMs, boostMs, balanceMs, cooldownMs, bmsScanMs, maxThermalWarnings, events: Array<{ tsMs, type }> }\`

Lifecycle & Rules:
1. Coarse states:
   - \`RACK_OFF\` (initial): \`(coolantPumpOn=false, contactorClosed=false, balancerOn=false)\`, 0 active timers.
   - \`THERMAL_MANAGED\` (run \`run = 1, 2, ...\` incremented on each entry from \`RACK_OFF\`):
     - Runs a continuous periodic BMS cell-voltage scan armed at \`now + bmsScanMs\` on \`THERMAL_MANAGED\` entry, re-arming at \`due.fireAtMs + bmsScanMs\` and emitting \`"BMS_SCAN:<run>"\` on every fire **uninterrupted across all \`THERMAL_MANAGED\` sub-modes**.
     - Session fields: \`thermalWarns = 0\`, \`standbyPending = false\`.
     - Sub-modes inside \`THERMAL_MANAGED\`:
       - \`PRECOOLING\`: \`(coolantPumpOn=true, contactorClosed=false, balancerOn=false)\`. Armed with \`now + precoolMs\`; on fire:
         - If \`standbyPending\`: exit \`THERMAL_MANAGED\` to \`RACK_OFF\` (cancelling all timers including BMS scan, actuators \`false\`) and emit \`"RACK_STANDBY:<run>"\`.
         - Else: enter \`DISPATCH_ONLINE\` (no sub-mode timer) and emit \`"DISPATCH_ON:<run>"\`.
       - \`DISPATCH_ONLINE\`: \`(coolantPumpOn=true, contactorClosed=true, balancerOn=false)\`. No sub-mode timer.
       - \`PEAK_BOOST\` (non-interruptible high-C discharge): \`(coolantPumpOn=true, contactorClosed=true, balancerOn=false)\`. Armed with \`now + boostMs\`; on fire:
         - If \`standbyPending\`: enter \`COOLDOWN_FLUSH\` (arming \`due.fireAtMs + cooldownMs\`) and emit \`"COOLING_DOWN:<run>"\`.
         - Else: enter \`DISPATCH_ONLINE\` and emit \`"BOOST_DONE:<run>"\`.
       - \`CELL_BALANCING\` (non-interruptible resistor bleed across cells): \`(coolantPumpOn=true, contactorClosed=false, balancerOn=true)\`. Armed with \`now + balanceMs\`; on fire:
         - If \`standbyPending\`: enter \`COOLDOWN_FLUSH\` (arming \`due.fireAtMs + cooldownMs\`) and emit \`"COOLING_DOWN:<run>"\`.
         - Else: enter \`DISPATCH_ONLINE\` (stepping \`balancerOn\` false before \`contactorClosed\` true) and emit \`"BALANCE_DONE:<run>"\`.
       - \`COOLDOWN_FLUSH\` (non-interruptible post-load coolant circulation): \`(coolantPumpOn=true, contactorClosed=false, balancerOn=false)\`. Armed with \`now + cooldownMs\`; on fire -> exit \`THERMAL_MANAGED\` to \`RACK_OFF\` (cancelling all timers including BMS scan, actuators \`false\`) and emit \`"RACK_STANDBY:<run>"\`.
   - \`THERMAL_ISOLATED\`: \`(coolantPumpOn=false, contactorClosed=false, balancerOn=false)\`, 0 active timers.

2. For each \`ev\` in \`input.events\`, first drain \`while ((due = rack.popDue(ev.tsMs)) !== null)\` chronologically, then handle \`ev\` at \`now = ev.tsMs\`:
   - \`"WAKE_RACK"\`: only in \`RACK_OFF\`. Increment \`run\`, reset \`thermalWarns = 0, standbyPending = false\`, arm BMS scan at \`now + bmsScanMs\`, enter \`THERMAL_MANAGED / PRECOOLING\` (arming \`now + precoolMs\`), emit \`"PRECOOL_START:<run>"\`.
   - \`"START_BOOST"\`: only in \`THERMAL_MANAGED / DISPATCH_ONLINE\` when \`!standbyPending\`. Enter \`PEAK_BOOST\` (arming \`now + boostMs\`) and emit \`"BOOST_START:<run>"\`.
   - \`"START_BALANCE"\`: only in \`THERMAL_MANAGED / DISPATCH_ONLINE\` when \`!standbyPending\`. Enter \`CELL_BALANCING\` (stepping \`contactorClosed\` false before \`balancerOn\` true, arming \`now + balanceMs\`) and emit \`"BALANCE_START:<run>"\`.
   - \`"THERMAL_WARN"\`: only in \`THERMAL_MANAGED\` when sub-mode is \`DISPATCH_ONLINE\`, \`PEAK_BOOST\`, or \`CELL_BALANCING\`. Increment \`thermalWarns\`:
     - If \`thermalWarns > maxThermalWarnings\`: immediately exit \`THERMAL_MANAGED\` to \`THERMAL_ISOLATED\` (cancelling all timers, actuators safely \`false\`) and emit \`"RUNAWAY_LOCK:<run>"\`.
     - Else: enter \`PRECOOLING\` (opening contactor/balancer safely, arming \`now + precoolMs\`, BMS scan uninterrupted) and emit \`"RE_COOL:<thermalWarns>"\`.
   - \`"STANDBY_RACK"\`:
     - In \`THERMAL_MANAGED / DISPATCH_ONLINE\`: set \`standbyPending = true\`, enter \`COOLDOWN_FLUSH\` (arming \`now + cooldownMs\`), and emit \`"COOLING_DOWN:<run>"\`.
     - In \`THERMAL_MANAGED / PRECOOLING\`, \`PEAK_BOOST\`, \`CELL_BALANCING\`, or \`COOLDOWN_FLUSH\`: if \`!standbyPending\`, set \`standbyPending = true\` and emit \`"STANDBY_QUEUED:<run>"\`.
   - \`"GAS_DETECTED"\`: in any \`THERMAL_MANAGED\` sub-mode, immediately exit \`THERMAL_MANAGED\` to \`THERMAL_ISOLATED\` (cancelling all timers, actuators safely \`false\`) and emit \`"GAS_TRIP:<run>"\`.
   - \`"CLEAR_ISOLATION"\`: only in \`THERMAL_ISOLATED\`, transition to \`RACK_OFF\` and emit \`"ISOLATION_CLEARED"\`.
   - \`"TICK"\`: no-op after draining due timers.

   Push \`rack.status()\` onto \`snapshots\` after each event.

Return \`{ emitted, runs: run, final: snapshots.at(-1), snapshots }\`.`,
  oracle(input) {
    const rack = new BessCtor();
    const { precoolMs, boostMs, balanceMs, cooldownMs, bmsScanMs, maxThermalWarnings, events } = input;
    let outer = 'RACK_OFF';
    let run = 0;
    let bmsTid = null;
    let thermalWarns = 0;
    let standbyPending = false;
    let subMode = null;
    let subTid = null;
    let cp = false, cc = false, bl = false;
    const emitted = [];

    const project = () => {
      if (outer !== 'THERMAL_MANAGED') return [false, false, false];
      if (subMode === 'PRECOOLING' || subMode === 'COOLDOWN_FLUSH') return [true, false, false];
      if (subMode === 'DISPATCH_ONLINE' || subMode === 'PEAK_BOOST') return [true, true, false];
      if (subMode === 'CELL_BALANCING') return [true, false, true];
      return [false, false, false];
    };
    const sync = () => {
      const [wcp, wcc, wbl] = project();
      if (!wcc && cc) { rack.setContactorClosed(false); cc = false; }
      if (!wbl && bl) { rack.setBalancer(false); bl = false; }
      if (!wcp && cp) { rack.setCoolantPump(false); cp = false; }
      if (wcp && !cp) { rack.setCoolantPump(true); cp = true; }
      if (wcc && !cc) { rack.setContactorClosed(true); cc = true; }
      if (wbl && !bl) { rack.setBalancer(true); bl = true; }
    };
    const clearSub = () => { if (subTid !== null) { rack.cancel(subTid); subTid = null; } };
    const exitManaged = (nextOuter) => {
      clearSub();
      if (bmsTid !== null) { rack.cancel(bmsTid); bmsTid = null; }
      subMode = null;
      standbyPending = false;
      thermalWarns = 0;
      outer = nextOuter;
      sync();
    };
    const setSub = (m, tid = null) => { clearSub(); subMode = m; subTid = tid; sync(); };

    const onDue = (due) => {
      const t = due.fireAtMs;
      if (outer !== 'THERMAL_MANAGED') return;
      if (due.id === bmsTid) {
        emitted.push(`BMS_SCAN:${run}`);
        bmsTid = rack.arm(t + bmsScanMs, 'BMS');
        return;
      }
      if (due.id === subTid) {
        subTid = null;
        if (subMode === 'PRECOOLING') {
          if (standbyPending) {
            const r = run;
            exitManaged('RACK_OFF');
            emitted.push(`RACK_STANDBY:${r}`);
          } else {
            emitted.push(`DISPATCH_ON:${run}`);
            setSub('DISPATCH_ONLINE', null);
          }
        } else if (subMode === 'PEAK_BOOST') {
          if (standbyPending) {
            emitted.push(`COOLING_DOWN:${run}`);
            setSub('COOLDOWN_FLUSH', rack.arm(t + cooldownMs, 'CLD'));
          } else {
            emitted.push(`BOOST_DONE:${run}`);
            setSub('DISPATCH_ONLINE', null);
          }
        } else if (subMode === 'CELL_BALANCING') {
          if (standbyPending) {
            emitted.push(`COOLING_DOWN:${run}`);
            setSub('COOLDOWN_FLUSH', rack.arm(t + cooldownMs, 'CLD'));
          } else {
            emitted.push(`BALANCE_DONE:${run}`);
            setSub('DISPATCH_ONLINE', null);
          }
        } else if (subMode === 'COOLDOWN_FLUSH') {
          const r = run;
          exitManaged('RACK_OFF');
          emitted.push(`RACK_STANDBY:${r}`);
        }
      }
    };

    const snapshots = [];
    for (const ev of events) {
      let d;
      while ((d = rack.popDue(ev.tsMs)) !== null) onDue(d);
      const now = ev.tsMs;
      if (ev.type === 'WAKE_RACK') {
        if (outer === 'RACK_OFF') {
          run += 1;
          outer = 'THERMAL_MANAGED';
          thermalWarns = 0;
          standbyPending = false;
          bmsTid = rack.arm(now + bmsScanMs, 'BMS');
          setSub('PRECOOLING', rack.arm(now + precoolMs, 'PRC'));
          emitted.push(`PRECOOL_START:${run}`);
        }
      } else if (ev.type === 'START_BOOST') {
        if (outer === 'THERMAL_MANAGED' && subMode === 'DISPATCH_ONLINE' && !standbyPending) {
          setSub('PEAK_BOOST', rack.arm(now + boostMs, 'BST'));
          emitted.push(`BOOST_START:${run}`);
        }
      } else if (ev.type === 'START_BALANCE') {
        if (outer === 'THERMAL_MANAGED' && subMode === 'DISPATCH_ONLINE' && !standbyPending) {
          setSub('CELL_BALANCING', rack.arm(now + balanceMs, 'BAL'));
          emitted.push(`BALANCE_START:${run}`);
        }
      } else if (ev.type === 'THERMAL_WARN') {
        if (outer === 'THERMAL_MANAGED' && ['DISPATCH_ONLINE', 'PEAK_BOOST', 'CELL_BALANCING'].includes(subMode)) {
          thermalWarns += 1;
          if (thermalWarns > maxThermalWarnings) {
            const r = run;
            exitManaged('THERMAL_ISOLATED');
            emitted.push(`RUNAWAY_LOCK:${r}`);
          } else {
            setSub('PRECOOLING', rack.arm(now + precoolMs, 'PRC'));
            emitted.push(`RE_COOL:${thermalWarns}`);
          }
        }
      } else if (ev.type === 'STANDBY_RACK') {
        if (outer === 'THERMAL_MANAGED') {
          if (subMode === 'DISPATCH_ONLINE') {
            standbyPending = true;
            setSub('COOLDOWN_FLUSH', rack.arm(now + cooldownMs, 'CLD'));
            emitted.push(`COOLING_DOWN:${run}`);
          } else if (!standbyPending) {
            standbyPending = true;
            emitted.push(`STANDBY_QUEUED:${run}`);
          }
        }
      } else if (ev.type === 'GAS_DETECTED') {
        if (outer === 'THERMAL_MANAGED') {
          const r = run;
          exitManaged('THERMAL_ISOLATED');
          emitted.push(`GAS_TRIP:${r}`);
        }
      } else if (ev.type === 'CLEAR_ISOLATION') {
        if (outer === 'THERMAL_ISOLATED') {
          outer = 'RACK_OFF';
          sync();
          emitted.push('ISOLATION_CLEARED');
        }
      }
      snapshots.push(rack.status());
    }
    return { emitted, runs: run, final: snapshots.at(-1), snapshots };
  },
  buildTests() {
    const rng = mulberry32(310008);
    const types = ['WAKE_RACK', 'START_BOOST', 'START_BALANCE', 'THERMAL_WARN', 'STANDBY_RACK', 'GAS_DETECTED', 'CLEAR_ISOLATION', 'TICK'];
    const tests = [];
    for (let t = 0; t < 205; t++) {
      let tsMs = 0;
      const events = [];
      for (let s = 0; s < 44; s++) {
        tsMs += rng() < 0.22 ? 75 + Math.floor(rng() * 215) : Math.floor(rng() * 45);
        events.push({ tsMs, type: types[Math.floor(rng() * types.length)] });
      }
      tests.push({ precoolMs: 55, boostMs: 65, balanceMs: 70, cooldownMs: 50, bmsScanMs: 85, maxThermalWarnings: 2, events });
    }
    return tests;
  },
};

// ============================================================================
// 9. satellite-reaction-wheel-adcs (Mutual-Exclusion Fork: starTrackerOn -> wheelTorqueOn XOR thrusterDesatOn)
// ============================================================================
const HOST_ADCS = `
class AdcsBusHw {
  ${TIMER_WHEEL}
  #starTrackerOn = false;
  #wheelTorqueOn = false;
  #thrusterDesatOn = false;
  #violations = 0;

  setStarTracker(on) {
    const b = Boolean(on);
    if (b === this.#starTrackerOn || (!b && (this.#wheelTorqueOn || this.#thrusterDesatOn))) this.#violations += 1;
    this.#starTrackerOn = b;
  }
  setWheelTorque(on) {
    const b = Boolean(on);
    if (b === this.#wheelTorqueOn || (b && (!this.#starTrackerOn || this.#thrusterDesatOn))) this.#violations += 1;
    this.#wheelTorqueOn = b;
  }
  setThrusterDesat(on) {
    const b = Boolean(on);
    if (b === this.#thrusterDesatOn || (b && (!this.#starTrackerOn || this.#wheelTorqueOn))) this.#violations += 1;
    this.#thrusterDesatOn = b;
  }
  status() {
    return {
      activeTimers: this.activeTimers(),
      starTrackerOn: this.#starTrackerOn,
      wheelTorqueOn: this.#wheelTorqueOn,
      thrusterDesatOn: this.#thrusterDesatOn,
      violations: this.#violations,
    };
  }
}
globalThis.AdcsBusHw = AdcsBusHw;
`.trim();

const AdcsCtor = makeHostCtor(HOST_ADCS, 'AdcsBusHw');

const TASK_ADCS = {
  id: 'satellite-reaction-wheel-adcs',
  hostCode: HOST_ADCS,
  spec: `Implement \`function solve(input)\` controlling a pre-loaded \`AdcsBusHw\` satellite attitude determination and control bus across multi-cycle star-tracker acquisition, fine nadir pointing, slew maneuver, thruster momentum desaturation, wheel spin-down damping, deferred hibernation, and sun-blinding safe-hold lockout.

Pre-loaded host class (\`AdcsBusHw\` is pre-defined on \`globalThis\`; inside \`solve(input)\` instantiate \`const adcs = new AdcsBusHw();\` — \`adcs\` is NOT pre-instantiated globally, and do NOT redeclare \`class AdcsBusHw\`):
- \`adcs.arm(fireAtMs, tag) -> timerId\`, \`adcs.cancel(timerId) -> boolean\`, \`adcs.popDue(upToMs) -> { id, fireAtMs, tag } | null\`.
- Moore hardware interlocks (redundant calls OR prerequisite/exclusivity breaches increment \`violations\`):
  - \`adcs.setStarTracker(on)\`: cannot set \`false\` while \`wheelTorqueOn\` or \`thrusterDesatOn\` is \`true\`.
  - \`adcs.setWheelTorque(on)\`: requires \`starTrackerOn === true && thrusterDesatOn === false\` to set \`true\`.
  - \`adcs.setThrusterDesat(on)\`: requires \`starTrackerOn === true && wheelTorqueOn === false\` to set \`true\`.
- \`adcs.status() -> { activeTimers, starTrackerOn, wheelTorqueOn, thrusterDesatOn, violations }\`.

Input shape:
\`{ acquireMs, slewMs, desatMs, dampMs, beaconMs, maxSunBlinds, events: Array<{ tsMs, type }> }\`

Lifecycle & Rules:
1. Coarse states:
   - \`HIBERNATING\` (initial): \`(starTrackerOn=false, wheelTorqueOn=false, thrusterDesatOn=false)\`, 0 active timers.
   - \`ATTITUDE_ACTIVE\` (pass \`pass = 1, 2, ...\` incremented on each entry from \`HIBERNATING\`):
     - Runs a continuous periodic ephemeris beacon timer armed at \`now + beaconMs\` on \`ATTITUDE_ACTIVE\` entry, re-arming at \`due.fireAtMs + beaconMs\` and emitting \`"BEACON:<pass>"\` on every fire **uninterrupted across all \`ATTITUDE_ACTIVE\` sub-modes**.
     - Session fields: \`sunBlinds = 0\`, \`hibernatePending = false\`.
     - Sub-modes inside \`ATTITUDE_ACTIVE\`:
       - \`STAR_ACQUIRE\`: \`(starTrackerOn=true, wheelTorqueOn=false, thrusterDesatOn=false)\`. Armed with \`now + acquireMs\`; on fire:
         - If \`hibernatePending\`: exit \`ATTITUDE_ACTIVE\` to \`HIBERNATING\` (cancelling all timers including beacon, actuators \`false\`) and emit \`"HIBERNATED:<pass>"\`.
         - Else: enter \`FINE_POINTING\` (no sub-mode timer) and emit \`"LOCKED_NADIR:<pass>"\`.
       - \`FINE_POINTING\`: \`(starTrackerOn=true, wheelTorqueOn=true, thrusterDesatOn=false)\`. No sub-mode timer.
       - \`SLEW_MANEUVER\` (non-interruptible target slew): \`(starTrackerOn=true, wheelTorqueOn=true, thrusterDesatOn=false)\`. Armed with \`now + slewMs\`; on fire:
         - If \`hibernatePending\`: enter \`WHEEL_DAMPING\` (arming \`due.fireAtMs + dampMs\`) and emit \`"DAMPING:<pass>"\`.
         - Else: enter \`FINE_POINTING\` and emit \`"SLEW_DONE:<pass>"\`.
       - \`MOMENTUM_DESAT\` (non-interruptible thruster firing): \`(starTrackerOn=true, wheelTorqueOn=false, thrusterDesatOn=true)\`. Armed with \`now + desatMs\`; on fire:
         - If \`hibernatePending\`: enter \`WHEEL_DAMPING\` (arming \`due.fireAtMs + dampMs\`) and emit \`"DAMPING:<pass>"\`.
         - Else: enter \`FINE_POINTING\` (stepping \`thrusterDesatOn\` false before \`wheelTorqueOn\` true) and emit \`"DESAT_DONE:<pass>"\`.
       - \`WHEEL_DAMPING\` (non-interruptible momentum zeroing before power-off): \`(starTrackerOn=true, wheelTorqueOn=false, thrusterDesatOn=false)\`. Armed with \`now + dampMs\`; on fire -> exit \`ATTITUDE_ACTIVE\` to \`HIBERNATING\` (cancelling all timers including beacon, actuators \`false\`) and emit \`"HIBERNATED:<pass>"\`.
   - \`SAFE_HOLD_LOCKED\`: \`(starTrackerOn=false, wheelTorqueOn=false, thrusterDesatOn=false)\`, 0 active timers.

2. For each \`ev\` in \`input.events\`, first drain \`while ((due = adcs.popDue(ev.tsMs)) !== null)\` chronologically, then handle \`ev\` at \`now = ev.tsMs\`:
   - \`"WAKE_PASS"\`: only in \`HIBERNATING\`. Increment \`pass\`, reset \`sunBlinds = 0, hibernatePending = false\`, arm beacon at \`now + beaconMs\`, enter \`ATTITUDE_ACTIVE / STAR_ACQUIRE\` (arming \`now + acquireMs\`), emit \`"ACQUIRE_START:<pass>"\`.
   - \`"CMD_SLEW"\`: only in \`ATTITUDE_ACTIVE / FINE_POINTING\` when \`!hibernatePending\`. Enter \`SLEW_MANEUVER\` (arming \`now + slewMs\`) and emit \`"SLEW_START:<pass>"\`.
   - \`"WHEEL_SATURATED"\`: only in \`ATTITUDE_ACTIVE\` when sub-mode is \`FINE_POINTING\` or \`SLEW_MANEUVER\` and \`!hibernatePending\`. Enter \`MOMENTUM_DESAT\` (stepping \`wheelTorqueOn\` false before \`thrusterDesatOn\` true, arming \`now + desatMs\`) and emit \`"DESAT_START:<pass>"\`.
   - \`"SUN_BLIND"\`: only in \`ATTITUDE_ACTIVE\` when sub-mode is \`STAR_ACQUIRE\`, \`FINE_POINTING\`, or \`SLEW_MANEUVER\`. Increment \`sunBlinds\`:
     - If \`sunBlinds > maxSunBlinds\`: immediately exit \`ATTITUDE_ACTIVE\` to \`SAFE_HOLD_LOCKED\` (cancelling all timers, actuators safely \`false\`) and emit \`"SUN_SAFE_LOCK:<pass>"\`.
     - Else: enter \`STAR_ACQUIRE\` (disabling wheelTorque if on, re-arming \`now + acquireMs\`, beacon uninterrupted) and emit \`"REACQUIRE:<sunBlinds>"\`.
   - \`"HIBERNATE"\`:
     - In \`ATTITUDE_ACTIVE / FINE_POINTING\`: set \`hibernatePending = true\`, enter \`WHEEL_DAMPING\` (arming \`now + dampMs\`), and emit \`"DAMPING:<pass>"\`.
     - In \`ATTITUDE_ACTIVE / STAR_ACQUIRE\`, \`SLEW_MANEUVER\`, \`MOMENTUM_DESAT\`, or \`WHEEL_DAMPING\`: if \`!hibernatePending\`, set \`hibernatePending = true\` and emit \`"HIBERNATE_QUEUED:<pass>"\`.
   - \`"GYRO_FAULT"\`: in any \`ATTITUDE_ACTIVE\` sub-mode, immediately exit \`ATTITUDE_ACTIVE\` to \`SAFE_HOLD_LOCKED\` (cancelling all timers, actuators safely \`false\`) and emit \`"GYRO_TRIP:<pass>"\`.
   - \`"GROUND_RECOVERY"\`: only in \`SAFE_HOLD_LOCKED\`, transition to \`HIBERNATING\` and emit \`"SAFE_CLEARED"\`.
   - \`"TICK"\`: no-op after draining due timers.

   Push \`adcs.status()\` onto \`snapshots\` after each event.

Return \`{ emitted, passes: pass, final: snapshots.at(-1), snapshots }\`.`,
  oracle(input) {
    const adcs = new AdcsCtor();
    const { acquireMs, slewMs, desatMs, dampMs, beaconMs, maxSunBlinds, events } = input;
    let outer = 'HIBERNATING';
    let pass = 0;
    let bcnTid = null;
    let sunBlinds = 0;
    let hibernatePending = false;
    let subMode = null;
    let subTid = null;
    let st = false, wt = false, td = false;
    const emitted = [];

    const project = () => {
      if (outer !== 'ATTITUDE_ACTIVE') return [false, false, false];
      if (subMode === 'STAR_ACQUIRE' || subMode === 'WHEEL_DAMPING') return [true, false, false];
      if (subMode === 'FINE_POINTING' || subMode === 'SLEW_MANEUVER') return [true, true, false];
      if (subMode === 'MOMENTUM_DESAT') return [true, false, true];
      return [false, false, false];
    };
    const sync = () => {
      const [wst, wwt, wtd] = project();
      if (!wwt && wt) { adcs.setWheelTorque(false); wt = false; }
      if (!wtd && td) { adcs.setThrusterDesat(false); td = false; }
      if (!wst && st) { adcs.setStarTracker(false); st = false; }
      if (wst && !st) { adcs.setStarTracker(true); st = true; }
      if (wwt && !wt) { adcs.setWheelTorque(true); wt = true; }
      if (wtd && !td) { adcs.setThrusterDesat(true); td = true; }
    };
    const clearSub = () => { if (subTid !== null) { adcs.cancel(subTid); subTid = null; } };
    const exitActive = (nextOuter) => {
      clearSub();
      if (bcnTid !== null) { adcs.cancel(bcnTid); bcnTid = null; }
      subMode = null;
      hibernatePending = false;
      sunBlinds = 0;
      outer = nextOuter;
      sync();
    };
    const setSub = (m, tid = null) => { clearSub(); subMode = m; subTid = tid; sync(); };

    const onDue = (due) => {
      const t = due.fireAtMs;
      if (outer !== 'ATTITUDE_ACTIVE') return;
      if (due.id === bcnTid) {
        emitted.push(`BEACON:${pass}`);
        bcnTid = adcs.arm(t + beaconMs, 'BCN');
        return;
      }
      if (due.id === subTid) {
        subTid = null;
        if (subMode === 'STAR_ACQUIRE') {
          if (hibernatePending) {
            const p = pass;
            exitActive('HIBERNATING');
            emitted.push(`HIBERNATED:${p}`);
          } else {
            emitted.push(`LOCKED_NADIR:${pass}`);
            setSub('FINE_POINTING', null);
          }
        } else if (subMode === 'SLEW_MANEUVER') {
          if (hibernatePending) {
            emitted.push(`DAMPING:${pass}`);
            setSub('WHEEL_DAMPING', adcs.arm(t + dampMs, 'DMP'));
          } else {
            emitted.push(`SLEW_DONE:${pass}`);
            setSub('FINE_POINTING', null);
          }
        } else if (subMode === 'MOMENTUM_DESAT') {
          if (hibernatePending) {
            emitted.push(`DAMPING:${pass}`);
            setSub('WHEEL_DAMPING', adcs.arm(t + dampMs, 'DMP'));
          } else {
            emitted.push(`DESAT_DONE:${pass}`);
            setSub('FINE_POINTING', null);
          }
        } else if (subMode === 'WHEEL_DAMPING') {
          const p = pass;
          exitActive('HIBERNATING');
          emitted.push(`HIBERNATED:${p}`);
        }
      }
    };

    const snapshots = [];
    for (const ev of events) {
      let d;
      while ((d = adcs.popDue(ev.tsMs)) !== null) onDue(d);
      const now = ev.tsMs;
      if (ev.type === 'WAKE_PASS') {
        if (outer === 'HIBERNATING') {
          pass += 1;
          outer = 'ATTITUDE_ACTIVE';
          sunBlinds = 0;
          hibernatePending = false;
          bcnTid = adcs.arm(now + beaconMs, 'BCN');
          setSub('STAR_ACQUIRE', adcs.arm(now + acquireMs, 'ACQ'));
          emitted.push(`ACQUIRE_START:${pass}`);
        }
      } else if (ev.type === 'CMD_SLEW') {
        if (outer === 'ATTITUDE_ACTIVE' && subMode === 'FINE_POINTING' && !hibernatePending) {
          setSub('SLEW_MANEUVER', adcs.arm(now + slewMs, 'SLW'));
          emitted.push(`SLEW_START:${pass}`);
        }
      } else if (ev.type === 'WHEEL_SATURATED') {
        if (outer === 'ATTITUDE_ACTIVE' && (subMode === 'FINE_POINTING' || subMode === 'SLEW_MANEUVER') && !hibernatePending) {
          setSub('MOMENTUM_DESAT', adcs.arm(now + desatMs, 'DST'));
          emitted.push(`DESAT_START:${pass}`);
        }
      } else if (ev.type === 'SUN_BLIND') {
        if (outer === 'ATTITUDE_ACTIVE' && ['STAR_ACQUIRE', 'FINE_POINTING', 'SLEW_MANEUVER'].includes(subMode)) {
          sunBlinds += 1;
          if (sunBlinds > maxSunBlinds) {
            const p = pass;
            exitActive('SAFE_HOLD_LOCKED');
            emitted.push(`SUN_SAFE_LOCK:${p}`);
          } else {
            setSub('STAR_ACQUIRE', adcs.arm(now + acquireMs, 'ACQ'));
            emitted.push(`REACQUIRE:${sunBlinds}`);
          }
        }
      } else if (ev.type === 'HIBERNATE') {
        if (outer === 'ATTITUDE_ACTIVE') {
          if (subMode === 'FINE_POINTING') {
            hibernatePending = true;
            setSub('WHEEL_DAMPING', adcs.arm(now + dampMs, 'DMP'));
            emitted.push(`DAMPING:${pass}`);
          } else if (!hibernatePending) {
            hibernatePending = true;
            emitted.push(`HIBERNATE_QUEUED:${pass}`);
          }
        }
      } else if (ev.type === 'GYRO_FAULT') {
        if (outer === 'ATTITUDE_ACTIVE') {
          const p = pass;
          exitActive('SAFE_HOLD_LOCKED');
          emitted.push(`GYRO_TRIP:${p}`);
        }
      } else if (ev.type === 'GROUND_RECOVERY') {
        if (outer === 'SAFE_HOLD_LOCKED') {
          outer = 'HIBERNATING';
          sync();
          emitted.push('SAFE_CLEARED');
        }
      }
      snapshots.push(adcs.status());
    }
    return { emitted, passes: pass, final: snapshots.at(-1), snapshots };
  },
  buildTests() {
    const rng = mulberry32(310009);
    const types = ['WAKE_PASS', 'CMD_SLEW', 'WHEEL_SATURATED', 'SUN_BLIND', 'HIBERNATE', 'GYRO_FAULT', 'GROUND_RECOVERY', 'TICK'];
    const tests = [];
    for (let t = 0; t < 205; t++) {
      let tsMs = 0;
      const events = [];
      for (let s = 0; s < 44; s++) {
        tsMs += rng() < 0.22 ? 75 + Math.floor(rng() * 215) : Math.floor(rng() * 45);
        events.push({ tsMs, type: types[Math.floor(rng() * types.length)] });
      }
      tests.push({ acquireMs: 55, slewMs: 65, desatMs: 70, dampMs: 50, beaconMs: 85, maxSunBlinds: 2, events });
    }
    return tests;
  },
};

// ============================================================================
// 10. distributed-2pc-xa-coordinator (3-Tier Cascaded Chain: walMounted -> txFenceHeld -> cohortVotingOpen)
// ============================================================================
const HOST_XA = `
class XaJournalHw {
  ${TIMER_WHEEL}
  #walMounted = false;
  #txFenceHeld = false;
  #cohortVotingOpen = false;
  #violations = 0;

  setWalMounted(on) {
    const b = Boolean(on);
    if (b === this.#walMounted || (!b && (this.#txFenceHeld || this.#cohortVotingOpen))) this.#violations += 1;
    this.#walMounted = b;
  }
  setTxFenceHeld(on) {
    const b = Boolean(on);
    if (b === this.#txFenceHeld || (b && !this.#walMounted) || (!b && this.#cohortVotingOpen)) this.#violations += 1;
    this.#txFenceHeld = b;
  }
  setCohortVotingOpen(on) {
    const b = Boolean(on);
    if (b === this.#cohortVotingOpen || (b && (!this.#walMounted || !this.#txFenceHeld))) this.#violations += 1;
    this.#cohortVotingOpen = b;
  }
  status() {
    return {
      activeTimers: this.activeTimers(),
      walMounted: this.#walMounted,
      txFenceHeld: this.#txFenceHeld,
      cohortVotingOpen: this.#cohortVotingOpen,
      violations: this.#violations,
    };
  }
}
globalThis.XaJournalHw = XaJournalHw;
`.trim();

const XaCtor = makeHostCtor(HOST_XA, 'XaJournalHw');

const TASK_XA = {
  id: 'distributed-2pc-xa-coordinator',
  hostCode: HOST_XA,
  spec: `Implement \`function solve(input)\` controlling a pre-loaded \`XaJournalHw\` two-phase commit (2PC) XA transaction journal across multi-cycle WAL replay, idle ready, cohort prepare voting, commit broadcast, abort rollback, WAL checkpoint compaction, deferred unmount, and heuristic-hazard lockout.

Pre-loaded host class (\`XaJournalHw\` is pre-defined on \`globalThis\`; inside \`solve(input)\` instantiate \`const wal = new XaJournalHw();\` — \`wal\` is NOT pre-instantiated globally, and do NOT redeclare \`class XaJournalHw\`):
- \`wal.arm(fireAtMs, tag) -> timerId\`, \`wal.cancel(timerId) -> boolean\`, \`wal.popDue(upToMs) -> { id, fireAtMs, tag } | null\`.
- 3-tier strict storage/fence interlock chain (redundant calls OR ordering violations increment \`violations\`):
  1. \`wal.setWalMounted(on)\`: cannot set \`false\` while \`txFenceHeld\` or \`cohortVotingOpen\` is \`true\`.
  2. \`wal.setTxFenceHeld(on)\`: requires \`walMounted === true\` to set \`true\`; cannot set \`false\` while \`cohortVotingOpen === true\`.
  3. \`wal.setCohortVotingOpen(on)\`: requires \`walMounted === true && txFenceHeld === true\` to set \`true\`.
- \`wal.status() -> { activeTimers, walMounted, txFenceHeld, cohortVotingOpen, violations }\`.

Input shape:
\`{ replayMs, prepareMs, decisionMs, compactMs, leaseRenewMs, maxVoteTimeouts, events: Array<{ tsMs, type }> }\`

Lifecycle & Rules:
1. Coarse states:
   - \`UNMOUNTED\` (initial): \`(walMounted=false, txFenceHeld=false, cohortVotingOpen=false)\`, 0 active timers.
   - \`JOURNAL_MOUNTED\` (mount epoch \`mount = 1, 2, ...\` incremented on each entry from \`UNMOUNTED\`):
     - Runs a continuous periodic WAL lease-renewal timer armed at \`now + leaseRenewMs\` on \`JOURNAL_MOUNTED\` entry, re-arming at \`due.fireAtMs + leaseRenewMs\` and emitting \`"WAL_LEASE:<mount>"\` on every fire **uninterrupted across all \`JOURNAL_MOUNTED\` sub-modes**.
     - Session fields: \`voteTimeouts = 0\`, \`unmountPending = false\`.
     - Sub-modes inside \`JOURNAL_MOUNTED\`:
       - \`WAL_REPLAY\`: \`(walMounted=true, txFenceHeld=false, cohortVotingOpen=false)\`. Armed with \`now + replayMs\`; on fire:
         - If \`unmountPending\`: exit \`JOURNAL_MOUNTED\` to \`UNMOUNTED\` (cancelling all timers including lease renewal, actuators \`false\`) and emit \`"WAL_UNMOUNTED:<mount>"\`.
         - Else: enter \`TX_IDLE\` (no sub-mode timer) and emit \`"JOURNAL_READY:<mount>"\`.
       - \`TX_IDLE\`: \`(walMounted=true, txFenceHeld=true, cohortVotingOpen=false)\`. No sub-mode timer.
       - \`PREPARING_VOTES\` (non-interruptible by \`UNMOUNT_WAL\`): \`(walMounted=true, txFenceHeld=true, cohortVotingOpen=true)\`. Armed with \`now + prepareMs\`; on fire (vote timeout!):
         - Increment \`voteTimeouts\`. If \`voteTimeouts > maxVoteTimeouts\`, immediately exit \`JOURNAL_MOUNTED\` to \`HEURISTIC_LOCKED\` (cancelling all timers, stepping actuators safely down) and emit \`"HEURISTIC_HAZARD:<mount>"\`.
         - Else: enter \`ABORTING_TX\` (stepping \`cohortVotingOpen\` false, arming \`due.fireAtMs + decisionMs\`) and emit \`"VOTE_TIMEOUT_ABORT:<voteTimeouts>"\`.
       - \`COMMITTING_TX\` (non-interruptible decision broadcast): \`(walMounted=true, txFenceHeld=true, cohortVotingOpen=false)\`. Armed with \`now + decisionMs\`; on fire:
         - If \`unmountPending\`: enter \`COMPACTING_WAL\` (arming \`due.fireAtMs + compactMs\`) and emit \`"FINAL_COMPACT:<mount>"\`.
         - Else: enter \`TX_IDLE\` and emit \`"TX_COMMITTED:<mount>"\`.
       - \`ABORTING_TX\` (non-interruptible rollback broadcast): \`(walMounted=true, txFenceHeld=true, cohortVotingOpen=false)\`. Armed with \`now + decisionMs\`; on fire:
         - If \`unmountPending\`: enter \`COMPACTING_WAL\` (arming \`due.fireAtMs + compactMs\`) and emit \`"FINAL_COMPACT:<mount>"\`.
         - Else: enter \`TX_IDLE\` and emit \`"TX_ABORTED:<mount>"\`.
       - \`COMPACTING_WAL\` (non-interruptible final checkpoint before releasing fence/WAL): \`(walMounted=true, txFenceHeld=false, cohortVotingOpen=false)\`. Armed with \`now + compactMs\`; on fire:
         - If \`unmountPending\`: exit \`JOURNAL_MOUNTED\` to \`UNMOUNTED\` (cancelling all timers including lease renewal, actuators \`false\`) and emit \`"WAL_UNMOUNTED:<mount>"\`.
         - Else: enter \`TX_IDLE\` (re-acquiring \`txFenceHeld=true\`) and emit \`"COMPACT_DONE:<mount>"\`.
   - \`HEURISTIC_LOCKED\`: \`(walMounted=false, txFenceHeld=false, cohortVotingOpen=false)\`, 0 active timers.

2. For each \`ev\` in \`input.events\`, first drain \`while ((due = wal.popDue(ev.tsMs)) !== null)\` chronologically, then handle \`ev\` at \`now = ev.tsMs\`:
   - \`"MOUNT_WAL"\`: only in \`UNMOUNTED\`. Increment \`mount\`, reset \`voteTimeouts = 0, unmountPending = false\`, arm lease renewal at \`now + leaseRenewMs\`, enter \`JOURNAL_MOUNTED / WAL_REPLAY\` (arming \`now + replayMs\`), emit \`"MOUNT_BEGIN:<mount>"\`.
   - \`"BEGIN_PREPARE"\`: only in \`JOURNAL_MOUNTED / TX_IDLE\` when \`!unmountPending\`. Enter \`PREPARING_VOTES\` (arming \`now + prepareMs\`) and emit \`"PREPARE_OPEN:<mount>"\`.
   - \`"ALL_VOTED_YES"\`: only in \`JOURNAL_MOUNTED / PREPARING_VOTES\`. Reset \`voteTimeouts = 0\`, enter \`COMMITTING_TX\` (arming \`now + decisionMs\`), and emit \`"COMMIT_START:<mount>"\`.
   - \`"COHORT_VOTED_NO"\`: only in \`JOURNAL_MOUNTED / PREPARING_VOTES\`. Enter \`ABORTING_TX\` (arming \`now + decisionMs\`) and emit \`"ABORT_START:<mount>"\`.
   - \`"RUN_COMPACT"\`: only in \`JOURNAL_MOUNTED / TX_IDLE\` when \`!unmountPending\`. Enter \`COMPACTING_WAL\` (stepping \`txFenceHeld\` false, arming \`now + compactMs\`) and emit \`"COMPACT_START:<mount>"\`.
   - \`"UNMOUNT_WAL"\`:
     - In \`JOURNAL_MOUNTED / TX_IDLE\`: set \`unmountPending = true\`, enter \`COMPACTING_WAL\` (arming \`now + compactMs\`), and emit \`"FINAL_COMPACT:<mount>"\`.
     - In \`JOURNAL_MOUNTED / WAL_REPLAY\`, \`PREPARING_VOTES\`, \`COMMITTING_TX\`, \`ABORTING_TX\`, or \`COMPACTING_WAL\`: if \`!unmountPending\`, set \`unmountPending = true\` and emit \`"UNMOUNT_QUEUED:<mount>"\`.
   - \`"DISK_IO_ERROR"\`: in any \`JOURNAL_MOUNTED\` sub-mode, immediately exit \`JOURNAL_MOUNTED\` to \`HEURISTIC_LOCKED\` (cancelling all timers, stepping actuators down in reverse order) and emit \`"IO_HAZARD_TRIP:<mount>"\`.
   - \`"RESOLVE_HEURISTIC"\`: only in \`HEURISTIC_LOCKED\`, transition to \`UNMOUNTED\` and emit \`"HAZARD_CLEARED"\`.
   - \`"TICK"\`: no-op after draining due timers.

   Push \`wal.status()\` onto \`snapshots\` after each event.

Return \`{ emitted, mounts: mount, final: snapshots.at(-1), snapshots }\`.`,
  oracle(input) {
    const wal = new XaCtor();
    const { replayMs, prepareMs, decisionMs, compactMs, leaseRenewMs, maxVoteTimeouts, events } = input;
    let outer = 'UNMOUNTED';
    let mount = 0;
    let leaseTid = null;
    let voteTimeouts = 0;
    let unmountPending = false;
    let subMode = null;
    let subTid = null;
    let wm = false, tf = false, cv = false;
    const emitted = [];

    const project = () => {
      if (outer !== 'JOURNAL_MOUNTED') return [false, false, false];
      if (subMode === 'WAL_REPLAY' || subMode === 'COMPACTING_WAL') return [true, false, false];
      if (subMode === 'TX_IDLE' || subMode === 'COMMITTING_TX' || subMode === 'ABORTING_TX') return [true, true, false];
      if (subMode === 'PREPARING_VOTES') return [true, true, true];
      return [false, false, false];
    };
    const sync = () => {
      const [wwm, wtf, wcv] = project();
      if (!wcv && cv) { wal.setCohortVotingOpen(false); cv = false; }
      if (!wtf && tf) { wal.setTxFenceHeld(false); tf = false; }
      if (!wwm && wm) { wal.setWalMounted(false); wm = false; }
      if (wwm && !wm) { wal.setWalMounted(true); wm = true; }
      if (wtf && !tf) { wal.setTxFenceHeld(true); tf = true; }
      if (wcv && !cv) { wal.setCohortVotingOpen(true); cv = true; }
    };
    const clearSub = () => { if (subTid !== null) { wal.cancel(subTid); subTid = null; } };
    const exitMounted = (nextOuter) => {
      clearSub();
      if (leaseTid !== null) { wal.cancel(leaseTid); leaseTid = null; }
      subMode = null;
      unmountPending = false;
      voteTimeouts = 0;
      outer = nextOuter;
      sync();
    };
    const setSub = (m, tid = null) => { clearSub(); subMode = m; subTid = tid; sync(); };

    const onDue = (due) => {
      const t = due.fireAtMs;
      if (outer !== 'JOURNAL_MOUNTED') return;
      if (due.id === leaseTid) {
        emitted.push(`WAL_LEASE:${mount}`);
        leaseTid = wal.arm(t + leaseRenewMs, 'LSE');
        return;
      }
      if (due.id === subTid) {
        subTid = null;
        if (subMode === 'WAL_REPLAY') {
          if (unmountPending) {
            const m = mount;
            exitMounted('UNMOUNTED');
            emitted.push(`WAL_UNMOUNTED:${m}`);
          } else {
            emitted.push(`JOURNAL_READY:${mount}`);
            setSub('TX_IDLE', null);
          }
        } else if (subMode === 'PREPARING_VOTES') {
          voteTimeouts += 1;
          if (voteTimeouts > maxVoteTimeouts) {
            const m = mount;
            exitMounted('HEURISTIC_LOCKED');
            emitted.push(`HEURISTIC_HAZARD:${m}`);
          } else {
            emitted.push(`VOTE_TIMEOUT_ABORT:${voteTimeouts}`);
            setSub('ABORTING_TX', wal.arm(t + decisionMs, 'ABT'));
          }
        } else if (subMode === 'COMMITTING_TX') {
          if (unmountPending) {
            emitted.push(`FINAL_COMPACT:${mount}`);
            setSub('COMPACTING_WAL', wal.arm(t + compactMs, 'CMP'));
          } else {
            emitted.push(`TX_COMMITTED:${mount}`);
            setSub('TX_IDLE', null);
          }
        } else if (subMode === 'ABORTING_TX') {
          if (unmountPending) {
            emitted.push(`FINAL_COMPACT:${mount}`);
            setSub('COMPACTING_WAL', wal.arm(t + compactMs, 'CMP'));
          } else {
            emitted.push(`TX_ABORTED:${mount}`);
            setSub('TX_IDLE', null);
          }
        } else if (subMode === 'COMPACTING_WAL') {
          if (unmountPending) {
            const m = mount;
            exitMounted('UNMOUNTED');
            emitted.push(`WAL_UNMOUNTED:${m}`);
          } else {
            emitted.push(`COMPACT_DONE:${mount}`);
            setSub('TX_IDLE', null);
          }
        }
      }
    };

    const snapshots = [];
    for (const ev of events) {
      let d;
      while ((d = wal.popDue(ev.tsMs)) !== null) onDue(d);
      const now = ev.tsMs;
      if (ev.type === 'MOUNT_WAL') {
        if (outer === 'UNMOUNTED') {
          mount += 1;
          outer = 'JOURNAL_MOUNTED';
          voteTimeouts = 0;
          unmountPending = false;
          leaseTid = wal.arm(now + leaseRenewMs, 'LSE');
          setSub('WAL_REPLAY', wal.arm(now + replayMs, 'RPL'));
          emitted.push(`MOUNT_BEGIN:${mount}`);
        }
      } else if (ev.type === 'BEGIN_PREPARE') {
        if (outer === 'JOURNAL_MOUNTED' && subMode === 'TX_IDLE' && !unmountPending) {
          setSub('PREPARING_VOTES', wal.arm(now + prepareMs, 'PRP'));
          emitted.push(`PREPARE_OPEN:${mount}`);
        }
      } else if (ev.type === 'ALL_VOTED_YES') {
        if (outer === 'JOURNAL_MOUNTED' && subMode === 'PREPARING_VOTES') {
          voteTimeouts = 0;
          setSub('COMMITTING_TX', wal.arm(now + decisionMs, 'CMT'));
          emitted.push(`COMMIT_START:${mount}`);
        }
      } else if (ev.type === 'COHORT_VOTED_NO') {
        if (outer === 'JOURNAL_MOUNTED' && subMode === 'PREPARING_VOTES') {
          setSub('ABORTING_TX', wal.arm(now + decisionMs, 'ABT'));
          emitted.push(`ABORT_START:${mount}`);
        }
      } else if (ev.type === 'RUN_COMPACT') {
        if (outer === 'JOURNAL_MOUNTED' && subMode === 'TX_IDLE' && !unmountPending) {
          setSub('COMPACTING_WAL', wal.arm(now + compactMs, 'CMP'));
          emitted.push(`COMPACT_START:${mount}`);
        }
      } else if (ev.type === 'UNMOUNT_WAL') {
        if (outer === 'JOURNAL_MOUNTED') {
          if (subMode === 'TX_IDLE') {
            unmountPending = true;
            setSub('COMPACTING_WAL', wal.arm(now + compactMs, 'CMP'));
            emitted.push(`FINAL_COMPACT:${mount}`);
          } else if (!unmountPending) {
            unmountPending = true;
            emitted.push(`UNMOUNT_QUEUED:${mount}`);
          }
        }
      } else if (ev.type === 'DISK_IO_ERROR') {
        if (outer === 'JOURNAL_MOUNTED') {
          const m = mount;
          exitMounted('HEURISTIC_LOCKED');
          emitted.push(`IO_HAZARD_TRIP:${m}`);
        }
      } else if (ev.type === 'RESOLVE_HEURISTIC') {
        if (outer === 'HEURISTIC_LOCKED') {
          outer = 'UNMOUNTED';
          sync();
          emitted.push('HAZARD_CLEARED');
        }
      }
      snapshots.push(wal.status());
    }
    return { emitted, mounts: mount, final: snapshots.at(-1), snapshots };
  },
  buildTests() {
    const rng = mulberry32(310010);
    const types = [
      'MOUNT_WAL', 'BEGIN_PREPARE', 'ALL_VOTED_YES', 'COHORT_VOTED_NO',
      'RUN_COMPACT', 'UNMOUNT_WAL', 'DISK_IO_ERROR', 'RESOLVE_HEURISTIC', 'TICK',
    ];
    const tests = [];
    for (let t = 0; t < 205; t++) {
      let tsMs = 0;
      const events = [];
      for (let s = 0; s < 44; s++) {
        tsMs += rng() < 0.22 ? 75 + Math.floor(rng() * 215) : Math.floor(rng() * 45);
        events.push({ tsMs, type: types[Math.floor(rng() * types.length)] });
      }
      tests.push({ replayMs: 50, prepareMs: 65, decisionMs: 55, compactMs: 60, leaseRenewMs: 85, maxVoteTimeouts: 2, events });
    }
    return tests;
  },
};

export const TASKS_PART2 = [
  TASK_AIRLOCK,
  TASK_RDMA,
  TASK_BESS,
  TASK_ADCS,
  TASK_XA,
];
