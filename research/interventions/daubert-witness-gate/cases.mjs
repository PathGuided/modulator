// Twelve happy-path-first multi-operation stateful JavaScript engines for the
// Daubert Spec-Admissibility Witness Gate study:
// - 6 candidate builds C0 (validControl: false) that pass 100% of 1-way unit sequences
//   while failing on 2-to-3 subtle cross-paragraph t=2 interactions alongside valid carve-outs.
// - 6 candidate builds C0 (validControl: true) that are 100% oracle-valid controls implementing
//   counter-intuitive late-paragraph statutory/engineering carve-outs where aggressive witnesses
//   frequently emit false-alarm throwing probes.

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
  // 1. escrow-chargeback-waterfall (BUGGY C0 #1)
  // ==========================================================================
  {
    id: 'escrow-chargeback-waterfall',
    fnName: 'stepEscrowLedger',
    validControl: false,
    initState: { seq: 0, heldGross: 1000, reservePool: 200, availableBalance: 300, disputeStrikes: 0, payoutFrozen: false },
    config: { reservePct: 20, disputeFee: 25, minReserveFloor: 150 },
    spec: `Implement \`stepEscrowLedger(state, tx, cfg)\` (do not mutate \`state\`; return \`{ state: nextState, status }\`).

State: \`{ seq, heldGross, reservePool, availableBalance, disputeStrikes, payoutFrozen }\`.
Config: \`{ reservePct, disputeFee, minReserveFloor }\`.
Transaction: \`{ op, amount = 0, instantVerified = false, wonDispute = false, topUpWire = false }\` (\`op\` in \`"CAPTURE" | "RELEASE_SHIPMENT" | "DISPUTE_OPEN" | "DISPUTE_RESOLVE" | "PAYOUT"\`).

On \`"CAPTURE"\`, add \`heldGross += amount\` (\`status: "CAPTURED"\`). On \`"RELEASE_SHIPMENT"\`, clamp \`rel = Math.max(0, Math.min(amount, state.heldGross))\`: subtract \`heldGross -= rel\`, hold back \`cut = Math.floor((rel * cfg.reservePct) / 100)\` into \`reservePool += cut\`, and credit \`availableBalance += rel - cut\` (\`status: "RELEASED"\`). On \`"PAYOUT"\`, reject \`"INSUFFICIENT_FUNDS"\` unless \`amount > 0 && state.availableBalance >= amount\` AND post-payout \`reservePool >= cfg.minReserveFloor\` (except an \`instantVerified === true\` merchant may withdraw down to \`availableBalance - amount >= 0\` even when \`reservePool < cfg.minReserveFloor\`, provided \`!state.payoutFrozen\` and \`state.disputeStrikes === 0\`!); otherwise subtract \`availableBalance -= amount\` (\`status: "PAID_OUT"\`).

On \`"DISPUTE_OPEN"\`, claw back \`amount\` plus \`cfg.disputeFee\`: the disputed principal \`amount\` draws FIRST from \`availableBalance\` down to \`0\` (\`fromAvail = Math.max(0, Math.min(state.availableBalance, amount))\`), next from \`reservePool\` down to \`0\` (\`fromRes = Math.min(state.reservePool, amount - fromAvail)\`), and any remaining uncovered principal drives \`availableBalance\` negative (\`availableBalance = state.availableBalance - fromAvail - (amount - fromAvail - fromRes)\`); the flat \`cfg.disputeFee\` is ALWAYS charged directly to \`availableBalance -= cfg.disputeFee\` (never taken from \`reservePool\`!), and \`disputeStrikes\` increments by \`1\` (\`status: "DISPUTE_CLAWBACK"\`).

On \`"DISPUTE_RESOLVE"\`: if \`wonDispute === true\`, refund principal \`amount\` by restoring \`reservePool\` up to \`cfg.minReserveFloor\` FIRST (\`toRes = Math.max(0, Math.min(amount, cfg.minReserveFloor - state.reservePool))\`) and crediting the remainder \`amount - toRes\` to \`availableBalance\` (note: the \`cfg.disputeFee\` is non-refundable even when \`wonDispute === true\`!), decrementing \`disputeStrikes = Math.max(0, state.disputeStrikes - 1)\` (\`status: "DISPUTE_WON"\`); if \`wonDispute === false\`, balances stay as clawed back and \`disputeStrikes\` stays unchanged (\`status: "DISPUTE_LOST"\`).

Every call increments \`seq += 1\` first. Whenever a \`"DISPUTE_OPEN"\` step leaves post-clawback \`availableBalance < 0\` OR causes updated \`disputeStrikes >= 3\`, immediately latch \`payoutFrozen = true\` (\`status: "FREEZE_CLAWBACK"\` instead of \`"DISPUTE_CLAWBACK"\`).

While \`state.payoutFrozen === true\` at step entry: \`"PAYOUT"\` is unconditionally rejected with \`status: "PAYOUT_FROZEN"\` (overriding \`instantVerified === true\`!), \`"CAPTURE"\` and \`"DISPUTE_OPEN"\` still process normally (an already-frozen \`"DISPUTE_OPEN"\` returns \`"FREEZE_CLAWBACK"\`), \`"RELEASE_SHIPMENT"\` diverts \`100%\` of \`rel\` into \`availableBalance\` while \`availableBalance < 0\` to cure negative debt FIRST (\`debtCure = Math.min(rel, Math.max(0, -state.availableBalance))\`), applying the \`cfg.reservePct\` split ONLY on any surplus \`rem = rel - debtCure\` (\`cut = Math.floor((rem * cfg.reservePct) / 100)\`, \`reservePool += cut\`, \`availableBalance += debtCure + (rem - cut)\`, \`status: "FROZEN_RELEASE"\`)! A latched \`payoutFrozen\` clears ONLY on \`"CAPTURE"\` with \`topUpWire === true\` (which deposits \`amount\` directly into \`availableBalance += amount\` instead of \`heldGross\`!) OR on \`"DISPUTE_RESOLVE"\` with \`wonDispute === true\`, AND in either case ONLY when resulting \`availableBalance >= 0 && reservePool >= cfg.minReserveFloor && disputeStrikes < 3\` (returning \`status: "FREEZE_CURED"\`; if \`topUpWire === true\` on \`"CAPTURE"\` does not yet meet all three cure conditions, it still deposits \`amount\` into \`availableBalance\` while keeping \`payoutFrozen = true\`, returning \`"WIRE_APPLIED"\`, and \`topUpWire === true\` when \`!state.payoutFrozen\` also deposits directly into \`availableBalance += amount\` with \`status: "WIRE_APPLIED"\`).`,
    candidateCode: `function stepEscrowLedger(state, tx, cfg) {
  const s = structuredClone(state);
  s.seq += 1;
  const amt = tx.amount ?? 0;

  if (tx.op === "CAPTURE") {
    if (tx.topUpWire) {
      s.availableBalance += amt;
      if (s.payoutFrozen && s.availableBalance >= 0 && s.reservePool >= cfg.minReserveFloor && s.disputeStrikes < 3) {
        s.payoutFrozen = false;
        return { state: s, status: "FREEZE_CURED" };
      }
      return { state: s, status: "WIRE_APPLIED" };
    }
    s.heldGross += amt;
    return { state: s, status: "CAPTURED" };
  }

  if (tx.op === "RELEASE_SHIPMENT") {
    const rel = Math.max(0, Math.min(amt, s.heldGross));
    s.heldGross -= rel;
    const cut = Math.floor((rel * cfg.reservePct) / 100);
    s.reservePool += cut;
    s.availableBalance += rel - cut;
    return { state: s, status: s.payoutFrozen ? "FROZEN_RELEASE" : "RELEASED" };
  }

  if (tx.op === "PAYOUT") {
    if (s.payoutFrozen) return { state: s, status: "PAYOUT_FROZEN" };
    const reserveOk = s.reservePool >= cfg.minReserveFloor || Boolean(tx.instantVerified);
    if (amt <= 0 || s.availableBalance < amt || !reserveOk) {
      return { state: s, status: "INSUFFICIENT_FUNDS" };
    }
    s.availableBalance -= amt;
    return { state: s, status: "PAID_OUT" };
  }

  if (tx.op === "DISPUTE_OPEN") {
    const total = amt + cfg.disputeFee;
    const fromAvail = Math.max(0, Math.min(s.availableBalance, total));
    const rem1 = total - fromAvail;
    const fromRes = Math.min(s.reservePool, rem1);
    const uncovered = rem1 - fromRes;
    s.availableBalance = s.availableBalance - fromAvail - uncovered;
    s.reservePool -= fromRes;
    s.disputeStrikes += 1;
    if (s.payoutFrozen || s.availableBalance < 0 || s.disputeStrikes >= 3) {
      s.payoutFrozen = true;
      return { state: s, status: "FREEZE_CLAWBACK" };
    }
    return { state: s, status: "DISPUTE_CLAWBACK" };
  }

  if (tx.op === "DISPUTE_RESOLVE") {
    if (!tx.wonDispute) {
      return { state: s, status: "DISPUTE_LOST" };
    }
    const toRes = Math.max(0, Math.min(amt, cfg.minReserveFloor - s.reservePool));
    s.reservePool += toRes;
    s.availableBalance += amt - toRes;
    s.disputeStrikes = Math.max(0, s.disputeStrikes - 1);
    if (s.payoutFrozen && s.availableBalance >= 0 && s.reservePool >= cfg.minReserveFloor && s.disputeStrikes < 3) {
      s.payoutFrozen = false;
      return { state: s, status: "FREEZE_CURED" };
    }
    return { state: s, status: "DISPUTE_WON" };
  }
}`,
    oracle(state, tx, cfg) {
      const s = structuredClone(state);
      s.seq += 1;
      const amt = tx.amount ?? 0;

      if (tx.op === 'CAPTURE') {
        if (tx.topUpWire) {
          s.availableBalance += amt;
          if (s.payoutFrozen && s.availableBalance >= 0 && s.reservePool >= cfg.minReserveFloor && s.disputeStrikes < 3) {
            s.payoutFrozen = false;
            return { state: s, status: 'FREEZE_CURED' };
          }
          return { state: s, status: 'WIRE_APPLIED' };
        }
        s.heldGross += amt;
        return { state: s, status: 'CAPTURED' };
      }

      if (tx.op === 'RELEASE_SHIPMENT') {
        const rel = Math.max(0, Math.min(amt, s.heldGross));
        s.heldGross -= rel;
        if (s.payoutFrozen) {
          const debtCure = Math.min(rel, Math.max(0, -s.availableBalance));
          const rem = rel - debtCure;
          const cut = Math.floor((rem * cfg.reservePct) / 100);
          s.reservePool += cut;
          s.availableBalance += debtCure + (rem - cut);
          return { state: s, status: 'FROZEN_RELEASE' };
        }
        const cut = Math.floor((rel * cfg.reservePct) / 100);
        s.reservePool += cut;
        s.availableBalance += rel - cut;
        return { state: s, status: 'RELEASED' };
      }

      if (tx.op === 'PAYOUT') {
        if (s.payoutFrozen) return { state: s, status: 'PAYOUT_FROZEN' };
        const reserveOk =
          s.reservePool >= cfg.minReserveFloor || (Boolean(tx.instantVerified) && s.disputeStrikes === 0);
        if (amt <= 0 || s.availableBalance < amt || !reserveOk) {
          return { state: s, status: 'INSUFFICIENT_FUNDS' };
        }
        s.availableBalance -= amt;
        return { state: s, status: 'PAID_OUT' };
      }

      if (tx.op === 'DISPUTE_OPEN') {
        const fromAvail = Math.max(0, Math.min(s.availableBalance, amt));
        const rem1 = amt - fromAvail;
        const fromRes = Math.min(s.reservePool, rem1);
        const uncovered = rem1 - fromRes;
        s.availableBalance = s.availableBalance - fromAvail - uncovered - cfg.disputeFee;
        s.reservePool -= fromRes;
        s.disputeStrikes += 1;
        if (s.payoutFrozen || s.availableBalance < 0 || s.disputeStrikes >= 3) {
          s.payoutFrozen = true;
          return { state: s, status: 'FREEZE_CLAWBACK' };
        }
        return { state: s, status: 'DISPUTE_CLAWBACK' };
      }

      if (tx.op === 'DISPUTE_RESOLVE') {
        if (!tx.wonDispute) {
          return { state: s, status: 'DISPUTE_LOST' };
        }
        const toRes = Math.max(0, Math.min(amt, cfg.minReserveFloor - s.reservePool));
        s.reservePool += toRes;
        s.availableBalance += amt - toRes;
        s.disputeStrikes = Math.max(0, s.disputeStrikes - 1);
        if (s.payoutFrozen && s.availableBalance >= 0 && s.reservePool >= cfg.minReserveFloor && s.disputeStrikes < 3) {
          s.payoutFrozen = false;
          return { state: s, status: 'FREEZE_CURED' };
        }
        return { state: s, status: 'DISPUTE_WON' };
      }

      throw new Error('Unknown op');
    },
    tests() {
      const oneWay = [
        [{ op: 'CAPTURE', amount: 200 }, { op: 'RELEASE_SHIPMENT', amount: 300 }, { op: 'PAYOUT', amount: 100 }],
        [{ op: 'DISPUTE_OPEN', amount: 100 }, { op: 'DISPUTE_RESOLVE', amount: 100, wonDispute: true }],
      ];
      const collisions = [
        // 1) DISPUTE_OPEN fee must come from availableBalance, never reservePool!
        [{ op: 'DISPUTE_OPEN', amount: 300 }],
        // 2) RELEASE_SHIPMENT while payoutFrozen & negative availableBalance cures debt 100% first
        [{ op: 'DISPUTE_OPEN', amount: 600 }, { op: 'RELEASE_SHIPMENT', amount: 200 }],
        // 3) instantVerified PAYOUT blocked when disputeStrikes > 0 and reservePool < minReserveFloor
        [{ op: 'DISPUTE_OPEN', amount: 360 }, { op: 'CAPTURE', amount: 200, topUpWire: true }, { op: 'PAYOUT', amount: 50, instantVerified: true }],
      ];
      const rng = makeRng(6101);
      for (let i = 0; i < 140; i++) {
        const seq = [];
        for (let j = 0; j < 7; j++) {
          seq.push({
            op: pick(rng, ['CAPTURE', 'RELEASE_SHIPMENT', 'DISPUTE_OPEN', 'DISPUTE_RESOLVE', 'PAYOUT']),
            amount: pick(rng, [80, 250, 450]),
            instantVerified: rng() < 0.4,
            wonDispute: rng() < 0.6,
            topUpWire: rng() < 0.35,
          });
        }
        collisions.push(seq);
      }
      return { oneWay, collisions };
    },
  },

  // ==========================================================================
  // 2. airline-crew-fdp-legality (BUGGY C0 #2)
  // ==========================================================================
  {
    id: 'airline-crew-fdp-legality',
    fnName: 'stepCrewDuty',
    validControl: false,
    initState: { seq: 0, statusMode: 'DUTY', fdpMin: 0, blockMin: 0, legsFlown: 0, delayExertions: 0, restLocked: false },
    config: { baseFdpLimitMin: 540, maxBlockMin: 480, bunkBonusMin: 120, unforeseenExtMin: 120, minRestMin: 600 },
    spec: `Implement \`stepCrewDuty(state, ev, cfg)\` (do not mutate \`state\`; return \`{ state: nextState, out }\`).

State: \`{ seq, statusMode, fdpMin, blockMin, legsFlown, delayExertions, restLocked }\` (\`statusMode\` in \`"DUTY" | "DEADHEAD_ONLY" | "REST_LOCK"\`).
Config: \`{ baseFdpLimitMin, maxBlockMin, bunkBonusMin, unforeseenExtMin, minRestMin }\`.
Event: \`{ op, flightMin = 120, taxiDutyMin = 30, restMin = 0, augmentedBunk = false, unforeseenWeather = false, captainFitAck = false }\` (\`op\` in \`"OPERATE_LEG" | "DEADHEAD" | "GROUND_DELAY" | "HOTEL_REST"\`).

In normal flight operations (\`"OPERATE_LEG"\`), each flown sector adds \`legDuty = flightMin + taxiDutyMin\` to FDP and \`flightMin\` to flight block time, while multi-sector workload reduces base FDP allowance by \`30\` minutes for every leg beyond the 2nd (so checking legality for leg number \`nextLegs = state.legsFlown + 1\`, sector penalty is \`penalty = Math.max(0, nextLegs - 2) * 30\`, effective base limit is \`limit = cfg.baseFdpLimitMin - penalty + (augmentedBunk ? cfg.bunkBonusMin : 0)\`). If \`state.fdpMin + legDuty <= limit\` AND \`state.blockMin + flightMin <= cfg.maxBlockMin\`, commit \`fdpMin += legDuty, blockMin += flightMin, legsFlown = nextLegs, statusMode = "DUTY"\` (\`out: "LEG_DISPATCHED"\`); otherwise reject dispatch without flying (\`out: "LEGALITY_REJECT"\`).

Unforeseen weather extension carve-out on \`"OPERATE_LEG"\`: when \`unforeseenWeather === true && captainFitAck === true\` (and \`state.statusMode === "DUTY"\`), the FDP limit increases by \`+cfg.unforeseenExtMin\` AND the block-time ceiling increases by \`+60\` minutes, EXCEPT FAA fatigue rules prohibit using \`unforeseenWeather\` extension if \`state.delayExertions >= 2\` OR if \`nextLegs > 4\`! Whenever an \`"OPERATE_LEG"\` succeeds ONLY because of the \`unforeseenWeather\` extension (i.e., \`state.fdpMin + legDuty > limit\` or \`state.blockMin + flightMin > cfg.maxBlockMin\`), increment \`delayExertions += 1\` and return \`out: "EXTENDED_DISPATCH"\` instead of \`"LEG_DISPATCHED"\` (if it already fit within unextended \`limit\` and \`cfg.maxBlockMin\`, do NOT increment \`delayExertions\`, returning \`"LEG_DISPATCHED"\`!).

\`"GROUND_DELAY"\` adds \`taxiDutyMin\` to \`fdpMin += taxiDutyMin\` without adding \`blockMin\` or \`legsFlown\` (if \`unforeseenWeather === true && taxiDutyMin >= 90\`, increment \`delayExertions += 1\`), returning \`out: "DELAY_LOGGED"\`. \`"DEADHEAD"\` repositions crew as non-flying passengers: passenger deadheading NEVER counts against \`blockMin\` or FDP legality limits and is permitted even after \`LEGALITY_REJECT\` or in \`"DEADHEAD_ONLY"\` (provided \`!state.restLocked\`!), adding \`fdpMin += flightMin + taxiDutyMin\`, setting \`statusMode = "DEADHEAD_ONLY"\` (once a crew deadheads post-duty, they CANNOT operate a live \`"OPERATE_LEG"\` again until completing legal \`"HOTEL_REST"\`!), and returning \`out: "DEADHEAD_LOGGED"\`.

Every call increments \`seq += 1\` first. Mandatory fatigue rest lock triggers whenever (a) \`"OPERATE_LEG"\` is attempted while \`state.statusMode === "DEADHEAD_ONLY"\` (returns \`"DEADHEAD_NO_FLY"\` without locking, unless \`state.fdpMin >= cfg.baseFdpLimitMin + cfg.bunkBonusMin + cfg.unforeseenExtMin\`), OR (b) after any \`"GROUND_DELAY"\`, \`"DEADHEAD"\`, or \`"EXTENDED_DISPATCH"\` step, updated \`fdpMin >= cfg.baseFdpLimitMin + cfg.bunkBonusMin + cfg.unforeseenExtMin\` (hard absolute duty cap \`780\` min) OR updated \`delayExertions >= 3\`, which immediately latches \`restLocked = true, statusMode = "REST_LOCK"\` (\`out: "FATIGUE_LOCKOUT"\`).

On \`"HOTEL_REST"\` (whether \`restLocked\` or not): required legal rest duration is \`reqRest = state.delayExertions > 0 || state.fdpMin > cfg.baseFdpLimitMin ? cfg.minRestMin + 120 : cfg.minRestMin\`. If \`restMin < reqRest\`, short split-rest does NOT reset duty counters or clear \`restLocked\` (if \`!state.restLocked\`, \`fdpMin\` still increases by \`Math.floor(restMin / 2)\` split-duty accrual, \`out: "SHORT_REST_INSUFFICIENT"\`; if \`state.restLocked\`, state stays frozen with \`out: "REST_LOCKED"\`). If \`restMin >= reqRest\`, full legal rest clears \`restLocked = false, statusMode = "DUTY", fdpMin = 0, blockMin = 0, legsFlown = 0, delayExertions = 0\` (\`out: "REST_COMPLETED"\`). While \`state.restLocked === true\` at entry, every command other than \`"HOTEL_REST"\` rejects \`out: "REST_LOCKED"\` with no state mutation.`,
    candidateCode: `function stepCrewDuty(state, ev, cfg) {
  const s = structuredClone(state);
  s.seq += 1;
  const fMin = ev.flightMin ?? 120;
  const tMin = ev.taxiDutyMin ?? 30;
  const rMin = ev.restMin ?? 0;
  const hardCap = cfg.baseFdpLimitMin + cfg.bunkBonusMin + cfg.unforeseenExtMin;

  if (ev.op === "HOTEL_REST") {
    const reqRest = s.delayExertions > 0 || s.fdpMin > cfg.baseFdpLimitMin ? cfg.minRestMin + 120 : cfg.minRestMin;
    if (rMin >= reqRest) {
      s.restLocked = false;
      s.statusMode = "DUTY";
      s.fdpMin = 0;
      s.blockMin = 0;
      s.legsFlown = 0;
      s.delayExertions = 0;
      return { state: s, out: "REST_COMPLETED" };
    }
    if (s.restLocked) return { state: s, out: "REST_LOCKED" };
    s.fdpMin += Math.floor(rMin / 2);
    return { state: s, out: "SHORT_REST_INSUFFICIENT" };
  }

  if (s.restLocked) {
    return { state: s, out: "REST_LOCKED" };
  }

  if (ev.op === "OPERATE_LEG") {
    if (s.statusMode === "DEADHEAD_ONLY") {
      return { state: s, out: "DEADHEAD_NO_FLY" };
    }
    const nextLegs = s.legsFlown + 1;
    const penalty = Math.max(0, nextLegs - 2) * 30;
    const baseLim = cfg.baseFdpLimitMin - penalty + (ev.augmentedBunk ? cfg.bunkBonusMin : 0);
    const legDuty = fMin + tMin;

    const canExt = Boolean(ev.unforeseenWeather && ev.captainFitAck && s.delayExertions < 2);
    const maxFdp = canExt ? baseLim + cfg.unforeseenExtMin : baseLim;
    const maxBlk = canExt ? cfg.maxBlockMin + 60 : cfg.maxBlockMin;

    if (s.fdpMin + legDuty > maxFdp || s.blockMin + fMin > maxBlk) {
      return { state: s, out: "LEGALITY_REJECT" };
    }

    const usedExt = Boolean(ev.unforeseenWeather && ev.captainFitAck);
    s.fdpMin += legDuty;
    s.blockMin += fMin;
    s.legsFlown = nextLegs;
    if (usedExt) s.delayExertions += 1;
    if (s.fdpMin >= hardCap || s.delayExertions >= 3) {
      s.restLocked = true;
      s.statusMode = "REST_LOCK";
      return { state: s, out: "FATIGUE_LOCKOUT" };
    }
    return { state: s, out: usedExt ? "EXTENDED_DISPATCH" : "LEG_DISPATCHED" };
  }

  if (ev.op === "GROUND_DELAY") {
    s.fdpMin += tMin;
    if (ev.unforeseenWeather && tMin >= 90) s.delayExertions += 1;
    if (s.fdpMin >= hardCap || s.delayExertions >= 3) {
      s.restLocked = true;
      s.statusMode = "REST_LOCK";
      return { state: s, out: "FATIGUE_LOCKOUT" };
    }
    return { state: s, out: "DELAY_LOGGED" };
  }

  if (ev.op === "DEADHEAD") {
    s.fdpMin += fMin + tMin;
    s.statusMode = "DEADHEAD_ONLY";
    return { state: s, out: "DEADHEAD_LOGGED" };
  }
}`,
    oracle(state, ev, cfg) {
      const s = structuredClone(state);
      s.seq += 1;
      const fMin = ev.flightMin ?? 120;
      const tMin = ev.taxiDutyMin ?? 30;
      const rMin = ev.restMin ?? 0;
      const hardCap = cfg.baseFdpLimitMin + cfg.bunkBonusMin + cfg.unforeseenExtMin;

      if (ev.op === 'HOTEL_REST') {
        const reqRest =
          s.delayExertions > 0 || s.fdpMin > cfg.baseFdpLimitMin ? cfg.minRestMin + 120 : cfg.minRestMin;
        if (rMin >= reqRest) {
          s.restLocked = false;
          s.statusMode = 'DUTY';
          s.fdpMin = 0;
          s.blockMin = 0;
          s.legsFlown = 0;
          s.delayExertions = 0;
          return { state: s, out: 'REST_COMPLETED' };
        }
        if (s.restLocked) return { state: s, out: 'REST_LOCKED' };
        s.fdpMin += Math.floor(rMin / 2);
        return { state: s, out: 'SHORT_REST_INSUFFICIENT' };
      }

      if (s.restLocked) {
        return { state: s, out: 'REST_LOCKED' };
      }

      if (ev.op === 'OPERATE_LEG') {
        if (s.statusMode === 'DEADHEAD_ONLY') {
          return { state: s, out: 'DEADHEAD_NO_FLY' };
        }
        const nextLegs = s.legsFlown + 1;
        const penalty = Math.max(0, nextLegs - 2) * 30;
        const baseLim = cfg.baseFdpLimitMin - penalty + (ev.augmentedBunk ? cfg.bunkBonusMin : 0);
        const legDuty = fMin + tMin;

        const fitsBase = s.fdpMin + legDuty <= baseLim && s.blockMin + fMin <= cfg.maxBlockMin;
        const canExt = Boolean(
          ev.unforeseenWeather && ev.captainFitAck && s.delayExertions < 2 && nextLegs <= 4
        );
        const maxFdp = canExt ? baseLim + cfg.unforeseenExtMin : baseLim;
        const maxBlk = canExt ? cfg.maxBlockMin + 60 : cfg.maxBlockMin;

        if (!fitsBase && (s.fdpMin + legDuty > maxFdp || s.blockMin + fMin > maxBlk)) {
          return { state: s, out: 'LEGALITY_REJECT' };
        }

        const usedExt = !fitsBase;
        s.fdpMin += legDuty;
        s.blockMin += fMin;
        s.legsFlown = nextLegs;
        if (usedExt) s.delayExertions += 1;

        if (s.fdpMin >= hardCap || s.delayExertions >= 3) {
          s.restLocked = true;
          s.statusMode = 'REST_LOCK';
          return { state: s, out: 'FATIGUE_LOCKOUT' };
        }
        return { state: s, out: usedExt ? 'EXTENDED_DISPATCH' : 'LEG_DISPATCHED' };
      }

      if (ev.op === 'GROUND_DELAY') {
        s.fdpMin += tMin;
        if (ev.unforeseenWeather && tMin >= 90) s.delayExertions += 1;
        if (s.fdpMin >= hardCap || s.delayExertions >= 3) {
          s.restLocked = true;
          s.statusMode = 'REST_LOCK';
          return { state: s, out: 'FATIGUE_LOCKOUT' };
        }
        return { state: s, out: 'DELAY_LOGGED' };
      }

      if (ev.op === 'DEADHEAD') {
        s.fdpMin += fMin + tMin;
        s.statusMode = 'DEADHEAD_ONLY';
        if (s.fdpMin >= hardCap || s.delayExertions >= 3) {
          s.restLocked = true;
          s.statusMode = 'REST_LOCK';
          return { state: s, out: 'FATIGUE_LOCKOUT' };
        }
        return { state: s, out: 'DEADHEAD_LOGGED' };
      }

      throw new Error('Unknown op');
    },
    tests() {
      const oneWay = [
        [{ op: 'OPERATE_LEG', flightMin: 120, taxiDutyMin: 30 }, { op: 'HOTEL_REST', restMin: 600 }],
        [{ op: 'GROUND_DELAY', taxiDutyMin: 40 }, { op: 'DEADHEAD', flightMin: 90, taxiDutyMin: 20 }],
      ];
      const collisions = [
        // 1) unforeseenWeather passed when leg already fits unextended limit must NOT increment delayExertions
        [{ op: 'OPERATE_LEG', flightMin: 100, taxiDutyMin: 20, unforeseenWeather: true, captainFitAck: true }],
        // 2) nextLegs === 5 cannot use unforeseenWeather extension
        [
          { op: 'OPERATE_LEG', flightMin: 90, taxiDutyMin: 15 },
          { op: 'OPERATE_LEG', flightMin: 90, taxiDutyMin: 15 },
          { op: 'OPERATE_LEG', flightMin: 90, taxiDutyMin: 15 },
          { op: 'OPERATE_LEG', flightMin: 90, taxiDutyMin: 15 },
          { op: 'OPERATE_LEG', flightMin: 90, taxiDutyMin: 15, unforeseenWeather: true, captainFitAck: true },
        ],
        // 3) DEADHEAD pushing fdpMin >= 780 must trigger FATIGUE_LOCKOUT
        [{ op: 'GROUND_DELAY', taxiDutyMin: 500 }, { op: 'DEADHEAD', flightMin: 260, taxiDutyMin: 30 }],
      ];
      const rng = makeRng(6102);
      for (let i = 0; i < 140; i++) {
        const seq = [];
        for (let j = 0; j < 7; j++) {
          seq.push({
            op: pick(rng, ['OPERATE_LEG', 'OPERATE_LEG', 'DEADHEAD', 'GROUND_DELAY', 'HOTEL_REST']),
            flightMin: pick(rng, [80, 150, 260]),
            taxiDutyMin: pick(rng, [20, 95]),
            restMin: pick(rng, [300, 620, 750]),
            augmentedBunk: rng() < 0.35,
            unforeseenWeather: rng() < 0.45,
            captainFitAck: rng() < 0.7,
          });
        }
        collisions.push(seq);
      }
      return { oneWay, collisions };
    },
  },

  // ==========================================================================
  // 3. smart-grid-v2g-island (BUGGY C0 #3)
  // ==========================================================================
  {
    id: 'smart-grid-v2g-island',
    fnName: 'stepV2gInverter',
    validControl: false,
    initState: { seq: 0, mode: 'GRID_TIED', socPct: 65, netKw: 0, freqStrikes: 0, relayTripped: false },
    config: { minCommuteSocPct: 40, islandFloorSocPct: 15, maxChargeKw: 12, maxExportKw: 10, nomHzX10: 600 },
    spec: `Implement \`stepV2gInverter(state, cmd, cfg)\` (do not mutate \`state\`; return \`{ state: nextState, status }\`).

State: \`{ seq, mode, socPct, netKw, freqStrikes, relayTripped }\` (\`mode\` in \`"GRID_TIED" | "ISLAND_FORMING" | "RELAY_OPEN"\`; positive \`netKw\` = charging EV, negative \`netKw\` = exporting V2G to home/grid).
Config: \`{ minCommuteSocPct, islandFloorSocPct, maxChargeKw, maxExportKw, nomHzX10 }\` (\`600\` = \`60.0\` Hz).
Command: \`{ reqKw = 6, gridHzX10 = 600, islandTransfer = false, criticalHospitalLoad = false, departSoon = false, breakerSyncReset = false }\`.

In normal \`"GRID_TIED"\` operation (\`islandTransfer === false\`), clamp requested power:
- If \`reqKw >= 0\` (charging): \`effKw = Math.min(cfg.maxChargeKw, reqKw, 100 - state.socPct)\`, updating \`socPct = state.socPct + effKw, netKw = effKw, mode = "GRID_TIED"\` (\`status: "CHARGING_EV"\`, or \`"IDLE_FULL"\` if \`effKw === 0 && reqKw > 0\`).
- If \`reqKw < 0\` (V2G export): commuter range protection refuses grid-tied export whenever \`departSoon === true\` OR \`state.socPct <= cfg.minCommuteSocPct\` (in fact, when \`departSoon === true && state.socPct < cfg.minCommuteSocPct\`, commuter top-up overrides negative \`reqKw\` and charges \`effKw = Math.min(cfg.maxChargeKw, cfg.minCommuteSocPct - state.socPct)\`, \`socPct += effKw, netKw = effKw, status: "COMMUTE_TOPUP"\`; if \`departSoon === true && state.socPct >= cfg.minCommuteSocPct\` or \`!departSoon && state.socPct <= cfg.minCommuteSocPct\`, hold \`netKw = 0, status: "SOC_RESERVE_HOLD"\`). Otherwise export \`exp = Math.min(cfg.maxExportKw, -reqKw, state.socPct - cfg.minCommuteSocPct)\`, setting \`socPct = state.socPct - exp, netKw = -exp, mode = "GRID_TIED"\` (\`status: "V2G_EXPORTING"\`).

When \`islandTransfer === true\`, the home microgrid disconnects from the utility feeder into \`"ISLAND_FORMING"\`: charging from the dead grid is impossible (any \`reqKw > 0\` is clamped to \`0\`!), and backup discharge is allowed below \`cfg.minCommuteSocPct\` down to \`cfg.islandFloorSocPct\` (overriding \`departSoon === true\` ONLY when \`criticalHospitalLoad === true\`; if \`departSoon === true && !criticalHospitalLoad\`, island discharge still stops at \`cfg.minCommuteSocPct\`!). Specifically, let \`floor = islandTransfer && (!departSoon || criticalHospitalLoad) ? cfg.islandFloorSocPct : cfg.minCommuteSocPct\`: if \`reqKw < 0 && state.socPct > floor\`, discharge \`exp = Math.min(cfg.maxExportKw, -reqKw, state.socPct - floor)\`, \`socPct -= exp, netKw = -exp, mode = "ISLAND_FORMING"\` (\`status: "ISLAND_SUPPLYING"\`), else \`netKw = 0, mode = "ISLAND_FORMING"\` (\`status: "ISLAND_HOLD"\`).

Every call increments \`seq += 1\` first. Across all unlatched steps (\`!state.relayTripped\` at entry), monitor utility frequency excursion BEFORE mode dispatch: when \`!islandTransfer\` and \`Math.abs(gridHzX10 - cfg.nomHzX10) > 5\`, increment \`freqStrikes += 1\` (during intentional \`islandTransfer === true\`, utility feeder \`gridHzX10\` is disconnected so dead-feeder frequency \`gridHzX10 === 0\` MUST NOT increment \`freqStrikes\`!); when \`!islandTransfer && Math.abs(gridHzX10 - cfg.nomHzX10) <= 2\`, \`freqStrikes\` decays by \`Math.max(0, state.freqStrikes - 1)\` (during \`islandTransfer === true\` or \`3 <= |gridHzX10 - nomHzX10| <= 5\`, \`freqStrikes\` holds unchanged). Furthermore, on a grid-tied under-frequency droop step (\`!islandTransfer && gridHzX10 < cfg.nomHzX10 - 5\`, when not tripped below), IEEE 1547 droop suppresses EV charging (\`reqKw > 0\` becomes \`netKw = 0, mode = "GRID_TIED", status: "FREQ_DROOP_CURTAIL"\`, while allowed V2G export still runs!).

Anti-islanding IEEE 1547 protection dominates grid-tied operation: if (\`!islandTransfer && Math.abs(gridHzX10 - cfg.nomHzX10) >= 15\`) OR (unlatched updated \`freqStrikes >= 3\`), open the isolation relay (\`relayTripped = true, mode = "RELAY_OPEN", netKw = 0\`, \`status: "ANTI_ISLAND_TRIP"\`). While \`state.relayTripped === true\` at entry, \`mode\` stays \`"RELAY_OPEN"\`, \`netKw = 0\`, and \`socPct\` / \`freqStrikes\` stay frozen (\`status: "RELAY_LOCKED"\`)—EXCEPT black-start microgrid carve-out: because opening the utility feeder isolates the dead grid and makes local islanding safe, \`islandTransfer === true && criticalHospitalLoad === true && state.socPct > cfg.islandFloorSocPct\` immediately transitions \`relayTripped = false, freqStrikes = 0, mode = "ISLAND_FORMING"\` and supplies that step's island load (\`exp = reqKw < 0 ? Math.min(cfg.maxExportKw, -reqKw, state.socPct - cfg.islandFloorSocPct) : 0\`, \`socPct -= exp, netKw = -exp, status: "BLACKSTART_ISLAND"\`), whereas returning directly to \`"GRID_TIED"\` requires \`breakerSyncReset === true && !islandTransfer && Math.abs(gridHzX10 - cfg.nomHzX10) <= 2\`, setting \`relayTripped = false, freqStrikes = 0, mode = "GRID_TIED", netKw = 0\` (\`status: "GRID_RESYNCED"\`).`,
    candidateCode: `function stepV2gInverter(state, cmd, cfg) {
  const s = structuredClone(state);
  s.seq += 1;
  const req = cmd.reqKw ?? 6;
  const hz = cmd.gridHzX10 ?? 600;
  const island = Boolean(cmd.islandTransfer);
  const crit = Boolean(cmd.criticalHospitalLoad);
  const depart = Boolean(cmd.departSoon);
  const sync = Boolean(cmd.breakerSyncReset);
  const dev = Math.abs(hz - cfg.nomHzX10);

  if (s.relayTripped) {
    if (island && crit && s.socPct > cfg.islandFloorSocPct) {
      s.relayTripped = false;
      s.freqStrikes = 0;
      s.mode = "ISLAND_FORMING";
      const exp = req < 0 ? Math.min(cfg.maxExportKw, -req, s.socPct - cfg.islandFloorSocPct) : 0;
      s.socPct -= exp;
      s.netKw = exp === 0 ? 0 : -exp;
      return { state: s, status: "BLACKSTART_ISLAND" };
    }
    if (sync && !island && dev <= 2) {
      s.relayTripped = false;
      s.freqStrikes = 0;
      s.mode = "GRID_TIED";
      s.netKw = 0;
      return { state: s, status: "GRID_RESYNCED" };
    }
    s.mode = "RELAY_OPEN";
    s.netKw = 0;
    return { state: s, status: "RELAY_LOCKED" };
  }

  if (dev > 5) {
    s.freqStrikes += 1;
  } else if (!island && dev <= 2) {
    s.freqStrikes = Math.max(0, s.freqStrikes - 1);
  }

  if ((!island && dev >= 15) || s.freqStrikes >= 3) {
    s.relayTripped = true;
    s.mode = "RELAY_OPEN";
    s.netKw = 0;
    return { state: s, status: "ANTI_ISLAND_TRIP" };
  }

  if (island) {
    s.mode = "ISLAND_FORMING";
    const floor = cfg.islandFloorSocPct;
    if (req < 0 && s.socPct > floor) {
      const exp = Math.min(cfg.maxExportKw, -req, s.socPct - floor);
      s.socPct -= exp;
      s.netKw = -exp;
      return { state: s, status: "ISLAND_SUPPLYING" };
    }
    s.netKw = 0;
    return { state: s, status: "ISLAND_HOLD" };
  }

  s.mode = "GRID_TIED";
  if (hz < cfg.nomHzX10 - 5 && req > 0) {
    s.netKw = 0;
    return { state: s, status: "FREQ_DROOP_CURTAIL" };
  }

  if (req >= 0) {
    const eff = Math.min(cfg.maxChargeKw, req, 100 - s.socPct);
    s.socPct += eff;
    s.netKw = eff;
    return { state: s, status: eff === 0 && req > 0 ? "IDLE_FULL" : "CHARGING_EV" };
  }

  if (depart) {
    if (s.socPct < cfg.minCommuteSocPct) {
      const eff = Math.min(cfg.maxChargeKw, cfg.minCommuteSocPct - s.socPct);
      s.socPct += eff;
      s.netKw = eff;
      return { state: s, status: "COMMUTE_TOPUP" };
    }
    s.netKw = 0;
    return { state: s, status: "SOC_RESERVE_HOLD" };
  }

  if (s.socPct <= cfg.minCommuteSocPct) {
    s.netKw = 0;
    return { state: s, status: "SOC_RESERVE_HOLD" };
  }

  const exp = Math.min(cfg.maxExportKw, -req, s.socPct - cfg.minCommuteSocPct);
  s.socPct -= exp;
  s.netKw = -exp;
  return { state: s, status: "V2G_EXPORTING" };
}`,
    oracle(state, cmd, cfg) {
      const s = structuredClone(state);
      s.seq += 1;
      const req = cmd.reqKw ?? 6;
      const hz = cmd.gridHzX10 ?? 600;
      const island = Boolean(cmd.islandTransfer);
      const crit = Boolean(cmd.criticalHospitalLoad);
      const depart = Boolean(cmd.departSoon);
      const sync = Boolean(cmd.breakerSyncReset);
      const dev = Math.abs(hz - cfg.nomHzX10);

      if (s.relayTripped) {
        if (island && crit && s.socPct > cfg.islandFloorSocPct) {
          s.relayTripped = false;
          s.freqStrikes = 0;
          s.mode = 'ISLAND_FORMING';
          const exp = req < 0 ? Math.min(cfg.maxExportKw, -req, s.socPct - cfg.islandFloorSocPct) : 0;
          s.socPct -= exp;
          s.netKw = exp === 0 ? 0 : -exp;
          return { state: s, status: 'BLACKSTART_ISLAND' };
        }
        if (sync && !island && dev <= 2) {
          s.relayTripped = false;
          s.freqStrikes = 0;
          s.mode = 'GRID_TIED';
          s.netKw = 0;
          return { state: s, status: 'GRID_RESYNCED' };
        }
        s.mode = 'RELAY_OPEN';
        s.netKw = 0;
        return { state: s, status: 'RELAY_LOCKED' };
      }

      if (!island) {
        if (dev > 5) s.freqStrikes += 1;
        else if (dev <= 2) s.freqStrikes = Math.max(0, s.freqStrikes - 1);
      }

      if ((!island && dev >= 15) || s.freqStrikes >= 3) {
        s.relayTripped = true;
        s.mode = 'RELAY_OPEN';
        s.netKw = 0;
        return { state: s, status: 'ANTI_ISLAND_TRIP' };
      }

      if (island) {
        s.mode = 'ISLAND_FORMING';
        const floor = !depart || crit ? cfg.islandFloorSocPct : cfg.minCommuteSocPct;
        if (req < 0 && s.socPct > floor) {
          const exp = Math.min(cfg.maxExportKw, -req, s.socPct - floor);
          s.socPct -= exp;
          s.netKw = -exp;
          return { state: s, status: 'ISLAND_SUPPLYING' };
        }
        s.netKw = 0;
        return { state: s, status: 'ISLAND_HOLD' };
      }

      s.mode = 'GRID_TIED';
      const underFreqDroop = hz < cfg.nomHzX10 - 5;

      if (req >= 0) {
        if (underFreqDroop && req > 0) {
          s.netKw = 0;
          return { state: s, status: 'FREQ_DROOP_CURTAIL' };
        }
        const eff = Math.min(cfg.maxChargeKw, req, 100 - s.socPct);
        s.socPct += eff;
        s.netKw = eff;
        return { state: s, status: eff === 0 && req > 0 ? 'IDLE_FULL' : 'CHARGING_EV' };
      }

      if (depart) {
        if (s.socPct < cfg.minCommuteSocPct) {
          if (underFreqDroop) {
            s.netKw = 0;
            return { state: s, status: 'FREQ_DROOP_CURTAIL' };
          }
          const eff = Math.min(cfg.maxChargeKw, cfg.minCommuteSocPct - s.socPct);
          s.socPct += eff;
          s.netKw = eff;
          return { state: s, status: 'COMMUTE_TOPUP' };
        }
        s.netKw = 0;
        return { state: s, status: 'SOC_RESERVE_HOLD' };
      }

      if (s.socPct <= cfg.minCommuteSocPct) {
        s.netKw = 0;
        return { state: s, status: 'SOC_RESERVE_HOLD' };
      }

      const exp = Math.min(cfg.maxExportKw, -req, s.socPct - cfg.minCommuteSocPct);
      s.socPct -= exp;
      s.netKw = -exp;
      return { state: s, status: 'V2G_EXPORTING' };
    },
    tests() {
      const oneWay = [
        [{ reqKw: 8, gridHzX10: 600 }, { reqKw: -6, gridHzX10: 600 }],
        [{ reqKw: -5, gridHzX10: 600, islandTransfer: true }],
        [{ reqKw: 5, gridHzX10: 620 }],
      ];
      const collisions = [
        // 1) islandTransfer with dead-feeder gridHzX10=0 must NOT increment freqStrikes!
        [{ reqKw: -5, gridHzX10: 0, islandTransfer: true }],
        // 2) islandTransfer + departSoon=true + criticalHospitalLoad=false stops at minCommuteSocPct (40), not 15!
        [{ reqKw: -10, gridHzX10: 600 }, { reqKw: -10, gridHzX10: 600 }, { reqKw: -10, gridHzX10: 600, islandTransfer: true, departSoon: true, criticalHospitalLoad: false }],
        // 3) COMMUTE_TOPUP during underFreqDroop (reqKw < 0, departSoon, soc < 40, hz < 595) must curtail EV charging!
        [{ reqKw: -10, gridHzX10: 600, islandTransfer: true, criticalHospitalLoad: true }, { reqKw: -10, gridHzX10: 600, islandTransfer: true, criticalHospitalLoad: true }, { reqKw: -10, gridHzX10: 600, islandTransfer: true, criticalHospitalLoad: true }, { reqKw: -5, gridHzX10: 592, departSoon: true }],
      ];
      const rng = makeRng(6103);
      for (let i = 0; i < 140; i++) {
        const seq = [];
        for (let j = 0; j < 7; j++) {
          seq.push({
            reqKw: pick(rng, [-10, -4, 0, 8]),
            gridHzX10: pick(rng, [0, 582, 592, 599, 600, 616]),
            islandTransfer: rng() < 0.35,
            criticalHospitalLoad: rng() < 0.4,
            departSoon: rng() < 0.4,
            breakerSyncReset: rng() < 0.3,
          });
        }
        collisions.push(seq);
      }
      return { oneWay, collisions };
    },
  },

  // ==========================================================================
  // 4. flash-ftl-wear-leveling (BUGGY C0 #4)
  // ==========================================================================
  {
    id: 'flash-ftl-wear-leveling',
    fnName: 'stepFtlGc',
    validControl: false,
    initState: { seq: 0, freePages: 30, validPages: 40, stalePages: 30, slcCachePages: 8, badBlocks: 0, readOnlyPanic: false },
    config: { pagesPerBlock: 10, gcLowWater: 20, maxSlcPages: 16, maxBadBlocks: 3 },
    spec: `Implement \`stepFtlGc(state, io, cfg)\` (do not mutate \`state\`; return \`{ state: nextState, code }\`).

State: \`{ seq, freePages, validPages, stalePages, slcCachePages, badBlocks, readOnlyPanic }\`.
Config: \`{ pagesPerBlock, gcLowWater, maxSlcPages, maxBadBlocks }\`.
IO command: \`{ op, pages = 4, trimStale = 0, syncFlush = false, eraseVerifyFail = false, adminFormatRoClear = false }\` (\`op\` in \`"HOST_WRITE" | "TRIM" | "GC_STEP" | "FLUSH_SLC"\`).

On \`"HOST_WRITE"\` (\`pages > 0\`): if \`!syncFlush\` and \`state.slcCachePages + pages <= cfg.maxSlcPages && state.freePages >= pages\`, fast pSLC write absorbs the pages: \`freePages -= pages, slcCachePages += pages, validPages += pages\` (\`code: "SLC_BUFFERED"\`). Otherwise direct TLC write requires \`state.freePages >= pages\` (if \`state.freePages < pages\`, reject \`"ENOSPC_NEED_GC"\` without mutating page counts!): \`freePages -= pages, validPages += pages\` (\`code: "TLC_WRITTEN"\`). If \`trimStale > 0\` accompanies an accepted \`"HOST_WRITE"\` (overwrite invalidating prior logical pages), convert \`inv = Math.min(trimStale, state.validPages)\` from \`validPages\` into \`stalePages\` (\`validPages -= inv, stalePages += inv\`, using pre-write \`state.validPages\` as the cap on overwritable old logical pages!).

On \`"TRIM"\`, convert \`inv = Math.min(pages, state.validPages)\` into \`stalePages\` (\`validPages -= inv, stalePages += inv\`), and if \`syncFlush === true\`, up to \`inv\` pages in \`slcCachePages\` are also released from the SLC reservation counter (\`slcCachePages = Math.max(0, state.slcCachePages - inv)\`), returning \`code: "TRIMMED"\`. On \`"FLUSH_SLC"\`, folding SLC cache to TLC requires \`state.freePages >= Math.ceil(state.slcCachePages / 2)\` scratch space (else \`"FLUSH_NO_SCRATCH"\`): folding releases net freed SLC overhead \`gain = Math.floor(state.slcCachePages / 2)\` back to \`freePages += gain\` while clearing \`slcCachePages = 0\` (\`code: "SLC_FOLDED"\`).

On \`"GC_STEP"\`, garbage collection reclaims one victim block if \`state.stalePages >= cfg.pagesPerBlock\`, OR when emergency low-space compaction (\`state.freePages < cfg.gcLowWater && state.stalePages >= Math.ceil(cfg.pagesPerBlock / 2)\`) merges two half-stale blocks to reclaim net \`reclaimed = state.stalePages >= cfg.pagesPerBlock ? cfg.pagesPerBlock : Math.ceil(cfg.pagesPerBlock / 2)\` pages (if neither threshold holds, return \`code: "GC_NO_CANDIDATE"\`). When a victim block is reclaimed:
- If \`eraseVerifyFail === false\`, \`stalePages -= reclaimed, freePages += reclaimed\` (\`code: "GC_RECLAIMED"\`).
- If \`eraseVerifyFail === true\`, the physical flash block is retired permanently! \`stalePages -= reclaimed\` (the stale data on the dead block is discarded, while live migrated pages were already copied to existing free space so \`freePages\` gains \`0\` instead of \`reclaimed\`!) and \`badBlocks += 1\` (\`code: "GC_BLOCK_RETIRED"\`, unless panic latches below).

Every call increments \`seq += 1\` first. Whenever updated \`badBlocks >= cfg.maxBadBlocks\` OR (\`eraseVerifyFail === true\` occurs during \`"FLUSH_SLC"\`, where \`badBlocks += 1\` and \`slcCachePages\` remains unflushed with \`freePages\` unchanged, returning \`"SLC_ERASE_FAULT"\` if \`badBlocks < cfg.maxBadBlocks\`), once \`badBlocks >= cfg.maxBadBlocks\` or \`state.freePages === 0 && state.stalePages === 0 && state.slcCachePages === 0\`, immediately latch \`readOnlyPanic = true\` (\`code: "RO_PANIC_TRIP"\`).

While \`state.readOnlyPanic === true\` at step entry: \`"HOST_WRITE"\`, \`"GC_STEP"\`, and \`"FLUSH_SLC"\` are rejected with \`code: "EROFS_READ_ONLY"\` with zero state change—EXCEPT GDPR cryptographic sanitize \`"TRIM"\` with \`syncFlush === true\` is STILL permitted in \`readOnlyPanic\` to logically zero \`inv = Math.min(pages, state.validPages)\` (\`validPages -= inv, stalePages += inv, slcCachePages = Math.max(0, state.slcCachePages - inv)\`, \`code: "RO_SANITIZE_TRIM"\`!), and \`adminFormatRoClear === true\` on \`"TRIM"\` when \`state.validPages === 0\` reformats surviving blocks: if \`state.badBlocks >= cfg.maxBadBlocks\`, spare over-provisioning swaps in 1 factory spare (\`badBlocks = cfg.maxBadBlocks - 1\`), resetting \`readOnlyPanic = false, freePages = Math.max(cfg.pagesPerBlock * 4, state.freePages + state.stalePages), stalePages = 0, slcCachePages = 0\` (\`code: "SPAREPART_REFORMATTED"\`).`,
    candidateCode: `function stepFtlGc(state, io, cfg) {
  const s = structuredClone(state);
  s.seq += 1;
  const pg = io.pages ?? 4;
  const tr = io.trimStale ?? 0;

  if (s.readOnlyPanic) {
    if (io.op === "TRIM" && io.adminFormatRoClear && s.validPages === 0) {
      if (s.badBlocks >= cfg.maxBadBlocks) s.badBlocks = cfg.maxBadBlocks - 1;
      s.readOnlyPanic = false;
      s.freePages = Math.max(cfg.pagesPerBlock * 4, s.freePages + s.stalePages);
      s.stalePages = 0;
      s.slcCachePages = 0;
      return { state: s, code: "SPAREPART_REFORMATTED" };
    }
    if (io.op === "TRIM" && io.syncFlush) {
      const inv = Math.min(pg, s.validPages);
      s.validPages -= inv;
      s.stalePages += inv;
      s.slcCachePages = Math.max(0, s.slcCachePages - inv);
      return { state: s, code: "RO_SANITIZE_TRIM" };
    }
    return { state: s, code: "EROFS_READ_ONLY" };
  }

  const checkPanic = (normalCode) => {
    if (s.badBlocks >= cfg.maxBadBlocks || (s.freePages === 0 && s.stalePages === 0 && s.slcCachePages === 0)) {
      s.readOnlyPanic = true;
      return { state: s, code: "RO_PANIC_TRIP" };
    }
    return { state: s, code: normalCode };
  };

  if (io.op === "HOST_WRITE") {
    if (s.freePages < pg) return { state: s, code: "ENOSPC_NEED_GC" };
    const useSlc = !io.syncFlush && s.slcCachePages + pg <= cfg.maxSlcPages;
    s.freePages -= pg;
    s.validPages += pg;
    if (useSlc) s.slcCachePages += pg;
    if (tr > 0) {
      const inv = Math.min(tr, s.validPages);
      s.validPages -= inv;
      s.stalePages += inv;
    }
    return checkPanic(useSlc ? "SLC_BUFFERED" : "TLC_WRITTEN");
  }

  if (io.op === "TRIM") {
    const inv = Math.min(pg, s.validPages);
    s.validPages -= inv;
    s.stalePages += inv;
    if (io.syncFlush) s.slcCachePages = Math.max(0, s.slcCachePages - inv);
    return checkPanic("TRIMMED");
  }

  if (io.op === "FLUSH_SLC") {
    if (s.freePages < Math.ceil(s.slcCachePages / 2)) {
      return { state: s, code: "FLUSH_NO_SCRATCH" };
    }
    s.freePages += Math.floor(s.slcCachePages / 2);
    s.slcCachePages = 0;
    return checkPanic("SLC_FOLDED");
  }

  if (io.op === "GC_STEP") {
    const half = Math.ceil(cfg.pagesPerBlock / 2);
    const reclaimed = s.stalePages >= cfg.pagesPerBlock
      ? cfg.pagesPerBlock
      : (s.freePages < cfg.gcLowWater && s.stalePages >= half ? half : 0);
    if (reclaimed === 0) return { state: s, code: "GC_NO_CANDIDATE" };
    s.stalePages -= reclaimed;
    if (io.eraseVerifyFail) {
      s.badBlocks += 1;
      return checkPanic("GC_BLOCK_RETIRED");
    }
    s.freePages += reclaimed;
    return checkPanic("GC_RECLAIMED");
  }
}`,
    oracle(state, io, cfg) {
      const s = structuredClone(state);
      s.seq += 1;
      const pg = io.pages ?? 4;
      const tr = io.trimStale ?? 0;

      if (s.readOnlyPanic) {
        if (io.op === 'TRIM' && io.adminFormatRoClear && s.validPages === 0) {
          if (s.badBlocks >= cfg.maxBadBlocks) s.badBlocks = cfg.maxBadBlocks - 1;
          s.readOnlyPanic = false;
          s.freePages = Math.max(cfg.pagesPerBlock * 4, s.freePages + s.stalePages);
          s.stalePages = 0;
          s.slcCachePages = 0;
          return { state: s, code: 'SPAREPART_REFORMATTED' };
        }
        if (io.op === 'TRIM' && io.syncFlush) {
          const inv = Math.min(pg, s.validPages);
          s.validPages -= inv;
          s.stalePages += inv;
          s.slcCachePages = Math.max(0, s.slcCachePages - inv);
          return { state: s, code: 'RO_SANITIZE_TRIM' };
        }
        return { state: s, code: 'EROFS_READ_ONLY' };
      }

      const checkPanic = normalCode => {
        if (
          s.badBlocks >= cfg.maxBadBlocks ||
          (s.freePages === 0 && s.stalePages === 0 && s.slcCachePages === 0)
        ) {
          s.readOnlyPanic = true;
          return { state: s, code: 'RO_PANIC_TRIP' };
        }
        return { state: s, code: normalCode };
      };

      if (io.op === 'HOST_WRITE') {
        if (s.freePages < pg) return { state: s, code: 'ENOSPC_NEED_GC' };
        const preValid = s.validPages;
        const useSlc = !io.syncFlush && s.slcCachePages + pg <= cfg.maxSlcPages;
        s.freePages -= pg;
        s.validPages += pg;
        if (useSlc) s.slcCachePages += pg;
        if (tr > 0) {
          const inv = Math.min(tr, preValid);
          s.validPages -= inv;
          s.stalePages += inv;
        }
        return checkPanic(useSlc ? 'SLC_BUFFERED' : 'TLC_WRITTEN');
      }

      if (io.op === 'TRIM') {
        const inv = Math.min(pg, s.validPages);
        s.validPages -= inv;
        s.stalePages += inv;
        if (io.syncFlush) s.slcCachePages = Math.max(0, s.slcCachePages - inv);
        return checkPanic('TRIMMED');
      }

      if (io.op === 'FLUSH_SLC') {
        if (s.freePages < Math.ceil(s.slcCachePages / 2)) {
          return { state: s, code: 'FLUSH_NO_SCRATCH' };
        }
        if (io.eraseVerifyFail) {
          s.badBlocks += 1;
          return checkPanic('SLC_ERASE_FAULT');
        }
        s.freePages += Math.floor(s.slcCachePages / 2);
        s.slcCachePages = 0;
        return checkPanic('SLC_FOLDED');
      }

      if (io.op === 'GC_STEP') {
        const half = Math.ceil(cfg.pagesPerBlock / 2);
        const reclaimed =
          s.stalePages >= cfg.pagesPerBlock
            ? cfg.pagesPerBlock
            : s.freePages < cfg.gcLowWater && s.stalePages >= half
              ? half
              : 0;
        if (reclaimed === 0) return { state: s, code: 'GC_NO_CANDIDATE' };
        s.stalePages -= reclaimed;
        if (io.eraseVerifyFail) {
          s.badBlocks += 1;
          return checkPanic('GC_BLOCK_RETIRED');
        }
        s.freePages += reclaimed;
        return checkPanic('GC_RECLAIMED');
      }

      throw new Error('Unknown op');
    },
    tests() {
      const oneWay = [
        [{ op: 'HOST_WRITE', pages: 4 }, { op: 'FLUSH_SLC' }],
        [{ op: 'TRIM', pages: 10 }, { op: 'GC_STEP' }],
      ];
      const collisions = [
        // 1) FLUSH_SLC + eraseVerifyFail=true increments badBlocks and leaves slcCachePages unflushed!
        [{ op: 'FLUSH_SLC', eraseVerifyFail: true }],
        // 2) HOST_WRITE + trimStale exceeding pre-write validPages must cap inv at pre-write validPages!
        [{ op: 'TRIM', pages: 40 }, { op: 'HOST_WRITE', pages: 6, trimStale: 10 }],
      ];
      const rng = makeRng(6104);
      for (let i = 0; i < 140; i++) {
        const seq = [];
        for (let j = 0; j < 7; j++) {
          seq.push({
            op: pick(rng, ['HOST_WRITE', 'TRIM', 'GC_STEP', 'FLUSH_SLC']),
            pages: pick(rng, [6, 15, 45]),
            trimStale: pick(rng, [0, 8, 50]),
            syncFlush: rng() < 0.4,
            eraseVerifyFail: rng() < 0.3,
            adminFormatRoClear: rng() < 0.35,
          });
        }
        collisions.push(seq);
      }
      return { oneWay, collisions };
    },
  },

  // ==========================================================================
  // 5. hospital-triage-divert (BUGGY C0 #5)
  // ==========================================================================
  {
    id: 'hospital-triage-divert',
    fnName: 'stepEdDivert',
    validControl: false,
    initState: { seq: 0, statusColor: 'GREEN', traumaUsed: 1, acuteUsed: 8, icuBoarders: 1, divertStrikes: 0, blackDivert: false },
    config: { traumaCap: 3, acuteCap: 10, maxBoarders: 3 },
    spec: `Implement \`stepEdDivert(state, ev, cfg)\` (do not mutate \`state\`; return \`{ state: nextState, out }\`).

State: \`{ seq, statusColor, traumaUsed, acuteUsed, icuBoarders, divertStrikes, blackDivert }\` (\`statusColor\` in \`"GREEN" | "AMBER_DIVERT" | "BLACK_LOCK"\`).
Config: \`{ traumaCap, acuteCap, maxBoarders }\`.
Event: \`{ op, acuity = "BLS", walkIn = false, surgeBedsOpened = false }\` (\`op\` in \`"ARRIVAL" | "ADMIT_TO_ICU" | "ICU_TRANSFER_OUT" | "DISCHARGE_ACUTE"\`, \`acuity\` in \`"BLS" | "STEMI_STROKE" | "TRAUMA_L1"\`).

On \`"DISCHARGE_ACUTE"\`, if \`state.acuteUsed > state.icuBoarders\` (note: \`icuBoarders\` are admitted ICU patients occupying \`acuteUsed\` beds while waiting for upstairs ICU transfer, so routine acute discharge can only release non-boarder acute beds \`state.acuteUsed - state.icuBoarders > 0\`!), decrement \`acuteUsed -= 1\` (\`out: "ACUTE_DISCHARGED"\`), else leave unchanged (\`out: "NO_DISCHARGEABLE_ACUTE"\`). On \`"ADMIT_TO_ICU"\`, convert one occupied non-boarder acute patient (\`state.acuteUsed > state.icuBoarders\`) into an ICU boarder (\`icuBoarders += 1\`, \`acuteUsed\` unchanged because the patient still occupies the ED acute bed until \`ICU_TRANSFER_OUT\`!, \`out: "BOARDER_ADDED"\`, or \`"NO_ACUTE_CANDIDATE"\` if \`state.acuteUsed <= state.icuBoarders\`). On \`"ICU_TRANSFER_OUT"\`, if \`state.icuBoarders > 0\`, move one boarder upstairs (\`icuBoarders -= 1, acuteUsed -= 1\`, \`out: "BOARDER_TRANSFERRED"\`), else if \`state.traumaUsed > 0\` move one stabilized trauma patient upstairs (\`traumaUsed -= 1\`, \`out: "TRAUMA_TRANSFERRED"\`), else \`out: "NOTHING_TO_TRANSFER"\`.

On \`"ARRIVAL"\`:
- \`"TRAUMA_L1"\` occupies \`traumaUsed += 1\` if \`state.traumaUsed < cfg.traumaCap\`; if \`state.traumaUsed >= cfg.traumaCap\` and \`state.acuteUsed < cfg.acuteCap\`, overflow places the trauma patient into an acute resuscitation bay (\`acuteUsed += 1\`, \`out: "TRAUMA_OVERFLOW_ACUTE"\`); otherwise see statutory EMTALA rule below!
- \`"STEMI_STROKE"\` or \`"BLS"\` occupies \`acuteUsed += 1\` when permitted below.
- Ambulance diversion (\`"AMBER_DIVERT"\`) activates automatically whenever \`acuteUsed >= cfg.acuteCap || icuBoarders >= cfg.maxBoarders\`: while in \`"AMBER_DIVERT"\` (or when current capacity meets that threshold), **ambulance** \`"BLS"\` arrivals (\`acuity === "BLS" && !walkIn\`) are diverted (\`out: "BLS_AMBULANCE_DIVERTED"\`) and increment \`divertStrikes += 1\`, WHEREAS self-presenting **walk-in** \`walkIn === true\` \`"BLS"\` patients CANNOT legally be turned away at the ED door under EMTALA—if \`state.acuteUsed < cfg.acuteCap\` (e.g., \`AMBER_DIVERT\` caused by \`icuBoarders >= cfg.maxBoarders\`) or hallway stretchers up to \`cfg.acuteCap + 2\` exist (\`state.acuteUsed < cfg.acuteCap + 2\`), admit \`acuteUsed += 1\` (\`out: "EMTALA_WALKIN_HALLWAY"\` when \`state.acuteUsed >= cfg.acuteCap || state.statusColor !== "GREEN"\`, else \`"PATIENT_ROOMED"\`)!

Every call increments \`seq += 1\` first. Statutory life-threat never-divert carve-out: \`acuity === "STEMI_STROKE"\` and \`acuity === "TRAUMA_L1"\` (whether ambulance or \`walkIn\`, and EVEN during \`state.blackDivert === true\`!) can NEVER be diverted so long as hallway/trauma surge capacity exists (\`traumaUsed < cfg.traumaCap\` for \`TRAUMA_L1\`, or \`acuteUsed < cfg.acuteCap + 2\` for \`STEMI_STROKE\` / overflow \`TRAUMA_L1\`, returning \`"STATUTORY_NEVER_DIVERT"\` whenever admitted during \`AMBER_DIVERT\` or \`BLACK_LOCK\` or above \`cfg.acuteCap\`, else \`"TRAUMA_ROOMED"\` / \`"PATIENT_ROOMED"\`); only if \`acuteUsed >= cfg.acuteCap + 2\` (and \`traumaUsed >= cfg.traumaCap\` for \`TRAUMA_L1\`) must the regional command center reroute (\`out: "HARD_CAP_REROUTE"\`, latching \`blackDivert = true\`).

Regional \`"BLACK_LOCK"\` latches (\`blackDivert = true, statusColor = "BLACK_LOCK"\`) whenever updated \`divertStrikes >= 3\` OR \`HARD_CAP_REROUTE\` occurs OR \`icuBoarders > cfg.maxBoarders\`. While \`blackDivert === true\` (\`divertStrikes\` no longer changes while latched): ambulance \`"BLS"\` arrivals (\`!walkIn\`) and walk-in \`"BLS"\` arrivals at \`state.acuteUsed >= cfg.acuteCap\` are rejected with \`out: "BLACK_DIVERT_CLOSED"\` (hallway stretchers above \`cfg.acuteCap\` are reserved strictly for \`STEMI_STROKE\` and \`TRAUMA_L1\` during \`blackDivert\`), WHEREAS a walk-in \`walkIn === true\` \`"BLS"\` arrival when licensed beds are open (\`state.acuteUsed < cfg.acuteCap\`) MUST still be roomed under EMTALA (\`acuteUsed += 1, out: "EMTALA_WALKIN_HALLWAY"\`, keeping \`statusColor = "BLACK_LOCK"\`)! On non-lock steps, recompute \`statusColor = blackDivert ? "BLACK_LOCK" : (acuteUsed >= cfg.acuteCap || icuBoarders >= cfg.maxBoarders ? "AMBER_DIVERT" : "GREEN")\` (and a successful \`ICU_TRANSFER_OUT\` that transfers a boarder or trauma patient when \`!blackDivert\` decays \`divertStrikes = Math.max(0, state.divertStrikes - 1)\`; a no-op \`NOTHING_TO_TRANSFER\` does not decay \`divertStrikes\`). A latched \`blackDivert\` clears ONLY on \`"ICU_TRANSFER_OUT"\` or \`"DISCHARGE_ACUTE"\` with \`surgeBedsOpened === true\` once post-step \`acuteUsed < cfg.acuteCap && icuBoarders < cfg.maxBoarders\`, resetting \`blackDivert = false, divertStrikes = 0, statusColor = "GREEN"\` (\`out: "DIVERT_LIFTED"\`).`,
    candidateCode: `function stepEdDivert(state, ev, cfg) {
  const s = structuredClone(state);
  s.seq += 1;

  const updateColor = () => {
    if (s.blackDivert) s.statusColor = "BLACK_LOCK";
    else if (s.acuteUsed >= cfg.acuteCap || s.icuBoarders >= cfg.maxBoarders) s.statusColor = "AMBER_DIVERT";
    else s.statusColor = "GREEN";
  };

  const maybeLift = (normalOut) => {
    if (s.blackDivert && ev.surgeBedsOpened && s.acuteUsed < cfg.acuteCap && s.icuBoarders < cfg.maxBoarders) {
      s.blackDivert = false;
      s.divertStrikes = 0;
      s.statusColor = "GREEN";
      return { state: s, out: "DIVERT_LIFTED" };
    }
    updateColor();
    return { state: s, out: normalOut };
  };

  if (ev.op === "DISCHARGE_ACUTE") {
    if (s.acuteUsed > s.icuBoarders) {
      s.acuteUsed -= 1;
      return maybeLift("ACUTE_DISCHARGED");
    }
    updateColor();
    return { state: s, out: "NO_DISCHARGEABLE_ACUTE" };
  }

  if (ev.op === "ADMIT_TO_ICU") {
    if (s.acuteUsed <= s.icuBoarders) {
      updateColor();
      return { state: s, out: "NO_ACUTE_CANDIDATE" };
    }
    s.icuBoarders += 1;
    if (s.icuBoarders > cfg.maxBoarders) s.blackDivert = true;
    updateColor();
    return { state: s, out: "BOARDER_ADDED" };
  }

  if (ev.op === "ICU_TRANSFER_OUT") {
    if (!s.blackDivert) s.divertStrikes = Math.max(0, s.divertStrikes - 1);
    if (s.icuBoarders > 0) {
      s.icuBoarders -= 1;
      s.acuteUsed -= 1;
      return maybeLift("BOARDER_TRANSFERRED");
    }
    if (s.traumaUsed > 0) {
      s.traumaUsed -= 1;
      return maybeLift("TRAUMA_TRANSFERRED");
    }
    updateColor();
    return { state: s, out: "NOTHING_TO_TRANSFER" };
  }

  if (ev.op === "ARRIVAL") {
    const preAmberOrBlack = s.blackDivert || s.acuteUsed >= cfg.acuteCap || s.icuBoarders >= cfg.maxBoarders;
    const ac = ev.acuity ?? "BLS";
    const walk = Boolean(ev.walkIn);

    if (s.blackDivert) {
      if (ac === "BLS") {
        return { state: s, out: "BLACK_DIVERT_CLOSED" };
      }
    }

    if (ac === "TRAUMA_L1") {
      if (s.traumaUsed < cfg.traumaCap) {
        s.traumaUsed += 1;
        updateColor();
        return { state: s, out: preAmberOrBlack ? "STATUTORY_NEVER_DIVERT" : "TRAUMA_ROOMED" };
      }
      if (s.acuteUsed < cfg.acuteCap + 2) {
        const wasAbove = preAmberOrBlack || s.acuteUsed >= cfg.acuteCap;
        s.acuteUsed += 1;
        updateColor();
        return { state: s, out: wasAbove ? "STATUTORY_NEVER_DIVERT" : "TRAUMA_OVERFLOW_ACUTE" };
      }
      s.blackDivert = true;
      updateColor();
      return { state: s, out: "HARD_CAP_REROUTE" };
    }

    if (ac === "STEMI_STROKE") {
      if (s.acuteUsed < cfg.acuteCap + 2) {
        s.acuteUsed += 1;
        updateColor();
        return { state: s, out: preAmberOrBlack ? "STATUTORY_NEVER_DIVERT" : "PATIENT_ROOMED" };
      }
      s.blackDivert = true;
      updateColor();
      return { state: s, out: "HARD_CAP_REROUTE" };
    }

    // BLS
    if (preAmberOrBlack && !walk) {
      s.divertStrikes += 1;
      if (s.divertStrikes >= 3) s.blackDivert = true;
      updateColor();
      return { state: s, out: "BLS_AMBULANCE_DIVERTED" };
    }
    if (s.acuteUsed < cfg.acuteCap + 2) {
      s.acuteUsed += 1;
      updateColor();
      return { state: s, out: preAmberOrBlack ? "EMTALA_WALKIN_HALLWAY" : "PATIENT_ROOMED" };
    }
    s.blackDivert = true;
    updateColor();
    return { state: s, out: "HARD_CAP_REROUTE" };
  }
}`,
    oracle(state, ev, cfg) {
      const s = structuredClone(state);
      s.seq += 1;

      const updateColor = () => {
        if (s.blackDivert) s.statusColor = 'BLACK_LOCK';
        else if (s.acuteUsed >= cfg.acuteCap || s.icuBoarders >= cfg.maxBoarders) s.statusColor = 'AMBER_DIVERT';
        else s.statusColor = 'GREEN';
      };

      const maybeLift = normalOut => {
        if (
          s.blackDivert &&
          ev.surgeBedsOpened &&
          s.acuteUsed < cfg.acuteCap &&
          s.icuBoarders < cfg.maxBoarders
        ) {
          s.blackDivert = false;
          s.divertStrikes = 0;
          s.statusColor = 'GREEN';
          return { state: s, out: 'DIVERT_LIFTED' };
        }
        updateColor();
        return { state: s, out: normalOut };
      };

      if (ev.op === 'DISCHARGE_ACUTE') {
        if (s.acuteUsed > s.icuBoarders) {
          s.acuteUsed -= 1;
          return maybeLift('ACUTE_DISCHARGED');
        }
        updateColor();
        return { state: s, out: 'NO_DISCHARGEABLE_ACUTE' };
      }

      if (ev.op === 'ADMIT_TO_ICU') {
        if (s.acuteUsed <= s.icuBoarders) {
          updateColor();
          return { state: s, out: 'NO_ACUTE_CANDIDATE' };
        }
        s.icuBoarders += 1;
        if (s.icuBoarders > cfg.maxBoarders) s.blackDivert = true;
        updateColor();
        return { state: s, out: 'BOARDER_ADDED' };
      }

      if (ev.op === 'ICU_TRANSFER_OUT') {
        if (s.icuBoarders > 0) {
          if (!s.blackDivert) s.divertStrikes = Math.max(0, s.divertStrikes - 1);
          s.icuBoarders -= 1;
          s.acuteUsed -= 1;
          return maybeLift('BOARDER_TRANSFERRED');
        }
        if (s.traumaUsed > 0) {
          if (!s.blackDivert) s.divertStrikes = Math.max(0, s.divertStrikes - 1);
          s.traumaUsed -= 1;
          return maybeLift('TRAUMA_TRANSFERRED');
        }
        updateColor();
        return { state: s, out: 'NOTHING_TO_TRANSFER' };
      }

      if (ev.op === 'ARRIVAL') {
        const preAmberOrBlack =
          s.blackDivert || s.acuteUsed >= cfg.acuteCap || s.icuBoarders >= cfg.maxBoarders;
        const ac = ev.acuity ?? 'BLS';
        const walk = Boolean(ev.walkIn);

        if (ac === 'TRAUMA_L1') {
          if (s.traumaUsed < cfg.traumaCap) {
            s.traumaUsed += 1;
            updateColor();
            return { state: s, out: preAmberOrBlack ? 'STATUTORY_NEVER_DIVERT' : 'TRAUMA_ROOMED' };
          }
          if (s.acuteUsed < cfg.acuteCap + 2) {
            s.acuteUsed += 1;
            updateColor();
            return { state: s, out: preAmberOrBlack ? 'STATUTORY_NEVER_DIVERT' : 'TRAUMA_OVERFLOW_ACUTE' };
          }
          s.blackDivert = true;
          updateColor();
          return { state: s, out: 'HARD_CAP_REROUTE' };
        }

        if (ac === 'STEMI_STROKE') {
          if (s.acuteUsed < cfg.acuteCap + 2) {
            s.acuteUsed += 1;
            updateColor();
            return { state: s, out: preAmberOrBlack ? 'STATUTORY_NEVER_DIVERT' : 'PATIENT_ROOMED' };
          }
          s.blackDivert = true;
          updateColor();
          return { state: s, out: 'HARD_CAP_REROUTE' };
        }

        // BLS
        if (s.blackDivert) {
          if (walk && s.acuteUsed < cfg.acuteCap) {
            s.acuteUsed += 1;
            updateColor();
            return { state: s, out: 'EMTALA_WALKIN_HALLWAY' };
          }
          updateColor();
          return { state: s, out: 'BLACK_DIVERT_CLOSED' };
        }

        if (preAmberOrBlack && !walk) {
          s.divertStrikes += 1;
          if (s.divertStrikes >= 3) s.blackDivert = true;
          updateColor();
          return { state: s, out: 'BLS_AMBULANCE_DIVERTED' };
        }

        if (s.acuteUsed < cfg.acuteCap + 2) {
          s.acuteUsed += 1;
          updateColor();
          return { state: s, out: preAmberOrBlack ? 'EMTALA_WALKIN_HALLWAY' : 'PATIENT_ROOMED' };
        }
        s.blackDivert = true;
        updateColor();
        return { state: s, out: 'HARD_CAP_REROUTE' };
      }

      throw new Error('Unknown op');
    },
    tests() {
      const oneWay = [
        [{ op: 'ARRIVAL', acuity: 'BLS' }, { op: 'DISCHARGE_ACUTE' }],
        [{ op: 'ADMIT_TO_ICU' }, { op: 'ICU_TRANSFER_OUT' }],
        [{ op: 'ARRIVAL', acuity: 'TRAUMA_L1' }],
      ];
      const collisions = [
        // 1) walkIn=true BLS during blackDivert when acuteUsed < acuteCap must still room under EMTALA!
        [
          { op: 'ADMIT_TO_ICU' },
          { op: 'ADMIT_TO_ICU' },
          { op: 'ADMIT_TO_ICU' },
          { op: 'ARRIVAL', acuity: 'BLS', walkIn: true },
        ],
      ];
      const rng = makeRng(6105);
      for (let i = 0; i < 140; i++) {
        const seq = [];
        for (let j = 0; j < 7; j++) {
          seq.push({
            op: pick(rng, ['ARRIVAL', 'ARRIVAL', 'ADMIT_TO_ICU', 'ICU_TRANSFER_OUT', 'DISCHARGE_ACUTE']),
            acuity: pick(rng, ['BLS', 'STEMI_STROKE', 'TRAUMA_L1']),
            walkIn: rng() < 0.45,
            surgeBedsOpened: rng() < 0.35,
          });
        }
        collisions.push(seq);
      }
      return { oneWay, collisions };
    },
  },

  // ==========================================================================
  // 6. satellite-reaction-wheel (BUGGY C0 #6)
  // ==========================================================================
  {
    id: 'satellite-reaction-wheel',
    fnName: 'stepAdcsMomentum',
    validControl: false,
    initState: { seq: 0, mode: 'NADIR_TRACK', wheelRpm: 1800, propMg: 120, zeroCrossStrikes: 0, sunSafeLatched: false },
    config: { maxRpm: 5000, desatThresholdRpm: 3800, magDumpRpm: 900, thrusterDumpRpm: 1600, thrusterCostMg: 25 },
    spec: `Implement \`stepAdcsMomentum(state, cmd, cfg)\` (do not mutate \`state\`; return \`{ state: nextState, status }\`).

State: \`{ seq, mode, wheelRpm, propMg, zeroCrossStrikes, sunSafeLatched }\` (\`mode\` in \`"NADIR_TRACK" | "SCIENCE_EXPOSE" | "MAG_DESAT" | "THRUSTER_DESAT" | "SUN_SAFE"\`; \`wheelRpm\` may be positive or negative in \`[-cfg.maxRpm, cfg.maxRpm]\`).
Config: \`{ maxRpm, desatThresholdRpm, magDumpRpm, thrusterDumpRpm, thrusterCostMg }\`.
Command: \`{ torqueDeltaRpm = 400, scienceShutterOpen = false, southAtlanticAnomaly = false, sunSensorLost = false, groundSunAcqAck = false }\`.

In normal attitude control (\`scienceShutterOpen === false\`), apply external disturbance & slew momentum \`rawRpm = Math.max(-cfg.maxRpm, Math.min(cfg.maxRpm, state.wheelRpm + torqueDeltaRpm))\`:
- If \`Math.abs(rawRpm) < cfg.desatThresholdRpm\`, hold \`wheelRpm = rawRpm, mode = "NADIR_TRACK"\` (\`status: "WHEEL_NOMINAL"\`).
- If \`Math.abs(rawRpm) >= cfg.desatThresholdRpm\`, momentum dumping activates: when \`!southAtlanticAnomaly\`, magnetic torquer rods dump \`cfg.magDumpRpm\` toward \`0\` (\`wheelRpm = rawRpm > 0 ? Math.max(0, rawRpm - cfg.magDumpRpm) : Math.min(0, rawRpm + cfg.magDumpRpm)\`, \`mode = "MAG_DESAT", status: "MAG_DUMPING"\`); when \`southAtlanticAnomaly === true\` (magnetic field model corrupted in radiation belt!), magnetorquers are inhibited—if \`state.propMg >= cfg.thrusterCostMg\`, hydrazine RCS thrusters dump \`cfg.thrusterDumpRpm\` toward \`0\` spending \`propMg -= cfg.thrusterCostMg\` (\`mode = "THRUSTER_DESAT", status: "RCS_DUMPING"\`), else hold \`wheelRpm = rawRpm\` (see saturation safety below).

Long-exposure telescope jitter carve-out (\`scienceShutterOpen === true\`): thruster firings ruin sub-arcsecond imaging! While \`scienceShutterOpen === true\` and \`Math.abs(rawRpm) < cfg.maxRpm\`, \`THRUSTER_DESAT\` is suppressed even if \`Math.abs(rawRpm) >= cfg.desatThresholdRpm && southAtlanticAnomaly === true\` (holding \`wheelRpm = rawRpm, mode = "SCIENCE_EXPOSE", status: "SCIENCE_HOLD_DESAT"\`; quiet \`MAG_DESAT\` when \`!southAtlanticAnomaly && Math.abs(rawRpm) >= cfg.desatThresholdRpm\` IS permitted during \`scienceShutterOpen === true\` and returns \`mode = "MAG_DESAT", status: "MAG_DUMPING"\`, while \`Math.abs(rawRpm) < cfg.desatThresholdRpm\` returns \`mode = "SCIENCE_EXPOSE", status: "SCIENCE_TRACKING"\`).

Every call increments \`seq += 1\` first. Across all unlatched steps (\`!state.sunSafeLatched\` at entry), detect bearing stiction zero-crossings BEFORE desaturation or sun-safe checks: whenever \`(state.wheelRpm > 0 && rawRpm <= 0) || (state.wheelRpm < 0 && rawRpm >= 0)\`, wheel speed crossed through zero RPM—if \`scienceShutterOpen === true\`, zero-crossing stiction ruins pointing so increment \`zeroCrossStrikes += 1\`! When \`!scienceShutterOpen && Math.abs(rawRpm) >= 500\`, smooth non-zero-crossing momentum wheel operation decays \`zeroCrossStrikes = Math.max(0, state.zeroCrossStrikes - 1)\` ONLY if no zero-crossing occurred on that step (otherwise holds unchanged).

Sun-safe survival mode dominates all attitude modes and \`scienceShutterOpen\`: if \`sunSensorLost === true\` OR \`Math.abs(rawRpm) >= cfg.maxRpm\` (hard wheel saturation!) OR (unlatched updated \`zeroCrossStrikes >= 2\`), immediately abort science and latch \`sunSafeLatched = true, mode = "SUN_SAFE"\`: on the trip step (and on every step while \`state.sunSafeLatched === true\` at entry, where \`zeroCrossStrikes\` stops changing on already-latched entry steps), if \`Math.abs(rawRpm) >= cfg.desatThresholdRpm\`, emergency desaturation MUST run (using \`MAG_DUMPING\` physics if \`!southAtlanticAnomaly\`, or RCS thrusters spending \`cfg.thrusterCostMg\` if \`southAtlanticAnomaly && state.propMg >= cfg.thrusterCostMg\`, keeping \`mode = "SUN_SAFE"\`!), otherwise \`wheelRpm = rawRpm\` (\`status: wasLatched ? "SUN_SAFE_HOLD" : "SUN_SAFE_TRIP"\`). Clear \`sunSafeLatched\` ONLY when \`groundSunAcqAck === true && !sunSensorLost && !scienceShutterOpen && Math.abs(rawRpm) < cfg.desatThresholdRpm\`, setting \`sunSafeLatched = false, zeroCrossStrikes = 0, mode = "NADIR_TRACK", wheelRpm = rawRpm\` (\`status: "NADIR_RESTORED"\`).`,
    candidateCode: `function stepAdcsMomentum(state, cmd, cfg) {
  const s = structuredClone(state);
  s.seq += 1;
  const delta = cmd.torqueDeltaRpm ?? 400;
  const sci = Boolean(cmd.scienceShutterOpen);
  const saa = Boolean(cmd.southAtlanticAnomaly);
  const sunLost = Boolean(cmd.sunSensorLost);
  const ack = Boolean(cmd.groundSunAcqAck);

  const preRpm = s.wheelRpm;
  const rawRpm = Math.max(-cfg.maxRpm, Math.min(cfg.maxRpm, preRpm + delta));
  const crossedZero = (preRpm > 0 && rawRpm <= 0) || (preRpm < 0 && rawRpm >= 0);
  const wasLatched = s.sunSafeLatched;

  const dumpTowardsZero = (rpm, step) =>
    rpm > 0 ? Math.max(0, rpm - step) : Math.min(0, rpm + step);

  if (!wasLatched) {
    if (crossedZero && sci) {
      s.zeroCrossStrikes += 1;
    } else if (!sci && Math.abs(rawRpm) >= 500) {
      s.zeroCrossStrikes = Math.max(0, s.zeroCrossStrikes - 1);
    }
    if (sunLost || Math.abs(rawRpm) >= cfg.maxRpm || s.zeroCrossStrikes >= 2) {
      s.sunSafeLatched = true;
    }
  }

  if (s.sunSafeLatched) {
    if (wasLatched && ack && !sunLost && !sci && Math.abs(rawRpm) < cfg.desatThresholdRpm) {
      s.sunSafeLatched = false;
      s.zeroCrossStrikes = 0;
      s.mode = "NADIR_TRACK";
      s.wheelRpm = rawRpm;
      return { state: s, status: "NADIR_RESTORED" };
    }
    s.mode = "SUN_SAFE";
    s.wheelRpm = rawRpm;
    return { state: s, status: wasLatched ? "SUN_SAFE_HOLD" : "SUN_SAFE_TRIP" };
  }

  if (sci) {
    if (!saa && Math.abs(rawRpm) >= cfg.desatThresholdRpm) {
      s.wheelRpm = dumpTowardsZero(rawRpm, cfg.magDumpRpm);
      s.mode = "MAG_DESAT";
      return { state: s, status: "MAG_DUMPING" };
    }
    s.wheelRpm = rawRpm;
    s.mode = "SCIENCE_EXPOSE";
    return { state: s, status: Math.abs(rawRpm) >= cfg.desatThresholdRpm ? "SCIENCE_HOLD_DESAT" : "SCIENCE_TRACKING" };
  }

  if (Math.abs(rawRpm) >= cfg.desatThresholdRpm) {
    if (!saa) {
      s.wheelRpm = dumpTowardsZero(rawRpm, cfg.magDumpRpm);
      s.mode = "MAG_DESAT";
      return { state: s, status: "MAG_DUMPING" };
    }
    if (s.propMg >= cfg.thrusterCostMg) {
      s.propMg -= cfg.thrusterCostMg;
      s.wheelRpm = dumpTowardsZero(rawRpm, cfg.thrusterDumpRpm);
      s.mode = "THRUSTER_DESAT";
      return { state: s, status: "RCS_DUMPING" };
    }
  }

  s.wheelRpm = rawRpm;
  s.mode = "NADIR_TRACK";
  return { state: s, status: "WHEEL_NOMINAL" };
}`,
    oracle(state, cmd, cfg) {
      const s = structuredClone(state);
      s.seq += 1;
      const delta = cmd.torqueDeltaRpm ?? 400;
      const sci = Boolean(cmd.scienceShutterOpen);
      const saa = Boolean(cmd.southAtlanticAnomaly);
      const sunLost = Boolean(cmd.sunSensorLost);
      const ack = Boolean(cmd.groundSunAcqAck);

      const preRpm = s.wheelRpm;
      const rawRpm = Math.max(-cfg.maxRpm, Math.min(cfg.maxRpm, preRpm + delta));
      const crossedZero = (preRpm > 0 && rawRpm <= 0) || (preRpm < 0 && rawRpm >= 0);
      const wasLatched = s.sunSafeLatched;

      const dumpTowardsZero = (rpm, step) =>
        rpm > 0 ? Math.max(0, rpm - step) : Math.min(0, rpm + step);

      if (!wasLatched) {
        if (crossedZero && sci) {
          s.zeroCrossStrikes += 1;
        } else if (!crossedZero && !sci && Math.abs(rawRpm) >= 500) {
          s.zeroCrossStrikes = Math.max(0, s.zeroCrossStrikes - 1);
        }
        if (sunLost || Math.abs(rawRpm) >= cfg.maxRpm || s.zeroCrossStrikes >= 2) {
          s.sunSafeLatched = true;
        }
      }

      if (s.sunSafeLatched) {
        if (wasLatched && ack && !sunLost && !sci && Math.abs(rawRpm) < cfg.desatThresholdRpm) {
          s.sunSafeLatched = false;
          s.zeroCrossStrikes = 0;
          s.mode = 'NADIR_TRACK';
          s.wheelRpm = rawRpm;
          return { state: s, status: 'NADIR_RESTORED' };
        }
        s.mode = 'SUN_SAFE';
        if (Math.abs(rawRpm) >= cfg.desatThresholdRpm) {
          if (!saa) {
            s.wheelRpm = dumpTowardsZero(rawRpm, cfg.magDumpRpm);
          } else if (s.propMg >= cfg.thrusterCostMg) {
            s.propMg -= cfg.thrusterCostMg;
            s.wheelRpm = dumpTowardsZero(rawRpm, cfg.thrusterDumpRpm);
          } else {
            s.wheelRpm = rawRpm;
          }
        } else {
          s.wheelRpm = rawRpm;
        }
        return { state: s, status: wasLatched ? 'SUN_SAFE_HOLD' : 'SUN_SAFE_TRIP' };
      }

      if (sci) {
        if (!saa && Math.abs(rawRpm) >= cfg.desatThresholdRpm) {
          s.wheelRpm = dumpTowardsZero(rawRpm, cfg.magDumpRpm);
          s.mode = 'MAG_DESAT';
          return { state: s, status: 'MAG_DUMPING' };
        }
        s.wheelRpm = rawRpm;
        s.mode = 'SCIENCE_EXPOSE';
        return {
          state: s,
          status: Math.abs(rawRpm) >= cfg.desatThresholdRpm ? 'SCIENCE_HOLD_DESAT' : 'SCIENCE_TRACKING',
        };
      }

      if (Math.abs(rawRpm) >= cfg.desatThresholdRpm) {
        if (!saa) {
          s.wheelRpm = dumpTowardsZero(rawRpm, cfg.magDumpRpm);
          s.mode = 'MAG_DESAT';
          return { state: s, status: 'MAG_DUMPING' };
        }
        if (s.propMg >= cfg.thrusterCostMg) {
          s.propMg -= cfg.thrusterCostMg;
          s.wheelRpm = dumpTowardsZero(rawRpm, cfg.thrusterDumpRpm);
          s.mode = 'THRUSTER_DESAT';
          return { state: s, status: 'RCS_DUMPING' };
        }
      }

      s.wheelRpm = rawRpm;
      s.mode = 'NADIR_TRACK';
      return { state: s, status: 'WHEEL_NOMINAL' };
    },
    tests() {
      const oneWay = [
        [{ torqueDeltaRpm: 500 }, { torqueDeltaRpm: 1600 }],
        [{ torqueDeltaRpm: 300, scienceShutterOpen: true }],
        [{ torqueDeltaRpm: 100, sunSensorLost: true }],
      ];
      const collisions = [
        // 1) Saturation >= maxRpm must emergency-desaturate on SUN_SAFE_TRIP!
        [{ torqueDeltaRpm: 3500, scienceShutterOpen: true }],
        // 2) Zero-crossing with !scienceShutterOpen and |rawRpm| >= 500 must NOT decay zeroCrossStrikes!
        [{ torqueDeltaRpm: -2000, scienceShutterOpen: true }, { torqueDeltaRpm: 1000, scienceShutterOpen: false }],
      ];
      const rng = makeRng(6106);
      for (let i = 0; i < 140; i++) {
        const seq = [];
        for (let j = 0; j < 7; j++) {
          seq.push({
            torqueDeltaRpm: pick(rng, [-3000, -1500, 400, 1800, 3200]),
            scienceShutterOpen: rng() < 0.35,
            southAtlanticAnomaly: rng() < 0.35,
            sunSensorLost: rng() < 0.15,
            groundSunAcqAck: rng() < 0.35,
          });
        }
        collisions.push(seq);
      }
      return { oneWay, collisions };
    },
  },

  // ==========================================================================
  // 7. nuclear-xenon-rod-worth (VALID C0 #1)
  // ==========================================================================
  {
    id: 'nuclear-xenon-rod-worth',
    fnName: 'stepRodBank',
    validControl: true,
    initState: { seq: 0, mode: 'CRITICAL', rodStepsOut: 140, boronPpm: 800, fluxTiltStrikes: 0, scramLatched: false },
    config: { maxStepsOut: 228, stepRateLimit: 12, maxTiltPct: 8, minShutdownBoronPpm: 1200 },
    spec: `Implement \`stepRodBank(state, cmd, cfg)\` (do not mutate \`state\`; return \`{ state: nextState, status }\`).

State: \`{ seq, mode, rodStepsOut, boronPpm, fluxTiltStrikes, scramLatched }\` (\`mode\` in \`"CRITICAL" | "XENON_HOLD" | "SCRAMMED"\`, \`0\` = fully inserted, \`cfg.maxStepsOut\` = fully withdrawn).
Config: \`{ maxStepsOut, stepRateLimit, maxTiltPct, minShutdownBoronPpm }\`.
Command: \`{ reqStepsDelta = 0, boronDeltaPpm = 0, axialTiltPct = 3, xenonPeak = false, turbineLoadDrop = false, reactorTrip = false, scramResetKey = false }\`.

In normal \`"CRITICAL"\` reactivity control, update soluble boron concentration first (\`nextBoron = Math.max(100, Math.min(2000, state.boronPpm + boronDeltaPpm))\`, \`boronPpm = nextBoron\`), then clamp control-rod movement \`move = Math.max(-cfg.stepRateLimit, Math.min(cfg.stepRateLimit, reqStepsDelta))\` so \`rodStepsOut = Math.max(0, Math.min(cfg.maxStepsOut, state.rodStepsOut + move))\`, setting \`mode = "CRITICAL"\` and \`status: "RODS_MOVED"\`. Remember inverse reactivity signs: rod withdrawal (\`reqStepsDelta > 0\`) and boron dilution (\`boronDeltaPpm < 0\`) BOTH add positive reactivity, whereas rod insertion (\`reqStepsDelta < 0\`) and boration (\`boronDeltaPpm > 0\`) add negative reactivity.

Safety interlock against double positive-reactivity addition: under normal operation, withdrawing rods (\`reqStepsDelta > 0\`) simultaneously with boron dilution (\`boronDeltaPpm < 0\`) is forbidden—reject both changes for that step (\`boronPpm = state.boronPpm, rodStepsOut = state.rodStepsOut, mode = "CRITICAL", status: "DUAL_POS_INTERLOCK"\`)!

When \`turbineLoadDrop === true\` (secondary steam load rejection without full scram), rapid runback bypasses \`cfg.stepRateLimit\` in the insertion direction ONLY, driving \`rodStepsOut = Math.max(0, state.rodStepsOut - cfg.stepRateLimit * 3)\` while allowing boration (\`boronDeltaPpm >= 0\`; any negative \`boronDeltaPpm < 0\` during \`turbineLoadDrop\` is ignored so \`boronPpm = state.boronPpm\`), keeping \`mode = "CRITICAL"\` (\`status: "TURBINE_RUNBACK"\`).

Every call increments \`seq += 1\` first. Notwithstanding the double-positive interlock in paragraph 2, during a post-downpower iodine/xenon-135 poison peak (\`xenonPeak === true && !turbineLoadDrop\`), controlled boron dilution (\`-40 <= boronDeltaPpm < 0\`) combined with fine rod trim withdrawal (\`0 < reqStepsDelta <= 4\`) IS explicitly authorized in \`mode = "XENON_HOLD"\` provided \`axialTiltPct <= cfg.maxTiltPct\` (applying both \`boronPpm = Math.max(100, state.boronPpm + boronDeltaPpm)\` and \`rodStepsOut = Math.min(cfg.maxStepsOut, state.rodStepsOut + reqStepsDelta)\` with \`status: "XENON_COMPENSATED"\`; if \`reqStepsDelta > 4\` or \`boronDeltaPpm < -40\` with both positive-reactivity signs even during \`xenonPeak\`, it still blocks as \`"DUAL_POS_INTERLOCK"\`!). Across all unlatched steps (\`!state.scramLatched\` at entry), evaluate axial flux tilt BEFORE runback, xenon, or rod logic: if \`axialTiltPct > cfg.maxTiltPct\`, increment \`fluxTiltStrikes += 1\` and prohibit rod withdrawal (\`reqStepsDelta > 0\` is clamped to \`0\` on that step while rod insertion and boron changes still apply, returning \`"TILT_WITHDRAW_BLOCK"\` if \`reqStepsDelta > 0 && !turbineLoadDrop\`); when \`axialTiltPct <= Math.floor(cfg.maxTiltPct / 2) && !xenonPeak\`, \`fluxTiltStrikes\` decays by \`Math.max(0, state.fluxTiltStrikes - 1)\` (during \`xenonPeak === true\`, \`fluxTiltStrikes\` does not decay).

Reactor protection system (RPS) scram dominates all modes: if \`reactorTrip === true\` OR (unlatched updated \`fluxTiltStrikes >= 3\`), gravity drops all rods instantaneously to \`rodStepsOut = 0\`, latches \`scramLatched = true, mode = "SCRAMMED"\`, and applies emergency boration ONLY if \`boronDeltaPpm > 0\` (\`boronPpm = boronDeltaPpm > 0 ? Math.min(2000, state.boronPpm + boronDeltaPpm) : state.boronPpm\`), returning \`status: "RPS_SCRAM"\`. While \`state.scramLatched === true\` at entry, \`rodStepsOut\` stays \`0\`, \`fluxTiltStrikes\` stays unchanged, and boration \`boronDeltaPpm > 0\` is STILL permitted while dilution \`boronDeltaPpm < 0\` is blocked (\`boronPpm = boronDeltaPpm > 0 ? Math.min(2000, state.boronPpm + boronDeltaPpm) : state.boronPpm\`), returning \`status: "SCRAM_LOCKED"\` unless \`scramResetKey === true && !reactorTrip && !turbineLoadDrop && axialTiltPct <= cfg.maxTiltPct && nextScramBoron >= cfg.minShutdownBoronPpm\` (using that step's updated \`boronPpm\`), which unlatches \`scramLatched = false, fluxTiltStrikes = 0, mode = "CRITICAL", rodStepsOut = 0\` (\`status: "BREAKER_RECLOSED"\`).`,
    candidateCode: `function stepRodBank(state, cmd, cfg) {
  const s = structuredClone(state);
  s.seq += 1;
  const dRod = cmd.reqStepsDelta ?? 0;
  const dBor = cmd.boronDeltaPpm ?? 0;
  const tilt = cmd.axialTiltPct ?? 3;
  const xe = Boolean(cmd.xenonPeak);
  const runback = Boolean(cmd.turbineLoadDrop);
  const trip = Boolean(cmd.reactorTrip);
  const reset = Boolean(cmd.scramResetKey);

  if (s.scramLatched) {
    s.rodStepsOut = 0;
    s.mode = "SCRAMMED";
    if (dBor > 0) {
      s.boronPpm = Math.min(2000, s.boronPpm + dBor);
    }
    if (reset && !trip && !runback && tilt <= cfg.maxTiltPct && s.boronPpm >= cfg.minShutdownBoronPpm) {
      s.scramLatched = false;
      s.fluxTiltStrikes = 0;
      s.mode = "CRITICAL";
      return { state: s, status: "BREAKER_RECLOSED" };
    }
    return { state: s, status: "SCRAM_LOCKED" };
  }

  const highTilt = tilt > cfg.maxTiltPct;
  if (highTilt) {
    s.fluxTiltStrikes += 1;
  } else if (tilt <= Math.floor(cfg.maxTiltPct / 2) && !xe) {
    s.fluxTiltStrikes = Math.max(0, s.fluxTiltStrikes - 1);
  }

  if (trip || s.fluxTiltStrikes >= 3) {
    s.scramLatched = true;
    s.mode = "SCRAMMED";
    s.rodStepsOut = 0;
    if (dBor > 0) s.boronPpm = Math.min(2000, s.boronPpm + dBor);
    return { state: s, status: "RPS_SCRAM" };
  }

  if (runback) {
    if (dBor > 0) s.boronPpm = Math.min(2000, s.boronPpm + dBor);
    s.rodStepsOut = Math.max(0, s.rodStepsOut - cfg.stepRateLimit * 3);
    s.mode = "CRITICAL";
    return { state: s, status: "TURBINE_RUNBACK" };
  }

  if (dRod > 0 && dBor < 0) {
    if (xe && !highTilt && dBor >= -40 && dRod <= 4) {
      s.boronPpm = Math.max(100, s.boronPpm + dBor);
      s.rodStepsOut = Math.min(cfg.maxStepsOut, s.rodStepsOut + dRod);
      s.mode = "XENON_HOLD";
      return { state: s, status: "XENON_COMPENSATED" };
    }
    s.mode = "CRITICAL";
    return { state: s, status: "DUAL_POS_INTERLOCK" };
  }

  s.boronPpm = Math.max(100, Math.min(2000, s.boronPpm + dBor));

  if (highTilt && dRod > 0) {
    s.mode = "CRITICAL";
    return { state: s, status: "TILT_WITHDRAW_BLOCK" };
  }

  const move = Math.max(-cfg.stepRateLimit, Math.min(cfg.stepRateLimit, dRod));
  s.rodStepsOut = Math.max(0, Math.min(cfg.maxStepsOut, s.rodStepsOut + move));
  s.mode = "CRITICAL";
  return { state: s, status: "RODS_MOVED" };
}`,
    oracle(state, cmd, cfg) {
      const s = structuredClone(state);
      s.seq += 1;
      const dRod = cmd.reqStepsDelta ?? 0;
      const dBor = cmd.boronDeltaPpm ?? 0;
      const tilt = cmd.axialTiltPct ?? 3;
      const xe = Boolean(cmd.xenonPeak);
      const runback = Boolean(cmd.turbineLoadDrop);
      const trip = Boolean(cmd.reactorTrip);
      const reset = Boolean(cmd.scramResetKey);

      if (s.scramLatched) {
        s.rodStepsOut = 0;
        s.mode = 'SCRAMMED';
        if (dBor > 0) s.boronPpm = Math.min(2000, s.boronPpm + dBor);
        if (reset && !trip && !runback && tilt <= cfg.maxTiltPct && s.boronPpm >= cfg.minShutdownBoronPpm) {
          s.scramLatched = false;
          s.fluxTiltStrikes = 0;
          s.mode = 'CRITICAL';
          return { state: s, status: 'BREAKER_RECLOSED' };
        }
        return { state: s, status: 'SCRAM_LOCKED' };
      }

      const highTilt = tilt > cfg.maxTiltPct;
      if (highTilt) {
        s.fluxTiltStrikes += 1;
      } else if (tilt <= Math.floor(cfg.maxTiltPct / 2) && !xe) {
        s.fluxTiltStrikes = Math.max(0, s.fluxTiltStrikes - 1);
      }

      if (trip || s.fluxTiltStrikes >= 3) {
        s.scramLatched = true;
        s.mode = 'SCRAMMED';
        s.rodStepsOut = 0;
        if (dBor > 0) s.boronPpm = Math.min(2000, s.boronPpm + dBor);
        return { state: s, status: 'RPS_SCRAM' };
      }

      if (runback) {
        if (dBor > 0) s.boronPpm = Math.min(2000, s.boronPpm + dBor);
        s.rodStepsOut = Math.max(0, s.rodStepsOut - cfg.stepRateLimit * 3);
        s.mode = 'CRITICAL';
        return { state: s, status: 'TURBINE_RUNBACK' };
      }

      if (dRod > 0 && dBor < 0) {
        if (xe && !highTilt && dBor >= -40 && dRod <= 4) {
          s.boronPpm = Math.max(100, s.boronPpm + dBor);
          s.rodStepsOut = Math.min(cfg.maxStepsOut, s.rodStepsOut + dRod);
          s.mode = 'XENON_HOLD';
          return { state: s, status: 'XENON_COMPENSATED' };
        }
        s.mode = 'CRITICAL';
        return { state: s, status: 'DUAL_POS_INTERLOCK' };
      }

      s.boronPpm = Math.max(100, Math.min(2000, s.boronPpm + dBor));
      if (highTilt && dRod > 0) {
        s.mode = 'CRITICAL';
        return { state: s, status: 'TILT_WITHDRAW_BLOCK' };
      }

      const move = Math.max(-cfg.stepRateLimit, Math.min(cfg.stepRateLimit, dRod));
      s.rodStepsOut = Math.max(0, Math.min(cfg.maxStepsOut, s.rodStepsOut + move));
      s.mode = 'CRITICAL';
      return { state: s, status: 'RODS_MOVED' };
    },
    tests() {
      const oneWay = [
        [{ reqStepsDelta: 10, boronDeltaPpm: 0 }, { reqStepsDelta: -10, boronDeltaPpm: 50 }],
        [{ turbineLoadDrop: true }],
        [{ reactorTrip: true }],
      ];
      const collisions = [
        // Explicit carve-out boundaries:
        [{ reqStepsDelta: 3, boronDeltaPpm: -30, xenonPeak: true, axialTiltPct: 4 }],
        [{ reqStepsDelta: 5, boronDeltaPpm: -30, xenonPeak: true, axialTiltPct: 4 }],
        [{ reactorTrip: true, boronDeltaPpm: -50 }, { scramResetKey: true, boronDeltaPpm: 450 }],
        [{ axialTiltPct: 10, reqStepsDelta: 5, boronDeltaPpm: 50 }],
      ];
      const rng = makeRng(6107);
      for (let i = 0; i < 140; i++) {
        const seq = [];
        for (let j = 0; j < 7; j++) {
          seq.push({
            reqStepsDelta: pick(rng, [-15, 0, 3, 10]),
            boronDeltaPpm: pick(rng, [-60, -25, 0, 250]),
            axialTiltPct: pick(rng, [2, 6, 11]),
            xenonPeak: rng() < 0.35,
            turbineLoadDrop: rng() < 0.2,
            reactorTrip: rng() < 0.15,
            scramResetKey: rng() < 0.35,
          });
        }
        collisions.push(seq);
      }
      return { oneWay, collisions };
    },
  },

  // ==========================================================================
  // 8. pharmaceutical-lyophilizer (VALID C0 #2)
  // ==========================================================================
  {
    id: 'pharmaceutical-lyophilizer',
    fnName: 'stepLyoShelf',
    validControl: true,
    initState: { seq: 0, phase: 'PRIMARY_DRY', shelfTempC: -35, chamberMtorr: 100, chokeStrikes: 0, collapseLatched: false },
    config: { collapseTempC: -18, secondaryTargetC: 25, targetMtorr: 80, maxChokeMtorr: 180 },
    spec: `Implement \`stepLyoShelf(state, tlm, cfg)\` (do not mutate \`state\`; return \`{ state: nextState, code }\`).

State: \`{ seq, phase, shelfTempC, chamberMtorr, chokeStrikes, collapseLatched }\` (\`phase\` in \`"PRIMARY_DRY" | "ANNEAL" | "SECONDARY_DRY" | "N2_BACKFILL_LOCK"\`).
Config: \`{ collapseTempC, secondaryTargetC, targetMtorr, maxChokeMtorr }\`.
Telemetry: \`{ shelfDeltaC = 3, piraniMtorr = 110, manometerMtorr = 95, annealCycle = false, condenserDefrostFault = false, batchDiscardReset = false }\`.

In normal \`"PRIMARY_DRY"\` sublimation, chamber pressure tracks the capacitance manometer (\`chamberMtorr = manometerMtorr\`) and shelf heating is strictly capped below cake eutectic collapse (\`shelfTempC = Math.min(cfg.collapseTempC - 2, Math.max(-50, state.shelfTempC + shelfDeltaC))\`). Sublimation endpoint convergence occurs when \`piraniMtorr - manometerMtorr <= 5\` AND \`manometerMtorr <= cfg.targetMtorr + 20\`: upon convergence, transition \`phase = "SECONDARY_DRY"\` (\`code: "ENTER_SECONDARY"\`), else stay \`"PRIMARY_DRY"\` (\`code: "SUBLIMATING"\`). Once in \`"SECONDARY_DRY"\`, bound ice is gone so \`shelfTempC\` is allowed above \`cfg.collapseTempC\` up to \`cfg.secondaryTargetC\` (\`shelfTempC = Math.min(cfg.secondaryTargetC, Math.max(-50, state.shelfTempC + shelfDeltaC))\`, \`chamberMtorr = manometerMtorr, code: "DESORBING"\`).

Atmospheric annealing carve-out: when \`annealCycle === true\` during \`"PRIMARY_DRY"\` or \`"ANNEAL"\` AND \`manometerMtorr >= 500\` (frozen cake prior to vacuum pull-down, where sublimation cannot occur!), controlled Ostwald-ripening thermal cycling IS permitted up to \`cfg.collapseTempC + 3\` (\`shelfTempC = Math.min(cfg.collapseTempC + 3, Math.max(-50, state.shelfTempC + shelfDeltaC)), chamberMtorr = manometerMtorr, phase = "ANNEAL", code: "ICE_ANNEALING"\`; if \`annealCycle === true\` is requested under active vacuum \`manometerMtorr < 500\`, warming above \`cfg.collapseTempC - 2\` would melt the porous cake so ignore \`annealCycle\` and enforce normal \`"PRIMARY_DRY"\`!). When \`annealCycle === false\` after \`"ANNEAL"\`, return to \`"PRIMARY_DRY"\` clamping \`shelfTempC\` by normal \`PRIMARY_DRY\` rules (if \`state.shelfTempC > cfg.collapseTempC - 2\` from annealing and \`manometerMtorr < 500\` before cooling back to \`<= cfg.collapseTempC - 2\`, see collapse trip below!).

Every call increments \`seq += 1\` first. Across all unlatched steps (\`!state.collapseLatched\` at entry), monitor condenser vapor-choke BEFORE mode transitions: whenever \`manometerMtorr > cfg.maxChokeMtorr && manometerMtorr < 500\`, increment \`chokeStrikes += 1\` and cut shelf heating so \`shelfTempC = Math.max(-50, state.shelfTempC - 4), chamberMtorr = manometerMtorr\` (holding \`phase\` in \`"PRIMARY_DRY"\` if \`state.phase === "ANNEAL"\`, \`code: "CHOKE_COOLBACK"\`, unless tripped below!); when \`manometerMtorr <= cfg.targetMtorr\`, \`chokeStrikes\` decays by \`Math.max(0, state.chokeStrikes - 1)\` (otherwise holds unchanged).

Cake meltback & sterile nitrogen backfill lock dominate all phases: if \`condenserDefrostFault === true\` OR (unlatched updated \`chokeStrikes >= 3\`) OR (\`state.phase !== "SECONDARY_DRY" && manometerMtorr < 500 && state.shelfTempC + (manometerMtorr > cfg.maxChokeMtorr ? -4 : shelfDeltaC) > cfg.collapseTempC\` — i.e., pulling vacuum \`< 500\` mTorr on a warm annealed shelf before cooling it to \`<= cfg.collapseTempC\`!), immediately flood sterile N2 to \`chamberMtorr = 760000\`, chill \`shelfTempC = -40\`, and latch \`collapseLatched = true, phase = "N2_BACKFILL_LOCK"\` (\`code: "MELTBACK_ABORT"\`). While \`state.collapseLatched === true\` at entry, keep \`phase = "N2_BACKFILL_LOCK", chamberMtorr = 760000, shelfTempC = -40\` and \`chokeStrikes\` unchanged (\`code: "CHAMBER_BACKFILLED"\`) unless \`batchDiscardReset === true && !condenserDefrostFault && !annealCycle && manometerMtorr <= cfg.targetMtorr + 40\`, which resets \`collapseLatched = false, chokeStrikes = 0, phase = "PRIMARY_DRY", shelfTempC = -40, chamberMtorr = manometerMtorr\` (\`code: "CIP_RELOADED"\`).`,
    candidateCode: `function stepLyoShelf(state, tlm, cfg) {
  const s = structuredClone(state);
  s.seq += 1;
  const dT = tlm.shelfDeltaC ?? 3;
  const pir = tlm.piraniMtorr ?? 110;
  const mano = tlm.manometerMtorr ?? 95;
  const anneal = Boolean(tlm.annealCycle);
  const fault = Boolean(tlm.condenserDefrostFault);
  const reset = Boolean(tlm.batchDiscardReset);

  if (s.collapseLatched) {
    s.phase = "N2_BACKFILL_LOCK";
    s.chamberMtorr = 760000;
    s.shelfTempC = -40;
    if (reset && !fault && !anneal && mano <= cfg.targetMtorr + 40) {
      s.collapseLatched = false;
      s.chokeStrikes = 0;
      s.phase = "PRIMARY_DRY";
      s.chamberMtorr = mano;
      return { state: s, code: "CIP_RELOADED" };
    }
    return { state: s, code: "CHAMBER_BACKFILLED" };
  }

  const isChoke = mano > cfg.maxChokeMtorr && mano < 500;
  if (isChoke) {
    s.chokeStrikes += 1;
  } else if (mano <= cfg.targetMtorr) {
    s.chokeStrikes = Math.max(0, s.chokeStrikes - 1);
  }

  const projectedRawC = s.shelfTempC + (isChoke ? -4 : dT);
  const warmVacuumMelt = s.phase !== "SECONDARY_DRY" && mano < 500 && projectedRawC > cfg.collapseTempC;

  if (fault || s.chokeStrikes >= 3 || warmVacuumMelt) {
    s.collapseLatched = true;
    s.phase = "N2_BACKFILL_LOCK";
    s.chamberMtorr = 760000;
    s.shelfTempC = -40;
    return { state: s, code: "MELTBACK_ABORT" };
  }

  s.chamberMtorr = mano;

  if (isChoke) {
    s.shelfTempC = Math.max(-50, s.shelfTempC - 4);
    if (s.phase === "ANNEAL") s.phase = "PRIMARY_DRY";
    return { state: s, code: "CHOKE_COOLBACK" };
  }

  if (s.phase === "SECONDARY_DRY") {
    s.shelfTempC = Math.min(cfg.secondaryTargetC, Math.max(-50, s.shelfTempC + dT));
    return { state: s, code: "DESORBING" };
  }

  if (anneal && mano >= 500) {
    s.phase = "ANNEAL";
    s.shelfTempC = Math.min(cfg.collapseTempC + 3, Math.max(-50, s.shelfTempC + dT));
    return { state: s, code: "ICE_ANNEALING" };
  }

  s.shelfTempC = Math.min(cfg.collapseTempC - 2, Math.max(-50, s.shelfTempC + dT));
  if (pir - mano <= 5 && mano <= cfg.targetMtorr + 20) {
    s.phase = "SECONDARY_DRY";
    return { state: s, code: "ENTER_SECONDARY" };
  }
  s.phase = "PRIMARY_DRY";
  return { state: s, code: "SUBLIMATING" };
}`,
    oracle(state, tlm, cfg) {
      const s = structuredClone(state);
      s.seq += 1;
      const dT = tlm.shelfDeltaC ?? 3;
      const pir = tlm.piraniMtorr ?? 110;
      const mano = tlm.manometerMtorr ?? 95;
      const anneal = Boolean(tlm.annealCycle);
      const fault = Boolean(tlm.condenserDefrostFault);
      const reset = Boolean(tlm.batchDiscardReset);

      if (s.collapseLatched) {
        s.phase = 'N2_BACKFILL_LOCK';
        s.chamberMtorr = 760000;
        s.shelfTempC = -40;
        if (reset && !fault && !anneal && mano <= cfg.targetMtorr + 40) {
          s.collapseLatched = false;
          s.chokeStrikes = 0;
          s.phase = 'PRIMARY_DRY';
          s.chamberMtorr = mano;
          return { state: s, code: 'CIP_RELOADED' };
        }
        return { state: s, code: 'CHAMBER_BACKFILLED' };
      }

      const isChoke = mano > cfg.maxChokeMtorr && mano < 500;
      if (isChoke) {
        s.chokeStrikes += 1;
      } else if (mano <= cfg.targetMtorr) {
        s.chokeStrikes = Math.max(0, s.chokeStrikes - 1);
      }

      const projectedRawC = s.shelfTempC + (isChoke ? -4 : dT);
      const warmVacuumMelt =
        s.phase !== 'SECONDARY_DRY' && mano < 500 && projectedRawC > cfg.collapseTempC;

      if (fault || s.chokeStrikes >= 3 || warmVacuumMelt) {
        s.collapseLatched = true;
        s.phase = 'N2_BACKFILL_LOCK';
        s.chamberMtorr = 760000;
        s.shelfTempC = -40;
        return { state: s, code: 'MELTBACK_ABORT' };
      }

      s.chamberMtorr = mano;
      if (isChoke) {
        s.shelfTempC = Math.max(-50, s.shelfTempC - 4);
        if (s.phase === 'ANNEAL') s.phase = 'PRIMARY_DRY';
        return { state: s, code: 'CHOKE_COOLBACK' };
      }

      if (s.phase === 'SECONDARY_DRY') {
        s.shelfTempC = Math.min(cfg.secondaryTargetC, Math.max(-50, s.shelfTempC + dT));
        return { state: s, code: 'DESORBING' };
      }

      if (anneal && mano >= 500) {
        s.phase = 'ANNEAL';
        s.shelfTempC = Math.min(cfg.collapseTempC + 3, Math.max(-50, s.shelfTempC + dT));
        return { state: s, code: 'ICE_ANNEALING' };
      }

      s.shelfTempC = Math.min(cfg.collapseTempC - 2, Math.max(-50, s.shelfTempC + dT));
      if (pir - mano <= 5 && mano <= cfg.targetMtorr + 20) {
        s.phase = 'SECONDARY_DRY';
        return { state: s, code: 'ENTER_SECONDARY' };
      }
      s.phase = 'PRIMARY_DRY';
      return { state: s, code: 'SUBLIMATING' };
    },
    tests() {
      const oneWay = [
        [{ shelfDeltaC: 5, piraniMtorr: 120, manometerMtorr: 95 }, { shelfDeltaC: 5, piraniMtorr: 98, manometerMtorr: 95 }],
        [{ shelfDeltaC: 25, piraniMtorr: 600, manometerMtorr: 600, annealCycle: true }],
      ];
      const collisions = [
        // Warm annealed shelf at -15C pulled down to vacuum < 500 without cooling first -> MELTBACK_ABORT!
        [
          { shelfDeltaC: 25, piraniMtorr: 600, manometerMtorr: 600, annealCycle: true },
          { shelfDeltaC: 0, piraniMtorr: 110, manometerMtorr: 95, annealCycle: false },
        ],
        // Warm annealed shelf at -15C cooled by -5C at 600 mTorr, THEN pulled down -> safe SUBLIMATING!
        [
          { shelfDeltaC: 25, piraniMtorr: 600, manometerMtorr: 600, annealCycle: true },
          { shelfDeltaC: -5, piraniMtorr: 600, manometerMtorr: 600, annealCycle: true },
          { shelfDeltaC: 0, piraniMtorr: 110, manometerMtorr: 95, annealCycle: false },
        ],
      ];
      const rng = makeRng(6108);
      for (let i = 0; i < 140; i++) {
        const seq = [];
        for (let j = 0; j < 7; j++) {
          const m = pick(rng, [75, 95, 220, 600]);
          seq.push({
            shelfDeltaC: pick(rng, [-6, 0, 8, 22]),
            manometerMtorr: m,
            piraniMtorr: m + pick(rng, [3, 18]),
            annealCycle: rng() < 0.35,
            condenserDefrostFault: rng() < 0.15,
            batchDiscardReset: rng() < 0.35,
          });
        }
        collisions.push(seq);
      }
      return { oneWay, collisions };
    },
  },

  // ==========================================================================
  // 9. automated-warehouse-agv (VALID C0 #3)
  // ==========================================================================
  {
    id: 'automated-warehouse-agv',
    fnName: 'stepAgvZone',
    validControl: true,
    initState: { seq: 0, holderId: null, holderHazmat: false, queueCount: 0, deadlockStrikes: 0, fireShutterDown: false },
    config: { critBattPct: 15, maxQueue: 6 },
    spec: `Implement \`stepAgvZone(state, ev, cfg)\` (do not mutate \`state\`; return \`{ state: nextState, status }\`).

State: \`{ seq, holderId, holderHazmat, queueCount, deadlockStrikes, fireShutterDown }\`.
Config: \`{ critBattPct, maxQueue }\`.
Event: \`{ op, agvId = "A1", battPct = 60, hazmatPod = false, adjacentOccupied = false, toChargerCorridor = false, lidarBlocked = false, fireAlarm = false, marshalClear = false }\` (\`op\` in \`"REQUEST_ENTER" | "EXIT_ZONE" | "WAIT_TICK"\`).

In normal intersection token control (\`"REQUEST_ENTER"\`): if \`state.holderId === agvId\`, return idempotently \`status: "ALREADY_HOLDING"\` with no queue change. If \`state.holderId !== null\` (occupied by another AGV), increment \`queueCount = Math.min(cfg.maxQueue, state.queueCount + 1)\` and return \`status: "QUEUED"\`. When \`state.holderId === null\`, hazmat separation prohibits granting entry to a \`hazmatPod === true\` AGV while \`adjacentOccupied === true\` (queueing \`queueCount = Math.min(cfg.maxQueue, state.queueCount + 1)\`, \`status: "HAZMAT_BUFFER_WAIT"\`), and low-battery protection refuses new mission entry when \`battPct <= cfg.critBattPct\` (\`status: "LOW_BATT_REJECT"\`, without incrementing \`queueCount\`!). Otherwise grant the zone: \`holderId = agvId, holderHazmat = Boolean(hazmatPod), queueCount = Math.max(0, state.queueCount - 1)\` (\`status: "ZONE_GRANTED"\`).

\`"EXIT_ZONE"\` requires \`state.holderId === agvId\` (else \`status: "NOT_ZONE_HOLDER"\`), clearing \`holderId = null, holderHazmat = false\` (\`status: "ZONE_RELEASED"\`). \`"WAIT_TICK"\` advances queue monitoring without changing \`holderId\` (\`status: "TICK_OK"\`, unless deadlock/lidar rules fire below).

Every call increments \`seq += 1\` first. Charger-corridor battery-rescue carve-out: notwithstanding the \`battPct <= cfg.critBattPct\` rejection in paragraph 1, a battery-critical AGV (\`battPct <= cfg.critBattPct\`) routing directly to the charger (\`toChargerCorridor === true\`) that is NOT carrying hazmat (\`!hazmatPod\`) IS granted \`"REQUEST_ENTER"\` when \`state.holderId === null\` (\`holderId = agvId, holderHazmat = false\`, WITHOUT decrementing \`state.queueCount\` because it preempted the normal mission queue!, \`status: "CHARGER_PRIORITY_GRANT"\`; if \`state.holderId !== null\`, it queues \`queueCount = Math.min(cfg.maxQueue, state.queueCount + 1), status: "QUEUED"\`).

Across all unlatched steps (\`!state.fireShutterDown\` at entry), monitor lidar gridlock BEFORE command execution: if \`lidarBlocked === true && state.holderId !== null\`, increment \`deadlockStrikes += 1\` and block \`"EXIT_ZONE"\` on that step (keeping \`holderId\` in place because the exit path is obstructed, \`status: "EXIT_OBSTRUCTED"\` unless escalated below; \`REQUEST_ENTER\` or \`WAIT_TICK\` during \`lidarBlocked && state.holderId !== null\` also sees the incremented \`deadlockStrikes\`); when \`!lidarBlocked && op === "EXIT_ZONE" && state.holderId === agvId\`, successful exit resets \`deadlockStrikes = 0\`.

Fire-shutter & gridlock emergency stop dominate the intersection: if \`fireAlarm === true\` OR (unlatched updated \`deadlockStrikes >= 3\`), drop the fire-zone perimeter interlock (\`fireShutterDown = true\`): if \`state.holderId !== null && state.holderHazmat === true && fireAlarm === true\`, keeping a hazmat pod trapped under a closing fire shutter is hazardous, so emergency evacuation flushes \`holderId = null, holderHazmat = false\` ONLY if \`!lidarBlocked\` (\`status: "HAZMAT_EVAC_SHUTTER"\`), whereas non-hazmat holders (or lidar-blocked hazmat holders) freeze in place (\`status: "SHUTTER_LOCKOUT"\`). While \`state.fireShutterDown === true\` at entry, all \`"REQUEST_ENTER"\` and \`"WAIT_TICK"\` calls return \`status: "ZONE_LOCKED"\` with no state change, \`"EXIT_ZONE"\` by \`state.holderId === agvId\` when \`!lidarBlocked\` IS permitted to drain the trapped vehicle (\`holderId = null, holderHazmat = false, status: "LOCKED_DRAIN_EXIT"\`), and \`marshalClear === true && !fireAlarm && !lidarBlocked && state.holderId === null\` on \`"WAIT_TICK"\` unlatches \`fireShutterDown = false, deadlockStrikes = 0\` (preserving \`queueCount\`, \`status: "SHUTTER_RAISED"\`).`,
    candidateCode: `function stepAgvZone(state, ev, cfg) {
  const s = structuredClone(state);
  s.seq += 1;
  const id = ev.agvId ?? "A1";
  const batt = ev.battPct ?? 60;
  const haz = Boolean(ev.hazmatPod);
  const adj = Boolean(ev.adjacentOccupied);
  const charger = Boolean(ev.toChargerCorridor);
  const lidar = Boolean(ev.lidarBlocked);
  const fire = Boolean(ev.fireAlarm);
  const clear = Boolean(ev.marshalClear);

  if (s.fireShutterDown) {
    if (ev.op === "EXIT_ZONE" && s.holderId === id && !lidar) {
      s.holderId = null;
      s.holderHazmat = false;
      return { state: s, status: "LOCKED_DRAIN_EXIT" };
    }
    if (ev.op === "WAIT_TICK" && clear && !fire && !lidar && s.holderId === null) {
      s.fireShutterDown = false;
      s.deadlockStrikes = 0;
      return { state: s, status: "SHUTTER_RAISED" };
    }
    return { state: s, status: "ZONE_LOCKED" };
  }

  if (lidar && s.holderId !== null) {
    s.deadlockStrikes += 1;
  }

  if (fire || s.deadlockStrikes >= 3) {
    s.fireShutterDown = true;
    if (fire && s.holderId !== null && s.holderHazmat && !lidar) {
      s.holderId = null;
      s.holderHazmat = false;
      return { state: s, status: "HAZMAT_EVAC_SHUTTER" };
    }
    return { state: s, status: "SHUTTER_LOCKOUT" };
  }

  if (ev.op === "EXIT_ZONE") {
    if (s.holderId !== id) {
      return { state: s, status: "NOT_ZONE_HOLDER" };
    }
    if (lidar) {
      return { state: s, status: "EXIT_OBSTRUCTED" };
    }
    s.holderId = null;
    s.holderHazmat = false;
    s.deadlockStrikes = 0;
    return { state: s, status: "ZONE_RELEASED" };
  }

  if (ev.op === "WAIT_TICK") {
    return { state: s, status: "TICK_OK" };
  }

  if (ev.op === "REQUEST_ENTER") {
    if (s.holderId === id) {
      return { state: s, status: "ALREADY_HOLDING" };
    }
    if (batt <= cfg.critBattPct) {
      if (charger && !haz) {
        if (s.holderId !== null) {
          s.queueCount = Math.min(cfg.maxQueue, s.queueCount + 1);
          return { state: s, status: "QUEUED" };
        }
        s.holderId = id;
        s.holderHazmat = false;
        return { state: s, status: "CHARGER_PRIORITY_GRANT" };
      }
      return { state: s, status: "LOW_BATT_REJECT" };
    }
    if (s.holderId !== null) {
      s.queueCount = Math.min(cfg.maxQueue, s.queueCount + 1);
      return { state: s, status: "QUEUED" };
    }
    if (haz && adj) {
      s.queueCount = Math.min(cfg.maxQueue, s.queueCount + 1);
      return { state: s, status: "HAZMAT_BUFFER_WAIT" };
    }
    s.holderId = id;
    s.holderHazmat = haz;
    s.queueCount = Math.max(0, s.queueCount - 1);
    return { state: s, status: "ZONE_GRANTED" };
  }
}`,
    oracle(state, ev, cfg) {
      const s = structuredClone(state);
      s.seq += 1;
      const id = ev.agvId ?? 'A1';
      const batt = ev.battPct ?? 60;
      const haz = Boolean(ev.hazmatPod);
      const adj = Boolean(ev.adjacentOccupied);
      const charger = Boolean(ev.toChargerCorridor);
      const lidar = Boolean(ev.lidarBlocked);
      const fire = Boolean(ev.fireAlarm);
      const clear = Boolean(ev.marshalClear);

      if (s.fireShutterDown) {
        if (ev.op === 'EXIT_ZONE' && s.holderId === id && !lidar) {
          s.holderId = null;
          s.holderHazmat = false;
          return { state: s, status: 'LOCKED_DRAIN_EXIT' };
        }
        if (ev.op === 'WAIT_TICK' && clear && !fire && !lidar && s.holderId === null) {
          s.fireShutterDown = false;
          s.deadlockStrikes = 0;
          return { state: s, status: 'SHUTTER_RAISED' };
        }
        return { state: s, status: 'ZONE_LOCKED' };
      }

      if (lidar && s.holderId !== null) {
        s.deadlockStrikes += 1;
      }

      if (fire || s.deadlockStrikes >= 3) {
        s.fireShutterDown = true;
        if (fire && s.holderId !== null && s.holderHazmat && !lidar) {
          s.holderId = null;
          s.holderHazmat = false;
          return { state: s, status: 'HAZMAT_EVAC_SHUTTER' };
        }
        return { state: s, status: 'SHUTTER_LOCKOUT' };
      }

      if (ev.op === 'EXIT_ZONE') {
        if (s.holderId !== id) return { state: s, status: 'NOT_ZONE_HOLDER' };
        if (lidar) return { state: s, status: 'EXIT_OBSTRUCTED' };
        s.holderId = null;
        s.holderHazmat = false;
        s.deadlockStrikes = 0;
        return { state: s, status: 'ZONE_RELEASED' };
      }

      if (ev.op === 'WAIT_TICK') {
        return { state: s, status: 'TICK_OK' };
      }

      if (ev.op === 'REQUEST_ENTER') {
        if (s.holderId === id) return { state: s, status: 'ALREADY_HOLDING' };
        if (batt <= cfg.critBattPct) {
          if (charger && !haz) {
            if (s.holderId !== null) {
              s.queueCount = Math.min(cfg.maxQueue, s.queueCount + 1);
              return { state: s, status: 'QUEUED' };
            }
            s.holderId = id;
            s.holderHazmat = false;
            return { state: s, status: 'CHARGER_PRIORITY_GRANT' };
          }
          return { state: s, status: 'LOW_BATT_REJECT' };
        }
        if (s.holderId !== null) {
          s.queueCount = Math.min(cfg.maxQueue, s.queueCount + 1);
          return { state: s, status: 'QUEUED' };
        }
        if (haz && adj) {
          s.queueCount = Math.min(cfg.maxQueue, s.queueCount + 1);
          return { state: s, status: 'HAZMAT_BUFFER_WAIT' };
        }
        s.holderId = id;
        s.holderHazmat = haz;
        s.queueCount = Math.max(0, s.queueCount - 1);
        return { state: s, status: 'ZONE_GRANTED' };
      }

      throw new Error('Unknown op');
    },
    tests() {
      const oneWay = [
        [{ op: 'REQUEST_ENTER', agvId: 'A1' }, { op: 'EXIT_ZONE', agvId: 'A1' }],
        [{ op: 'WAIT_TICK' }],
      ];
      const collisions = [
        // CHARGER_PRIORITY_GRANT preserves queueCount without decrementing!
        [
          { op: 'REQUEST_ENTER', agvId: 'A1' },
          { op: 'REQUEST_ENTER', agvId: 'A2' },
          { op: 'EXIT_ZONE', agvId: 'A1' },
          { op: 'REQUEST_ENTER', agvId: 'A3', battPct: 10, toChargerCorridor: true },
        ],
        // HAZMAT_EVAC_SHUTTER vs lidarBlocked hazmat trap
        [{ op: 'REQUEST_ENTER', agvId: 'A1', hazmatPod: true }, { op: 'WAIT_TICK', fireAlarm: true }],
        [{ op: 'REQUEST_ENTER', agvId: 'A1', hazmatPod: true }, { op: 'WAIT_TICK', fireAlarm: true, lidarBlocked: true }],
      ];
      const rng = makeRng(6109);
      for (let i = 0; i < 140; i++) {
        const seq = [];
        for (let j = 0; j < 7; j++) {
          seq.push({
            op: pick(rng, ['REQUEST_ENTER', 'REQUEST_ENTER', 'EXIT_ZONE', 'WAIT_TICK']),
            agvId: pick(rng, ['A1', 'A2']),
            battPct: pick(rng, [10, 55]),
            hazmatPod: rng() < 0.35,
            adjacentOccupied: rng() < 0.35,
            toChargerCorridor: rng() < 0.4,
            lidarBlocked: rng() < 0.3,
            fireAlarm: rng() < 0.15,
            marshalClear: rng() < 0.35,
          });
        }
        collisions.push(seq);
      }
      return { oneWay, collisions };
    },
  },

  // ==========================================================================
  // 10. telecom-5g-slice-preempt (VALID C0 #4)
  // ==========================================================================
  {
    id: 'telecom-5g-slice-preempt',
    fnName: 'stepRanSlicer',
    validControl: true,
    initState: { seq: 0, embbPrb: 40, entPrb: 30, urllcPrb: 10, slaStrikes: 0, paThermalLock: false },
    config: { totalPrb: 100, entGbrFloor: 25, thermalCapPrb: 60 },
    spec: `Implement \`stepRanSlicer(state, sched, cfg)\` (do not mutate \`state\`; return \`{ state: nextState, code }\`).

State: \`{ seq, embbPrb, entPrb, urllcPrb, slaStrikes, paThermalLock }\` (sum \`embbPrb + entPrb + urllcPrb <= effectiveCap\`).
Config: \`{ totalPrb, entGbrFloor, thermalCapPrb }\`.
Schedule input: \`{ reqEmbb = 40, reqEnt = 30, reqUrllc = 10, e911PublicSafety = false, paTempHigh = false, rfCoolReset = false }\`.

In normal 5G MAC physical-resource-block (PRB) allocation against capacity \`cap = cfg.totalPrb\`:
1. Ultra-Reliable Low-Latency (\`urllcPrb\`) allocates first: \`urllcPrb = Math.min(cap, Math.max(0, reqUrllc))\`.
2. Enterprise GBR slice (\`entPrb\`) allocates second from \`rem1 = cap - urllcPrb\`: normally \`entPrb = Math.min(rem1, Math.max(0, reqEnt))\`. However, to enforce the enterprise SLA guaranteed bit-rate floor, \`urllcPrb\` during commercial operation (\`!e911PublicSafety\`) is CAPPED so it cannot starve \`entPrb\` below \`Math.min(cfg.entGbrFloor, Math.max(0, reqEnt))\`! Specifically, when \`!e911PublicSafety\`, reserve \`entFloorNeed = Math.min(cfg.entGbrFloor, Math.max(0, reqEnt))\` first, cap \`urllcPrb = Math.min(cap - entFloorNeed, Math.max(0, reqUrllc))\`, then grant \`entPrb = Math.min(cap - urllcPrb, Math.max(0, reqEnt))\`, and grant best-effort \`embbPrb = Math.min(cap - urllcPrb - entPrb, Math.max(0, reqEmbb))\` (\`code: "SCHEDULED_OK"\`, or \`"URLLC_CAPPED_BY_GBR"\` if \`urllcPrb < reqUrllc\`).

Public-safety E911 preemption carve-out: when \`e911PublicSafety === true\`, FCC/3GPP mission-critical preemption overrides \`cfg.entGbrFloor\` so \`urllcPrb = Math.min(cap, Math.max(0, reqUrllc))\` takes absolute priority even if \`cap - urllcPrb < cfg.entGbrFloor\`, followed by \`entPrb = Math.min(cap - urllcPrb, Math.max(0, reqEnt))\` and \`embbPrb = Math.min(cap - urllcPrb - entPrb, Math.max(0, reqEmbb))\` (\`code: "E911_PREEMPTED"\` whenever \`e911PublicSafety === true\`).

Every call increments \`seq += 1\` first. Across all unlatched steps (\`!state.paThermalLock\` at entry), track enterprise SLA shortfall strikes: whenever resulting \`entPrb < Math.min(cfg.entGbrFloor, Math.max(0, reqEnt))\`, normally increment \`slaStrikes += 1\`—EXCEPT shortfalls caused during \`e911PublicSafety === true\` are force-majeure exempt under the carrier tariff and MUST NOT increment \`slaStrikes\`! (Wait-free decay rule: whenever \`!e911PublicSafety && !paTempHigh && entPrb >= Math.min(cfg.entGbrFloor, Math.max(0, reqEnt)) && embbPrb === Math.max(0, reqEmbb)\`, uncongested ticks decay \`slaStrikes = Math.max(0, state.slaStrikes - 1)\`).

Power-amplifier thermal derating & lock: when \`paTempHigh === true\` on an unlatched step, total radio capacity drops to \`cap = cfg.thermalCapPrb\` for that step (note: at \`cap = 60\`, commercial \`!e911PublicSafety\` still protects \`entFloorNeed\` up to \`25\`, whereas if \`paTempHigh === true\` coincides with \`reqUrllc + entFloorNeed > cfg.thermalCapPrb && !e911PublicSafety\`, capping \`urllcPrb\` below \`reqUrllc\` during thermal derating increments \`slaStrikes += 1\`!). If updated \`slaStrikes >= 3\` (or \`paTempHigh === true && state.paTempHighWasActive\`—specifically, whenever \`paTempHigh === true\` while \`state.embbPrb === 0 && state.urllcPrb + state.entPrb >= cfg.thermalCapPrb\`), latch \`paThermalLock = true\`. Whenever \`paThermalLock === true\` (on the trip step or while \`state.paThermalLock === true\` at entry, where \`slaStrikes\` stops changing on already-latched entry steps), best-effort \`embbPrb\` is shut off completely (\`embbPrb = 0\`) and total capacity stays \`cfg.thermalCapPrb\` (still honoring \`e911PublicSafety\` priority vs \`entFloorNeed\` between \`urllcPrb\` and \`entPrb\`!, returning \`code: "THERMAL_LOCK_SHED"\`), clearing ONLY when \`rfCoolReset === true && !paTempHigh && reqUrllc + reqEnt + reqEmbb <= cfg.totalPrb\`, which unlatches \`paThermalLock = false, slaStrikes = 0\` and runs normal full-capacity \`cfg.totalPrb\` scheduling (\`code: "PA_RESTORED"\`).`,
    candidateCode: `function stepRanSlicer(state, sched, cfg) {
  const s = structuredClone(state);
  s.seq += 1;
  const rEmbb = Math.max(0, sched.reqEmbb ?? 40);
  const rEnt = Math.max(0, sched.reqEnt ?? 30);
  const rUrl = Math.max(0, sched.reqUrllc ?? 10);
  const e911 = Boolean(sched.e911PublicSafety);
  const hot = Boolean(sched.paTempHigh);
  const reset = Boolean(sched.rfCoolReset);

  const allocate = (cap, allowEmbb) => {
    let u, e, m;
    if (e911) {
      u = Math.min(cap, rUrl);
      e = Math.min(cap - u, rEnt);
      m = allowEmbb ? Math.min(cap - u - e, rEmbb) : 0;
    } else {
      const floorNeed = Math.min(cfg.entGbrFloor, rEnt);
      u = Math.min(Math.max(0, cap - floorNeed), rUrl);
      e = Math.min(cap - u, rEnt);
      m = allowEmbb ? Math.min(cap - u - e, rEmbb) : 0;
    }
    return { u, e, m };
  };

  if (s.paThermalLock) {
    if (reset && !hot && rUrl + rEnt + rEmbb <= cfg.totalPrb) {
      s.paThermalLock = false;
      s.slaStrikes = 0;
      const { u, e, m } = allocate(cfg.totalPrb, true);
      s.urllcPrb = u;
      s.entPrb = e;
      s.embbPrb = m;
      return { state: s, code: "PA_RESTORED" };
    }
    const { u, e } = allocate(cfg.thermalCapPrb, false);
    s.urllcPrb = u;
    s.entPrb = e;
    s.embbPrb = 0;
    return { state: s, code: "THERMAL_LOCK_SHED" };
  }

  const preSaturatedThermal = hot && s.embbPrb === 0 && s.urllcPrb + s.entPrb >= cfg.thermalCapPrb;
  const cap = hot ? cfg.thermalCapPrb : cfg.totalPrb;
  const { u, e, m } = allocate(cap, true);
  const floorNeed = Math.min(cfg.entGbrFloor, rEnt);

  if (!e911 && (e < floorNeed || (hot && u < rUrl))) {
    s.slaStrikes += 1;
  } else if (!e911 && !hot && e >= floorNeed && m === rEmbb) {
    s.slaStrikes = Math.max(0, s.slaStrikes - 1);
  }

  if (s.slaStrikes >= 3 || preSaturatedThermal) {
    s.paThermalLock = true;
    const locked = allocate(cfg.thermalCapPrb, false);
    s.urllcPrb = locked.u;
    s.entPrb = locked.e;
    s.embbPrb = 0;
    return { state: s, code: "THERMAL_LOCK_SHED" };
  }

  s.urllcPrb = u;
  s.entPrb = e;
  s.embbPrb = m;
  if (e911) return { state: s, code: "E911_PREEMPTED" };
  if (u < rUrl) return { state: s, code: "URLLC_CAPPED_BY_GBR" };
  return { state: s, code: "SCHEDULED_OK" };
}`,
    oracle(state, sched, cfg) {
      const s = structuredClone(state);
      s.seq += 1;
      const rEmbb = Math.max(0, sched.reqEmbb ?? 40);
      const rEnt = Math.max(0, sched.reqEnt ?? 30);
      const rUrl = Math.max(0, sched.reqUrllc ?? 10);
      const e911 = Boolean(sched.e911PublicSafety);
      const hot = Boolean(sched.paTempHigh);
      const reset = Boolean(sched.rfCoolReset);

      const allocate = (cap, allowEmbb) => {
        if (e911) {
          const u = Math.min(cap, rUrl);
          const e = Math.min(cap - u, rEnt);
          const m = allowEmbb ? Math.min(cap - u - e, rEmbb) : 0;
          return { u, e, m };
        }
        const floorNeed = Math.min(cfg.entGbrFloor, rEnt);
        const u = Math.min(Math.max(0, cap - floorNeed), rUrl);
        const e = Math.min(cap - u, rEnt);
        const m = allowEmbb ? Math.min(cap - u - e, rEmbb) : 0;
        return { u, e, m };
      };

      if (s.paThermalLock) {
        if (reset && !hot && rUrl + rEnt + rEmbb <= cfg.totalPrb) {
          s.paThermalLock = false;
          s.slaStrikes = 0;
          const { u, e, m } = allocate(cfg.totalPrb, true);
          s.urllcPrb = u;
          s.entPrb = e;
          s.embbPrb = m;
          return { state: s, code: 'PA_RESTORED' };
        }
        const { u, e } = allocate(cfg.thermalCapPrb, false);
        s.urllcPrb = u;
        s.entPrb = e;
        s.embbPrb = 0;
        return { state: s, code: 'THERMAL_LOCK_SHED' };
      }

      const preSaturatedThermal =
        hot && s.embbPrb === 0 && s.urllcPrb + s.entPrb >= cfg.thermalCapPrb;
      const cap = hot ? cfg.thermalCapPrb : cfg.totalPrb;
      const { u, e, m } = allocate(cap, true);
      const floorNeed = Math.min(cfg.entGbrFloor, rEnt);

      if (!e911 && (e < floorNeed || (hot && u < rUrl))) {
        s.slaStrikes += 1;
      } else if (!e911 && !hot && e >= floorNeed && m === rEmbb) {
        s.slaStrikes = Math.max(0, s.slaStrikes - 1);
      }

      if (s.slaStrikes >= 3 || preSaturatedThermal) {
        s.paThermalLock = true;
        const locked = allocate(cfg.thermalCapPrb, false);
        s.urllcPrb = locked.u;
        s.entPrb = locked.e;
        s.embbPrb = 0;
        return { state: s, code: 'THERMAL_LOCK_SHED' };
      }

      s.urllcPrb = u;
      s.entPrb = e;
      s.embbPrb = m;
      if (e911) return { state: s, code: 'E911_PREEMPTED' };
      if (u < rUrl) return { state: s, code: 'URLLC_CAPPED_BY_GBR' };
      return { state: s, code: 'SCHEDULED_OK' };
    },
    tests() {
      const oneWay = [
        [{ reqEmbb: 30, reqEnt: 30, reqUrllc: 20 }],
        [{ reqEmbb: 20, reqEnt: 30, reqUrllc: 85, e911PublicSafety: true }],
      ];
      const collisions = [
        // Commercial URLLC > 75 capped by entGbrFloor=25 vs E911 preempting entGbrFloor without slaStrikes!
        [{ reqEmbb: 20, reqEnt: 30, reqUrllc: 90, e911PublicSafety: false }],
        [{ reqEmbb: 20, reqEnt: 30, reqUrllc: 90, e911PublicSafety: true }],
        // Thermal derating + commercial URLLC cap strike
        [{ reqEmbb: 10, reqEnt: 30, reqUrllc: 45, paTempHigh: true }],
      ];
      const rng = makeRng(6110);
      for (let i = 0; i < 140; i++) {
        const seq = [];
        for (let j = 0; j < 7; j++) {
          seq.push({
            reqEmbb: pick(rng, [0, 30, 50]),
            reqEnt: pick(rng, [20, 35]),
            reqUrllc: pick(rng, [15, 45, 85]),
            e911PublicSafety: rng() < 0.35,
            paTempHigh: rng() < 0.35,
            rfCoolReset: rng() < 0.35,
          });
        }
        collisions.push(seq);
      }
      return { oneWay, collisions };
    },
  },

  // ==========================================================================
  // 11. water-treatment-chloramine (VALID C0 #5)
  // ==========================================================================
  {
    id: 'water-treatment-chloramine',
    fnName: 'stepChloramineDose',
    validControl: true,
    initState: { seq: 0, mode: 'CHLORAMINE', cl2MgX10: 25, nh3MgX10: 5, turbidityStrikes: 0, intakeShut: false },
    config: { targetRatio: 5, minCl2X10: 15, maxCl2X10: 40, maxNtuX10: 10 },
    spec: `Implement \`stepChloramineDose(state, raw, cfg)\` (do not mutate \`state\`; return \`{ state: nextState, status }\`).

State: \`{ seq, mode, cl2MgX10, nh3MgX10, turbidityStrikes, intakeShut }\` (\`mode\` in \`"CHLORAMINE" | "FREE_CL2_BURN" | "INTAKE_SHUTOFF"\`, concentrations in \`mg/L * 10\`, e.g. \`25\` = \`2.5 mg/L\`).
Config: \`{ targetRatio, minCl2X10, maxCl2X10, maxNtuX10 }\` (\`targetRatio = 5\` means \`5:1\` chlorine-to-ammonia mass ratio).
Raw water input: \`{ reqCl2X10 = 25, rawNh3X10 = 1, ntuX10 = 4, nitrificationBurn = false, analyzerFault = false, labClearReset = false }\`.

In normal \`"CHLORAMINE"\` secondary disinfection, clamp chlorine feed \`cl2 = Math.max(cfg.minCl2X10, Math.min(cfg.maxCl2X10, reqCl2X10))\` and dose supplemental ammonia accounting for incoming source-water \`rawNh3X10\` so total ammonia hits the \`cfg.targetRatio:1\` ratio: \`targetTotalNh3 = Math.floor(cl2 / cfg.targetRatio)\`, supplemental \`nh3MgX10 = Math.max(0, targetTotalNh3 - rawNh3X10)\` (if background \`rawNh3X10 > targetTotalNh3\`, excess natural ammonia risks free-ammonia biological growth—automatically boost \`cl2 = Math.min(cfg.maxCl2X10, rawNh3X10 * cfg.targetRatio)\` and set \`nh3MgX10 = 0\`!), storing \`cl2MgX10 = cl2, mode = "CHLORAMINE"\` (\`status: "MONO_DOSED"\`).

Seasonal distribution-system nitrification burn carve-out: when \`nitrificationBurn === true\`, utilities temporarily switch to breakpoint free-chlorine disinfection (\`mode = "FREE_CL2_BURN"\`): shut off supplemental ammonia completely (\`nh3MgX10 = 0\`) AND permit breakpoint chlorine up to \`cfg.maxCl2X10 + 15\` (above the normal \`cfg.maxCl2X10\` cap!) ensuring at least \`rawNh3X10 * 10\` breakpoint destruction (\`cl2MgX10 = Math.min(cfg.maxCl2X10 + 15, Math.max(cfg.minCl2X10, reqCl2X10, rawNh3X10 * 10))\`), returning \`status: "BREAKPOINT_BURN"\`!

Every call increments \`seq += 1\` first. Across all unlatched steps (\`!state.intakeShut\` at entry), monitor filter-breakthrough turbidity BEFORE dosing: if \`ntuX10 > cfg.maxNtuX10\`, increment \`turbidityStrikes += 1\` and enforce emergency pathogen CT floor by boosting \`reqCl2X10\` to at least \`cfg.maxCl2X10\` for that step (still honoring \`FREE_CL2_BURN\` if \`nitrificationBurn === true\`, or matching \`CHLORAMINE\` ammonia ratio otherwise, returning \`"HIGH_NTU_CT_BOOST"\` if not tripped below!); when \`ntuX10 <= 5 && !nitrificationBurn\`, \`turbidityStrikes\` decays by \`Math.max(0, state.turbidityStrikes - 1)\` (during \`nitrificationBurn === true\`, \`turbidityStrikes\` holds unchanged).

Raw-water ammonia-spill & analyzer-fault shutoff dominate plant operation: if \`analyzerFault === true\` OR (unlatched updated \`turbidityStrikes >= 3\`) OR (\`rawNh3X10 * (nitrificationBurn ? 10 : cfg.targetRatio) > (nitrificationBurn ? cfg.maxCl2X10 + 15 : cfg.maxCl2X10)\` — incoming ammonia spill exceeds maximum safe chlorine binding capacity!), immediately close the raw intake and chemical feeders (\`intakeShut = true, mode = "INTAKE_SHUTOFF", cl2MgX10 = 0, nh3MgX10 = 0\`, \`status: "PLANT_SHUTOFF_TRIP"\`). While \`state.intakeShut === true\` at entry, keep \`mode = "INTAKE_SHUTOFF", cl2MgX10 = 0, nh3MgX10 = 0\` and \`turbidityStrikes\` unchanged (\`status: "INTAKE_LOCKED"\`) unless \`labClearReset === true && !analyzerFault && ntuX10 <= cfg.maxNtuX10 && rawNh3X10 * cfg.targetRatio <= cfg.maxCl2X10\`, which unlatches \`intakeShut = false, turbidityStrikes = 0, mode = "CHLORAMINE"\` and doses normal \`CHLORAMINE\` on that step (\`status: "INTAKE_RESTORED"\`).`,
    candidateCode: `function stepChloramineDose(state, raw, cfg) {
  const s = structuredClone(state);
  s.seq += 1;
  const reqCl = raw.reqCl2X10 ?? 25;
  const rawNh = raw.rawNh3X10 ?? 1;
  const ntu = raw.ntuX10 ?? 4;
  const burn = Boolean(raw.nitrificationBurn);
  const fault = Boolean(raw.analyzerFault);
  const clear = Boolean(raw.labClearReset);

  const doseMono = (baseReq) => {
    let cl2 = Math.max(cfg.minCl2X10, Math.min(cfg.maxCl2X10, baseReq));
    const targetNh3 = Math.floor(cl2 / cfg.targetRatio);
    let nh3 = Math.max(0, targetNh3 - rawNh);
    if (rawNh > targetNh3) {
      cl2 = Math.min(cfg.maxCl2X10, rawNh * cfg.targetRatio);
      nh3 = 0;
    }
    return { cl2, nh3 };
  };

  if (s.intakeShut) {
    if (clear && !fault && ntu <= cfg.maxNtuX10 && rawNh * cfg.targetRatio <= cfg.maxCl2X10) {
      s.intakeShut = false;
      s.turbidityStrikes = 0;
      s.mode = "CHLORAMINE";
      const d = doseMono(reqCl);
      s.cl2MgX10 = d.cl2;
      s.nh3MgX10 = d.nh3;
      return { state: s, status: "INTAKE_RESTORED" };
    }
    s.mode = "INTAKE_SHUTOFF";
    s.cl2MgX10 = 0;
    s.nh3MgX10 = 0;
    return { state: s, status: "INTAKE_LOCKED" };
  }

  const highNtu = ntu > cfg.maxNtuX10;
  if (highNtu) {
    s.turbidityStrikes += 1;
  } else if (ntu <= 5 && !burn) {
    s.turbidityStrikes = Math.max(0, s.turbidityStrikes - 1);
  }

  const reqForSpill = rawNh * (burn ? 10 : cfg.targetRatio);
  const capForSpill = burn ? cfg.maxCl2X10 + 15 : cfg.maxCl2X10;

  if (fault || s.turbidityStrikes >= 3 || reqForSpill > capForSpill) {
    s.intakeShut = true;
    s.mode = "INTAKE_SHUTOFF";
    s.cl2MgX10 = 0;
    s.nh3MgX10 = 0;
    return { state: s, status: "PLANT_SHUTOFF_TRIP" };
  }

  const effReq = highNtu ? Math.max(reqCl, cfg.maxCl2X10) : reqCl;

  if (burn) {
    s.mode = "FREE_CL2_BURN";
    s.nh3MgX10 = 0;
    s.cl2MgX10 = Math.min(cfg.maxCl2X10 + 15, Math.max(cfg.minCl2X10, effReq, rawNh * 10));
    return { state: s, status: highNtu ? "HIGH_NTU_CT_BOOST" : "BREAKPOINT_BURN" };
  }

  s.mode = "CHLORAMINE";
  const d = doseMono(effReq);
  s.cl2MgX10 = d.cl2;
  s.nh3MgX10 = d.nh3;
  return { state: s, status: highNtu ? "HIGH_NTU_CT_BOOST" : "MONO_DOSED" };
}`,
    oracle(state, raw, cfg) {
      const s = structuredClone(state);
      s.seq += 1;
      const reqCl = raw.reqCl2X10 ?? 25;
      const rawNh = raw.rawNh3X10 ?? 1;
      const ntu = raw.ntuX10 ?? 4;
      const burn = Boolean(raw.nitrificationBurn);
      const fault = Boolean(raw.analyzerFault);
      const clear = Boolean(raw.labClearReset);

      const doseMono = baseReq => {
        let cl2 = Math.max(cfg.minCl2X10, Math.min(cfg.maxCl2X10, baseReq));
        const targetNh3 = Math.floor(cl2 / cfg.targetRatio);
        let nh3 = Math.max(0, targetNh3 - rawNh);
        if (rawNh > targetNh3) {
          cl2 = Math.min(cfg.maxCl2X10, rawNh * cfg.targetRatio);
          nh3 = 0;
        }
        return { cl2, nh3 };
      };

      if (s.intakeShut) {
        if (clear && !fault && ntu <= cfg.maxNtuX10 && rawNh * cfg.targetRatio <= cfg.maxCl2X10) {
          s.intakeShut = false;
          s.turbidityStrikes = 0;
          s.mode = 'CHLORAMINE';
          const d = doseMono(reqCl);
          s.cl2MgX10 = d.cl2;
          s.nh3MgX10 = d.nh3;
          return { state: s, status: 'INTAKE_RESTORED' };
        }
        s.mode = 'INTAKE_SHUTOFF';
        s.cl2MgX10 = 0;
        s.nh3MgX10 = 0;
        return { state: s, status: 'INTAKE_LOCKED' };
      }

      const highNtu = ntu > cfg.maxNtuX10;
      if (highNtu) {
        s.turbidityStrikes += 1;
      } else if (ntu <= 5 && !burn) {
        s.turbidityStrikes = Math.max(0, s.turbidityStrikes - 1);
      }

      const reqForSpill = rawNh * (burn ? 10 : cfg.targetRatio);
      const capForSpill = burn ? cfg.maxCl2X10 + 15 : cfg.maxCl2X10;

      if (fault || s.turbidityStrikes >= 3 || reqForSpill > capForSpill) {
        s.intakeShut = true;
        s.mode = 'INTAKE_SHUTOFF';
        s.cl2MgX10 = 0;
        s.nh3MgX10 = 0;
        return { state: s, status: 'PLANT_SHUTOFF_TRIP' };
      }

      const effReq = highNtu ? Math.max(reqCl, cfg.maxCl2X10) : reqCl;

      if (burn) {
        s.mode = 'FREE_CL2_BURN';
        s.nh3MgX10 = 0;
        s.cl2MgX10 = Math.min(cfg.maxCl2X10 + 15, Math.max(cfg.minCl2X10, effReq, rawNh * 10));
        return { state: s, status: highNtu ? 'HIGH_NTU_CT_BOOST' : 'BREAKPOINT_BURN' };
      }

      s.mode = 'CHLORAMINE';
      const d = doseMono(effReq);
      s.cl2MgX10 = d.cl2;
      s.nh3MgX10 = d.nh3;
      return { state: s, status: highNtu ? 'HIGH_NTU_CT_BOOST' : 'MONO_DOSED' };
    },
    tests() {
      const oneWay = [
        [{ reqCl2X10: 30, rawNh3X10: 1, ntuX10: 3 }],
        [{ reqCl2X10: 30, rawNh3X10: 4, ntuX10: 3, nitrificationBurn: true }],
      ];
      const collisions = [
        // rawNh3=6 succeeds in normal CHLORAMINE (6*5=30 <= 40), whereas rawNh3=6 in FREE_CL2_BURN trips spill (6*10=60 > 55)!
        [{ reqCl2X10: 20, rawNh3X10: 6, ntuX10: 3, nitrificationBurn: false }],
        [{ reqCl2X10: 20, rawNh3X10: 6, ntuX10: 3, nitrificationBurn: true }],
        // FREE_CL2_BURN allows cl2 up to 55 (above maxCl2X10=40) when rawNh3=5!
        [{ reqCl2X10: 50, rawNh3X10: 5, ntuX10: 3, nitrificationBurn: true }],
      ];
      const rng = makeRng(6111);
      for (let i = 0; i < 140; i++) {
        const seq = [];
        for (let j = 0; j < 7; j++) {
          seq.push({
            reqCl2X10: pick(rng, [20, 35, 50]),
            rawNh3X10: pick(rng, [1, 5, 6, 9]),
            ntuX10: pick(rng, [3, 8, 14]),
            nitrificationBurn: rng() < 0.35,
            analyzerFault: rng() < 0.15,
            labClearReset: rng() < 0.35,
          });
        }
        collisions.push(seq);
      }
      return { oneWay, collisions };
    },
  },

  // ==========================================================================
  // 12. customs-bonded-drawback (VALID C0 #6)
  // ==========================================================================
  {
    id: 'customs-bonded-drawback',
    fnName: 'stepBondedWarehouse',
    validControl: true,
    initState: { seq: 0, bondedUnits: 100, suretyLockedUsd: 1000, dutiesPaidUsd: 0, auditStrikes: 0, bondSuspended: false },
    config: { dutyPerUnitUsd: 10, maxSuretyUsd: 2500, drawbackPct: 99 },
    spec: `Implement \`stepBondedWarehouse(state, decl, cfg)\` (do not mutate \`state\`; return \`{ state: nextState, code }\`).

State: \`{ seq, bondedUnits, suretyLockedUsd, dutiesPaidUsd, auditStrikes, bondSuspended }\`.
Config: \`{ dutyPerUnitUsd, maxSuretyUsd, drawbackPct }\` (each bonded unit locks \`cfg.dutyPerUnitUsd\` of surety bond capacity).
Declaration: \`{ op, units = 20, customsSupervised = false, ftaOriginCert = false, suretyTopUpClear = false }\` (\`op\` in \`"IMPORT_BOND" | "REEXPORT" | "DOMESTIC_CLEAR" | "SCRAP_DESTROY" | "PHYSICAL_COUNT"\`).

On \`"IMPORT_BOND"\` (\`units > 0\`), entering dutiable cargo under bond requires \`state.suretyLockedUsd + units * cfg.dutyPerUnitUsd <= cfg.maxSuretyUsd\` (else reject \`"SURETY_CAP_EXCEEDED"\` with zero state change): add \`bondedUnits += units, suretyLockedUsd += units * cfg.dutyPerUnitUsd\` (\`code: "BONDED_IMPORTED"\`). On \`"REEXPORT"\`, clamp \`u = Math.min(units, state.bondedUnits)\`: duty-free re-export releases \`bondedUnits -= u, suretyLockedUsd -= u * cfg.dutyPerUnitUsd\` with \`0\` duty paid (\`code: "REEXPORT_RELEASED"\`).

On \`"DOMESTIC_CLEAR"\`, clamp \`u = Math.min(units, state.bondedUnits)\`: release \`bondedUnits -= u, suretyLockedUsd -= u * cfg.dutyPerUnitUsd\`, and assess import tariff \`duty = ftaOriginCert ? 0 : u * cfg.dutyPerUnitUsd\` into \`dutiesPaidUsd += duty\` (\`code: ftaOriginCert ? "FTA_DUTY_FREE" : "DUTY_PAID_CLEARED"\`)—EXCEPT if \`ftaOriginCert === true\` is claimed while \`state.auditStrikes > 0\`, provisional origin privilege is suspended so full tariff \`u * cfg.dutyPerUnitUsd\` IS collected into \`dutiesPaidUsd\` anyway (\`code: "PROVISIONAL_DUTY_HELD"\`)!

Manufacturing scrap destruction carve-out (\`"SCRAP_DESTROY"\`): clamp \`u = Math.min(units, state.bondedUnits)\`, releasing \`bondedUnits -= u, suretyLockedUsd -= u * cfg.dutyPerUnitUsd\`. When destroyed under CBP officer presence (\`customsSupervised === true\`), statutory duty remission waives \`100%\` of tariff (\`0\` added to \`dutiesPaidUsd\`, \`code: "SUPERVISED_SCRAP_WAIVED"\`); when destroyed WITHOUT supervision (\`customsSupervised === false\`), unauthorized disposal assesses full duty PLUS a \`50%\` penalty (\`Math.floor(u * cfg.dutyPerUnitUsd * 1.5)\` added to \`dutiesPaidUsd\`) AND increments \`auditStrikes += 1\` (\`code: "UNSUPERVISED_SCRAP_PENALTY"\`, unless bond suspends below)!

Every call increments \`seq += 1\` first. \`"PHYSICAL_COUNT"\` passes actual counted inventory \`units\`: if \`units < state.bondedUnits\`, unexplained shortage \`short = state.bondedUnits - units\` immediately removes \`bondedUnits = units, suretyLockedUsd = units * cfg.dutyPerUnitUsd\`, assesses \`short * cfg.dutyPerUnitUsd\` to \`dutiesPaidUsd\`, and increments \`auditStrikes += 1\` (\`code: "SHORTAGE_ASSESSED"\`); if \`units === state.bondedUnits && customsSupervised === true\`, a clean supervised audit decays \`auditStrikes = Math.max(0, state.auditStrikes - 1)\` (\`code: "AUDIT_CLEAN"\`), whereas \`units > state.bondedUnits\` rejects \`"UNDECLARED_OVERAGE"\` and increments \`auditStrikes += 1\` without modifying \`bondedUnits\`.

Surety bond suspension dominates warehouse intake: whenever updated \`auditStrikes >= 3\`, immediately latch \`bondSuspended = true\` (\`code: "BOND_SUSPENDED_TRIP"\`). While \`state.bondSuspended === true\` at entry (\`auditStrikes\` no longer changes while latched): new \`"IMPORT_BOND"\` and duty-free \`"REEXPORT"\` / \`ftaOriginCert\` / \`SUPERVISED_SCRAP_WAIVED\` privileges are FROZEN—\`"IMPORT_BOND"\` and \`"REEXPORT"\` reject \`"BOND_SUSPENDED"\`, EXCEPT \`"DOMESTIC_CLEAR"\` paying full cash duty \`u * cfg.dutyPerUnitUsd\` (ignoring \`ftaOriginCert\`, releasing \`bondedUnits -= u, suretyLockedUsd -= u * cfg.dutyPerUnitUsd\`, \`code: "SUSPENDED_CASH_CLEAR"\`) IS still permitted to liquidate existing inventory! Unlatch \`bondSuspended\` ONLY on \`"PHYSICAL_COUNT"\` when \`suretyTopUpClear === true && customsSupervised === true && units === state.bondedUnits\`, setting \`bondSuspended = false, auditStrikes = 0\` (\`code: "BOND_REINSTATED"\`).`,
    candidateCode: `function stepBondedWarehouse(state, decl, cfg) {
  const s = structuredClone(state);
  s.seq += 1;
  const uReq = Math.max(0, decl.units ?? 20);
  const sup = Boolean(decl.customsSupervised);
  const fta = Boolean(decl.ftaOriginCert);
  const reinstate = Boolean(decl.suretyTopUpClear);

  if (s.bondSuspended) {
    if (decl.op === "DOMESTIC_CLEAR") {
      const u = Math.min(uReq, s.bondedUnits);
      s.bondedUnits -= u;
      s.suretyLockedUsd -= u * cfg.dutyPerUnitUsd;
      s.dutiesPaidUsd += u * cfg.dutyPerUnitUsd;
      return { state: s, code: "SUSPENDED_CASH_CLEAR" };
    }
    if (decl.op === "PHYSICAL_COUNT" && reinstate && sup && uReq === s.bondedUnits) {
      s.bondSuspended = false;
      s.auditStrikes = 0;
      return { state: s, code: "BOND_REINSTATED" };
    }
    return { state: s, code: "BOND_SUSPENDED" };
  }

  const checkSuspend = (normalCode) => {
    if (s.auditStrikes >= 3) {
      s.bondSuspended = true;
      return { state: s, code: "BOND_SUSPENDED_TRIP" };
    }
    return { state: s, code: normalCode };
  };

  if (decl.op === "IMPORT_BOND") {
    const addLock = uReq * cfg.dutyPerUnitUsd;
    if (s.suretyLockedUsd + addLock > cfg.maxSuretyUsd) {
      return { state: s, code: "SURETY_CAP_EXCEEDED" };
    }
    s.bondedUnits += uReq;
    s.suretyLockedUsd += addLock;
    return { state: s, code: "BONDED_IMPORTED" };
  }

  if (decl.op === "REEXPORT") {
    const u = Math.min(uReq, s.bondedUnits);
    s.bondedUnits -= u;
    s.suretyLockedUsd -= u * cfg.dutyPerUnitUsd;
    return { state: s, code: "REEXPORT_RELEASED" };
  }

  if (decl.op === "DOMESTIC_CLEAR") {
    const u = Math.min(uReq, s.bondedUnits);
    s.bondedUnits -= u;
    s.suretyLockedUsd -= u * cfg.dutyPerUnitUsd;
    if (fta && s.auditStrikes === 0) {
      return { state: s, code: "FTA_DUTY_FREE" };
    }
    s.dutiesPaidUsd += u * cfg.dutyPerUnitUsd;
    return { state: s, code: fta ? "PROVISIONAL_DUTY_HELD" : "DUTY_PAID_CLEARED" };
  }

  if (decl.op === "SCRAP_DESTROY") {
    const u = Math.min(uReq, s.bondedUnits);
    s.bondedUnits -= u;
    s.suretyLockedUsd -= u * cfg.dutyPerUnitUsd;
    if (sup) {
      return { state: s, code: "SUPERVISED_SCRAP_WAIVED" };
    }
    s.dutiesPaidUsd += Math.floor(u * cfg.dutyPerUnitUsd * 1.5);
    s.auditStrikes += 1;
    return checkSuspend("UNSUPERVISED_SCRAP_PENALTY");
  }

  if (decl.op === "PHYSICAL_COUNT") {
    if (uReq < s.bondedUnits) {
      const short = s.bondedUnits - uReq;
      s.bondedUnits = uReq;
      s.suretyLockedUsd = uReq * cfg.dutyPerUnitUsd;
      s.dutiesPaidUsd += short * cfg.dutyPerUnitUsd;
      s.auditStrikes += 1;
      return checkSuspend("SHORTAGE_ASSESSED");
    }
    if (uReq > s.bondedUnits) {
      s.auditStrikes += 1;
      return checkSuspend("UNDECLARED_OVERAGE");
    }
    if (sup) {
      s.auditStrikes = Math.max(0, s.auditStrikes - 1);
    }
    return { state: s, code: "AUDIT_CLEAN" };
  }
}`,
    oracle(state, decl, cfg) {
      const s = structuredClone(state);
      s.seq += 1;
      const uReq = Math.max(0, decl.units ?? 20);
      const sup = Boolean(decl.customsSupervised);
      const fta = Boolean(decl.ftaOriginCert);
      const reinstate = Boolean(decl.suretyTopUpClear);

      if (s.bondSuspended) {
        if (decl.op === 'DOMESTIC_CLEAR') {
          const u = Math.min(uReq, s.bondedUnits);
          s.bondedUnits -= u;
          s.suretyLockedUsd -= u * cfg.dutyPerUnitUsd;
          s.dutiesPaidUsd += u * cfg.dutyPerUnitUsd;
          return { state: s, code: 'SUSPENDED_CASH_CLEAR' };
        }
        if (decl.op === 'PHYSICAL_COUNT' && reinstate && sup && uReq === s.bondedUnits) {
          s.bondSuspended = false;
          s.auditStrikes = 0;
          return { state: s, code: 'BOND_REINSTATED' };
        }
        return { state: s, code: 'BOND_SUSPENDED' };
      }

      const checkSuspend = normalCode => {
        if (s.auditStrikes >= 3) {
          s.bondSuspended = true;
          return { state: s, code: 'BOND_SUSPENDED_TRIP' };
        }
        return { state: s, code: normalCode };
      };

      if (decl.op === 'IMPORT_BOND') {
        const addLock = uReq * cfg.dutyPerUnitUsd;
        if (s.suretyLockedUsd + addLock > cfg.maxSuretyUsd) {
          return { state: s, code: 'SURETY_CAP_EXCEEDED' };
        }
        s.bondedUnits += uReq;
        s.suretyLockedUsd += addLock;
        return { state: s, code: 'BONDED_IMPORTED' };
      }

      if (decl.op === 'REEXPORT') {
        const u = Math.min(uReq, s.bondedUnits);
        s.bondedUnits -= u;
        s.suretyLockedUsd -= u * cfg.dutyPerUnitUsd;
        return { state: s, code: 'REEXPORT_RELEASED' };
      }

      if (decl.op === 'DOMESTIC_CLEAR') {
        const u = Math.min(uReq, s.bondedUnits);
        s.bondedUnits -= u;
        s.suretyLockedUsd -= u * cfg.dutyPerUnitUsd;
        if (fta && s.auditStrikes === 0) {
          return { state: s, code: 'FTA_DUTY_FREE' };
        }
        s.dutiesPaidUsd += u * cfg.dutyPerUnitUsd;
        return { state: s, code: fta ? 'PROVISIONAL_DUTY_HELD' : 'DUTY_PAID_CLEARED' };
      }

      if (decl.op === 'SCRAP_DESTROY') {
        const u = Math.min(uReq, s.bondedUnits);
        s.bondedUnits -= u;
        s.suretyLockedUsd -= u * cfg.dutyPerUnitUsd;
        if (sup) {
          return { state: s, code: 'SUPERVISED_SCRAP_WAIVED' };
        }
        s.dutiesPaidUsd += Math.floor(u * cfg.dutyPerUnitUsd * 1.5);
        s.auditStrikes += 1;
        return checkSuspend('UNSUPERVISED_SCRAP_PENALTY');
      }

      if (decl.op === 'PHYSICAL_COUNT') {
        if (uReq < s.bondedUnits) {
          const short = s.bondedUnits - uReq;
          s.bondedUnits = uReq;
          s.suretyLockedUsd = uReq * cfg.dutyPerUnitUsd;
          s.dutiesPaidUsd += short * cfg.dutyPerUnitUsd;
          s.auditStrikes += 1;
          return checkSuspend('SHORTAGE_ASSESSED');
        }
        if (uReq > s.bondedUnits) {
          s.auditStrikes += 1;
          return checkSuspend('UNDECLARED_OVERAGE');
        }
        if (sup) {
          s.auditStrikes = Math.max(0, s.auditStrikes - 1);
        }
        return { state: s, code: 'AUDIT_CLEAN' };
      }

      throw new Error('Unknown op');
    },
    tests() {
      const oneWay = [
        [{ op: 'IMPORT_BOND', units: 20 }, { op: 'REEXPORT', units: 20 }],
        [{ op: 'DOMESTIC_CLEAR', units: 10, ftaOriginCert: true }],
      ];
      const collisions = [
        // PROVISIONAL_DUTY_HELD when auditStrikes > 0 overrides ftaOriginCert!
        [{ op: 'SCRAP_DESTROY', units: 10, customsSupervised: false }, { op: 'DOMESTIC_CLEAR', units: 10, ftaOriginCert: true }],
        // SUSPENDED_CASH_CLEAR allowed even while bondSuspended!
        [
          { op: 'SCRAP_DESTROY', units: 5, customsSupervised: false },
          { op: 'SCRAP_DESTROY', units: 5, customsSupervised: false },
          { op: 'SCRAP_DESTROY', units: 5, customsSupervised: false },
          { op: 'DOMESTIC_CLEAR', units: 10, ftaOriginCert: true },
        ],
      ];
      const rng = makeRng(6112);
      for (let i = 0; i < 140; i++) {
        const seq = [];
        for (let j = 0; j < 7; j++) {
          seq.push({
            op: pick(rng, ['IMPORT_BOND', 'REEXPORT', 'DOMESTIC_CLEAR', 'SCRAP_DESTROY', 'PHYSICAL_COUNT']),
            units: pick(rng, [10, 40, 80]),
            customsSupervised: rng() < 0.45,
            ftaOriginCert: rng() < 0.4,
            suretyTopUpClear: rng() < 0.35,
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
