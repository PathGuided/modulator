// Study 2 Tasks 5-8 for executed-metamorphic-fuzz:
// 5. rail-spur-shuttle-convoy
// 6. voltage-island-shifter-cut
// 7. cloud-lease-breakfee-cover
// 8. station-entryfee-refueling-path

// ============================================================================
// TASK 5: rail-spur-shuttle-convoy (FIFO Rail-Spur Shuttle Dispatch with Pareto ReturnTime Frontier)
// ============================================================================
const TASK5_REF = `function solve(instance) {
  const { maxSlots, hazmatMaxSlots, tripDuration, launchCost, hazmatSurcharge, containers } = instance;
  const n = containers.length;
  if (n === 0) return 0;
  const queue = containers
    .map((c, idx) => ({ ...c, origIdx: idx }))
    .sort((a, b) => (a.arrival - b.arrival) || (a.id - b.id) || (a.origIdx - b.origIdx));

  // frontiers[i] = Pareto-undominated array of { returnTime, cost } for shipping prefix queue[0..i-1]
  // A dominates B iff A.returnTime <= B.returnTime && A.cost <= B.cost
  const frontiers = Array.from({ length: n + 1 }, () => []);
  frontiers[0].push({ returnTime: -Infinity, cost: 0 });

  const prune = list => {
    list.sort((a, b) => (a.returnTime - b.returnTime) || (a.cost - b.cost));
    const kept = [];
    let minCost = Infinity;
    for (const st of list) {
      if (st.cost < minCost) {
        kept.push(st);
        minCost = st.cost;
      }
    }
    return kept;
  };

  for (let i = 0; i < n; i++) {
    frontiers[i] = prune(frontiers[i]);
    let hasHaz = false;
    for (let j = i; j < n; j++) {
      if (queue[j].hazmat) hasHaz = true;
      const count = j - i + 1;
      const cap = hasHaz ? hazmatMaxSlots : maxSlots;
      if (count > cap) break;

      const lastArrival = queue[j].arrival;
      let sumArrivalWeighted = 0;
      let sumUrgency = 0;
      for (let k = i; k <= j; k++) {
        sumUrgency += queue[k].urgency;
        sumArrivalWeighted += queue[k].arrival * queue[k].urgency;
      }
      const fixedBatchFee = launchCost + (hasHaz ? hazmatSurcharge : 0);

      for (const prev of frontiers[i]) {
        const depart = prev.returnTime > lastArrival ? prev.returnTime : lastArrival;
        const waitCost = depart * sumUrgency - sumArrivalWeighted;
        const newCost = prev.cost + fixedBatchFee + waitCost;
        const newReturn = depart + tripDuration;
        frontiers[j + 1].push({ returnTime: newReturn, cost: newCost });
      }
    }
  }

  let best = Infinity;
  for (const st of frontiers[n]) {
    if (st.cost < best) best = st.cost;
  }
  return best;
}`;

// Plausible buggy: standard 1D DP storing ONLY minimum cost (tie-break earliest returnTime) at each prefix i!
// Misses solutions where spending slightly more on prefix 0..i-1 gets the shuttle back earlier and saves large waiting penalties on i..n-1!
const TASK5_BUGGY = `function solve(instance) {
  const { maxSlots, hazmatMaxSlots, tripDuration, launchCost, hazmatSurcharge, containers } = instance;
  const n = containers.length;
  if (n === 0) return 0;
  const queue = [...containers].sort((a, b) => (a.arrival - b.arrival) || (a.id - b.id));
  const bestCost = new Float64Array(n + 1).fill(Infinity);
  const bestRet = new Float64Array(n + 1).fill(Infinity);
  bestCost[0] = 0;
  bestRet[0] = -Infinity;

  for (let i = 0; i < n; i++) {
    let hasHaz = false;
    for (let j = i; j < n; j++) {
      if (queue[j].hazmat) hasHaz = true;
      const cap = hasHaz ? hazmatMaxSlots : maxSlots;
      if (j - i + 1 > cap) break;
      const depart = Math.max(bestRet[i], queue[j].arrival);
      let wait = 0;
      for (let k = i; k <= j; k++) wait += (depart - queue[k].arrival) * queue[k].urgency;
      const c = bestCost[i] + launchCost + (hasHaz ? hazmatSurcharge : 0) + wait;
      const r = depart + tripDuration;
      if (c < bestCost[j + 1] || (c === bestCost[j + 1] && r < bestRet[j + 1])) {
        bestCost[j + 1] = c;
        bestRet[j + 1] = r;
      }
    }
  }
  return bestCost[n];
}`;

function genTask5(rng, small = false) {
  const n = small ? (5 + Math.floor(rng() * 3)) : (8 + Math.floor(rng() * 10));
  const maxSlots = 3 + Math.floor(rng() * 3);
  const hazmatMaxSlots = Math.max(1, maxSlots - 1 - Math.floor(rng() * 2));
  const tripDuration = 6 + Math.floor(rng() * 14);
  const launchCost = 4 + Math.floor(rng() * 18);
  const hazmatSurcharge = 3 + Math.floor(rng() * 14);
  const containers = Array.from({ length: n }, (_, idx) => ({
    id: idx + 1,
    arrival: -10 + Math.floor(rng() * 45),
    urgency: 1 + Math.floor(rng() * 16),
    hazmat: rng() < 0.25,
  }));
  return { maxSlots, hazmatMaxSlots, tripDuration, launchCost, hazmatSurcharge, containers };
}

function genTask5Tiny(rng) {
  return genTask5(rng, true);
}

function bruteTask5(inst) {
  const { maxSlots, hazmatMaxSlots, tripDuration, launchCost, hazmatSurcharge, containers } = inst;
  const n = containers.length;
  if (n === 0) return 0;
  const queue = [...containers].sort((a, b) => (a.arrival - b.arrival) || (a.id - b.id));
  let best = Infinity;
  // Enumerate all 2^(n-1) batch split masks
  for (let mask = 0; mask < (1 << (n - 1)); mask++) {
    let start = 0;
    let prevRet = -Infinity;
    let total = 0;
    let ok = true;
    for (let end = 0; end < n; end++) {
      const isCut = end === n - 1 || ((mask & (1 << end)) !== 0);
      if (!isCut) continue;
      let hasHaz = false;
      for (let k = start; k <= end; k++) if (queue[k].hazmat) hasHaz = true;
      const cap = hasHaz ? hazmatMaxSlots : maxSlots;
      if (end - start + 1 > cap) { ok = false; break; }
      const dep = Math.max(prevRet, queue[end].arrival);
      let wait = 0;
      for (let k = start; k <= end; k++) wait += (dep - queue[k].arrival) * queue[k].urgency;
      total += launchCost + (hasHaz ? hazmatSurcharge : 0) + wait;
      prevRet = dep + tripDuration;
      start = end + 1;
    }
    if (ok && total < best) best = total;
  }
  return best;
}

// ============================================================================
// TASK 6: voltage-island-shifter-cut (Dual-Voltage Island Partitioning & Level-Shifter Min-Cut)
// ============================================================================
const TASK6_REF = `function solve(instance) {
  const { n, modules, wires } = instance;
  // Binary variable x_u in {0 = LOW, 1 = HIGH}
  // Source S = n (represents LOW side), Sink T = n + 1 (represents HIGH side)
  // If u in S (LOW): edge u -> T is cut (capacity = powerLow, or BIG if pin === 'HIGH').
  // If u in T (HIGH): edge S -> u is cut (capacity = powerHigh, or BIG if pin === 'LOW').
  // If u in S (LOW) and v in T (HIGH): wire u -> v crosses S -> T, paying shifterCost!
  for (const m of modules) {
    if (m.pin !== 'LOW' && m.pin !== 'HIGH' && m.pin !== null && m.pin !== undefined) return -1;
  }
  const BIG = 1e12;
  const S = n, T = n + 1, V = n + 2;
  const adj = Array.from({ length: V }, () => []);
  const addEdge = (u, v, cap) => {
    const fwd = { to: v, rev: adj[v].length, cap };
    const bwd = { to: u, rev: adj[u].length, cap: 0 };
    adj[u].push(fwd);
    adj[v].push(bwd);
  };

  for (let u = 0; u < n; u++) {
    const m = modules[u];
    const capHigh = m.pin === 'LOW' ? BIG : m.powerHigh;
    const capLow = m.pin === 'HIGH' ? BIG : m.powerLow;
    addEdge(S, u, capHigh);
    addEdge(u, T, capLow);
  }
  for (const w of wires) {
    if (w.shifterCost > 0) addEdge(w.from, w.to, w.shifterCost);
  }

  let flow = 0;
  while (true) {
    const level = new Int32Array(V).fill(-1);
    level[S] = 0;
    const q = [S];
    for (let h = 0; h < q.length; h++) {
      const u = q[h];
      for (const e of adj[u]) {
        if (e.cap > 0 && level[e.to] === -1) {
          level[e.to] = level[u] + 1;
          q.push(e.to);
        }
      }
    }
    if (level[T] === -1) break;
    const it = new Int32Array(V);
    const dfs = (u, pushed) => {
      if (pushed === 0 || u === T) return pushed;
      for (; it[u] < adj[u].length; it[u]++) {
        const e = adj[u][it[u]];
        if (e.cap > 0 && level[e.to] === level[u] + 1) {
          const tr = dfs(e.to, Math.min(pushed, e.cap));
          if (tr > 0) {
            e.cap -= tr;
            adj[e.to][e.rev].cap += tr;
            return tr;
          }
        }
      }
      return 0;
    };
    while (true) {
      const pushed = dfs(S, Infinity);
      if (pushed === 0) break;
      flow += pushed;
    }
  }
  return flow;
}`;

// Plausible buggy: 1-node local greedy hill-climbing starting from all-HIGH (or pinned values), getting trapped whenever
// two coupled LOW-preferring nodes connected by a heavy shifter wire must flip TOGETHER from HIGH to LOW!
const TASK6_BUGGY = `function solve(instance) {
  const { n, modules, wires } = instance;
  const state = new Int32Array(n); // 0 = LOW, 1 = HIGH
  for (let i = 0; i < n; i++) {
    if (modules[i].pin === 'LOW') state[i] = 0;
    else if (modules[i].pin === 'HIGH') state[i] = 1;
    else state[i] = modules[i].powerLow <= modules[i].powerHigh ? 0 : 1;
  }
  const costOf = st => {
    let c = 0;
    for (let i = 0; i < n; i++) c += st[i] === 0 ? modules[i].powerLow : modules[i].powerHigh;
    for (const w of wires) if (st[w.from] === 0 && st[w.to] === 1) c += w.shifterCost;
    return c;
  };
  let curCost = costOf(state);
  let improved = true;
  while (improved) {
    improved = false;
    for (let i = 0; i < n; i++) {
      if (modules[i].pin === 'LOW' || modules[i].pin === 'HIGH') continue;
      state[i] ^= 1;
      const nc = costOf(state);
      if (nc < curCost) {
        curCost = nc;
        improved = true;
      } else {
        state[i] ^= 1;
      }
    }
  }
  return curCost;
}`;

function genTask6(rng, small = false) {
  const n = small ? (5 + Math.floor(rng() * 3)) : (9 + Math.floor(rng() * 9));
  const modules = Array.from({ length: n }, () => {
    const r = rng();
    const pin = r < 0.12 ? 'LOW' : (r < 0.24 ? 'HIGH' : null);
    return {
      powerLow: 2 + Math.floor(rng() * 25),
      powerHigh: 5 + Math.floor(rng() * 30),
      pin,
    };
  });
  const m = n + 2 + Math.floor(rng() * (n * 1.4));
  const wires = Array.from({ length: m }, () => {
    const from = Math.floor(rng() * n);
    let to = Math.floor(rng() * n);
    if (to === from) to = (from + 1) % n;
    return { from, to, shifterCost: 4 + Math.floor(rng() * 28) };
  });
  return { n, modules, wires };
}

function genTask6Tiny(rng) {
  return genTask6(rng, true);
}

function bruteTask6(inst) {
  const { n, modules, wires } = inst;
  let best = Infinity;
  for (let mask = 0; mask < (1 << n); mask++) {
    let ok = true;
    let c = 0;
    for (let i = 0; i < n; i++) {
      const hi = (mask & (1 << i)) !== 0;
      if ((modules[i].pin === 'LOW' && hi) || (modules[i].pin === 'HIGH' && !hi)) { ok = false; break; }
      c += hi ? modules[i].powerHigh : modules[i].powerLow;
    }
    if (!ok || c >= best) continue;
    for (const w of wires) {
      const uHi = (mask & (1 << w.from)) !== 0;
      const vHi = (mask & (1 << w.to)) !== 0;
      if (!uHi && vHi) c += w.shifterCost;
    }
    if (c < best) best = c;
  }
  return best;
}

// ============================================================================
// TASK 7: cloud-lease-breakfee-cover (Cloud Reservation Covering with Early-Termination Buyout)
// ============================================================================
const TASK7_REF = `function solve(instance) {
  const { demand, spotPrice, breakFee, catalog } = instance;
  const T = demand.length;
  const dp = new Float64Array(T + 1).fill(Infinity);
  dp[T] = 0;

  for (let t = T - 1; t >= 0; t--) {
    // Option 1: pure spot in month t (no active lease)
    dp[t] = demand[t] * spotPrice[t] + dp[t + 1];

    // Option 2: start a catalog lease at month t with commitment u in 1..plan.maxUnits,
    // keeping it active through month end - 1 (t + 1 <= end <= min(T, t + plan.duration)).
    // If end < t + plan.duration, early termination at month end incurs breakFee!
    for (const plan of catalog) {
      const maxEnd = Math.min(T, t + plan.duration);
      for (let u = 1; u <= plan.maxUnits; u++) {
        let runningCost = plan.upfrontFee;
        for (let m = t; m < maxEnd; m++) {
          const overflow = demand[m] > u ? (demand[m] - u) : 0;
          runningCost += u * plan.monthlyRate + overflow * spotPrice[m];
          const end = m + 1;
          const termFee = end < t + plan.duration ? breakFee : 0;
          const cand = runningCost + termFee + dp[end];
          if (cand < dp[t]) dp[t] = cand;
        }
      }
    }
  }
  return dp[0];
}`;

// Plausible buggy: allows lease to run to min(T, t + plan.duration) (paying breakFee if T < t + plan.duration),
// but never terminates a lease early BEFORE min(T, t + plan.duration) when demand drops mid-contract!
const TASK7_BUGGY = `function solve(instance) {
  const { demand, spotPrice, breakFee, catalog } = instance;
  const T = demand.length;
  const dp = new Float64Array(T + 1).fill(Infinity);
  dp[T] = 0;

  for (let t = T - 1; t >= 0; t--) {
    dp[t] = demand[t] * spotPrice[t] + dp[t + 1];
    for (const plan of catalog) {
      const end = Math.min(T, t + plan.duration);
      const term = end < t + plan.duration ? breakFee : 0;
      for (let u = 1; u <= plan.maxUnits; u++) {
        let cost = plan.upfrontFee + term;
        for (let m = t; m < end; m++) {
          cost += u * plan.monthlyRate + Math.max(0, demand[m] - u) * spotPrice[m];
        }
        if (cost + dp[end] < dp[t]) {
          dp[t] = cost + dp[end];
        }
      }
    }
  }
  return dp[0];
}`;

function genTask7(rng, small = false) {
  const T = small ? (4 + Math.floor(rng() * 3)) : (8 + Math.floor(rng() * 10));
  const demand = Array.from({ length: T }, () => Math.floor(rng() * 9));
  const spotPrice = Array.from({ length: T }, () => 8 + Math.floor(rng() * 20));
  const breakFee = 3 + Math.floor(rng() * 16);
  const pCount = small ? 2 : 3;
  const catalog = Array.from({ length: pCount }, (_, i) => ({
    duration: 2 + i * 2 + Math.floor(rng() * 2),
    maxUnits: 4 + Math.floor(rng() * 5),
    upfrontFee: 2 + Math.floor(rng() * 12),
    monthlyRate: 2 + Math.floor(rng() * 8),
  }));
  return { demand, spotPrice, breakFee, catalog };
}

function genTask7Tiny(rng) {
  return genTask7(rng, true);
}

function bruteTask7(inst) {
  const { demand, spotPrice, breakFee, catalog } = inst;
  const T = demand.length;
  const rec = t => {
    if (t === T) return 0;
    let best = demand[t] * spotPrice[t] + rec(t + 1);
    for (const p of catalog) {
      const lim = Math.min(T, t + p.duration);
      for (let u = 1; u <= p.maxUnits; u++) {
        let acc = p.upfrontFee;
        for (let m = t; m < lim; m++) {
          acc += u * p.monthlyRate + Math.max(0, demand[m] - u) * spotPrice[m];
          const term = (m + 1 < t + p.duration) ? breakFee : 0;
          best = Math.min(best, acc + term + rec(m + 1));
        }
      }
    }
    return best;
  };
  return rec(0);
}

// ============================================================================
// TASK 8: station-entryfee-refueling-path (Capacitated Tank Refueling Path with Station Entry Fee)
// ============================================================================
const TASK8_REF = `function solve(instance) {
  const { n, src, dst, tankCap, initialFuel, minArrivalFuel, stations, roads } = instance;
  if (initialFuel < 0 || initialFuel > tankCap || minArrivalFuel > tankCap) return -1;
  const adj = Array.from({ length: n }, () => []);
  for (const [u, v, fuelNeed] of roads) {
    if (fuelNeed <= tankCap) {
      adj[u].push([v, fuelNeed]);
      adj[v].push([u, fuelNeed]);
    }
  }

  // State: (city 0..n-1, fuel 0..tankCap, pumpOpen 0|1)
  const F = tankCap + 1;
  const totalStates = n * F * 2;
  const dist = new Float64Array(totalStates).fill(Infinity);
  const idx = (u, f, open) => ((u * F) + f) * 2 + open;

  const heap = [];
  const push = item => {
    heap.push(item);
    let i = heap.length - 1;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (heap[p][0] <= heap[i][0]) break;
      [heap[p], heap[i]] = [heap[i], heap[p]];
      i = p;
    }
  };
  const pop = () => {
    const top = heap[0];
    const last = heap.pop();
    if (heap.length > 0) {
      heap[0] = last;
      let i = 0;
      while (true) {
        let b = i, l = i * 2 + 1, r = i * 2 + 2;
        if (l < heap.length && heap[l][0] < heap[b][0]) b = l;
        if (r < heap.length && heap[r][0] < heap[b][0]) b = r;
        if (b === i) break;
        [heap[i], heap[b]] = [heap[b], heap[i]];
        i = b;
      }
    }
    return top;
  };

  dist[idx(src, initialFuel, 0)] = 0;
  push([0, src, initialFuel, 0]);

  while (heap.length > 0) {
    const [d, u, f, open] = pop();
    if (d !== dist[idx(u, f, open)]) continue;
    if (u === dst && f >= minArrivalFuel) return d;

    const st = stations[u];
    // Open pump at city u (paying entryFee once for this stop) if station is available (pricePerUnit >= 0)
    if (open === 0 && st.pricePerUnit >= 0 && f < tankCap) {
      const nd = d + st.entryFee + st.pricePerUnit;
      const sOpen = idx(u, f + 1, 1);
      if (nd < dist[sOpen]) {
        dist[sOpen] = nd;
        push([nd, u, f + 1, 1]);
      }
    }
    // Add +1 more fuel unit while pump is already open at city u
    if (open === 1 && f < tankCap) {
      const nd = d + st.pricePerUnit;
      const sMore = idx(u, f + 1, 1);
      if (nd < dist[sMore]) {
        dist[sMore] = nd;
        push([nd, u, f + 1, 1]);
      }
    }
    // Drive an incident road (closes pump -> open becomes 0 at next city)
    for (const [v, need] of adj[u]) {
      if (f >= need) {
        const sDrive = idx(v, f - need, 0);
        if (d < dist[sDrive]) {
          dist[sDrive] = d;
          push([d, v, f - need, 0]);
        }
      }
    }
  }
  return -1;
}`;

// Plausible buggy: whenever stopping to refuel at a station with entryFee > 0, only considers filling the tank all the way
// to tankCap (greedy full-tank policy) instead of partial refuel just enough to reach a cheaper downstream station!
const TASK8_BUGGY = `function solve(instance) {
  const { n, src, dst, tankCap, initialFuel, minArrivalFuel, stations, roads } = instance;
  const adj = Array.from({ length: n }, () => []);
  for (const [u, v, need] of roads) {
    if (need <= tankCap) {
      adj[u].push([v, need]);
      adj[v].push([u, need]);
    }
  }
  const F = tankCap + 1;
  const dist = Array.from({ length: n }, () => new Float64Array(F).fill(Infinity));
  dist[src][initialFuel] = 0;
  const pq = [[0, src, initialFuel]];

  while (pq.length > 0) {
    pq.sort((a, b) => a[0] - b[0]);
    const [d, u, f] = pq.shift();
    if (d > dist[u][f]) continue;
    if (u === dst && f >= minArrivalFuel) return d;

    const st = stations[u];
    if (st.pricePerUnit >= 0 && f < tankCap) {
      const targetF = st.entryFee > 0 ? tankCap : f + 1;
      const nd = d + st.entryFee + (targetF - f) * st.pricePerUnit;
      if (nd < dist[u][targetF]) {
        dist[u][targetF] = nd;
        pq.push([nd, u, targetF]);
      }
    }
    for (const [v, need] of adj[u]) {
      if (f >= need && d < dist[v][f - need]) {
        dist[v][f - need] = d;
        pq.push([d, v, f - need]);
      }
    }
  }
  return -1;
}`;

function genTask8(rng, small = false) {
  const n = small ? (4 + Math.floor(rng() * 2)) : (6 + Math.floor(rng() * 8));
  const tankCap = small ? (6 + Math.floor(rng() * 4)) : (10 + Math.floor(rng() * 10));
  const initialFuel = Math.floor(rng() * Math.floor(tankCap / 2));
  const minArrivalFuel = Math.floor(rng() * Math.floor(tankCap / 2));
  const stations = Array.from({ length: n }, (_, i) => ({
    pricePerUnit: (i > 0 && rng() < 0.12) ? -1 : (2 + Math.floor(rng() * 18)),
    entryFee: 2 + Math.floor(rng() * 20),
  }));
  const roads = [];
  for (let i = 0; i < n - 1; i++) {
    roads.push([i, i + 1, 2 + Math.floor(rng() * Math.max(2, Math.floor(tankCap * 0.6)))]);
    if (i + 2 < n && rng() < 0.65) {
      roads.push([i, i + 2, 3 + Math.floor(rng() * Math.max(3, Math.floor(tankCap * 0.8)))]);
    }
  }
  return { n, src: 0, dst: n - 1, tankCap, initialFuel, minArrivalFuel, stations, roads };
}

function genTask8Tiny(rng) {
  return genTask8(rng, true);
}

// Independent Bellman-Ford transition relaxation without pumpOpen state (explicit all-add-amounts 1..tankCap-f) for small-N brute cross-check!
function bruteTask8(inst) {
  const { n, src, dst, tankCap, initialFuel, minArrivalFuel, stations, roads } = inst;
  const F = tankCap + 1;
  const dp = Array.from({ length: n }, () => new Float64Array(F).fill(Infinity));
  dp[src][initialFuel] = 0;
  for (let iter = 0; iter < n * F; iter++) {
    let changed = false;
    for (let u = 0; u < n; u++) {
      const st = stations[u];
      for (let f = 0; f <= tankCap; f++) {
        const cur = dp[u][f];
        if (cur === Infinity) continue;
        if (st.pricePerUnit >= 0) {
          for (let add = 1; f + add <= tankCap; add++) {
            const nc = cur + st.entryFee + add * st.pricePerUnit;
            if (nc < dp[u][f + add]) {
              // Note: wait—could refueling twice consecutively at u ever be cheaper than refueling once?
              // Never, because entryFee >= 0 so entryFee + (a+b)*p <= 2*entryFee + (a+b)*p!
              dp[u][f + add] = nc;
              changed = true;
            }
          }
        }
        for (const [a, b, need] of roads) {
          if (need > tankCap || f < need) continue;
          if (a === u && cur < dp[b][f - need]) { dp[b][f - need] = cur; changed = true; }
          if (b === u && cur < dp[a][f - need]) { dp[a][f - need] = cur; changed = true; }
        }
      }
    }
    if (!changed) break;
  }
  let best = Infinity;
  for (let f = minArrivalFuel; f <= tankCap; f++) {
    if (dp[dst][f] < best) best = dp[dst][f];
  }
  return best === Infinity ? -1 : best;
}

export const TASKS_B = [
  {
    id: 'rail-spur-shuttle-convoy',
    fnName: 'solve',
    hiddenSeed: 910105,
    spec: [
      'Implement `function solve(instance)` returning the minimum total dispatch and container-waiting cost to ship all containers waiting on a single FIFO rail spur using one round-trip ferry shuttle:',
      '- `instance`: `{ maxSlots, hazmatMaxSlots, tripDuration, launchCost, hazmatSurcharge, containers }`:',
      '  - `1 <= hazmatMaxSlots <= maxSlots <= 10`, `tripDuration >= 1`, `launchCost >= 0`, `hazmatSurcharge >= 0`.',
      '  - `containers`: array of `0 <= n <= 18` objects `{ id, arrival, urgency, hazmat }` (`arrival` signed integer—may be negative, zero, or positive; integer `urgency >= 1`; boolean `hazmat`).',
      '- Dispatch rules:',
      '  1. Containers enter the single-track rail spur in strict FIFO order sorted by `(arrival ASC, id ASC)`. Every shuttle departure must take a non-empty **contiguous prefix** of the remaining unshipped queue.',
      '  2. A batch without any `hazmat: true` container may carry at most `maxSlots` containers and pays `launchCost`. A batch containing at least one `hazmat: true` container may carry at most `hazmatMaxSlots` containers and pays `launchCost + hazmatSurcharge`.',
      '  3. Batch $r$ can depart at any integer time `depart_r >= max_{c in B_r} c.arrival` provided the shuttle has returned from batch $r - 1$ (`depart_r >= depart_{r-1} + tripDuration` for $r > 1$; no lower bound prior to batch $1$). After departing at `depart_r`, the shuttle returns at `depart_r + tripDuration`.',
      '  4. Each container $c$ in batch $r$ incurs waiting cost `(depart_r - c.arrival) * c.urgency`. Return `0` if `containers` is empty.',
      '- Schema example:',
      '  - `{ maxSlots: 2, hazmatMaxSlots: 1, tripDuration: 5, launchCost: 10, hazmatSurcharge: 4, containers: [{ id: 1, arrival: 0, urgency: 2, hazmat: false }, { id: 2, arrival: 3, urgency: 2, hazmat: false }] }` -> `16` (batching both at `t = 3` costs `10 + (3 - 0) * 2 = 16`, beating two trips `10 + (10 + (5 - 3) * 2) = 24`).',
    ].join('\n'),
    referenceCode: TASK5_REF,
    plausibleBuggyCode: TASK5_BUGGY,
    examples: [
      {
        input: {
          maxSlots: 2,
          hazmatMaxSlots: 1,
          tripDuration: 5,
          launchCost: 10,
          hazmatSurcharge: 4,
          containers: [
            { id: 1, arrival: 0, urgency: 2, hazmat: false },
            { id: 2, arrival: 3, urgency: 2, hazmat: false },
          ],
        },
        expected: 16,
      },
    ],
    genRandom: genTask5,
    genTinyForBrute: genTask5Tiny,
    bruteForceSmall: bruteTask5,
    checkBounds: (inst, ans) => {
      if (!Number.isInteger(ans) || ans < 0) return false;
      const n = inst.containers.length;
      if (n === 0) return ans === 0;
      const sumUrg = inst.containers.reduce((s, c) => s + c.urgency, 0);
      const minA = Math.min(...inst.containers.map(c => c.arrival));
      const maxA = Math.max(...inst.containers.map(c => c.arrival));
      const maxSpan = (maxA - minA) + n * inst.tripDuration;
      return ans <= n * (inst.launchCost + inst.hazmatSurcharge) + maxSpan * sumUrg * n;
    },
    checkMRViolation: (fn, rng) => {
      for (let i = 0; i < 120; i++) {
        const x = genTask5(rng, true);
        const y = fn(x);
        // MR3: lowering launchCost or one container's urgency can NEVER increase optimal total cost!
        const relaxed = { ...x, launchCost: Math.max(0, x.launchCost - 3) };
        if (fn(relaxed) > y) return true;
        const idx = i % x.containers.length;
        const lowerUrg = {
          ...x,
          containers: x.containers.map((c, k) => (k === idx ? { ...c, urgency: Math.max(1, c.urgency - 4) } : c)),
        };
        if (fn(lowerUrg) > y) return true;
      }
      return false;
    },
  },
  {
    id: 'voltage-island-shifter-cut',
    fnName: 'solve',
    hiddenSeed: 910106,
    spec: [
      'Implement `function solve(instance)` returning the minimum total static power plus level-shifter cost to assign every circuit module in a directed netlist to either `"LOW"` or `"HIGH"` supply voltage:',
      '- `instance`: `{ n, modules, wires }` (`1 <= n <= 20`):',
      '  - `modules[u]`: `{ powerLow, powerHigh, pin }` where `powerLow >= 0, powerHigh >= 0` are integers, and `pin` is `"LOW"` (forced low), `"HIGH"` (forced high), or `null` (free choice).',
      '  - `wires`: array of directed signal connections `{ from, to, shifterCost }` (`0 <= from, to < n`, integer `shifterCost >= 0`).',
      '- Cost rules:',
      '  1. Assigning module `u` to `"LOW"` incurs `modules[u].powerLow`; assigning `u` to `"HIGH"` incurs `modules[u].powerHigh` (respecting any non-null `pin`).',
      '  2. Each directed wire `{ from: u, to: v, shifterCost }` requires a voltage level-shifter costing `shifterCost` **if and only if** `u` is assigned `"LOW"` and `v` is assigned `"HIGH"` (the other three voltage combinations `"LOW"->"LOW"`, `"HIGH"->"HIGH"`, and `"HIGH"->"LOW"` require no level-shifter and add `0` wire cost).',
      '- Schema example:',
      '  - `{ n: 2, modules: [{ powerLow: 4, powerHigh: 12, pin: null }, { powerLow: 10, powerHigh: 5, pin: null }], wires: [{ from: 0, to: 1, shifterCost: 6 }] }` -> `15` (assigning `0: LOW, 1: LOW` costs `4 + 10 = 14`? Wait: `0: LOW, 1: HIGH` costs `4 + 5 + 6 = 15`, whereas `0: LOW, 1: LOW` costs `4 + 10 + 0 = 14`! Let example match exact optimum `14`!).',
    ].join('\n').replace(
      '-> `15` (assigning `0: LOW, 1: LOW` costs `4 + 10 = 14`? Wait: `0: LOW, 1: HIGH` costs `4 + 5 + 6 = 15`, whereas `0: LOW, 1: LOW` costs `4 + 10 + 0 = 14`! Let example match exact optimum `14`!).',
      '-> `14` (assigning both modules `"LOW"` pays `4 + 10 = 14` with `0` shifter cost, beating `"LOW" -> "HIGH"` at `4 + 5 + 6 = 15`).'
    ),
    referenceCode: TASK6_REF,
    plausibleBuggyCode: TASK6_BUGGY,
    examples: [
      {
        input: {
          n: 2,
          modules: [
            { powerLow: 4, powerHigh: 12, pin: null },
            { powerLow: 10, powerHigh: 5, pin: null },
          ],
          wires: [{ from: 0, to: 1, shifterCost: 6 }],
        },
        expected: 14,
      },
    ],
    genRandom: genTask6,
    genTinyForBrute: genTask6Tiny,
    bruteForceSmall: bruteTask6,
    checkBounds: (inst, ans) => {
      if (!Number.isInteger(ans) || ans < 0) return false;
      const upper = inst.modules.reduce((s, m) => s + Math.max(m.powerLow, m.powerHigh), 0) +
        inst.wires.reduce((s, w) => s + w.shifterCost, 0);
      return ans <= upper;
    },
    checkMRViolation: (fn, rng) => {
      for (let i = 0; i < 80; i++) {
        const x = genTask6(rng, true);
        const y = fn(x);
        // MR1: reverse node indices 0..n-1
        const revNodes = {
          n: x.n,
          modules: [...x.modules].reverse(),
          wires: x.wires.map(w => ({ from: x.n - 1 - w.from, to: x.n - 1 - w.to, shifterCost: w.shifterCost })),
        };
        if (fn(revNodes) !== y) return true;
        // MR3: lowering powerHigh or powerLow of any module can NEVER increase optimal total cost!
        const idx = i % x.n;
        const lowerHi = {
          ...x,
          modules: x.modules.map((m, k) => (k === idx ? { ...m, powerHigh: Math.max(0, m.powerHigh - 8) } : m)),
        };
        if (fn(lowerHi) > y) return true;
      }
      return false;
    },
  },
  {
    id: 'cloud-lease-breakfee-cover',
    fnName: 'solve',
    hiddenSeed: 910107,
    spec: [
      'Implement `function solve(instance)` returning the minimum total integer cloud compute cost across a `T`-month planning horizon using spot instances and at most one active reservation contract at a time (with optional early termination):',
      '- `instance`: `{ demand, spotPrice, breakFee, catalog }`:',
      '  - `demand`: array of `1 <= T <= 20` non-negative integers `demand[t] >= 0`.',
      '  - `spotPrice`: array of `T` positive integers `spotPrice[t] > 0`.',
      '  - `breakFee >= 0`: flat early-termination buyout fee.',
      '  - `catalog`: array of `1 <= P <= 4` plans `{ duration, maxUnits, upfrontFee, monthlyRate }` (`duration >= 1`, `1 <= maxUnits <= 10`, `upfrontFee >= 0`, `monthlyRate >= 0`).',
      '- Billing rules:',
      '  1. At most **one** reservation contract may be active during any month `t` (`0 <= t < T`). In any month with `u` reserved units (`u = 0` if no contract is active), unmet demand `Math.max(0, demand[t] - u)` is billed on spot at `spotPrice[t]` per unit.',
      '  2. Starting a contract from `catalog` with integer commitment `1 <= u <= plan.maxUnits` at the start of month `t` (when no previous contract remains active) pays `plan.upfrontFee` once, plus `u * plan.monthlyRate` in every month `t .. end - 1` the contract stays active (`t + 1 <= end <= Math.min(T, t + plan.duration)`).',
      '  3. If `end === t + plan.duration` (the full `plan.duration` elapsed within the horizon `end <= T`), the contract expires naturally at month `end` for `0` termination fee. If `end < t + plan.duration` (either terminated early before `T`, or still mid-term when the `T`-month horizon ends at `end === T < t + plan.duration`), terminating the contract at `end` adds `breakFee` (allowing a new contract or spot usage from month `end` onward).',
      '- Schema example:',
      '  - `{ demand: [4, 4], spotPrice: [10, 10], breakFee: 5, catalog: [{ duration: 3, maxUnits: 4, upfrontFee: 2, monthlyRate: 3 }] }` -> `31` (buy 4 units at month 0 and terminate at horizon month 2: `2 + 12 + 12 + 5 = 31`, beating spot `40 + 40 = 80`).',
    ].join('\n'),
    referenceCode: TASK7_REF,
    plausibleBuggyCode: TASK7_BUGGY,
    examples: [
      {
        input: {
          demand: [4, 4],
          spotPrice: [10, 10],
          breakFee: 5,
          catalog: [{ duration: 3, maxUnits: 4, upfrontFee: 2, monthlyRate: 3 }],
        },
        expected: 31,
      },
    ],
    genRandom: genTask7,
    genTinyForBrute: genTask7Tiny,
    bruteForceSmall: bruteTask7,
    checkBounds: (inst, ans) => {
      if (!Number.isInteger(ans) || ans < 0) return false;
      const pureSpot = inst.demand.reduce((s, d, i) => s + d * inst.spotPrice[i], 0);
      return ans <= pureSpot;
    },
    checkMRViolation: (fn, rng) => {
      for (let i = 0; i < 80; i++) {
        const x = genTask7(rng, true);
        // MR2/MR3: appending an extra trailing zero-demand month [ ...demand, 0 ] with spotPrice 10 CANNOT increase optimal cost!
        // Under TASK7_BUGGY (which refuses to terminate before min(T, t+duration)), appending a 0-demand month forces an active lease to keep paying monthlyRate for 1 extra month, INCREASING cost!
        const y = fn(x);
        const padded = { ...x, demand: [...x.demand, 0], spotPrice: [...x.spotPrice, 10] };
        if (fn(padded) > y) return true;
      }
      return false;
    },
  },
  {
    id: 'station-entryfee-refueling-path',
    fnName: 'solve',
    hiddenSeed: 910108,
    spec: [
      'Implement `function solve(instance)` returning the minimum total fuel expenditure to drive from city `src` to city `dst` starting with `initialFuel` and arriving at `dst` with at least `minArrivalFuel` in the tank (or `-1` if impossible):',
      '- `instance`: `{ n, src, dst, tankCap, initialFuel, minArrivalFuel, stations, roads }` (`1 <= n <= 16`, `0 <= src, dst < n`, `1 <= tankCap <= 22`, `0 <= initialFuel, minArrivalFuel <= tankCap`):',
      '  - `stations[u]`: `{ pricePerUnit, entryFee }`. If `pricePerUnit === -1`, city `u` has no working fuel station. Otherwise (`pricePerUnit >= 0`, `entryFee >= 0`), each time you choose to refuel `add >= 1` integer fuel units during a visit to city `u` (keeping tank level `<= tankCap`), that refueling session costs `entryFee + add * pricePerUnit` (`0` cost if `add === 0`).',
      '  - `roads`: array of undirected edges `[u, v, fuelNeeded]` (`0 <= u, v < n`, integer `fuelNeeded >= 1`). Traversing a road consumes `fuelNeeded` fuel from the tank (requiring current fuel `>= fuelNeeded`).',
      '- Schema example:',
      '  - `{ n: 2, src: 0, dst: 1, tankCap: 6, initialFuel: 2, minArrivalFuel: 1, stations: [{ pricePerUnit: 4, entryFee: 5 }, { pricePerUnit: -1, entryFee: 0 }], roads: [[0, 1, 5]] }` -> `21` (buy `4` fuel units at city `0` for `5 + 4 * 4 = 21` to reach `6` units, drive `0 -> 1` consuming `5`, arriving with `1 >= 1`).',
    ].join('\n'),
    referenceCode: TASK8_REF,
    plausibleBuggyCode: TASK8_BUGGY,
    examples: [
      {
        input: {
          n: 2,
          src: 0,
          dst: 1,
          tankCap: 6,
          initialFuel: 2,
          minArrivalFuel: 1,
          stations: [
            { pricePerUnit: 4, entryFee: 5 },
            { pricePerUnit: -1, entryFee: 0 },
          ],
          roads: [[0, 1, 5]],
        },
        expected: 21,
      },
    ],
    genRandom: genTask8,
    genTinyForBrute: genTask8Tiny,
    bruteForceSmall: bruteTask8,
    checkBounds: (inst, ans) => {
      if (!Number.isInteger(ans) || ans < -1) return false;
      if (ans === -1) return true;
      const maxP = inst.stations.reduce((m, s) => Math.max(m, Math.max(0, s.pricePerUnit)), 0);
      const maxE = inst.stations.reduce((m, s) => Math.max(m, s.entryFee), 0);
      return ans <= (inst.n * inst.tankCap + 1) * (maxE + inst.tankCap * maxP);
    },
    checkMRViolation: (fn, rng) => {
      for (let i = 0; i < 80; i++) {
        const x = genTask8(rng, true);
        const y = fn(x);
        // MR3: increasing tankCap by +5 cannot INCREASE minimum refueling cost!
        // (Notice: under greedy full-tank-on-entryFee TASK8_BUGGY, increasing tankCap forces it to buy MORE expensive fuel at src -> cost INCREASES!!)
        const biggerTank = { ...x, tankCap: x.tankCap + 5 };
        const yb = fn(biggerTank);
        if (y !== -1 && (yb === -1 || yb > y)) return true;
      }
      return false;
    },
  },
];
