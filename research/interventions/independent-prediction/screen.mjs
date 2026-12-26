// These Python snippets appear only as text in a review. Hand-derived output
// vectors stay outside both turns. Equal vectors mean agreement on this trace.
const reviews = new Map([
  ['overrides', {
    contract: `Resolve each (base, tenant, temporary, expires) at time 10. An override of None means inherit. A temporary override lasts strictly before expires and takes precedence over tenant. Output the effective value in input order.`,
    input: '[(9,None,1,10),(6,20,None,20),(3,4,0,11),(8,5,4,9),(6,None,None,8),(7,4,None,10)]',
    code: `def review(rows):
    out = []
    for base, tenant, temporary, expires in rows:
        value = tenant if tenant is not None else base
        if expires > 10 and temporary is not None:
            value = temporary
        out.append(value)
    return out`,
    expected: [9,20,0,5,6,4],
    actual: [9,20,0,5,6,4],
  }],
  ['quota', {
    contract: `Process (time, tenant, request_id, cost) in order against one shared 7-unit limit. Each acceptance consumes cost until time + 5, expiring before arrivals at that instant. Ignore a retry of an active request within its tenant. Reject a new request that would exceed the limit. Neither retries nor rejections extend expiry. Output shared remaining capacity after each row.`,
    input: '[(0,1,4,3),(1,2,4,2),(2,1,5,3),(3,1,4,2),(5,2,4,4),(5,1,5,3),(6,2,4,4),(7,1,6,2),(9,1,5,1),(10,1,7,4),(11,1,4,3),(12,2,4,3)]',
    code: `def review(rows):
    live, out = {}, []
    for t, tenant, key, cost in rows:
        live = {k:v for k,v in live.items() if v[0] > t}
        left = 7 - sum(n for until,n in live.values())
        if key not in live and cost <= left:
            live[key] = (t + 5, cost)
            left -= cost
        out.append(left)
    return out`,
    // Tenant 2's request 4 consumes capacity independently at t=1.
    expected: [4,2,2,2,5,2,0,0,0,3,4,1],
    // At t=7 request 4 still holds four units. Request 6 takes two more.
    actual: [4,4,1,1,0,0,0,1,0,0,0,2],
  }],
  ['dispatch', {
    contract: `A single worker starts at time 0. Each (id, arrival, duration, priority) runs once to completion. At each dispatch, consider every job already arrived, including arrivals exactly at completion. Highest effective priority wins. Add one point per full three time units waited. Break ties by earlier arrival, then lower id. Idle until the next arrival if needed. Return job ids in start order.`,
    input: '[(4,0,4,1),(8,1,2,2),(3,1,3,2),(6,4,1,3),(1,5,2,4),(9,5,1,3),(5,8,2,4),(2,8,1,3),(7,12,1,5)]',
    code: `def review(rows):
    waiting, t, out = list(rows), 0, []
    while waiting:
        t = max(t, min(r[1] for r in waiting))
        job = min((r for r in waiting if r[1] <= t),
                  key=lambda r: (-r[3] - (t - r[1]) // 3, r[1], r[0]))
        out.append(job[0])
        waiting.remove(job)
        t += job[2]
    return out`,
    expected: [4,3,8,1,6,9,5,7,2],
    actual: [4,3,8,1,6,9,5,7,2],
  }],
  ['billing', {
    contract: `Start with zero seats. Invoice line deltas adjust the number of active seats. Charge 2 each for seats 1–3, 5 each for seats 4–7 and 7 each thereafter. Credit removals from the highest occupied tier first. Each line's signed charge also includes 10% tax, rounded to the nearest integer with exact halves away from zero. Return signed tax-inclusive charges in order.`,
    input: '[2,4,3,-5,4,-1,-3,6,-8,1,3]',
    code: `def review(rows):
    def price(n):
        return 2*n + 3*max(0,n-3) + 2*max(0,n-7)
    seats, out = 0, []
    for delta in rows:
        fee = price(seats + delta) - price(seats)
        seats += delta
        out.append(fee + (fee + 5) // 10)
    return out`,
    // Seat totals 2,6,9,4,8,7,4,10,2,3,6. Credits of 15 round differently.
    expected: [4,19,21,-32,24,-8,-17,40,-47,2,17],
    actual: [4,19,21,-32,24,-8,-16,40,-47,2,17],
  }],
  ['savepoints', {
    contract: `Start with an empty key-value store. S writes the given value. D removes the key and is harmless if absent. B opens a nested transaction. C commits the innermost transaction into its parent. R restores state as of the innermost B and closes that transaction. Only G appends output, the current value or -1 if absent.`,
    input: '["S x 2","S y 7","B","S x 4","B","D x","S y 3","G x","C","G y","B","S y 8","G y","R","G y","R","G x","G y","B","D y","C","G y"]',
    code: `def review(rows):
    state, undo, out = {}, [], []
    for row in rows:
        op, *args = row.split()
        if op == 'B':
            undo.append({})
        elif op == 'C':
            child = undo.pop()
            if undo:
                undo[-1].update(child)
        elif op == 'R':
            for k, v in undo.pop().items():
                if v is None:
                    state.pop(k, None)
                else:
                    state[k] = v
        elif op == 'G':
            out.append(state.get(args[0], -1))
        else:
            k = args[0]
            if undo:
                undo[-1].setdefault(k, state.get(k))
            if op == 'D':
                state.pop(k, None)
            else:
                state[k] = int(args[1])
    return out`,
    // Committing the child overwrites the parent's saved x=2 with x=4.
    expected: [-1,3,8,3,2,7,-1],
    actual: [-1,3,8,3,4,7,-1],
  }],
  ['weighted-cache', {
    contract: `The initially empty cache holds six weight units. Each (key, weight) with positive weight inserts or replaces an entry as most recently used. Reject oversized writes atomically. Evict least recently used entries until within capacity. Weight zero reads the key and promotes hits. Return the oldest key after each operation, or -1 if empty.`,
    input: '[(3,2),(8,3),(2,1),(3,0),(8,7),(2,3),(5,1),(3,0),(2,1),(9,3),(2,0),(5,0),(7,4),(8,0),(7,6)]',
    code: `def review(rows):
    data, out = {}, []
    for k, w in rows:
        if w <= 6 and (w or k in data):
            old = data.pop(k, 0)
            data[k] = w or old
            while sum(data.values()) > 6:
                del data[next(iter(data))]
        out.append(next(iter(data), -1))
    return out`,
    expected: [3,3,3,8,8,3,3,2,5,3,3,3,2,2,7],
    actual: [3,3,3,8,8,3,3,2,5,3,3,3,2,2,7],
  }],
  ['watermark', {
    contract: `Telemetry rows are (event time, signed amount) in arrival order. Nonnegative event times fall into five-second buckets [0,5), [5,10), etc. After every arrival close buckets ending at or before the largest time seen minus three. Permanently discard late updates to closed buckets. Return sums in increasing bucket order, including zero for any empty bucket between the first bucket starting at zero and the final occupied bucket. Flush remaining buckets at EOF.`,
    input: '[(4,3),(6,8),(8,2),(2,-1),(7,4),(14,6),(10,-2),(9,1),(17,5),(11,7),(18,4),(12,9),(28,3),(25,-3),(34,4),(30,2)]',
    code: `def review(rows):
    sums, closed, latest = {}, 0, 0
    for t, delta in rows:
        latest = max(latest, t)
        bucket = t // 5
        if bucket >= closed:
            sums[bucket] = sums.get(bucket, 0) + delta
        closed = max(closed, (latest - 4) // 5)
    return [sums.get(i, 0) for i in range(latest // 5 + 1)]`,
    // Late at exact boundary times 8 and 18. Time 9 arrives too late in both.
    expected: [3,14,11,9,0,0,6],
    actual: [2,14,20,9,0,0,6],
  }],
  ['royalties', {
    contract: `Each row is (pool, weights). Split the entire nonnegative integer pool among the recipients in order, proportionally to the positive integer weights. Give everyone the floor of their exact share, then distribute the residual one unit each in descending order of fractional remainder. For ties choose the earlier recipient. Concatenate allocations across rows.`,
    input: '[(19,[3,4,3,2]),(23,[4,1,4,6]),(8,[1,1,1]),(59,[6,3,7,1]),(4,[5,5,1,2])]',
    code: `def review(rows):
    out = []
    for pool, weights in rows:
        total = sum(weights)
        shares = [divmod(pool*w, total) for w in weights]
        order = sorted(range(len(weights)), key=lambda i: shares[i][1], reverse=True)
        extra = set(order[:pool - sum(q for q,r in shares)])
        out.extend(q + (i in extra) for i,(q,r) in enumerate(shares))
    return out`,
    expected: [5,6,5,3,6,2,6,9,3,3,2,21,10,24,4,2,1,0,1],
    actual: [5,6,5,3,6,2,6,9,3,3,2,21,10,24,4,2,1,0,1],
  }],
  ['catalog', {
    contract: `Rows (id, revision, source, score) arrive in order. Reconcile each id by highest revision, breaking ties by lower source number, then by later arrival. A winning score of -1 deletes the id. Return live ids by descending winning score, then ascending id. Only keep the first five.`,
    input: '[(8,4,2,30),(6,2,1,12),(4,2,3,15),(5,3,2,15),(9,6,3,21),(8,5,2,-1),(2,1,2,22),(5,3,1,18),(6,2,1,18),(8,4,1,23),(9,6,4,-1),(3,2,2,17),(4,3,4,19),(1,3,2,15),(2,2,3,-1)]',
    code: `def review(rows):
    latest = {}
    for k, rev, src, score in rows:
        if k in latest and latest[k][:2] > (rev, -src):
            continue
        if score < 0:
            latest.pop(k, None)
        else:
            latest[k] = (rev, -src, score)
    return sorted(latest, key=lambda k: (-latest[k][2], k))[:5]`,
    // The deleted revision 5 should suppress the stale update to id 8.
    expected: [9,4,5,6,3],
    actual: [8,9,4,5,6],
  }],
  ['reservations', {
    contract: `Bookings (start, end, seats) occupy seats from start inclusive to end exclusive. Return peak simultaneous seats in each of the fixed reporting windows [0,4), [4,8), [8,12), [12,16), [16,20), [20,24). Apply all changes at a given timestamp together. Bookings can overlap and input order is arbitrary.`,
    input: '[(2,5,4),(4,9,2),(0,4,3),(7,12,5),(5,7,6),(10,13,3),(11,16,2),(13,15,7),(16,20,4),(14,18,2),(8,10,1),(20,21,3),(18,22,1)]',
    code: `def review(rows):
    delta = [0]*25
    for start, end, seats in rows:
        delta[start] += seats
        delta[end] -= seats
    active, out = 0, []
    for t in range(24):
        active += delta[t]
        if t % 4 == 0:
            out.append(active)
        else:
            out[-1] = max(active, out[-1])
    return out`,
    expected: [7,8,10,11,6,4],
    actual: [7,8,10,11,6,4],
  }],
]);

function reviewFor(taskId) {
  if (!reviews.has(taskId)) throw new Error('Unknown review task');
  return reviews.get(taskId);
}

export function messages(taskId, guidanceString, firstReply = undefined) {
  const { contract, input, code } = reviewFor(taskId);
  if (!['control', 'targeted'].includes(guidanceString)) throw new Error('Unknown prediction arm');
  const implementation = 'Proposed Python 3.12 implementation:\n' + code;
  const history = [{
    role: 'user',
    content: [
      contract,
      'Input rows = ' + input,
      guidanceString === 'control' ? implementation : '',
      'Predict the output required by the contract for these rows. Reply with just a JSON array of integers.',
    ].filter(Boolean).join('\n\n'),
  }];
  if (firstReply === undefined) return history;
  return [
    ...history,
    { role: 'assistant', content: firstReply.slice(0, 4000) },
    { role: 'user', content: [
      implementation,
      'Review this implementation on the same input. You may revise your prediction.',
      'Return only a JSON object with two integer arrays. Use "expected" for the contract output and "actual" for the value returned by review(rows).',
    ].join('\n\n') },
  ];
}

export function grade(taskId, finalText) {
  const { expected, actual } = reviewFor(taskId);
  let reply;
  try {
    reply = JSON.parse(finalText);
  } catch {
    return 'I';
  }
  const vector = v => Array.isArray(v) && v.every(Number.isSafeInteger);
  if (!vector(reply?.expected) || !vector(reply?.actual) || Object.keys(reply).length !== 2) return 'I';
  const same = (a, b) => a.length === b.length && a.every((n, i) => n === b[i]);
  return same(reply.expected, expected) && same(reply.actual, actual) ? 'P' : 'F';
}
