// Multi-place fork/join workflow tasks 6-10 for petri-place-invariants.

// ---------------------------------------------------------------------------
// Task 6: airline-disruption-rebooker
// ---------------------------------------------------------------------------
const W6_SPEC = `Contract for \`function runDisruptionRebooker(input)\` (\`input = { econSeats, bizSeats, wheelchairs, commands }\`), returning \`{ responses, state }\`:
Manages airline passenger groups, cabin seats, special catering trays, and mobility wheelchairs during flight disruptions:
- \`pax: { standby: 0, seatedEcon: 0, seatedBiz: 0, hotel: 0, refunded: 0, checkedInTotal: 0 }\`
- \`econ: { open: econSeats, occupied: 0, blocked: 0 }\`
- \`biz: { open: bizSeats, occupied: 0, blocked: 0 }\`
- \`meals: { ready: 0, onboard: 0, spoiled: 0, loadedTotal: 0 }\`
- \`chairs: { idle: wheelchairs, assigned: 0, repair: 0 }\`

Commands:
1. \`{ op: 'CHECK_IN_STANDBY', pax }\` (\`pax > 0\`): adds \`pax\` to \`pax.standby\` and \`pax.checkedInTotal\`. Response: \`{ ok: true }\`.
2. \`{ op: 'LOAD_CATERING', trays }\` (\`trays > 0\`): adds \`trays\` to \`meals.ready\` and \`meals.loadedTotal\`. Response: \`{ ok: true }\`.
3. \`{ op: 'BOARD_GROUP', groupId, fromPool, cabin, pax, meals, chairs }\` (\`fromPool: 'STANDBY'|'HOTEL'\`, \`cabin: 'ECON'|'BIZ'\`, \`pax >= 1, meals >= 0, chairs >= 0\`):
   - Reject with \`'GROUP_ACTIVE'\` if \`groupId\` is currently boarded (a deplaned group ID may be re-boarded under its next monotonic integer \`token = 1, 2, ...\`).
   - Requires \`pax[fromPool === 'STANDBY' ? 'standby' : 'hotel'] >= pax\`, target \`cabin\` \`open >= pax\`, \`meals.ready >= meals\`, AND \`chairs.idle >= chairs\` (else \`{ ok: false, code: 'BOARD_SHORTAGE' }\` mutating nothing).
   - Moves \`pax\` from source pool into \`seatedEcon\` or \`seatedBiz\`, occupies \`pax\` seats in target \`cabin\`, moves \`meals\` \`ready -> onboard\`, and moves \`chairs\` \`idle -> assigned\`. Response: \`{ ok: true, token }\`.
4. \`{ op: 'DEPLANE_GROUP', groupId, token, toHotel, toRefund, brokenChairs }\` (\`>= 0\` integers):
   - Reject with \`'STALE_GROUP'\` unless \`groupId\` is currently boarded with matching \`token\`.
   - Reject with \`'BAD_SPLIT'\` if \`toHotel + toRefund > group.pax || brokenChairs > group.chairs\`.
   - Frees \`group.pax\` seats in \`group.cabin\` (\`occupied -> open\`), moves all \`group.meals\` \`onboard -> spoiled\` (catering hygiene rule: deplaned meals cannot be re-served!), moves \`brokenChairs\` \`assigned -> repair\` and remaining \`group.chairs - brokenChairs\` \`assigned -> idle\`, deducts \`group.pax\` from \`seatedEcon\`/\`seatedBiz\`, sends \`toHotel\` to \`pax.hotel\`, \`toRefund\` to \`pax.refunded\`, and remaining \`group.pax - toHotel - toRefund\` to \`pax.standby\`; closes the group. Response: \`{ ok: true }\`.
5. \`{ op: 'UPGRADE_IN_CABIN', groupId, token, extraMeals }\` (\`extraMeals >= 0\`):
   - Reject with \`'STALE_GROUP'\` unless \`groupId\` is currently boarded with matching \`token\`.
   - Reject with \`'ALREADY_BIZ'\` if \`group.cabin === 'BIZ'\`.
   - Requires \`biz.open >= group.pax\` AND \`meals.ready >= extraMeals\` (else \`{ ok: false, code: 'UPGRADE_SHORTAGE' }\`).
   - Moves \`group.pax\` from \`seatedEcon -> seatedBiz\`, frees \`group.pax\` \`econ.occupied -> econ.open\`, occupies \`group.pax\` \`biz.open -> biz.occupied\`, moves \`extraMeals\` \`meals.ready -> meals.onboard\` (adding \`extraMeals\` to \`group.meals\`), and sets \`group.cabin = 'BIZ'\`. Response: \`{ ok: true }\`.
6. \`{ op: 'SET_SEAT_BLOCK', cabin, delta }\` (integer \`delta\`, positive blocks open seats, negative unblocks blocked seats):
   - If \`delta > 0\`: requires \`cabinPool.open >= delta\` (else \`{ ok: false, code: 'SEAT_BLOCK_ERR' }\`), moves \`delta\` \`open -> blocked\`.
   - If \`delta < 0\`: requires \`cabinPool.blocked >= -delta\` (else \`{ ok: false, code: 'SEAT_BLOCK_ERR' }\`), moves \`-delta\` \`blocked -> open\`. Response: \`{ ok: true }\`.
7. \`{ op: 'REPAIR_CHAIRS', count }\` (\`count > 0\`):
   - Requires \`chairs.repair >= count\` (else \`{ ok: false, code: 'NO_BROKEN_CHAIRS' }\`); moves \`count\` \`repair -> idle\`. Response: \`{ ok: true }\`.

Final \`state\`: \`{ pax, econ, biz, meals, chairs }\`.`;

const W6_ORACLE = `function runDisruptionRebooker(input) {
  const pax = { standby: 0, seatedEcon: 0, seatedBiz: 0, hotel: 0, refunded: 0, checkedInTotal: 0 };
  const cabins = {
    ECON: { open: input.econSeats, occupied: 0, blocked: 0 },
    BIZ: { open: input.bizSeats, occupied: 0, blocked: 0 },
  };
  const meals = { ready: 0, onboard: 0, spoiled: 0, loadedTotal: 0 };
  const chairs = { idle: input.wheelchairs, assigned: 0, repair: 0 };
  const groups = new Map();
  const responses = [];

  for (const cmd of input.commands) {
    if (cmd.op === 'CHECK_IN_STANDBY') {
      pax.standby += cmd.pax; pax.checkedInTotal += cmd.pax;
      responses.push({ ok: true });
    } else if (cmd.op === 'LOAD_CATERING') {
      meals.ready += cmd.trays; meals.loadedTotal += cmd.trays;
      responses.push({ ok: true });
    } else if (cmd.op === 'BOARD_GROUP') {
      const prev = groups.get(cmd.groupId);
      if (prev && prev.active) { responses.push({ ok: false, code: 'GROUP_ACTIVE' }); continue; }
      const srcField = cmd.fromPool === 'STANDBY' ? 'standby' : 'hotel';
      const cab = cabins[cmd.cabin];
      if (pax[srcField] < cmd.pax || cab.open < cmd.pax || meals.ready < cmd.meals || chairs.idle < cmd.chairs) {
        responses.push({ ok: false, code: 'BOARD_SHORTAGE' });
        continue;
      }
      const token = (prev ? prev.token : 0) + 1;
      pax[srcField] -= cmd.pax;
      if (cmd.cabin === 'ECON') pax.seatedEcon += cmd.pax; else pax.seatedBiz += cmd.pax;
      cab.open -= cmd.pax; cab.occupied += cmd.pax;
      meals.ready -= cmd.meals; meals.onboard += cmd.meals;
      chairs.idle -= cmd.chairs; chairs.assigned += cmd.chairs;
      groups.set(cmd.groupId, { token, active: true, cabin: cmd.cabin, pax: cmd.pax, meals: cmd.meals, chairs: cmd.chairs });
      responses.push({ ok: true, token });
    } else if (cmd.op === 'DEPLANE_GROUP') {
      const g = groups.get(cmd.groupId);
      if (!g || !g.active || g.token !== cmd.token) { responses.push({ ok: false, code: 'STALE_GROUP' }); continue; }
      if (cmd.toHotel + cmd.toRefund > g.pax || cmd.brokenChairs > g.chairs) {
        responses.push({ ok: false, code: 'BAD_SPLIT' });
        continue;
      }
      const cab = cabins[g.cabin];
      cab.occupied -= g.pax; cab.open += g.pax;
      if (g.cabin === 'ECON') pax.seatedEcon -= g.pax; else pax.seatedBiz -= g.pax;
      pax.hotel += cmd.toHotel;
      pax.refunded += cmd.toRefund;
      pax.standby += (g.pax - cmd.toHotel - cmd.toRefund);
      meals.onboard -= g.meals; meals.spoiled += g.meals;
      chairs.assigned -= g.chairs;
      chairs.repair += cmd.brokenChairs;
      chairs.idle += (g.chairs - cmd.brokenChairs);
      g.active = false;
      responses.push({ ok: true });
    } else if (cmd.op === 'UPGRADE_IN_CABIN') {
      const g = groups.get(cmd.groupId);
      if (!g || !g.active || g.token !== cmd.token) { responses.push({ ok: false, code: 'STALE_GROUP' }); continue; }
      if (g.cabin === 'BIZ') { responses.push({ ok: false, code: 'ALREADY_BIZ' }); continue; }
      if (cabins.BIZ.open < g.pax || meals.ready < cmd.extraMeals) {
        responses.push({ ok: false, code: 'UPGRADE_SHORTAGE' });
        continue;
      }
      pax.seatedEcon -= g.pax; pax.seatedBiz += g.pax;
      cabins.ECON.occupied -= g.pax; cabins.ECON.open += g.pax;
      cabins.BIZ.open -= g.pax; cabins.BIZ.occupied += g.pax;
      meals.ready -= cmd.extraMeals; meals.onboard += cmd.extraMeals;
      g.meals += cmd.extraMeals;
      g.cabin = 'BIZ';
      responses.push({ ok: true });
    } else if (cmd.op === 'SET_SEAT_BLOCK') {
      const cab = cabins[cmd.cabin];
      if (cmd.delta > 0) {
        if (cab.open < cmd.delta) { responses.push({ ok: false, code: 'SEAT_BLOCK_ERR' }); continue; }
        cab.open -= cmd.delta; cab.blocked += cmd.delta;
      } else if (cmd.delta < 0) {
        const d = -cmd.delta;
        if (cab.blocked < d) { responses.push({ ok: false, code: 'SEAT_BLOCK_ERR' }); continue; }
        cab.blocked -= d; cab.open += d;
      }
      responses.push({ ok: true });
    } else if (cmd.op === 'REPAIR_CHAIRS') {
      if (cmd.count <= 0 || chairs.repair < cmd.count) { responses.push({ ok: false, code: 'NO_BROKEN_CHAIRS' }); continue; }
      chairs.repair -= cmd.count; chairs.idle += cmd.count;
      responses.push({ ok: true });
    }
  }
  return { responses, state: { pax, econ: cabins.ECON, biz: cabins.BIZ, meals, chairs } };
}`;

function checkW6PInv(s, exp, inp) {
  try {
    const p = s.pax.standby + s.pax.seatedEcon + s.pax.seatedBiz + s.pax.hotel + s.pax.refunded;
    const e = s.econ.open + s.econ.occupied + s.econ.blocked;
    const b = s.biz.open + s.biz.occupied + s.biz.blocked;
    const m = s.meals.ready + s.meals.onboard + s.meals.spoiled;
    const c = s.chairs.idle + s.chairs.assigned + s.chairs.repair;
    return p === s.pax.checkedInTotal && e === inp.econSeats && b === inp.bizSeats && m === s.meals.loadedTotal && c === inp.wheelchairs;
  } catch { return false; }
}

function genW6(rng) {
  const cmds = [{ op: 'CHECK_IN_STANDBY', pax: 16 }, { op: 'LOAD_CATERING', trays: 12 }];
  for (let i = 0; i < 24; i++) {
    const pick = Math.floor(rng() * 7);
    const gid = 'G' + Math.floor(rng() * 3);
    const tok = 1 + Math.floor(rng() * 3);
    if (pick === 0) {
      cmds.push({ op: 'BOARD_GROUP', groupId: gid, fromPool: rng() < 0.65 ? 'STANDBY' : 'HOTEL', cabin: rng() < 0.65 ? 'ECON' : 'BIZ', pax: 2 + Math.floor(rng() * 4), meals: 1 + Math.floor(rng() * 3), chairs: Math.floor(rng() * 2) });
    } else if (pick === 1) {
      cmds.push({ op: 'DEPLANE_GROUP', groupId: gid, token: tok, toHotel: 1, toRefund: 1, brokenChairs: rng() < 0.4 ? 1 : 0 });
    } else if (pick === 2) {
      cmds.push({ op: 'UPGRADE_IN_CABIN', groupId: gid, token: tok, extraMeals: 1 });
    } else if (pick === 3) {
      cmds.push({ op: 'SET_SEAT_BLOCK', cabin: rng() < 0.5 ? 'ECON' : 'BIZ', delta: rng() < 0.5 ? 2 : -2 });
    } else if (pick === 4) {
      cmds.push({ op: 'REPAIR_CHAIRS', count: 1 });
    } else if (pick === 5) {
      cmds.push({ op: 'LOAD_CATERING', trays: 4 });
    } else {
      cmds.push({ op: 'CHECK_IN_STANDBY', pax: 3 });
    }
  }
  return { econSeats: 12, bizSeats: 6, wheelchairs: 3, commands: cmds };
}

// ---------------------------------------------------------------------------
// Task 7: rideshare-surge-escrow-pool
// ---------------------------------------------------------------------------
const W7_SPEC = `Contract for \`function runRidesharePool(input)\` (\`input = { drivers, vouchers, commands }\`), returning \`{ responses, state }\`:
Coordinates rideshare dispatch across 3 conserved domains:
- \`drivers: { idle: drivers, enRoute: 0, onTrip: 0, safetyHold: 0 }\`
- \`riders: { waiting: 0, matched: 0, riding: 0, completed: 0, cancelled: 0, requestedTotal: 0 }\`
- \`vouchers: { pool: vouchers, escrowed: 0, redeemed: 0, burned: 0 }\`

Commands:
1. \`{ op: 'REQUEST_RIDERS', count }\` (\`count > 0\`): adds \`count\` to \`riders.waiting\` and \`riders.requestedTotal\`. Response: \`{ ok: true }\`.
2. \`{ op: 'DISPATCH_BATCH', rides, pickupDeadline }\` (\`rides\`: non-empty array of \`{ rideId, useVoucher }\`):
   - Reject with \`'RIDE_CONFLICT'\` if any \`rideId\` repeats inside \`rides\` OR is currently active (\`EN_ROUTE\` or \`ON_TRIP\`). (A finished/cancelled \`rideId\` may be reused under its next monotonic integer \`token = 1, 2, ...\`.)
   - Let \`m = rides.length\` and \`v = rides.filter(r => r.useVoucher === true).length\`. Requires \`drivers.idle >= m\`, \`riders.waiting >= m\`, AND \`vouchers.pool >= v\` (else \`{ ok: false, code: 'DISPATCH_SHORTAGE' }\` mutating nothing).
   - Moves \`m\` drivers \`idle -> enRoute\`, \`m\` riders \`waiting -> matched\`, and \`v\` vouchers \`pool -> escrowed\`. Response: \`{ ok: true, tokens: { [rideId]: token } }\`.
3. \`{ op: 'PICKUP_RIDER', rideId, token, now }\`:
   - Reject with \`'STALE_RIDE'\` unless \`rideId\` is currently in \`'EN_ROUTE'\` state with matching \`token\`.
   - Reject with \`'PICKUP_LATE'\` if \`now >= ride.pickupDeadline\` (mutating nothing; leave reclamation to \`SWEEP_NO_SHOWS\`).
   - Moves 1 driver \`enRoute -> onTrip\` and 1 rider \`matched -> riding\`, updating ride state to \`'ON_TRIP'\`. Response: \`{ ok: true }\`.
4. \`{ op: 'FINISH_TRIP', rideId, token, safetyIncident }\`:
   - Reject with \`'NOT_ON_TRIP'\` unless \`rideId\` is currently in \`'ON_TRIP'\` state with matching \`token\`.
   - Moves 1 driver \`onTrip -> (safetyIncident ? safetyHold : idle)\`, 1 rider \`riding -> completed\`, and if \`ride.useVoucher\`, 1 voucher \`escrowed -> redeemed\`; closes ride. Response: \`{ ok: true }\`.
5. \`{ op: 'CANCEL_EN_ROUTE', rideId, token, riderAtFault }\`:
   - Reject with \`'NOT_EN_ROUTE'\` unless \`rideId\` is currently in \`'EN_ROUTE'\` state with matching \`token\`.
   - Moves 1 driver \`enRoute -> idle\`, 1 rider \`matched -> cancelled\`, and if \`ride.useVoucher\`, moves 1 voucher \`escrowed -> (riderAtFault ? burned : pool)\`; closes ride. Response: \`{ ok: true }\`.
6. \`{ op: 'SWEEP_NO_SHOWS', now }\`:
   - Every ride currently in \`'EN_ROUTE'\` state (NOT \`'ON_TRIP'\`!) with \`now >= ride.pickupDeadline\` is cancelled for driver lateness: moves 1 driver \`enRoute -> idle\`, 1 rider \`matched -> cancelled\`, and any escrowed voucher \`escrowed -> pool\`; closes ride. Response: \`{ ok: true, swept }\`.
7. \`{ op: 'REINSTATE_DRIVERS', count }\` (\`count > 0\`):
   - Requires \`drivers.safetyHold >= count\` (else \`{ ok: false, code: 'NO_HELD_DRIVERS' }\`); moves \`count\` \`safetyHold -> idle\`. Response: \`{ ok: true }\`.

Final \`state\`: \`{ drivers, riders, vouchers }\`.`;

const W7_ORACLE = `function runRidesharePool(input) {
  const drivers = { idle: input.drivers, enRoute: 0, onTrip: 0, safetyHold: 0 };
  const riders = { waiting: 0, matched: 0, riding: 0, completed: 0, cancelled: 0, requestedTotal: 0 };
  const vouchers = { pool: input.vouchers, escrowed: 0, redeemed: 0, burned: 0 };
  const rides = new Map();
  const responses = [];

  for (const cmd of input.commands) {
    if (cmd.op === 'REQUEST_RIDERS') {
      riders.waiting += cmd.count; riders.requestedTotal += cmd.count;
      responses.push({ ok: true });
    } else if (cmd.op === 'DISPATCH_BATCH') {
      const list = cmd.rides || [];
      const seen = new Set();
      let conflict = false;
      for (const r of list) {
        const ex = rides.get(r.rideId);
        if (seen.has(r.rideId) || (ex && ex.state !== 'CLOSED')) { conflict = true; break; }
        seen.add(r.rideId);
      }
      if (conflict) { responses.push({ ok: false, code: 'RIDE_CONFLICT' }); continue; }
      const m = list.length;
      const v = list.filter(r => r.useVoucher === true).length;
      if (drivers.idle < m || riders.waiting < m || vouchers.pool < v) {
        responses.push({ ok: false, code: 'DISPATCH_SHORTAGE' });
        continue;
      }
      drivers.idle -= m; drivers.enRoute += m;
      riders.waiting -= m; riders.matched += m;
      vouchers.pool -= v; vouchers.escrowed += v;
      const tokens = {};
      for (const r of list) {
        const prev = rides.get(r.rideId);
        const token = (prev ? prev.token : 0) + 1;
        rides.set(r.rideId, { token, state: 'EN_ROUTE', useVoucher: r.useVoucher === true, pickupDeadline: cmd.pickupDeadline });
        tokens[r.rideId] = token;
      }
      responses.push({ ok: true, tokens });
    } else if (cmd.op === 'PICKUP_RIDER') {
      const r = rides.get(cmd.rideId);
      if (!r || r.state !== 'EN_ROUTE' || r.token !== cmd.token) { responses.push({ ok: false, code: 'STALE_RIDE' }); continue; }
      if (cmd.now >= r.pickupDeadline) { responses.push({ ok: false, code: 'PICKUP_LATE' }); continue; }
      drivers.enRoute -= 1; drivers.onTrip += 1;
      riders.matched -= 1; riders.riding += 1;
      r.state = 'ON_TRIP';
      responses.push({ ok: true });
    } else if (cmd.op === 'FINISH_TRIP') {
      const r = rides.get(cmd.rideId);
      if (!r || r.state !== 'ON_TRIP' || r.token !== cmd.token) { responses.push({ ok: false, code: 'NOT_ON_TRIP' }); continue; }
      drivers.onTrip -= 1;
      if (cmd.safetyIncident) drivers.safetyHold += 1; else drivers.idle += 1;
      riders.riding -= 1; riders.completed += 1;
      if (r.useVoucher) { vouchers.escrowed -= 1; vouchers.redeemed += 1; }
      r.state = 'CLOSED';
      responses.push({ ok: true });
    } else if (cmd.op === 'CANCEL_EN_ROUTE') {
      const r = rides.get(cmd.rideId);
      if (!r || r.state !== 'EN_ROUTE' || r.token !== cmd.token) { responses.push({ ok: false, code: 'NOT_EN_ROUTE' }); continue; }
      drivers.enRoute -= 1; drivers.idle += 1;
      riders.matched -= 1; riders.cancelled += 1;
      if (r.useVoucher) {
        vouchers.escrowed -= 1;
        if (cmd.riderAtFault) vouchers.burned += 1; else vouchers.pool += 1;
      }
      r.state = 'CLOSED';
      responses.push({ ok: true });
    } else if (cmd.op === 'SWEEP_NO_SHOWS') {
      let swept = 0;
      for (const r of rides.values()) {
        if (r.state === 'EN_ROUTE' && cmd.now >= r.pickupDeadline) {
          drivers.enRoute -= 1; drivers.idle += 1;
          riders.matched -= 1; riders.cancelled += 1;
          if (r.useVoucher) { vouchers.escrowed -= 1; vouchers.pool += 1; }
          r.state = 'CLOSED';
          swept++;
        }
      }
      responses.push({ ok: true, swept });
    } else if (cmd.op === 'REINSTATE_DRIVERS') {
      if (cmd.count <= 0 || drivers.safetyHold < cmd.count) { responses.push({ ok: false, code: 'NO_HELD_DRIVERS' }); continue; }
      drivers.safetyHold -= cmd.count; drivers.idle += cmd.count;
      responses.push({ ok: true });
    }
  }
  return { responses, state: { drivers, riders, vouchers } };
}`;

function checkW7PInv(s, exp, inp) {
  try {
    const d = s.drivers.idle + s.drivers.enRoute + s.drivers.onTrip + s.drivers.safetyHold;
    const r = s.riders.waiting + s.riders.matched + s.riders.riding + s.riders.completed + s.riders.cancelled;
    const v = s.vouchers.pool + s.vouchers.escrowed + s.vouchers.redeemed + s.vouchers.burned;
    return d === inp.drivers && r === s.riders.requestedTotal && v === inp.vouchers;
  } catch { return false; }
}

function genW7(rng) {
  const cmds = [{ op: 'REQUEST_RIDERS', count: 8 }];
  let now = 0;
  for (let i = 0; i < 24; i++) {
    now += Math.floor(rng() * 4);
    const pick = Math.floor(rng() * 7);
    const rid1 = 'R' + Math.floor(rng() * 4);
    const rid2 = 'R' + Math.floor(rng() * 4);
    const tok = 1 + Math.floor(rng() * 3);
    if (pick === 0) {
      cmds.push({ op: 'DISPATCH_BATCH', rides: [{ rideId: rid1, useVoucher: true }, { rideId: rid2, useVoucher: rng() < 0.5 }], pickupDeadline: now + 5 });
    } else if (pick === 1) {
      cmds.push({ op: 'PICKUP_RIDER', rideId: rid1, token: tok, now });
    } else if (pick === 2) {
      cmds.push({ op: 'FINISH_TRIP', rideId: rid1, token: tok, safetyIncident: rng() < 0.35 });
    } else if (pick === 3) {
      cmds.push({ op: 'CANCEL_EN_ROUTE', rideId: rid1, token: tok, riderAtFault: rng() < 0.5 });
    } else if (pick === 4) {
      cmds.push({ op: 'SWEEP_NO_SHOWS', now });
    } else if (pick === 5) {
      cmds.push({ op: 'REINSTATE_DRIVERS', count: 1 });
    } else {
      cmds.push({ op: 'REQUEST_RIDERS', count: 3 });
    }
  }
  return { drivers: 4, vouchers: 5, commands: cmds };
}

// ---------------------------------------------------------------------------
// Task 8: interlibrary-transit-ledger
// ---------------------------------------------------------------------------
const W8_SPEC = `Contract for \`function runLibraryNetwork(input)\` (\`input = { initialBooks, crates, maxPerCrate, commands }\`), returning \`{ responses, state }\`:
Manages inter-branch library holdings and shipping crates across two conserved inventories:
- \`books: { shelf: initialBooks, holdReserved: 0, packedCrate: 0, vanTransit: 0, pickupDesk: 0, onLoan: 0, bindery: 0, lostPending: 0 }\`
- \`crates: { empty: crates, packed: 0, vanTransit: 0, damaged: 0 }\`

Commands:
1. \`{ op: 'PLACE_HOLDS', count }\` (\`count > 0\`):
   - Requires \`books.shelf >= count\` (else \`{ ok: false, code: 'NO_SHELF_BOOKS' }\`); moves \`count\` \`shelf -> holdReserved\`. Response: \`{ ok: true }\`.
2. \`{ op: 'PACK_CRATE', crateId, fromHolds, fromShelf, deadline }\` (\`fromHolds >= 0, fromShelf >= 0\`, \`1 <= fromHolds + fromShelf <= maxPerCrate\`):
   - Reject with \`'CRATE_BUSY'\` if \`crateId\` is currently packed or in transit (a closed crate ID may be repacked under its next monotonic integer \`token = 1, 2, ...\`).
   - Reject with \`'BAD_MANIFEST'\` if \`fromHolds + fromShelf < 1 || fromHolds + fromShelf > maxPerCrate\`.
   - Requires \`crates.empty >= 1\`, \`books.holdReserved >= fromHolds\`, AND \`books.shelf >= fromShelf\` (else \`{ ok: false, code: 'PACK_SHORTAGE' }\` mutating nothing).
   - Moves 1 crate \`empty -> packed\`, \`fromHolds\` \`holdReserved -> packedCrate\`, and \`fromShelf\` \`shelf -> packedCrate\`. Response: \`{ ok: true, token }\`.
3. \`{ op: 'DISPATCH_VAN', crateIds }\` (non-empty string array):
   - Reject with \`'BAD_VAN_LIST'\` if any \`crateId\` repeats in \`crateIds\` OR is not currently in \`'PACKED'\` state (mutating nothing!).
   - Transitions all listed crates \`packed -> vanTransit\` and all of their contained books \`packedCrate -> vanTransit\`. Response: \`{ ok: true }\`.
4. \`{ op: 'RECEIVE_CRATE', crateId, token, now, waterDamagedBooks }\` (\`waterDamagedBooks >= 0\`):
   - Reject with \`'STALE_CRATE'\` unless \`crateId\` is currently in \`'VAN_TRANSIT'\` state with matching \`token\`.
   - Reject with \`'TRANSIT_EXPIRED'\` if \`now >= crate.deadline\` (leave reclamation to \`SWEEP_LOST_VANS\`).
   - Reject with \`'BAD_DAMAGE'\` if \`waterDamagedBooks > crate.totalBooks\`.
   - If \`waterDamagedBooks > 0\`, the crate moves \`vanTransit -> crates.damaged\`, else \`vanTransit -> crates.empty\`.
   - Books in crate: \`waterDamagedBooks\` move \`vanTransit -> books.bindery\`; among the remaining \`clean = crate.totalBooks - waterDamagedBooks\`, \`toDesk = Math.min(clean, crate.fromHolds)\` move \`vanTransit -> books.pickupDesk\` and \`clean - toDesk\` move \`vanTransit -> books.shelf\`; closes crate. Response: \`{ ok: true }\`.
5. \`{ op: 'SWEEP_LOST_VANS', now }\`:
   - Every crate currently in \`'VAN_TRANSIT'\` state (NOT \`'PACKED'\`!) with \`now >= crate.deadline\` is marked lost/damaged: crate moves \`vanTransit -> crates.damaged\`, all \`crate.totalBooks\` move \`vanTransit -> books.lostPending\`, closing crate. Response: \`{ ok: true, lostCrates }\`.
6. \`{ op: 'DESK_CHECKOUT', count }\` / \`{ op: 'RETURN_LOANS', good, damaged, lost }\`:
   - \`DESK_CHECKOUT\`: requires \`count > 0 && books.pickupDesk >= count\` (else \`{ ok: false, code: 'NO_DESK_BOOKS' }\`); moves \`count\` \`pickupDesk -> onLoan\`. Response: \`{ ok: true }\`.
   - \`RETURN_LOANS\`: requires \`good >= 0 && damaged >= 0 && lost >= 0 && good + damaged + lost > 0 && books.onLoan >= good + damaged + lost\` (else \`{ ok: false, code: 'BAD_RETURN' }\`); moves \`good -> shelf\`, \`damaged -> bindery\`, \`lost -> lostPending\`. Response: \`{ ok: true }\`.
7. \`{ op: 'RESTORE_HOLDINGS', rebound, replacedLost, fixedCrates }\` (\`>= 0\`):
   - Requires \`books.bindery >= rebound && books.lostPending >= replacedLost && crates.damaged >= fixedCrates\` (else \`{ ok: false, code: 'RESTORE_ERR' }\`); moves \`rebound -> shelf\`, \`replacedLost -> shelf\`, and \`fixedCrates -> crates.empty\`. Response: \`{ ok: true }\`.

Final \`state\`: \`{ books, crates }\`.`;

const W8_ORACLE = `function runLibraryNetwork(input) {
  const books = {
    shelf: input.initialBooks,
    holdReserved: 0,
    packedCrate: 0,
    vanTransit: 0,
    pickupDesk: 0,
    onLoan: 0,
    bindery: 0,
    lostPending: 0,
  };
  const crates = { empty: input.crates, packed: 0, vanTransit: 0, damaged: 0 };
  const activeCrates = new Map();
  const responses = [];

  for (const cmd of input.commands) {
    if (cmd.op === 'PLACE_HOLDS') {
      if (cmd.count <= 0 || books.shelf < cmd.count) { responses.push({ ok: false, code: 'NO_SHELF_BOOKS' }); continue; }
      books.shelf -= cmd.count; books.holdReserved += cmd.count;
      responses.push({ ok: true });
    } else if (cmd.op === 'PACK_CRATE') {
      const prev = activeCrates.get(cmd.crateId);
      if (prev && prev.state !== 'CLOSED') { responses.push({ ok: false, code: 'CRATE_BUSY' }); continue; }
      const tot = cmd.fromHolds + cmd.fromShelf;
      if (cmd.fromHolds < 0 || cmd.fromShelf < 0 || tot < 1 || tot > input.maxPerCrate) {
        responses.push({ ok: false, code: 'BAD_MANIFEST' });
        continue;
      }
      if (crates.empty < 1 || books.holdReserved < cmd.fromHolds || books.shelf < cmd.fromShelf) {
        responses.push({ ok: false, code: 'PACK_SHORTAGE' });
        continue;
      }
      const token = (prev ? prev.token : 0) + 1;
      crates.empty -= 1; crates.packed += 1;
      books.holdReserved -= cmd.fromHolds;
      books.shelf -= cmd.fromShelf;
      books.packedCrate += tot;
      activeCrates.set(cmd.crateId, { token, state: 'PACKED', fromHolds: cmd.fromHolds, totalBooks: tot, deadline: cmd.deadline });
      responses.push({ ok: true, token });
    } else if (cmd.op === 'DISPATCH_VAN') {
      const ids = cmd.crateIds || [];
      const seen = new Set();
      let ok = ids.length > 0;
      for (const id of ids) {
        const c = activeCrates.get(id);
        if (seen.has(id) || !c || c.state !== 'PACKED') { ok = false; break; }
        seen.add(id);
      }
      if (!ok) { responses.push({ ok: false, code: 'BAD_VAN_LIST' }); continue; }
      for (const id of ids) {
        const c = activeCrates.get(id);
        crates.packed -= 1; crates.vanTransit += 1;
        books.packedCrate -= c.totalBooks; books.vanTransit += c.totalBooks;
        c.state = 'VAN_TRANSIT';
      }
      responses.push({ ok: true });
    } else if (cmd.op === 'RECEIVE_CRATE') {
      const c = activeCrates.get(cmd.crateId);
      if (!c || c.state !== 'VAN_TRANSIT' || c.token !== cmd.token) { responses.push({ ok: false, code: 'STALE_CRATE' }); continue; }
      if (cmd.now >= c.deadline) { responses.push({ ok: false, code: 'TRANSIT_EXPIRED' }); continue; }
      if (cmd.waterDamagedBooks < 0 || cmd.waterDamagedBooks > c.totalBooks) {
        responses.push({ ok: false, code: 'BAD_DAMAGE' });
        continue;
      }
      crates.vanTransit -= 1;
      if (cmd.waterDamagedBooks > 0) crates.damaged += 1; else crates.empty += 1;
      const clean = c.totalBooks - cmd.waterDamagedBooks;
      const toDesk = Math.min(clean, c.fromHolds);
      books.vanTransit -= c.totalBooks;
      books.bindery += cmd.waterDamagedBooks;
      books.pickupDesk += toDesk;
      books.shelf += (clean - toDesk);
      c.state = 'CLOSED';
      responses.push({ ok: true });
    } else if (cmd.op === 'SWEEP_LOST_VANS') {
      let lostCrates = 0;
      for (const c of activeCrates.values()) {
        if (c.state === 'VAN_TRANSIT' && cmd.now >= c.deadline) {
          crates.vanTransit -= 1; crates.damaged += 1;
          books.vanTransit -= c.totalBooks; books.lostPending += c.totalBooks;
          c.state = 'CLOSED';
          lostCrates++;
        }
      }
      responses.push({ ok: true, lostCrates });
    } else if (cmd.op === 'DESK_CHECKOUT') {
      if (cmd.count <= 0 || books.pickupDesk < cmd.count) { responses.push({ ok: false, code: 'NO_DESK_BOOKS' }); continue; }
      books.pickupDesk -= cmd.count; books.onLoan += cmd.count;
      responses.push({ ok: true });
    } else if (cmd.op === 'RETURN_LOANS') {
      const tot = cmd.good + cmd.damaged + cmd.lost;
      if (cmd.good < 0 || cmd.damaged < 0 || cmd.lost < 0 || tot <= 0 || books.onLoan < tot) {
        responses.push({ ok: false, code: 'BAD_RETURN' });
        continue;
      }
      books.onLoan -= tot;
      books.shelf += cmd.good;
      books.bindery += cmd.damaged;
      books.lostPending += cmd.lost;
      responses.push({ ok: true });
    } else if (cmd.op === 'RESTORE_HOLDINGS') {
      if (books.bindery < cmd.rebound || books.lostPending < cmd.replacedLost || crates.damaged < cmd.fixedCrates) {
        responses.push({ ok: false, code: 'RESTORE_ERR' });
        continue;
      }
      books.bindery -= cmd.rebound; books.shelf += cmd.rebound;
      books.lostPending -= cmd.replacedLost; books.shelf += cmd.replacedLost;
      crates.damaged -= cmd.fixedCrates; crates.empty += cmd.fixedCrates;
      responses.push({ ok: true });
    }
  }
  return { responses, state: { books, crates } };
}`;

function checkW8PInv(s, exp, inp) {
  try {
    const b = s.books;
    const sumB = b.shelf + b.holdReserved + b.packedCrate + b.vanTransit + b.pickupDesk + b.onLoan + b.bindery + b.lostPending;
    const c = s.crates.empty + s.crates.packed + s.crates.vanTransit + s.crates.damaged;
    return sumB === inp.initialBooks && c === inp.crates;
  } catch { return false; }
}

function genW8(rng) {
  const cmds = [{ op: 'PLACE_HOLDS', count: 10 }];
  let now = 0;
  for (let i = 0; i < 24; i++) {
    now += Math.floor(rng() * 4);
    const pick = Math.floor(rng() * 8);
    const cid1 = 'C' + Math.floor(rng() * 3);
    const cid2 = 'C' + Math.floor(rng() * 3);
    const tok = 1 + Math.floor(rng() * 3);
    if (pick === 0) cmds.push({ op: 'PACK_CRATE', crateId: cid1, fromHolds: 2, fromShelf: 1 + Math.floor(rng() * 3), deadline: now + 6 });
    else if (pick === 1) cmds.push({ op: 'DISPATCH_VAN', crateIds: rng() < 0.5 ? [cid1] : [cid1, cid2] });
    else if (pick === 2) cmds.push({ op: 'RECEIVE_CRATE', crateId: cid1, token: tok, now, waterDamagedBooks: rng() < 0.4 ? 1 : 0 });
    else if (pick === 3) cmds.push({ op: 'SWEEP_LOST_VANS', now });
    else if (pick === 4) cmds.push({ op: 'DESK_CHECKOUT', count: 2 });
    else if (pick === 5) cmds.push({ op: 'RETURN_LOANS', good: 1, damaged: rng() < 0.4 ? 1 : 0, lost: 0 });
    else if (pick === 6) cmds.push({ op: 'RESTORE_HOLDINGS', rebound: 1, replacedLost: 1, fixedCrates: 1 });
    else cmds.push({ op: 'PLACE_HOLDS', count: 3 });
  }
  return { initialBooks: 28, crates: 3, maxPerCrate: 6, commands: cmds };
}

// ---------------------------------------------------------------------------
// Task 9: wafer-lot-split-rework
// ---------------------------------------------------------------------------
const W9_SPEC = `Contract for \`function runFabRouter(input)\` (\`input = { wafersPerFoup, reticles, commands }\`), returning \`{ responses, state }\`:
Routes semiconductor silicon wafers (starting in sealed FOUP cassettes of \`wafersPerFoup\` wafers each) and lithography reticle masks (\`masks: { ready: reticles, mounted: 0, inspect: 0, retired: 0 }\`):
- \`sealedFoups: 0\`, \`foupsLoadedTotal: 0\`
- \`wafers: { lithoQueue: 0, etchInFlight: 0, metrologyHold: 0, reworkClean: 0, goodDieOut: 0, scrap: 0 }\`

Commands:
1. \`{ op: 'LOAD_FOUPS', foups }\` (\`foups > 0\`): adds \`foups\` to \`sealedFoups\` and \`foupsLoadedTotal\`. Response: \`{ ok: true }\`.
2. \`{ op: 'UNSEAL_FOUPS', foups, edgeCrackedWafers }\` (\`foups > 0, 0 <= edgeCrackedWafers <= foups * wafersPerFoup\`):
   - Requires \`sealedFoups >= foups\` (else \`{ ok: false, code: 'NO_FOUPS' }\`).
   - Consumes \`foups\` from \`sealedFoups\`: \`edgeCrackedWafers\` enter \`wafers.scrap\` and \`foups * wafersPerFoup - edgeCrackedWafers\` enter \`wafers.lithoQueue\`. Response: \`{ ok: true }\`.
3. \`{ op: 'START_ETCH_LOT', lotId, wafers, masks, leaseUntil }\` (\`wafers >= 1, masks >= 1\`):
   - Reject with \`'LOT_ACTIVE'\` if \`lotId\` is currently in \`'ETCH'\` (a closed lot ID may be reused under its next monotonic integer \`token = 1, 2, ...\`).
   - Requires BOTH \`wafers.lithoQueue >= wafers\` AND \`masks.ready >= masks\` (else \`{ ok: false, code: 'FAB_SHORTAGE' }\` mutating nothing).
   - Moves \`wafers\` \`lithoQueue -> etchInFlight\` and \`masks\` \`ready -> mounted\`. Response: \`{ ok: true, token }\`.
4. \`{ op: 'FINISH_ETCH_SPLIT', lotId, token, now, toGoodOut, toMetrology, toScrap, masksHazed }\` (\`>= 0\` integers):
   - Reject with \`'STALE_LOT'\` unless \`lotId\` is currently in \`'ETCH'\` with matching \`token\`.
   - Reject with \`'CHAMBER_TIMEOUT'\` if \`now >= lot.leaseUntil\` (leave excursion handling to \`ABORT_TIMED_OUT_LOTS\`).
   - Reject with \`'SPLIT_MISMATCH'\` if \`toGoodOut + toMetrology + toScrap !== lot.wafers || masksHazed > lot.masks\`.
   - Distributes \`lot.wafers\` from \`etchInFlight\` into \`goodDieOut\`, \`metrologyHold\`, and \`scrap\`; moves \`masksHazed\` \`mounted -> inspect\` and \`lot.masks - masksHazed\` \`mounted -> ready\`; closes lot. Response: \`{ ok: true }\`.
5. \`{ op: 'ABORT_TIMED_OUT_LOTS', now }\`:
   - Every active \`'ETCH'\` lot with \`now >= lot.leaseUntil\` aborts: all \`lot.wafers\` move \`etchInFlight -> metrologyHold\`, all \`lot.masks\` move \`mounted -> inspect\`, and the lot closes. Response: \`{ ok: true, aborted }\`.
6. \`{ op: 'METROLOGY_DISPOSITION', toGoodOut, toRework, toScrap }\` (\`>= 0, toGoodOut + toRework + toScrap > 0\`):
   - Requires \`wafers.metrologyHold >= toGoodOut + toRework + toScrap\` (else \`{ ok: false, code: 'NO_METROLOGY' }\`); moves \`toGoodOut -> goodDieOut\`, \`toRework -> reworkClean\`, \`toScrap -> scrap\`. Response: \`{ ok: true }\`.
7. \`{ op: 'COMPLETE_REWORK_CLEAN', backToLitho, failedToScrap }\` (\`>= 0, backToLitho + failedToScrap > 0\`):
   - Requires \`wafers.reworkClean >= backToLitho + failedToScrap\` (else \`{ ok: false, code: 'NO_REWORK' }\`); moves \`backToLitho -> lithoQueue\` and \`failedToScrap -> scrap\`. Response: \`{ ok: true }\`.
8. \`{ op: 'INSPECT_MASKS', certifiedReady, retired }\` (\`>= 0, certifiedReady + retired > 0\`):
   - Requires \`masks.inspect >= certifiedReady + retired\` (else \`{ ok: false, code: 'NO_INSPECT_MASKS' }\`); moves \`certifiedReady -> masks.ready\` and \`retired -> masks.retired\`. Response: \`{ ok: true }\`.

Final \`state\`: \`{ sealedFoups, foupsLoadedTotal, wafers, masks }\`.`;

const W9_ORACLE = `function runFabRouter(input) {
  const wpf = input.wafersPerFoup;
  let sealedFoups = 0;
  let foupsLoadedTotal = 0;
  const wafers = { lithoQueue: 0, etchInFlight: 0, metrologyHold: 0, reworkClean: 0, goodDieOut: 0, scrap: 0 };
  const masks = { ready: input.reticles, mounted: 0, inspect: 0, retired: 0 };
  const lots = new Map();
  const responses = [];

  for (const cmd of input.commands) {
    if (cmd.op === 'LOAD_FOUPS') {
      sealedFoups += cmd.foups; foupsLoadedTotal += cmd.foups;
      responses.push({ ok: true });
    } else if (cmd.op === 'UNSEAL_FOUPS') {
      if (sealedFoups < cmd.foups) { responses.push({ ok: false, code: 'NO_FOUPS' }); continue; }
      sealedFoups -= cmd.foups;
      wafers.scrap += cmd.edgeCrackedWafers;
      wafers.lithoQueue += (cmd.foups * wpf - cmd.edgeCrackedWafers);
      responses.push({ ok: true });
    } else if (cmd.op === 'START_ETCH_LOT') {
      const prev = lots.get(cmd.lotId);
      if (prev && prev.active) { responses.push({ ok: false, code: 'LOT_ACTIVE' }); continue; }
      if (wafers.lithoQueue < cmd.wafers || masks.ready < cmd.masks) {
        responses.push({ ok: false, code: 'FAB_SHORTAGE' });
        continue;
      }
      const token = (prev ? prev.token : 0) + 1;
      wafers.lithoQueue -= cmd.wafers; wafers.etchInFlight += cmd.wafers;
      masks.ready -= cmd.masks; masks.mounted += cmd.masks;
      lots.set(cmd.lotId, { token, active: true, wafers: cmd.wafers, masks: cmd.masks, leaseUntil: cmd.leaseUntil });
      responses.push({ ok: true, token });
    } else if (cmd.op === 'FINISH_ETCH_SPLIT') {
      const l = lots.get(cmd.lotId);
      if (!l || !l.active || l.token !== cmd.token) { responses.push({ ok: false, code: 'STALE_LOT' }); continue; }
      if (cmd.now >= l.leaseUntil) { responses.push({ ok: false, code: 'CHAMBER_TIMEOUT' }); continue; }
      if (cmd.toGoodOut + cmd.toMetrology + cmd.toScrap !== l.wafers || cmd.masksHazed > l.masks) {
        responses.push({ ok: false, code: 'SPLIT_MISMATCH' });
        continue;
      }
      wafers.etchInFlight -= l.wafers;
      wafers.goodDieOut += cmd.toGoodOut;
      wafers.metrologyHold += cmd.toMetrology;
      wafers.scrap += cmd.toScrap;
      masks.mounted -= l.masks;
      masks.inspect += cmd.masksHazed;
      masks.ready += (l.masks - cmd.masksHazed);
      l.active = false;
      responses.push({ ok: true });
    } else if (cmd.op === 'ABORT_TIMED_OUT_LOTS') {
      let aborted = 0;
      for (const l of lots.values()) {
        if (l.active && cmd.now >= l.leaseUntil) {
          wafers.etchInFlight -= l.wafers; wafers.metrologyHold += l.wafers;
          masks.mounted -= l.masks; masks.inspect += l.masks;
          l.active = false;
          aborted++;
        }
      }
      responses.push({ ok: true, aborted });
    } else if (cmd.op === 'METROLOGY_DISPOSITION') {
      const tot = cmd.toGoodOut + cmd.toRework + cmd.toScrap;
      if (tot <= 0 || wafers.metrologyHold < tot) { responses.push({ ok: false, code: 'NO_METROLOGY' }); continue; }
      wafers.metrologyHold -= tot;
      wafers.goodDieOut += cmd.toGoodOut;
      wafers.reworkClean += cmd.toRework;
      wafers.scrap += cmd.toScrap;
      responses.push({ ok: true });
    } else if (cmd.op === 'COMPLETE_REWORK_CLEAN') {
      const tot = cmd.backToLitho + cmd.failedToScrap;
      if (tot <= 0 || wafers.reworkClean < tot) { responses.push({ ok: false, code: 'NO_REWORK' }); continue; }
      wafers.reworkClean -= tot;
      wafers.lithoQueue += cmd.backToLitho;
      wafers.scrap += cmd.failedToScrap;
      responses.push({ ok: true });
    } else if (cmd.op === 'INSPECT_MASKS') {
      const tot = cmd.certifiedReady + cmd.retired;
      if (tot <= 0 || masks.inspect < tot) { responses.push({ ok: false, code: 'NO_INSPECT_MASKS' }); continue; }
      masks.inspect -= tot;
      masks.ready += cmd.certifiedReady;
      masks.retired += cmd.retired;
      responses.push({ ok: true });
    }
  }
  return { responses, state: { sealedFoups, foupsLoadedTotal, wafers, masks } };
}`;

function checkW9PInv(s, exp, inp) {
  try {
    const w = s.wafers;
    const sumW = s.sealedFoups * inp.wafersPerFoup + w.lithoQueue + w.etchInFlight + w.metrologyHold + w.reworkClean + w.goodDieOut + w.scrap;
    const m = s.masks.ready + s.masks.mounted + s.masks.inspect + s.masks.retired;
    return sumW === s.foupsLoadedTotal * inp.wafersPerFoup && m === inp.reticles;
  } catch { return false; }
}

function genW9(rng) {
  const cmds = [{ op: 'LOAD_FOUPS', foups: 4 }, { op: 'UNSEAL_FOUPS', foups: 3, edgeCrackedWafers: 2 }];
  let now = 0;
  for (let i = 0; i < 24; i++) {
    now += Math.floor(rng() * 4);
    const pick = Math.floor(rng() * 7);
    const lid = 'LOT_' + Math.floor(rng() * 3);
    const tok = 1 + Math.floor(rng() * 3);
    if (pick === 0) cmds.push({ op: 'START_ETCH_LOT', lotId: lid, wafers: 6, masks: 1 + Math.floor(rng() * 2), leaseUntil: now + 5 });
    else if (pick === 1) cmds.push({ op: 'FINISH_ETCH_SPLIT', lotId: lid, token: tok, now, toGoodOut: 3, toMetrology: 2, toScrap: rng() < 0.8 ? 1 : 2, masksHazed: 1 });
    else if (pick === 2) cmds.push({ op: 'ABORT_TIMED_OUT_LOTS', now });
    else if (pick === 3) cmds.push({ op: 'METROLOGY_DISPOSITION', toGoodOut: 2, toRework: 2, toScrap: 1 });
    else if (pick === 4) cmds.push({ op: 'COMPLETE_REWORK_CLEAN', backToLitho: 2, failedToScrap: 0 });
    else if (pick === 5) cmds.push({ op: 'INSPECT_MASKS', certifiedReady: 1, retired: rng() < 0.25 ? 1 : 0 });
    else cmds.push({ op: 'UNSEAL_FOUPS', foups: 1, edgeCrackedWafers: 1 });
  }
  return { wafersPerFoup: 10, reticles: 4, commands: cmds };
}

// ---------------------------------------------------------------------------
// Task 10: kitchen-expediter-inventory
// ---------------------------------------------------------------------------
const W10_SPEC = `Contract for \`function runKitchenExpediter(input)\` (\`input = { burners, bags, commands }\`), returning \`{ responses, state }\`:
Coordinates a high-volume delivery kitchen across 3 conserved resource pools:
- \`portions: { chilled: 0, prepped: 0, cooking: 0, served: 0, waste: 0, deliveredTotal: 0 }\`
- \`burners: { free: burners, active: 0, cleaning: 0 }\`
- \`bags: { ready: bags, staged: 0, outForDelivery: 0, lost: 0 }\`

Commands:
1. \`{ op: 'RECEIVE_CHILLED', portions }\` (\`portions > 0\`): adds \`portions\` to \`portions.chilled\` and \`portions.deliveredTotal\`. Response: \`{ ok: true }\`.
2. \`{ op: 'PREP_BATCH', usable, trimWaste }\` (\`usable > 0, trimWaste >= 0\`):
   - Requires \`portions.chilled >= usable + trimWaste\` (else \`{ ok: false, code: 'NO_CHILLED' }\`); moves \`usable -> portions.prepped\` and \`trimWaste -> portions.waste\`. Response: \`{ ok: true }\`.
3. \`{ op: 'FIRE_TICKET', ticketId, courses, bagsNeeded, cookDeadline }\` (\`courses\`: non-empty array of \`{ portions, burners }\`, \`portions >= 1, burners >= 1\`, \`bagsNeeded >= 1\`):
   - Reject with \`'TICKET_OPEN'\` if \`ticketId\` is currently cooking (a closed ticket ID may be refired under its next monotonic integer \`token = 1, 2, ...\`).
   - Sum total \`portions\` and total \`burners\` across \`courses\`; requires \`portions.prepped >= totalPortions\`, \`burners.free >= totalBurners\`, AND \`bags.ready >= bagsNeeded\` (else \`{ ok: false, code: 'STATION_SHORTAGE' }\` mutating nothing).
   - Moves \`totalPortions\` \`prepped -> cooking\`, \`totalBurners\` \`free -> active\`, and \`bagsNeeded\` \`ready -> staged\`. Response: \`{ ok: true, token }\`.
4. \`{ op: 'PLATE_AND_DISPATCH', ticketId, token, now, burnedRefirePortions }\` (\`burnedRefirePortions >= 0\`):
   - Reject with \`'STALE_TICKET'\` unless \`ticketId\` is currently cooking with matching \`token\`.
   - Reject with \`'OVERCOOKED_EXPIRED'\` if \`now >= ticket.cookDeadline\` (leave cleanup to \`SWEEP_OVERCOOKED\`).
   - Reject with \`'BAD_REFIRE'\` if \`burnedRefirePortions > ticket.portions\`.
   - **On-the-fly remake rule**: if \`burnedRefirePortions > 0\`, the kitchen must immediately pull \`burnedRefirePortions\` replacement portions from \`portions.prepped\`! If \`portions.prepped < burnedRefirePortions\`, reject with \`{ ok: false, code: 'CANNOT_REMAKE' }\` mutating nothing (leaving the ticket cooking!).
   - Otherwise: \`burnedRefirePortions\` from \`portions.prepped\` replace the burned units (so net effect on portions: deduct \`burnedRefirePortions\` from \`portions.prepped\`, deduct \`ticket.portions\` from \`portions.cooking\`, add \`burnedRefirePortions\` to \`portions.waste\`, and add \`ticket.portions\` to \`portions.served\`!); move \`ticket.burners\` \`active -> cleaning\`; move \`ticket.bags\` \`staged -> outForDelivery\`; close ticket. Response: \`{ ok: true }\`.
5. \`{ op: 'CANCEL_TICKET', ticketId, token }\`:
   - Reject with \`'STALE_TICKET'\` unless \`ticketId\` is currently cooking with matching \`token\`.
   - Salvage \`salvaged = Math.floor(ticket.portions / 2)\` \`cooking -> prepped\` and send \`ticket.portions - salvaged\` \`cooking -> waste\`; move \`ticket.burners\` \`active -> cleaning\`; return \`ticket.bags\` \`staged -> ready\`; close ticket. Response: \`{ ok: true }\`.
6. \`{ op: 'SWEEP_OVERCOOKED', now }\`:
   - Every cooking ticket with \`now >= ticket.cookDeadline\` spoils completely: all \`ticket.portions\` move \`cooking -> waste\`, \`ticket.burners\` move \`active -> cleaning\`, \`ticket.bags\` move \`staged -> ready\`, closing ticket. Response: \`{ ok: true, spoiledTickets }\`.
7. \`{ op: 'STATION_TURNOVER', burnersCleaned, bagsReturned, bagsLost }\` (\`>= 0\`):
   - Requires \`burners.cleaning >= burnersCleaned && bags.outForDelivery >= bagsReturned + bagsLost\` (else \`{ ok: false, code: 'TURNOVER_ERR' }\`); moves \`burnersCleaned -> burners.free\`, \`bagsReturned -> bags.ready\`, \`bagsLost -> bags.lost\`. Response: \`{ ok: true }\`.

Final \`state\`: \`{ portions, burners, bags }\`.`;

const W10_ORACLE = `function runKitchenExpediter(input) {
  const portions = { chilled: 0, prepped: 0, cooking: 0, served: 0, waste: 0, deliveredTotal: 0 };
  const burners = { free: input.burners, active: 0, cleaning: 0 };
  const bags = { ready: input.bags, staged: 0, outForDelivery: 0, lost: 0 };
  const tickets = new Map();
  const responses = [];

  for (const cmd of input.commands) {
    if (cmd.op === 'RECEIVE_CHILLED') {
      portions.chilled += cmd.portions; portions.deliveredTotal += cmd.portions;
      responses.push({ ok: true });
    } else if (cmd.op === 'PREP_BATCH') {
      const tot = cmd.usable + cmd.trimWaste;
      if (cmd.usable <= 0 || cmd.trimWaste < 0 || portions.chilled < tot) {
        responses.push({ ok: false, code: 'NO_CHILLED' });
        continue;
      }
      portions.chilled -= tot;
      portions.prepped += cmd.usable;
      portions.waste += cmd.trimWaste;
      responses.push({ ok: true });
    } else if (cmd.op === 'FIRE_TICKET') {
      const prev = tickets.get(cmd.ticketId);
      if (prev && prev.active) { responses.push({ ok: false, code: 'TICKET_OPEN' }); continue; }
      const courses = cmd.courses || [];
      const needP = courses.reduce((a, c) => a + c.portions, 0);
      const needB = courses.reduce((a, c) => a + c.burners, 0);
      if (portions.prepped < needP || burners.free < needB || bags.ready < cmd.bagsNeeded) {
        responses.push({ ok: false, code: 'STATION_SHORTAGE' });
        continue;
      }
      const token = (prev ? prev.token : 0) + 1;
      portions.prepped -= needP; portions.cooking += needP;
      burners.free -= needB; burners.active += needB;
      bags.ready -= cmd.bagsNeeded; bags.staged += cmd.bagsNeeded;
      tickets.set(cmd.ticketId, { token, active: true, portions: needP, burners: needB, bags: cmd.bagsNeeded, cookDeadline: cmd.cookDeadline });
      responses.push({ ok: true, token });
    } else if (cmd.op === 'PLATE_AND_DISPATCH') {
      const t = tickets.get(cmd.ticketId);
      if (!t || !t.active || t.token !== cmd.token) { responses.push({ ok: false, code: 'STALE_TICKET' }); continue; }
      if (cmd.now >= t.cookDeadline) { responses.push({ ok: false, code: 'OVERCOOKED_EXPIRED' }); continue; }
      if (cmd.burnedRefirePortions < 0 || cmd.burnedRefirePortions > t.portions) {
        responses.push({ ok: false, code: 'BAD_REFIRE' });
        continue;
      }
      if (portions.prepped < cmd.burnedRefirePortions) {
        responses.push({ ok: false, code: 'CANNOT_REMAKE' });
        continue;
      }
      portions.prepped -= cmd.burnedRefirePortions;
      portions.waste += cmd.burnedRefirePortions;
      portions.cooking -= t.portions;
      portions.served += t.portions;
      burners.active -= t.burners; burners.cleaning += t.burners;
      bags.staged -= t.bags; bags.outForDelivery += t.bags;
      t.active = false;
      responses.push({ ok: true });
    } else if (cmd.op === 'CANCEL_TICKET') {
      const t = tickets.get(cmd.ticketId);
      if (!t || !t.active || t.token !== cmd.token) { responses.push({ ok: false, code: 'STALE_TICKET' }); continue; }
      const salv = Math.floor(t.portions / 2);
      portions.cooking -= t.portions;
      portions.prepped += salv;
      portions.waste += (t.portions - salv);
      burners.active -= t.burners; burners.cleaning += t.burners;
      bags.staged -= t.bags; bags.ready += t.bags;
      t.active = false;
      responses.push({ ok: true });
    } else if (cmd.op === 'SWEEP_OVERCOOKED') {
      let spoiledTickets = 0;
      for (const t of tickets.values()) {
        if (t.active && cmd.now >= t.cookDeadline) {
          portions.cooking -= t.portions; portions.waste += t.portions;
          burners.active -= t.burners; burners.cleaning += t.burners;
          bags.staged -= t.bags; bags.ready += t.bags;
          t.active = false;
          spoiledTickets++;
        }
      }
      responses.push({ ok: true, spoiledTickets });
    } else if (cmd.op === 'STATION_TURNOVER') {
      if (burners.cleaning < cmd.burnersCleaned || bags.outForDelivery < cmd.bagsReturned + cmd.bagsLost) {
        responses.push({ ok: false, code: 'TURNOVER_ERR' });
        continue;
      }
      burners.cleaning -= cmd.burnersCleaned; burners.free += cmd.burnersCleaned;
      bags.outForDelivery -= (cmd.bagsReturned + cmd.bagsLost);
      bags.ready += cmd.bagsReturned;
      bags.lost += cmd.bagsLost;
      responses.push({ ok: true });
    }
  }
  return { responses, state: { portions, burners, bags } };
}`;

function checkW10PInv(s, exp, inp) {
  try {
    const p = s.portions.chilled + s.portions.prepped + s.portions.cooking + s.portions.served + s.portions.waste;
    const b = s.burners.free + s.burners.active + s.burners.cleaning;
    const g = s.bags.ready + s.bags.staged + s.bags.outForDelivery + s.bags.lost;
    return p === s.portions.deliveredTotal && b === inp.burners && g === inp.bags;
  } catch { return false; }
}

function genW10(rng) {
  const cmds = [{ op: 'RECEIVE_CHILLED', portions: 24 }, { op: 'PREP_BATCH', usable: 16, trimWaste: 2 }];
  let now = 0;
  for (let i = 0; i < 24; i++) {
    now += Math.floor(rng() * 4);
    const pick = Math.floor(rng() * 7);
    const tid = 'TK_' + Math.floor(rng() * 3);
    const tok = 1 + Math.floor(rng() * 3);
    if (pick === 0) {
      cmds.push({ op: 'FIRE_TICKET', ticketId: tid, courses: [{ portions: 3, burners: 1 }, { portions: 2, burners: 1 + Math.floor(rng() * 2) }], bagsNeeded: 1 + Math.floor(rng() * 2), cookDeadline: now + 5 });
    } else if (pick === 1) {
      cmds.push({ op: 'PLATE_AND_DISPATCH', ticketId: tid, token: tok, now, burnedRefirePortions: rng() < 0.5 ? 2 : 0 });
    } else if (pick === 2) {
      cmds.push({ op: 'CANCEL_TICKET', ticketId: tid, token: tok });
    } else if (pick === 3) {
      cmds.push({ op: 'SWEEP_OVERCOOKED', now });
    } else if (pick === 4) {
      cmds.push({ op: 'STATION_TURNOVER', burnersCleaned: 2, bagsReturned: 1, bagsLost: rng() < 0.25 ? 1 : 0 });
    } else if (pick === 5) {
      cmds.push({ op: 'PREP_BATCH', usable: 5, trimWaste: 1 });
    } else {
      cmds.push({ op: 'RECEIVE_CHILLED', portions: 8 });
    }
  }
  return { burners: 5, bags: 4, commands: cmds };
}

export const TASKS_B = [
  { id: 'airline-disruption-rebooker', fnName: 'runDisruptionRebooker', hiddenSeed: 820606, spec: W6_SPEC, oracleCode: W6_ORACLE, checkPInvariants: checkW6PInv, genTrace: genW6 },
  { id: 'rideshare-surge-escrow-pool', fnName: 'runRidesharePool', hiddenSeed: 820707, spec: W7_SPEC, oracleCode: W7_ORACLE, checkPInvariants: checkW7PInv, genTrace: genW7 },
  { id: 'interlibrary-transit-ledger', fnName: 'runLibraryNetwork', hiddenSeed: 820808, spec: W8_SPEC, oracleCode: W8_ORACLE, checkPInvariants: checkW8PInv, genTrace: genW8 },
  { id: 'wafer-lot-split-rework', fnName: 'runFabRouter', hiddenSeed: 820909, spec: W9_SPEC, oracleCode: W9_ORACLE, checkPInvariants: checkW9PInv, genTrace: genW9 },
  { id: 'kitchen-expediter-inventory', fnName: 'runKitchenExpediter', hiddenSeed: 821010, spec: W10_SPEC, oracleCode: W10_ORACLE, checkPInvariants: checkW10PInv, genTrace: genW10 },
];
