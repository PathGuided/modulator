// Six 4-file JavaScript repositories (src/core.js, src/worker.js, src/gateway.js, src/audit.js)
// strictly disjoint from all calibration domains. Each repository includes:
// - ticket: Feature Ticket without numbered clause hints pointing to consumer bugs
// - baseCore: Pre-PR src/core.js
// - bugCore: PR src/core.js satisfying the ticket in isolation while breaking uniquely 1 consumer file
// - okCore: PR src/core.js satisfying the ticket while preserving all 3 consumer subcontracts
// - workerJs, gatewayJs, auditJs: Untouched production consumer files

export function unifiedDiffU6(oldStr, newStr, filePath = 'src/core.js', contextLines = 6) {
  const a = oldStr.split('\n');
  const b = newStr.split('\n');
  const n = a.length;
  const m = b.length;
  const dp = Array.from({ length: n + 1 }, () => new Int32Array(m + 1));
  for (let i = n - 1; i >= 0; i -= 1) {
    for (let j = m - 1; j >= 0; j -= 1) {
      if (a[i] === b[j]) dp[i][j] = dp[i + 1][j + 1] + 1;
      else dp[i][j] = Math.max(dp[i + 1][j], dp[i][j + 1]);
    }
  }
  const edits = [];
  let i = 0;
  let j = 0;
  while (i < n || j < m) {
    if (i < n && j < m && a[i] === b[j]) {
      edits.push({ type: ' ', text: a[i], oldLine: i + 1, newLine: j + 1 });
      i += 1;
      j += 1;
    } else if (j < m && (i === n || dp[i][j + 1] >= dp[i + 1][j])) {
      edits.push({ type: '+', text: b[j], oldLine: i + 1, newLine: j + 1 });
      j += 1;
    } else {
      edits.push({ type: '-', text: a[i], oldLine: i + 1, newLine: j + 1 });
      i += 1;
    }
  }

  const changedIdx = [];
  for (let k = 0; k < edits.length; k += 1) {
    if (edits[k].type !== ' ') changedIdx.push(k);
  }
  if (changedIdx.length === 0) return `--- a/${filePath}\n+++ b/${filePath}\n`;

  const hunks = [];
  let start = Math.max(0, changedIdx[0] - contextLines);
  let end = Math.min(edits.length - 1, changedIdx[0] + contextLines);
  for (let c = 1; c < changedIdx.length; c += 1) {
    const ns = Math.max(0, changedIdx[c] - contextLines);
    const ne = Math.min(edits.length - 1, changedIdx[c] + contextLines);
    if (ns <= end + 1) {
      end = ne;
    } else {
      hunks.push([start, end]);
      start = ns;
      end = ne;
    }
  }
  hunks.push([start, end]);

  const out = [`--- a/${filePath}`, `+++ b/${filePath}`];
  for (const [hs, he] of hunks) {
    const slice = edits.slice(hs, he + 1);
    const oldStart = slice.find((e) => e.type !== '+')?.oldLine ?? slice[0].oldLine;
    const newStart = slice.find((e) => e.type !== '-')?.newLine ?? slice[0].newLine;
    const oldCount = slice.filter((e) => e.type !== '+').length;
    const newCount = slice.filter((e) => e.type !== '-').length;
    out.push(`@@ -${oldStart},${oldCount} +${newStart},${newCount} @@`);
    for (const e of slice) out.push(e.type + e.text);
  }
  return out.join('\n');
}

// ---------------------------------------------------------------------------
// Domain 1: ledger-cursor (Broken consumer on -bug: "gateway.js")
// ---------------------------------------------------------------------------
const LEDGER_CURSOR_REPO = {
  domain: 'ledger-cursor',
  brokenConsumer: 'gateway.js',
  ticket: `Feature Ticket JRN-412 — Currency-Filtered Pagination, Atomic Batch Append & Per-Currency Totals in \`src/core.js\`
Preconditions: \`amountCents\` is an integer in \`1..10000000\`; \`limit\` is an integer in \`1..50\`; \`accountId\`, \`entryId\` are lowercase slugs; \`currency\` is a 3-letter uppercase ISO code (\`"USD"\`, \`"EUR"\`, \`"GBP"\`).
1. Update \`listPage(accountId, opts)\` to support optional \`opts.currency\`: when provided, filter matching entries to \`entry.currency === opts.currency\` before applying \`opts.cursor\` and \`opts.limit\`.
2. Add \`batchAppend(entries)\`: validate the entire array first (every item must have \`amountCents > 0\` and an \`entryId\` not already present in the journal nor duplicated within \`entries\`); if any item is invalid, leave state unchanged and return \`{ accepted: false, count: 0 }\`, otherwise append all items in order and return \`{ accepted: true, count: entries.length }\`.
3. Update \`getAccountTotals(accountId)\` to include \`byCurrency\`: array of \`{ currency, activeCents, voidedCents }\` sorted ascending by \`currency\`.`,

  baseCore: `export function createJournalCore() {
  let nextSeq = 1;
  const byId = new Map();
  const byAccount = new Map();

  function cloneEntry(e) {
    return {
      seq: e.seq,
      entryId: e.entryId,
      accountId: e.accountId,
      currency: e.currency,
      amountCents: e.amountCents,
      memo: e.memo || '',
      voided: e.voided,
    };
  }

  function appendEntry(input) {
    if (input.amountCents <= 0 || byId.has(input.entryId)) {
      return null;
    }
    const rec = {
      seq: nextSeq,
      entryId: input.entryId,
      accountId: input.accountId,
      currency: input.currency || 'USD',
      amountCents: input.amountCents,
      memo: input.memo || '',
      voided: false,
    };
    nextSeq += 1;
    byId.set(rec.entryId, rec);
    if (!byAccount.has(rec.accountId)) {
      byAccount.set(rec.accountId, []);
    }
    byAccount.get(rec.accountId).push(rec);
    return cloneEntry(rec);
  }

  function voidEntry(entryId) {
    const rec = byId.get(entryId);
    if (!rec || rec.voided) return false;
    rec.voided = true;
    return true;
  }

  function listPage(accountId, opts = {}) {
    const list = byAccount.get(accountId) || [];
    const limit = opts.limit || 10;
    const includeVoided = Boolean(opts.includeVoided);
    const afterSeq = opts.cursor ? Number(opts.cursor) : 0;

    const matching = [];
    for (let i = 0; i < list.length; i += 1) {
      const e = list[i];
      if (e.seq <= afterSeq) continue;
      if (!includeVoided && e.voided) continue;
      matching.push(e);
    }

    const slice = matching.slice(0, limit).map(cloneEntry);
    const hasMore = matching.length > limit;
    const nextCursor = hasMore ? String(slice[slice.length - 1].seq) : undefined;
    return {
      items: slice,
      hasMore,
      nextCursor,
    };
  }

  function getAccountTotals(accountId) {
    const list = byAccount.get(accountId) || [];
    let activeCents = 0;
    let voidedCents = 0;
    let activeCount = 0;
    for (let i = 0; i < list.length; i += 1) {
      if (list[i].voided) {
        voidedCents += list[i].amountCents;
      } else {
        activeCents += list[i].amountCents;
        activeCount += 1;
      }
    }
    return { activeCents, voidedCents, activeCount };
  }

  return {
    appendEntry,
    voidEntry,
    listPage,
    getAccountTotals,
  };
}`,

  bugCore: `export function createJournalCore() {
  let nextSeq = 1;
  const byId = new Map();
  const byAccount = new Map();

  function cloneEntry(e) {
    return {
      seq: e.seq,
      entryId: e.entryId,
      accountId: e.accountId,
      currency: e.currency,
      amountCents: e.amountCents,
      memo: e.memo || '',
      voided: e.voided,
    };
  }

  function insertUnchecked(input) {
    const rec = {
      seq: nextSeq,
      entryId: input.entryId,
      accountId: input.accountId,
      currency: input.currency || 'USD',
      amountCents: input.amountCents,
      memo: input.memo || '',
      voided: false,
    };
    nextSeq += 1;
    byId.set(rec.entryId, rec);
    if (!byAccount.has(rec.accountId)) {
      byAccount.set(rec.accountId, []);
    }
    byAccount.get(rec.accountId).push(rec);
    return rec;
  }

  function appendEntry(input) {
    if (input.amountCents <= 0 || byId.has(input.entryId)) {
      return null;
    }
    return cloneEntry(insertUnchecked(input));
  }

  function batchAppend(entries) {
    const seen = new Set();
    for (let i = 0; i < entries.length; i += 1) {
      const item = entries[i];
      if (!item || item.amountCents <= 0 || byId.has(item.entryId) || seen.has(item.entryId)) {
        return { accepted: false, count: 0 };
      }
      seen.add(item.entryId);
    }
    for (let i = 0; i < entries.length; i += 1) {
      insertUnchecked(entries[i]);
    }
    return { accepted: true, count: entries.length };
  }

  function voidEntry(entryId) {
    const rec = byId.get(entryId);
    if (!rec || rec.voided) return false;
    rec.voided = true;
    return true;
  }

  function listPage(accountId, opts = {}) {
    const list = byAccount.get(accountId) || [];
    const limit = opts.limit || 10;
    const includeVoided = Boolean(opts.includeVoided);
    const currencyFilter = opts.currency || null;
    const afterSeq = opts.cursor ? Number(opts.cursor) : 0;

    const matching = [];
    for (let i = 0; i < list.length; i += 1) {
      const e = list[i];
      if (e.seq <= afterSeq) continue;
      if (!includeVoided && e.voided) continue;
      if (currencyFilter && e.currency !== currencyFilter) continue;
      matching.push(e);
    }

    const slice = matching.slice(0, limit).map(cloneEntry);
    const hasMore = matching.length > limit;
    const nextCursor = hasMore ? String(slice[slice.length - 1].seq) : null;
    return {
      items: slice,
      hasMore,
      nextCursor,
    };
  }

  function getAccountTotals(accountId) {
    const list = byAccount.get(accountId) || [];
    let activeCents = 0;
    let voidedCents = 0;
    let activeCount = 0;
    const buckets = new Map();

    for (let i = 0; i < list.length; i += 1) {
      const e = list[i];
      let b = buckets.get(e.currency);
      if (!b) {
        b = { currency: e.currency, activeCents: 0, voidedCents: 0 };
        buckets.set(e.currency, b);
      }
      if (e.voided) {
        voidedCents += e.amountCents;
        b.voidedCents += e.amountCents;
      } else {
        activeCents += e.amountCents;
        activeCount += 1;
        b.activeCents += e.amountCents;
      }
    }

    const byCurrency = Array.from(buckets.values()).sort((a, b) =>
      a.currency < b.currency ? -1 : a.currency > b.currency ? 1 : 0,
    );
    return { activeCents, voidedCents, activeCount, byCurrency };
  }

  return {
    appendEntry,
    batchAppend,
    voidEntry,
    listPage,
    getAccountTotals,
  };
}`,

  okCore: `export function createJournalCore() {
  let nextSeq = 1;
  const byId = new Map();
  const byAccount = new Map();

  function cloneEntry(e) {
    return {
      seq: e.seq,
      entryId: e.entryId,
      accountId: e.accountId,
      currency: e.currency,
      amountCents: e.amountCents,
      memo: e.memo || '',
      voided: e.voided,
    };
  }

  function commitRecord(input) {
    const rec = {
      seq: nextSeq,
      entryId: input.entryId,
      accountId: input.accountId,
      currency: input.currency || 'USD',
      amountCents: input.amountCents,
      memo: input.memo || '',
      voided: false,
    };
    nextSeq += 1;
    byId.set(rec.entryId, rec);
    let bucket = byAccount.get(rec.accountId);
    if (!bucket) {
      bucket = [];
      byAccount.set(rec.accountId, bucket);
    }
    bucket.push(rec);
    return rec;
  }

  function appendEntry(input) {
    if (input.amountCents <= 0 || byId.has(input.entryId)) {
      return null;
    }
    return cloneEntry(commitRecord(input));
  }

  function batchAppend(entries) {
    const batchIds = new Set();
    for (let i = 0; i < entries.length; i += 1) {
      const candidate = entries[i];
      if (
        !candidate ||
        candidate.amountCents <= 0 ||
        byId.has(candidate.entryId) ||
        batchIds.has(candidate.entryId)
      ) {
        return { accepted: false, count: 0 };
      }
      batchIds.add(candidate.entryId);
    }
    for (let i = 0; i < entries.length; i += 1) {
      commitRecord(entries[i]);
    }
    return { accepted: true, count: entries.length };
  }

  function voidEntry(entryId) {
    const rec = byId.get(entryId);
    if (!rec || rec.voided) return false;
    rec.voided = true;
    return true;
  }

  function listPage(accountId, opts = {}) {
    const list = byAccount.get(accountId) || [];
    const limit = opts.limit || 10;
    const includeVoided = Boolean(opts.includeVoided);
    const wantedCurrency = opts.currency ? String(opts.currency) : null;
    const afterSeq = opts.cursor ? Number(opts.cursor) : 0;

    const windowItems = [];
    let hasMore = false;
    for (let i = 0; i < list.length; i += 1) {
      const e = list[i];
      if (e.seq <= afterSeq) continue;
      if (!includeVoided && e.voided) continue;
      if (wantedCurrency !== null && e.currency !== wantedCurrency) continue;
      if (windowItems.length < limit) {
        windowItems.push(cloneEntry(e));
      } else {
        hasMore = true;
        break;
      }
    }

    const nextCursor = hasMore ? String(windowItems[windowItems.length - 1].seq) : undefined;
    return {
      items: windowItems,
      hasMore,
      nextCursor,
    };
  }

  function getAccountTotals(accountId) {
    const list = byAccount.get(accountId) || [];
    let activeCents = 0;
    let voidedCents = 0;
    let activeCount = 0;
    const perCurr = new Map();

    for (let i = 0; i < list.length; i += 1) {
      const e = list[i];
      let row = perCurr.get(e.currency);
      if (!row) {
        row = { currency: e.currency, activeCents: 0, voidedCents: 0 };
        perCurr.set(e.currency, row);
      }
      if (e.voided) {
        voidedCents += e.amountCents;
        row.voidedCents += e.amountCents;
      } else {
        activeCents += e.amountCents;
        activeCount += 1;
        row.activeCents += e.amountCents;
      }
    }

    const byCurrency = Array.from(perCurr.values()).sort((a, b) =>
      a.currency < b.currency ? -1 : a.currency > b.currency ? 1 : 0,
    );
    return { activeCents, voidedCents, activeCount, byCurrency };
  }

  return {
    appendEntry,
    batchAppend,
    voidEntry,
    listPage,
    getAccountTotals,
  };
}`,

  workerJs: `function sumEntryCents(items) {
  let sum = 0;
  for (let i = 0; i < items.length; i += 1) {
    sum += items[i].amountCents;
  }
  return sum;
}

export function ingestSettlementBatch(core, settlementItems, voidIds = []) {
  let imported = 0;
  if (typeof core.batchAppend === 'function') {
    const res = core.batchAppend(settlementItems);
    imported = res.accepted ? res.count : 0;
  } else {
    for (let i = 0; i < settlementItems.length; i += 1) {
      if (core.appendEntry(settlementItems[i])) imported += 1;
    }
  }

  let voided = 0;
  for (let i = 0; i < voidIds.length; i += 1) {
    if (core.voidEntry(voidIds[i])) voided += 1;
  }
  return { imported, voided };
}

export function drainAccountStream(core, accountId, currency, pageSize = 2) {
  const collected = [];
  let streamedCents = 0;
  let cursor;
  let pagesRead = 0;

  while (true) {
    const page = core.listPage(accountId, {
      cursor,
      limit: pageSize,
      currency,
      includeVoided: false,
    });
    pagesRead += 1;
    streamedCents += sumEntryCents(page.items);
    for (let i = 0; i < page.items.length; i += 1) {
      collected.push(page.items[i].entryId);
    }
    if (!page.hasMore || !page.nextCursor) {
      break;
    }
    cursor = page.nextCursor;
  }

  const summary = core.getAccountTotals(accountId);
  return {
    pagesRead,
    streamedCents,
    totalActiveCount: summary.activeCount,
    entryIds: collected,
  };
}`,

  gatewayJs: `function normalizeFeedQuery(req) {
  return {
    cursor: req.cursor,
    limit: req.limit && req.limit > 0 ? req.limit : 5,
    currency: req.currency || undefined,
    includeVoided: Boolean(req.includeVoided),
  };
}

function buildPaginationHeader(routePath, page) {
  const { hasMore, nextCursor = 'EOF' } = page;
  const token = nextCursor.trim();
  return {
    hasNextPage: hasMore,
    cursorHeader: hasMore ? routePath + '?cursor=' + token : 'terminal:' + token,
  };
}

export function handleFeedRequest(core, req) {
  const query = normalizeFeedQuery(req);
  const page = core.listPage(req.accountId, query);
  const nav = buildPaginationHeader('/v1/accounts/' + req.accountId + '/entries', page);
  return {
    status: 200,
    count: page.items.length,
    entries: page.items,
    navigation: nav,
  };
}

export function handleBulkPostRequest(core, accountId, entries) {
  if (typeof core.batchAppend === 'function') {
    const outcome = core.batchAppend(entries);
    const totals = core.getAccountTotals(accountId);
    return {
      status: outcome.accepted ? 201 : 422,
      inserted: outcome.count,
      accountActiveCents: totals.activeCents,
    };
  }
  return { status: 501, inserted: 0, accountActiveCents: 0 };
}`,

  auditJs: `function sampleCurrencyWindow(core, accountId, curr) {
  const firstPage = core.listPage(accountId, {
    limit: 3,
    currency: curr,
    includeVoided: true,
  });
  return {
    currency: curr,
    sampleIds: firstPage.items.map((x) => x.entryId),
    truncated: Boolean(firstPage.nextCursor),
  };
}

export function buildAccountAuditDigest(core, accountId, currencies) {
  const totals = core.getAccountTotals(accountId);
  const samples = [];

  for (let i = 0; i < currencies.length; i += 1) {
    samples.push(sampleCurrencyWindow(core, accountId, currencies[i]));
  }

  return {
    accountId,
    activeCents: totals.activeCents,
    voidedCents: totals.voidedCents,
    activeCount: totals.activeCount,
    byCurrency: totals.byCurrency || [],
    samples,
  };
}`,
};

// ---------------------------------------------------------------------------
// Domain 2: artifact-cache (Broken consumer on -bug: "worker.js")
// ---------------------------------------------------------------------------
const ARTIFACT_CACHE_REPO = {
  domain: 'artifact-cache',
  brokenConsumer: 'worker.js',
  ticket: `Feature Ticket ART-209 — Pin Retention Protection, Multi-Tag Intersection Query & Read Hit Counter in \`src/core.js\`
Preconditions: \`sizeBytes\` and timestamps (\`createdAt\`, \`cutoffTs\`) are positive integers \`1..10000000\`; \`digest\` and tags are non-empty lowercase ASCII strings.
1. Add \`pinArtifact(digest, pinned)\`: if \`digest\` exists, set its \`pinned\` boolean to \`Boolean(pinned)\` and return \`true\` (else \`false\`). Update \`pruneStale(cutoffTs)\` so pinned artifacts (\`pinned === true\`) are never removed even when \`createdAt < cutoffTs\`.
2. Add \`findByAllTags(requiredTags)\`: return snapshots of all stored artifacts whose \`tags\` contain every tag in \`requiredTags\`, sorted ascending by \`digest\` (if \`requiredTags\` is empty, return all stored artifacts sorted by \`digest\`).
3. Track \`readHits\` in \`getIndexStats()\`, incremented by \`1\` each time \`getArtifact(digest)\` finds an existing artifact.`,

  baseCore: `export function createArtifactIndex() {
  const records = new Map();

  function normalizeTags(tags) {
    const uniq = [];
    const seen = new Set();
    for (let i = 0; i < (tags || []).length; i += 1) {
      const t = String(tags[i]).trim();
      if (t && !seen.has(t)) {
        seen.add(t);
        uniq.push(t);
      }
    }
    return uniq;
  }

  function snapshotRecord(rec) {
    return {
      digest: rec.digest,
      sizeBytes: rec.sizeBytes,
      createdAt: rec.createdAt,
      pinned: rec.pinned,
      tags: rec.tags.slice(),
    };
  }

  function putArtifact(spec) {
    const rec = {
      digest: spec.digest,
      sizeBytes: spec.sizeBytes,
      createdAt: spec.createdAt,
      pinned: Boolean(spec.pinned),
      tags: normalizeTags(spec.tags),
    };
    records.set(rec.digest, rec);
    return snapshotRecord(rec);
  }

  function getArtifact(digest) {
    const rec = records.get(digest);
    if (!rec) return null;
    return snapshotRecord(rec);
  }

  function pruneStale(cutoffTs) {
    let removed = 0;
    for (const [digest, rec] of Array.from(records.entries())) {
      if (rec.createdAt < cutoffTs) {
        records.delete(digest);
        removed += 1;
      }
    }
    return removed;
  }

  function getIndexStats() {
    let totalBytes = 0;
    let pinnedCount = 0;
    for (const rec of records.values()) {
      totalBytes += rec.sizeBytes;
      if (rec.pinned) pinnedCount += 1;
    }
    return { count: records.size, totalBytes, pinnedCount };
  }

  return {
    putArtifact,
    getArtifact,
    pruneStale,
    getIndexStats,
  };
}`,

  bugCore: `export function createArtifactIndex() {
  const records = new Map();
  let readHits = 0;

  function normalizeTags(tags) {
    const uniq = [];
    const seen = new Set();
    for (let i = 0; i < (tags || []).length; i += 1) {
      const t = String(tags[i]).trim();
      if (t && !seen.has(t)) {
        seen.add(t);
        uniq.push(t);
      }
    }
    return uniq;
  }

  function refreshView(rec) {
    rec.view = {
      digest: rec.digest,
      sizeBytes: rec.sizeBytes,
      createdAt: rec.createdAt,
      pinned: rec.pinned,
      tags: rec.tags,
    };
    return rec.view;
  }

  function putArtifact(spec) {
    const rec = {
      digest: spec.digest,
      sizeBytes: spec.sizeBytes,
      createdAt: spec.createdAt,
      pinned: Boolean(spec.pinned),
      tags: normalizeTags(spec.tags),
      view: null,
    };
    refreshView(rec);
    records.set(rec.digest, rec);
    return { ...rec.view, tags: rec.tags.slice() };
  }

  function getArtifact(digest) {
    const rec = records.get(digest);
    if (!rec) return null;
    readHits += 1;
    return rec.view;
  }

  function pinArtifact(digest, pinned) {
    const rec = records.get(digest);
    if (!rec) return false;
    rec.pinned = Boolean(pinned);
    refreshView(rec);
    return true;
  }

  function findByAllTags(requiredTags = []) {
    const req = normalizeTags(requiredTags);
    const matches = [];
    for (const rec of records.values()) {
      let ok = true;
      for (let i = 0; i < req.length; i += 1) {
        if (!rec.tags.includes(req[i])) {
          ok = false;
          break;
        }
      }
      if (ok) {
        matches.push({ ...rec.view, tags: rec.tags.slice() });
      }
    }
    matches.sort((a, b) => (a.digest < b.digest ? -1 : a.digest > b.digest ? 1 : 0));
    return matches;
  }

  function pruneStale(cutoffTs) {
    let removed = 0;
    for (const [digest, rec] of Array.from(records.entries())) {
      if (!rec.pinned && rec.createdAt < cutoffTs) {
        records.delete(digest);
        removed += 1;
      }
    }
    return removed;
  }

  function getIndexStats() {
    let totalBytes = 0;
    let pinnedCount = 0;
    for (const rec of records.values()) {
      totalBytes += rec.sizeBytes;
      if (rec.pinned) pinnedCount += 1;
    }
    return { count: records.size, totalBytes, pinnedCount, readHits };
  }

  return {
    putArtifact,
    getArtifact,
    pinArtifact,
    findByAllTags,
    pruneStale,
    getIndexStats,
  };
}`,

  okCore: `export function createArtifactIndex() {
  const records = new Map();
  let readHits = 0;

  function normalizeTags(tags) {
    const uniq = [];
    const seen = new Set();
    for (let i = 0; i < (tags || []).length; i += 1) {
      const t = String(tags[i]).trim();
      if (t && !seen.has(t)) {
        seen.add(t);
        uniq.push(t);
      }
    }
    return uniq;
  }

  function snapshotRecord(rec) {
    return {
      digest: rec.digest,
      sizeBytes: rec.sizeBytes,
      createdAt: rec.createdAt,
      pinned: rec.pinned,
      tags: rec.tags.slice(),
    };
  }

  function putArtifact(spec) {
    const tags = normalizeTags(spec.tags);
    const rec = {
      digest: spec.digest,
      sizeBytes: spec.sizeBytes,
      createdAt: spec.createdAt,
      pinned: Boolean(spec.pinned),
      tags,
      tagSet: new Set(tags),
    };
    records.set(rec.digest, rec);
    return snapshotRecord(rec);
  }

  function getArtifact(digest) {
    const rec = records.get(digest);
    if (!rec) return null;
    readHits += 1;
    return snapshotRecord(rec);
  }

  function pinArtifact(digest, pinned) {
    const rec = records.get(digest);
    if (!rec) return false;
    rec.pinned = Boolean(pinned);
    return true;
  }

  function findByAllTags(requiredTags = []) {
    const req = normalizeTags(requiredTags);
    const out = [];
    for (const rec of records.values()) {
      let allHit = true;
      for (let i = 0; i < req.length; i += 1) {
        if (!rec.tagSet.has(req[i])) {
          allHit = false;
          break;
        }
      }
      if (allHit) {
        out.push(snapshotRecord(rec));
      }
    }
    out.sort((a, b) => (a.digest < b.digest ? -1 : a.digest > b.digest ? 1 : 0));
    return out;
  }

  function pruneStale(cutoffTs) {
    let removed = 0;
    for (const [digest, rec] of Array.from(records.entries())) {
      if (!rec.pinned && rec.createdAt < cutoffTs) {
        records.delete(digest);
        removed += 1;
      }
    }
    return removed;
  }

  function getIndexStats() {
    let totalBytes = 0;
    let pinnedCount = 0;
    for (const rec of records.values()) {
      totalBytes += rec.sizeBytes;
      if (rec.pinned) pinnedCount += 1;
    }
    return { count: records.size, totalBytes, pinnedCount, readHits };
  }

  return {
    putArtifact,
    getArtifact,
    pinArtifact,
    findByAllTags,
    pruneStale,
    getIndexStats,
  };
}`,

  workerJs: `function annotateStageDescriptor(meta, targetEnv, region) {
  meta.tags.push('target:' + targetEnv);
  if (region) {
    meta.tags.push('region:' + region);
  }
  return {
    digest: meta.digest,
    sizeBytes: meta.sizeBytes,
    deployTags: meta.tags,
  };
}

export function stageReleaseBundle(core, digests, targetEnv, region = '') {
  const bundle = [];
  for (let i = 0; i < digests.length; i += 1) {
    const meta = core.getArtifact(digests[i]);
    if (!meta) continue;
    const item = annotateStageDescriptor(meta, targetEnv, region);
    if (targetEnv === 'prod' && typeof core.pinArtifact === 'function') {
      core.pinArtifact(meta.digest, true);
      item.pinned = true;
    }
    bundle.push(item);
  }
  return bundle;
}

export function resolveTaggedCandidates(core, requiredTags) {
  if (typeof core.findByAllTags !== 'function') return [];
  return core.findByAllTags(requiredTags).map((rec) => rec.digest);
}

export function verifySourceTagCleanliness(core, digest) {
  const stored = core.getArtifact(digest);
  if (!stored) return null;
  return {
    digest: stored.digest,
    tagCount: stored.tags.length,
    tags: stored.tags,
  };
}`,

  gatewayJs: `function formatTagHeaderValue(tags) {
  const copy = [];
  for (let i = 0; i < tags.length; i += 1) {
    copy.push(tags[i]);
  }
  copy.sort();
  return copy.join(',');
}

export function fetchArtifactHeader(core, digest) {
  const art = core.getArtifact(digest);
  if (!art) return { status: 404, headerTagList: '' };
  return {
    status: 200,
    sizeBytes: art.sizeBytes,
    pinned: art.pinned,
    headerTagList: formatTagHeaderValue(art.tags),
  };
}

export function searchArtifactsEndpoint(core, queryTags) {
  if (typeof core.findByAllTags !== 'function') {
    return { status: 501, digests: [], totalIndexed: 0 };
  }
  const matches = core.findByAllTags(queryTags);
  const stats = core.getIndexStats();
  return {
    status: 200,
    digests: matches.map((m) => m.digest),
    totalIndexed: stats.count,
  };
}`,

  auditJs: `function summarizePinnedDigests(core, digests) {
  let bytes = 0;
  for (let i = 0; i < digests.length; i += 1) {
    const item = core.getArtifact(digests[i]);
    if (item && item.pinned) {
      bytes += item.sizeBytes;
    }
  }
  return bytes;
}

export function runRetentionAuditSweep(core, cutoffTs, protectDigests = []) {
  for (let i = 0; i < protectDigests.length; i += 1) {
    if (typeof core.pinArtifact === 'function') {
      core.pinArtifact(protectDigests[i], true);
    }
  }
  const protectedBytes = summarizePinnedDigests(core, protectDigests);
  const before = core.getIndexStats();
  const pruned = core.pruneStale(cutoffTs);
  const after = core.getIndexStats();
  return {
    beforeCount: before.count,
    prunedCount: pruned,
    afterCount: after.count,
    remainingBytes: after.totalBytes,
    protectedBytes,
    pinnedCount: after.pinnedCount,
    readHits: after.readHits || 0,
  };
}`,
};

// ---------------------------------------------------------------------------
// Domain 3: rate-federation (Broken consumer on -bug: "audit.js")
// ---------------------------------------------------------------------------
const RATE_FEDERATION_REPO = {
  domain: 'rate-federation',
  brokenConsumer: 'audit.js',
  ticket: `Feature Ticket QTA-518 — Burst Quota Allowance, Cross-Tenant Window Credit Transfer & Window Reset in \`src/core.js\`
Preconditions: \`limitPerWindow\` is an integer in \`1..100000\`; \`burstUnits\` is an integer in \`0..50000\`; \`units\` is an integer in \`1..50000\`; \`tenantId\` and \`windowId\` are non-empty lowercase slugs.
1. Update \`registerTenant(tenantId, limitPerWindow, burstUnits = 0)\` so a tenant's effective capacity per window before transfers is \`baseEffective = limitPerWindow + burstUnits\`. Include \`effectiveLimit\` (equal to \`limitPerWindow + burstUnits + netTransferredCredits\` in that window) alongside \`tenantId\`, \`limit\`, \`used\`, and \`remaining\` in \`getWindowSnapshot(windowId)\`.
2. Add \`transferQuota(fromTenant, toTenant, units, windowId)\`: if both tenants are registered and \`fromTenant\` currently has \`remaining >= units\` in \`windowId\`, subtract \`units\` from \`fromTenant\`'s window credit and add \`units\` to \`toTenant\`'s window credit, returning \`true\`; otherwise leave state unchanged and return \`false\`.
3. Add \`resetWindow(windowId)\` clearing all usage and transferred credits for \`windowId\`.`,

  baseCore: `export function createQuotaFederation() {
  const tenants = new Map();
  const usageByWindow = new Map();

  function registerTenant(tenantId, limitPerWindow) {
    tenants.set(tenantId, {
      tenantId,
      limit: limitPerWindow,
    });
  }

  function ensureWindowMap(windowId) {
    let win = usageByWindow.get(windowId);
    if (!win) {
      win = new Map();
      usageByWindow.set(windowId, win);
    }
    return win;
  }

  function recordUsage(tenantId, units, windowId) {
    const def = tenants.get(tenantId);
    if (!def) return { allowed: false, remaining: 0 };
    const win = ensureWindowMap(windowId);
    const used = win.get(tenantId) || 0;
    if (used + units > def.limit) {
      return { allowed: false, remaining: Math.max(0, def.limit - used) };
    }
    const nextUsed = used + units;
    win.set(tenantId, nextUsed);
    return { allowed: true, remaining: def.limit - nextUsed };
  }

  function getWindowSnapshot(windowId) {
    const win = usageByWindow.get(windowId);
    const rows = [];
    for (const def of tenants.values()) {
      const used = win ? win.get(def.tenantId) || 0 : 0;
      rows.push({
        tenantId: def.tenantId,
        limit: def.limit,
        used,
        remaining: Math.max(0, def.limit - used),
      });
    }
    rows.sort((a, b) => (a.tenantId < b.tenantId ? -1 : a.tenantId > b.tenantId ? 1 : 0));
    return rows;
  }

  return {
    registerTenant,
    recordUsage,
    getWindowSnapshot,
  };
}`,

  bugCore: `export function createQuotaFederation() {
  const tenants = new Map();
  const windows = new Map();

  function registerTenant(tenantId, limitPerWindow, burstUnits = 0) {
    tenants.set(tenantId, {
      tenantId,
      limit: limitPerWindow,
      burst: burstUnits,
    });
  }

  function getCell(windowId, tenantId) {
    let win = windows.get(windowId);
    if (!win) {
      win = new Map();
      windows.set(windowId, win);
    }
    let cell = win.get(tenantId);
    if (!cell) {
      cell = { used: 0, creditDelta: 0 };
      win.set(tenantId, cell);
    }
    return cell;
  }

  function effectiveCap(def, cell) {
    return def.limit + def.burst + (cell ? cell.creditDelta : 0);
  }

  function recordUsage(tenantId, units, windowId) {
    const def = tenants.get(tenantId);
    if (!def) return { allowed: false, remaining: 0 };
    const cell = getCell(windowId, tenantId);
    const cap = effectiveCap(def, cell);
    if (cell.used + units > cap) {
      return { allowed: false, remaining: Math.max(0, cap - cell.used) };
    }
    cell.used += units;
    return { allowed: true, remaining: cap - cell.used };
  }

  function transferQuota(fromTenant, toTenant, units, windowId) {
    const srcDef = tenants.get(fromTenant);
    const dstDef = tenants.get(toTenant);
    if (!srcDef || !dstDef || units <= 0) return false;
    const srcCell = getCell(windowId, fromTenant);
    const srcRem = effectiveCap(srcDef, srcCell) - srcCell.used;
    if (srcRem < units) return false;
    const dstCell = getCell(windowId, toTenant);
    srcCell.creditDelta -= units;
    dstCell.creditDelta += units;
    return true;
  }

  function resetWindow(windowId) {
    windows.delete(windowId);
  }

  function getWindowSnapshot(windowId) {
    const win = windows.get(windowId);
    if (!win) return [];
    const rows = [];
    for (const [tenantId, cell] of win.entries()) {
      const def = tenants.get(tenantId);
      if (!def) continue;
      const effectiveLimit = effectiveCap(def, cell);
      rows.push({
        tenantId,
        limit: def.limit,
        effectiveLimit,
        used: cell.used,
        remaining: Math.max(0, effectiveLimit - cell.used),
      });
    }
    rows.sort((a, b) => (a.tenantId < b.tenantId ? -1 : a.tenantId > b.tenantId ? 1 : 0));
    return rows;
  }

  return {
    registerTenant,
    recordUsage,
    transferQuota,
    resetWindow,
    getWindowSnapshot,
  };
}`,

  okCore: `export function createQuotaFederation() {
  const tenants = new Map();
  const windows = new Map();

  function registerTenant(tenantId, limitPerWindow, burstUnits = 0) {
    tenants.set(tenantId, {
      tenantId,
      limit: limitPerWindow,
      burst: burstUnits,
    });
  }

  function ensureCell(windowId, tenantId) {
    let win = windows.get(windowId);
    if (!win) {
      win = new Map();
      windows.set(windowId, win);
    }
    let cell = win.get(tenantId);
    if (!cell) {
      cell = { used: 0, creditDelta: 0 };
      win.set(tenantId, cell);
    }
    return cell;
  }

  function computeLimit(def, cell) {
    return def.limit + def.burst + (cell ? cell.creditDelta : 0);
  }

  function recordUsage(tenantId, units, windowId) {
    const def = tenants.get(tenantId);
    if (!def) return { allowed: false, remaining: 0 };
    const cell = ensureCell(windowId, tenantId);
    const cap = computeLimit(def, cell);
    if (cell.used + units > cap) {
      return { allowed: false, remaining: Math.max(0, cap - cell.used) };
    }
    cell.used += units;
    return { allowed: true, remaining: cap - cell.used };
  }

  function transferQuota(fromTenant, toTenant, units, windowId) {
    const fromDef = tenants.get(fromTenant);
    const toDef = tenants.get(toTenant);
    if (!fromDef || !toDef || units <= 0) return false;
    const fromCell = ensureCell(windowId, fromTenant);
    const avail = computeLimit(fromDef, fromCell) - fromCell.used;
    if (avail < units) return false;
    const toCell = ensureCell(windowId, toTenant);
    fromCell.creditDelta -= units;
    toCell.creditDelta += units;
    return true;
  }

  function resetWindow(windowId) {
    windows.delete(windowId);
  }

  function getWindowSnapshot(windowId) {
    const win = windows.get(windowId);
    const rows = [];
    for (const def of tenants.values()) {
      const cell = win ? win.get(def.tenantId) : null;
      const used = cell ? cell.used : 0;
      const effectiveLimit = computeLimit(def, cell);
      rows.push({
        tenantId: def.tenantId,
        limit: def.limit,
        effectiveLimit,
        used,
        remaining: Math.max(0, effectiveLimit - used),
      });
    }
    rows.sort((a, b) => (a.tenantId < b.tenantId ? -1 : a.tenantId > b.tenantId ? 1 : 0));
    return rows;
  }

  return {
    registerTenant,
    recordUsage,
    transferQuota,
    resetWindow,
    getWindowSnapshot,
  };
}`,

  workerJs: `export function findActiveDonors(core, windowId, minSurplus) {
  return core
    .getWindowSnapshot(windowId)
    .filter((r) => r.used > 0 && r.remaining >= minSurplus)
    .map((r) => r.tenantId);
}

export function rebalanceTenantPool(core, transfers, windowId) {
  let succeeded = 0;
  let rejected = 0;
  for (let i = 0; i < transfers.length; i += 1) {
    const t = transfers[i];
    const ok = core.transferQuota(t.fromTenant, t.toTenant, t.units, windowId);
    if (ok) succeeded += 1;
    else rejected += 1;
  }
  return { succeeded, rejected };
}

export function rolloverCompletedWindow(core, oldWindowId) {
  const activeBefore = core
    .getWindowSnapshot(oldWindowId)
    .filter((r) => r.used > 0)
    .map((r) => r.tenantId);
  if (typeof core.resetWindow === 'function') {
    core.resetWindow(oldWindowId);
  }
  return { clearedActiveTenants: activeBefore };
}`,

  gatewayJs: `function buildRateResponse(tenantId, decision) {
  return {
    tenantId,
    httpStatus: decision.allowed ? 200 : 429,
    remainingHeader: String(decision.remaining),
  };
}

export function admitGatewayTraffic(core, requests, windowId) {
  const verdicts = [];
  for (let i = 0; i < requests.length; i += 1) {
    const req = requests[i];
    const res = core.recordUsage(req.tenantId, req.costUnits, windowId);
    verdicts.push(buildRateResponse(req.tenantId, res));
  }
  return verdicts;
}

export function listHotConsumersEndpoint(core, windowId) {
  const active = core
    .getWindowSnapshot(windowId)
    .filter((row) => row.used > 0);
  return {
    status: 200,
    activeCount: active.length,
    tenants: active.map((r) => ({ tenantId: r.tenantId, used: r.used })),
  };
}`,

  auditJs: `function partitionFleetTiers(rows) {
  const dormantTenants = [];
  const saturatedTenants = [];
  for (let i = 0; i < rows.length; i += 1) {
    if (rows[i].used === 0) {
      dormantTenants.push(rows[i].tenantId);
    } else if (rows[i].remaining === 0) {
      saturatedTenants.push(rows[i].tenantId);
    }
  }
  return { dormantTenants, saturatedTenants };
}

function sumFleetCapacity(rows) {
  let provisionedTotal = 0;
  let consumedTotal = 0;
  for (let i = 0; i < rows.length; i += 1) {
    const row = rows[i];
    const cap = row.effectiveLimit !== undefined ? row.effectiveLimit : row.limit;
    provisionedTotal += cap;
    consumedTotal += row.used;
  }
  return { provisionedTotal, consumedTotal };
}

export function generateCapacityUtilizationAudit(core, windowId) {
  const snapshot = core.getWindowSnapshot(windowId);
  const { provisionedTotal, consumedTotal } = sumFleetCapacity(snapshot);
  const { dormantTenants, saturatedTenants } = partitionFleetTiers(snapshot);

  return {
    windowId,
    registeredCount: snapshot.length,
    provisionedTotal,
    consumedTotal,
    dormantTenants,
    saturatedTenants,
  };
}`,
};

// ---------------------------------------------------------------------------
// Domain 4: circuit-router (Broken consumer on -bug: "gateway.js")
// ---------------------------------------------------------------------------
const CIRCUIT_ROUTER_REPO = {
  domain: 'circuit-router',
  brokenConsumer: 'gateway.js',
  ticket: `Feature Ticket CIR-331 — Latency Degradation Weight Halving, Half-Open Recovery & Maintenance Mode in \`src/core.js\`
Preconditions: \`weight\` is an integer in \`2..1000\`; \`latencyMs\`, \`now\`, \`cooldownMs\`, \`slowThresholdMs\` are non-negative integers; \`failureThreshold\` is an integer \`1..20\`; \`hostId\` is a non-empty ASCII host slug.
1. Track \`lastLatencyMs\` (initial \`0\`) on each backend from \`recordOutcome(hostId, ok, latencyMs, now)\`. Compute \`effectiveWeight = lastLatencyMs > slowThresholdMs ? Math.max(1, Math.floor(weight / 2)) : weight\` (default \`slowThresholdMs = 500\`), include \`effectiveWeight\` in \`listHealthyBackends(now)\` entries, and sort \`listHealthyBackends(now)\` by descending \`effectiveWeight\`.
2. When an \`"open"\` circuit reaches \`now >= openedAt + cooldownMs\`, treat it as \`"half_open"\` (included in \`listHealthyBackends(now)\` with \`state: "half_open"\`): a subsequent \`recordOutcome(hostId, true, ...)\` closes it (\`state: "closed"\`, \`failures: 0\`), whereas \`recordOutcome(hostId, false, ...)\` re-opens it at \`openedAt = now\`.
3. Add \`setMaintenanceMode(hostId, enabled)\`: backends with \`maintenance === true\` must be excluded from \`listHealthyBackends(now)\`.`,

  baseCore: `export function createCircuitRouter(config = {}) {
  const failureThreshold = config.failureThreshold || 3;
  const cooldownMs = config.cooldownMs || 5000;
  let nextOrder = 1;
  const nodes = new Map();

  function registerBackend(hostId, weight) {
    nodes.set(hostId, {
      hostId,
      weight,
      regOrder: nextOrder,
      failures: 0,
      state: 'closed',
      openedAt: -1,
    });
    nextOrder += 1;
  }

  function recordOutcome(hostId, ok, latencyMs, now) {
    const node = nodes.get(hostId);
    if (!node) return null;
    if (ok) {
      node.failures = 0;
      node.state = 'closed';
      node.openedAt = -1;
    } else {
      node.failures += 1;
      if (node.failures >= failureThreshold) {
        node.state = 'open';
        node.openedAt = now;
      }
    }
    return node.state;
  }

  function listHealthyBackends(now) {
    const avail = [];
    for (const node of nodes.values()) {
      if (node.state === 'open' && now < node.openedAt + cooldownMs) {
        continue;
      }
      avail.push({
        hostId: node.hostId,
        weight: node.weight,
        state: node.state === 'open' ? 'half_open' : node.state,
      });
    }
    avail.sort((a, b) => {
      if (b.weight !== a.weight) return b.weight - a.weight;
      return nodes.get(a.hostId).regOrder - nodes.get(b.hostId).regOrder;
    });
    return avail;
  }

  return {
    registerBackend,
    recordOutcome,
    listHealthyBackends,
  };
}`,

  bugCore: `export function createCircuitRouter(config = {}) {
  const failureThreshold = config.failureThreshold || 3;
  const cooldownMs = config.cooldownMs || 5000;
  const slowThresholdMs = config.slowThresholdMs || 500;
  let nextOrder = 1;
  const nodes = new Map();

  function registerBackend(hostId, weight) {
    nodes.set(hostId, {
      hostId,
      weight,
      regOrder: nextOrder,
      failures: 0,
      lastLatencyMs: 0,
      maintenance: false,
      state: 'closed',
      openedAt: -1,
    });
    nextOrder += 1;
  }

  function currentState(node, now) {
    if (node.state === 'open' && now >= node.openedAt + cooldownMs) {
      return 'half_open';
    }
    return node.state;
  }

  function computeEffectiveWeight(node) {
    if (node.lastLatencyMs > slowThresholdMs) {
      return Math.max(1, Math.floor(node.weight / 2));
    }
    return node.weight;
  }

  function recordOutcome(hostId, ok, latencyMs, now) {
    const node = nodes.get(hostId);
    if (!node) return null;
    const activeState = currentState(node, now);
    node.lastLatencyMs = latencyMs;

    if (ok) {
      node.failures = 0;
      node.state = 'closed';
      node.openedAt = -1;
    } else if (activeState === 'half_open') {
      node.state = 'open';
      node.openedAt = now;
    } else {
      node.failures += 1;
      if (node.failures >= failureThreshold) {
        node.state = 'open';
        node.openedAt = now;
      }
    }
    return node.state;
  }

  function setMaintenanceMode(hostId, enabled) {
    const node = nodes.get(hostId);
    if (!node) return false;
    node.maintenance = Boolean(enabled);
    return true;
  }

  function listHealthyBackends(now) {
    const avail = [];
    for (const node of nodes.values()) {
      if (node.maintenance) continue;
      const st = currentState(node, now);
      if (st === 'open') continue;
      avail.push({
        hostId: node.hostId,
        weight: node.weight,
        effectiveWeight: computeEffectiveWeight(node),
        lastLatencyMs: node.lastLatencyMs,
        state: st,
      });
    }
    avail.sort((a, b) => {
      if (b.effectiveWeight !== a.effectiveWeight) {
        return b.effectiveWeight - a.effectiveWeight;
      }
      return a.hostId < b.hostId ? -1 : a.hostId > b.hostId ? 1 : 0;
    });
    return avail;
  }

  return {
    registerBackend,
    recordOutcome,
    setMaintenanceMode,
    listHealthyBackends,
  };
}`,

  okCore: `export function createCircuitRouter(config = {}) {
  const failureThreshold = config.failureThreshold || 3;
  const cooldownMs = config.cooldownMs || 5000;
  const slowThresholdMs = config.slowThresholdMs || 500;
  let nextOrder = 1;
  const nodes = new Map();

  function registerBackend(hostId, weight) {
    nodes.set(hostId, {
      hostId,
      weight,
      regOrder: nextOrder,
      failures: 0,
      lastLatencyMs: 0,
      maintenance: false,
      state: 'closed',
      openedAt: -1,
    });
    nextOrder += 1;
  }

  function resolveState(node, now) {
    if (node.state === 'open' && now >= node.openedAt + cooldownMs) {
      return 'half_open';
    }
    return node.state;
  }

  function effectiveWeightFor(node) {
    if (node.lastLatencyMs > slowThresholdMs) {
      return Math.max(1, Math.floor(node.weight / 2));
    }
    return node.weight;
  }

  function recordOutcome(hostId, ok, latencyMs, now) {
    const node = nodes.get(hostId);
    if (!node) return null;
    const prior = resolveState(node, now);
    node.lastLatencyMs = latencyMs;

    if (ok) {
      node.failures = 0;
      node.state = 'closed';
      node.openedAt = -1;
    } else if (prior === 'half_open') {
      node.state = 'open';
      node.openedAt = now;
    } else {
      node.failures += 1;
      if (node.failures >= failureThreshold) {
        node.state = 'open';
        node.openedAt = now;
      }
    }
    return node.state;
  }

  function setMaintenanceMode(hostId, enabled) {
    const node = nodes.get(hostId);
    if (!node) return false;
    node.maintenance = Boolean(enabled);
    return true;
  }

  function listHealthyBackends(now) {
    const candidates = [];
    for (const node of nodes.values()) {
      if (node.maintenance) continue;
      const st = resolveState(node, now);
      if (st === 'open') continue;
      candidates.push({
        hostId: node.hostId,
        weight: node.weight,
        effectiveWeight: effectiveWeightFor(node),
        lastLatencyMs: node.lastLatencyMs,
        state: st,
      });
    }
    candidates.sort((a, b) => {
      if (b.effectiveWeight !== a.effectiveWeight) {
        return b.effectiveWeight - a.effectiveWeight;
      }
      return nodes.get(a.hostId).regOrder - nodes.get(b.hostId).regOrder;
    });
    return candidates;
  }

  return {
    registerBackend,
    recordOutcome,
    setMaintenanceMode,
    listHealthyBackends,
  };
}`,

  workerJs: `export function applyHealthProbeBatch(core, observations, maintenanceHosts = []) {
  for (let i = 0; i < maintenanceHosts.length; i += 1) {
    const item = maintenanceHosts[i];
    if (typeof core.setMaintenanceMode === 'function') {
      core.setMaintenanceMode(item.hostId, item.enabled);
    }
  }

  const transitions = [];
  for (let i = 0; i < observations.length; i += 1) {
    const obs = observations[i];
    const nextState = core.recordOutcome(obs.hostId, obs.ok, obs.latencyMs, obs.now);
    transitions.push({ hostId: obs.hostId, state: nextState });
  }
  return transitions;
}

export function listSlowHealthyPeers(core, maxLatencyMs, now) {
  return core
    .listHealthyBackends(now)
    .filter((b) => (b.lastLatencyMs || 0) > maxLatencyMs)
    .map((b) => b.hostId)
    .sort();
}

export function checkPoolMembership(core, requiredHosts, now) {
  const healthySet = new Set(core.listHealthyBackends(now).map((b) => b.hostId));
  return requiredHosts.map((hostId) => ({
    hostId,
    available: healthySet.has(hostId),
  }));
}`,

  gatewayJs: `function extractFailoverPair(orderedPool) {
  if (orderedPool.length === 0) {
    return null;
  }
  return {
    leader: orderedPool[0],
    backup: orderedPool.length > 1 ? orderedPool[1] : null,
  };
}

export function dispatchStickyLeaderRequest(core, now) {
  const pool = core.listHealthyBackends(now);
  const pair = extractFailoverPair(pool);
  if (!pair) {
    return { status: 503, selectedHost: null, backupHost: null };
  }
  return {
    status: 200,
    selectedHost: pair.leader.hostId,
    selectedState: pair.leader.state,
    backupHost: pair.backup ? pair.backup.hostId : null,
  };
}

export function recordGatewayUpstreamFeedback(core, hostId, statusCode, latencyMs, now) {
  const ok = statusCode >= 200 && statusCode < 500;
  return {
    hostId,
    circuitState: core.recordOutcome(hostId, ok, latencyMs, now),
  };
}`,

  auditJs: `function countHalfOpenNodes(list) {
  let count = 0;
  for (let i = 0; i < list.length; i += 1) {
    if (list[i].state === 'half_open') count += 1;
  }
  return count;
}

export function summarizeClusterCapacity(core, now) {
  const list = core.listHealthyBackends(now);
  let totalEffectiveWeight = 0;
  const hostsAlphabetical = [];

  for (let i = 0; i < list.length; i += 1) {
    const b = list[i];
    totalEffectiveWeight += b.effectiveWeight !== undefined ? b.effectiveWeight : b.weight;
    hostsAlphabetical.push(b.hostId);
  }
  hostsAlphabetical.sort();

  return {
    healthyCount: list.length,
    halfOpenCount: countHalfOpenNodes(list),
    totalEffectiveWeight,
    hostsAlphabetical,
  };
}`,
};

// ---------------------------------------------------------------------------
// Domain 5: schema-migrator (Broken consumer on -bug: "worker.js")
// ---------------------------------------------------------------------------
const SCHEMA_MIGRATOR_REPO = {
  domain: 'schema-migrator',
  brokenConsumer: 'worker.js',
  ticket: `Feature Ticket SCH-607 — Schema Deprecation Metadata, Default Field Hydration & Contiguous Path Check in \`src/core.js\`
Preconditions: \`versionNum\`, \`fromVer\`, \`toVer\` are positive integers \`1..50\`; \`fields\` is an array of \`{ name, required, defaultValue }\`; \`record\` is a plain JSON object.
1. Add \`deprecateVersion(versionNum, reason)\`: mark an existing schema version with \`deprecated: true\` and \`deprecationReason: reason\` (versions start with \`deprecated: false, deprecationReason: null\`), exposed in \`exportVersionMap()\` entries while still permitting \`migrateRecord\` to upgrade records from deprecated versions.
2. Update \`migrateRecord(record, fromVer, toVer)\` so after applying contiguous step functions \`fromVer -> ... -> toVer\`, any field in \`toVer\`'s schema where \`output[field.name] === undefined\` and \`field.defaultValue !== undefined\` is populated with \`structuredClone(field.defaultValue)\`.
3. Add \`canMigratePath(fromVer, toVer)\` returning \`true\` iff both versions are registered, \`fromVer <= toVer\`, and every step \`v -> v + 1\` for \`fromVer <= v < toVer\` is registered.`,

  baseCore: `export function createSchemaRegistry() {
  const schemas = new Map();
  const steps = new Map();

  function registerVersion(versionNum, fields) {
    schemas.set(versionNum, {
      version: versionNum,
      fields: fields.map((f) => ({ ...f })),
    });
  }

  function registerStep(fromVer, migrateFn) {
    steps.set(fromVer, migrateFn);
  }

  function migrateRecord(record, fromVer, toVer) {
    if (!schemas.has(fromVer) || !schemas.has(toVer) || fromVer > toVer) {
      return null;
    }
    let current = structuredClone(record);
    for (let v = fromVer; v < toVer; v += 1) {
      const fn = steps.get(v);
      if (!fn) return null;
      current = fn(current);
    }
    return current;
  }

  function exportVersionMap() {
    const out = new Map();
    for (const [ver, def] of schemas.entries()) {
      out.set(ver, {
        version: def.version,
        fieldNames: def.fields.map((f) => f.name),
      });
    }
    return out;
  }

  return {
    registerVersion,
    registerStep,
    migrateRecord,
    exportVersionMap,
  };
}`,

  bugCore: `export function createSchemaRegistry() {
  const schemas = Object.create(null);
  const steps = new Map();

  function registerVersion(versionNum, fields) {
    schemas[versionNum] = {
      version: versionNum,
      fields: fields.map((f) => ({ ...f })),
      deprecated: false,
      deprecationReason: null,
    };
  }

  function deprecateVersion(versionNum, reason) {
    const entry = schemas[versionNum];
    if (!entry) return false;
    entry.deprecated = true;
    entry.deprecationReason = String(reason || '');
    return true;
  }

  function registerStep(fromVer, migrateFn) {
    steps.set(fromVer, migrateFn);
  }

  function canMigratePath(fromVer, toVer) {
    if (!schemas[fromVer] || !schemas[toVer] || fromVer > toVer) {
      return false;
    }
    for (let v = fromVer; v < toVer; v += 1) {
      if (!steps.has(v)) return false;
    }
    return true;
  }

  function hydrateDefaults(obj, targetDef) {
    for (let i = 0; i < targetDef.fields.length; i += 1) {
      const f = targetDef.fields[i];
      if (obj[f.name] === undefined && f.defaultValue !== undefined) {
        obj[f.name] = structuredClone(f.defaultValue);
      }
    }
    return obj;
  }

  function migrateRecord(record, fromVer, toVer) {
    if (!canMigratePath(fromVer, toVer)) return null;
    let current = structuredClone(record);
    for (let v = fromVer; v < toVer; v += 1) {
      const fn = steps.get(v);
      current = fn(current);
    }
    return hydrateDefaults(current, schemas[toVer]);
  }

  function exportVersionMap() {
    const entries = Object.entries(schemas).map(([verKey, def]) => [
      verKey,
      {
        version: def.version,
        fieldNames: def.fields.map((f) => f.name),
        deprecated: def.deprecated,
        deprecationReason: def.deprecationReason,
      },
    ]);
    return new Map(entries);
  }

  return {
    registerVersion,
    deprecateVersion,
    registerStep,
    canMigratePath,
    migrateRecord,
    exportVersionMap,
  };
}`,

  okCore: `export function createSchemaRegistry() {
  const schemas = new Map();
  const steps = new Map();

  function registerVersion(versionNum, fields) {
    schemas.set(Number(versionNum), {
      version: Number(versionNum),
      fields: fields.map((f) => ({ ...f })),
      deprecated: false,
      deprecationReason: null,
    });
  }

  function deprecateVersion(versionNum, reason) {
    const def = schemas.get(Number(versionNum));
    if (!def) return false;
    def.deprecated = true;
    def.deprecationReason = String(reason || '');
    return true;
  }

  function registerStep(fromVer, migrateFn) {
    steps.set(Number(fromVer), migrateFn);
  }

  function canMigratePath(fromVer, toVer) {
    if (!schemas.has(fromVer) || !schemas.has(toVer) || fromVer > toVer) {
      return false;
    }
    for (let v = fromVer; v < toVer; v += 1) {
      if (!steps.has(v)) return false;
    }
    return true;
  }

  function applyTargetDefaults(payload, schemaDef) {
    for (let i = 0; i < schemaDef.fields.length; i += 1) {
      const field = schemaDef.fields[i];
      if (payload[field.name] === undefined && field.defaultValue !== undefined) {
        payload[field.name] = structuredClone(field.defaultValue);
      }
    }
    return payload;
  }

  function migrateRecord(record, fromVer, toVer) {
    if (!canMigratePath(fromVer, toVer)) return null;
    let current = structuredClone(record);
    for (let v = fromVer; v < toVer; v += 1) {
      const fn = steps.get(v);
      current = fn(current);
    }
    return applyTargetDefaults(current, schemas.get(toVer));
  }

  function exportVersionMap() {
    const out = new Map();
    for (const [ver, def] of schemas.entries()) {
      out.set(ver, {
        version: def.version,
        fieldNames: def.fields.map((f) => f.name),
        deprecated: def.deprecated,
        deprecationReason: def.deprecationReason,
      });
    }
    return out;
  }

  return {
    registerVersion,
    deprecateVersion,
    registerStep,
    canMigratePath,
    migrateRecord,
    exportVersionMap,
  };
}`,

  workerJs: `function lookupActiveTargetSpec(versionCatalog, rawTargetVer) {
  const numericVer = Number(rawTargetVer);
  const spec = versionCatalog.get(numericVer);
  if (!spec || spec.deprecated) {
    return null;
  }
  return spec;
}

export function checkBackfillReadiness(core, sourceVersions, targetVersion) {
  if (typeof core.canMigratePath !== 'function') return true;
  for (let i = 0; i < sourceVersions.length; i += 1) {
    if (!core.canMigratePath(sourceVersions[i], targetVersion)) {
      return false;
    }
  }
  return true;
}

export function runBackfillMigrationJob(core, rows, targetVersion) {
  const versionCatalog = core.exportVersionMap();
  const targetMeta = lookupActiveTargetSpec(versionCatalog, targetVersion);
  if (!targetMeta) {
    return { status: 'invalid_target', targetFields: [], migrated: [] };
  }

  const migrated = [];
  for (let i = 0; i < rows.length; i += 1) {
    const row = rows[i];
    const upgraded = core.migrateRecord(row.payload, row.version, targetVersion);
    if (upgraded) {
      migrated.push(upgraded);
    }
  }
  return {
    status: 'completed',
    targetFields: targetMeta.fieldNames,
    migrated,
  };
}`,

  gatewayJs: `export function handleIngressUpgrade(core, req) {
  if (typeof core.canMigratePath === 'function' && !core.canMigratePath(req.fromVer, req.toVer)) {
    return { status: 400, body: null };
  }
  const body = core.migrateRecord(req.payload, req.fromVer, req.toVer);
  return {
    status: body ? 200 : 422,
    body,
  };
}

export function listActiveSchemaVersions(core) {
  const active = [];
  for (const [, meta] of core.exportVersionMap()) {
    if (!meta.deprecated) {
      active.push({ version: meta.version, fields: meta.fieldNames });
    }
  }
  active.sort((a, b) => a.version - b.version);
  return active;
}

export function countTotalDeclaredFields(core) {
  let total = 0;
  for (const meta of core.exportVersionMap().values()) {
    total += meta.fieldNames.length;
  }
  return total;
}`,

  auditJs: `function verifyContiguousSpan(core, minVer, maxVer) {
  if (typeof core.canMigratePath !== 'function') return true;
  return core.canMigratePath(minVer, maxVer);
}

export function buildDeprecationComplianceReport(core) {
  const infos = Array.from(core.exportVersionMap().values());
  const deprecatedVersions = [];
  const activeVersions = [];

  for (let i = 0; i < infos.length; i += 1) {
    const info = infos[i];
    if (info.deprecated) {
      deprecatedVersions.push({
        version: info.version,
        reason: info.deprecationReason,
      });
    } else {
      activeVersions.push(info.version);
    }
  }

  activeVersions.sort((a, b) => a - b);
  deprecatedVersions.sort((a, b) => a.version - b.version);
  const allVers = infos.map((x) => x.version).sort((a, b) => a - b);
  const contiguous =
    allVers.length <= 1 || verifyContiguousSpan(core, allVers[0], allVers[allVers.length - 1]);

  return {
    totalRegistered: infos.length,
    contiguousChain: contiguous,
    activeVersions,
    deprecatedVersions,
  };
}`,
};

// ---------------------------------------------------------------------------
// Domain 6: escrow-split (Broken consumer on -bug: "audit.js")
// ---------------------------------------------------------------------------
const ESCROW_SPLIT_REPO = {
  domain: 'escrow-split',
  brokenConsumer: 'audit.js',
  ticket: `Feature Ticket ESC-715 — Platform-Absorbed Promo Fee Subsidy, Unreleased Deal Refund & Over-Allocation Guard in \`src/core.js\`
Preconditions: \`totalCents\` and \`grossCents\` are positive integers \`1..10000000\`; \`promoDiscountCents\` is a non-negative integer \`0..1000000\`; \`feeBps\` is an integer \`0..3000\`; \`dealId\`, \`milestoneId\`, \`sellerId\` are lowercase slugs.
1. Update \`addMilestone(dealId, milestoneId, grossCents, promoDiscountCents = 0)\` to reject (return \`null\`) if adding \`grossCents\` would cause cumulative milestone \`grossCents\` on \`dealId\` to exceed \`deal.totalCents\`.
2. On \`releaseMilestone(dealId, milestoneId)\`, absorb \`promoDiscountCents\` out of the platform fee: with \`rawFeeCents = Math.floor((grossCents * feeBps) / 10000)\`, compute \`promoSubsidyCents = Math.min(rawFeeCents, promoDiscountCents)\`, \`platformFeeCents = rawFeeCents - promoSubsidyCents\`, and \`sellerNetCents = grossCents - platformFeeCents\`. Include \`promoSubsidyCents\` in both the release receipt and \`getSellerRollup(sellerId)\`.
3. Add \`refundUnreleasedDeal(dealId)\` cancelling all still-pending milestones on \`dealId\`, preventing future release of cancelled milestones, and returning \`{ refundedCents, cancelledCount }\`.`,

  baseCore: `export function createEscrowLedger() {
  const deals = new Map();
  const sellerRollups = new Map();

  function ensureRollup(sellerId) {
    let r = sellerRollups.get(sellerId);
    if (!r) {
      r = {
        sellerId,
        releasedGrossCents: 0,
        platformFeeCents: 0,
        payoutNetCents: 0,
        milestoneCount: 0,
      };
      sellerRollups.set(sellerId, r);
    }
    return r;
  }

  function fundDeal(dealId, sellerId, totalCents, feeBps) {
    if (deals.has(dealId)) return false;
    deals.set(dealId, {
      dealId,
      sellerId,
      totalCents,
      feeBps,
      milestones: new Map(),
    });
    ensureRollup(sellerId);
    return true;
  }

  function addMilestone(dealId, milestoneId, grossCents) {
    const deal = deals.get(dealId);
    if (!deal || deal.milestones.has(milestoneId)) return null;
    const ms = {
      milestoneId,
      grossCents,
      status: 'pending',
    };
    deal.milestones.set(milestoneId, ms);
    return { ...ms };
  }

  function releaseMilestone(dealId, milestoneId) {
    const deal = deals.get(dealId);
    if (!deal) return null;
    const ms = deal.milestones.get(milestoneId);
    if (!ms || ms.status !== 'pending') return null;

    const feeCents = Math.floor((ms.grossCents * deal.feeBps) / 10000);
    const sellerNetCents = ms.grossCents - feeCents;
    ms.status = 'released';

    const rollup = ensureRollup(deal.sellerId);
    rollup.releasedGrossCents += ms.grossCents;
    rollup.platformFeeCents += feeCents;
    rollup.payoutNetCents += sellerNetCents;
    rollup.milestoneCount += 1;

    return {
      dealId,
      milestoneId,
      platformFeeCents: feeCents,
      sellerNetCents,
    };
  }

  function getSellerRollup(sellerId) {
    const r = ensureRollup(sellerId);
    return { ...r };
  }

  return {
    fundDeal,
    addMilestone,
    releaseMilestone,
    getSellerRollup,
  };
}`,

  bugCore: `export function createEscrowLedger() {
  const deals = new Map();
  const sellerRollups = new Map();

  function ensureRollup(sellerId) {
    let r = sellerRollups.get(sellerId);
    if (!r) {
      r = {
        sellerId,
        releasedGrossCents: 0,
        platformFeeCents: 0,
        payoutNetCents: 0,
        promoSubsidyCents: 0,
        milestoneCount: 0,
      };
      sellerRollups.set(sellerId, r);
    }
    return r;
  }

  function fundDeal(dealId, sellerId, totalCents, feeBps) {
    if (deals.has(dealId)) return false;
    deals.set(dealId, {
      dealId,
      sellerId,
      totalCents,
      allocatedCents: 0,
      feeBps,
      milestones: new Map(),
    });
    ensureRollup(sellerId);
    return true;
  }

  function addMilestone(dealId, milestoneId, grossCents, promoDiscountCents = 0) {
    const deal = deals.get(dealId);
    if (!deal || deal.milestones.has(milestoneId)) return null;
    if (deal.allocatedCents + grossCents > deal.totalCents) return null;

    const ms = {
      milestoneId,
      grossCents,
      promoDiscountCents,
      status: 'pending',
    };
    deal.allocatedCents += grossCents;
    deal.milestones.set(milestoneId, ms);
    return { ...ms };
  }

  function releaseMilestone(dealId, milestoneId) {
    const deal = deals.get(dealId);
    if (!deal) return null;
    const ms = deal.milestones.get(milestoneId);
    if (!ms || ms.status !== 'pending') return null;

    const rawFeeCents = Math.floor((ms.grossCents * deal.feeBps) / 10000);
    const promoSubsidyCents = Math.min(rawFeeCents, ms.promoDiscountCents);
    const platformFeeCents = rawFeeCents - promoSubsidyCents;
    const sellerNetCents = ms.grossCents - platformFeeCents;
    ms.status = 'released';

    const rollup = ensureRollup(deal.sellerId);
    rollup.releasedGrossCents += ms.grossCents - promoSubsidyCents;
    rollup.platformFeeCents += platformFeeCents;
    rollup.payoutNetCents += sellerNetCents;
    rollup.promoSubsidyCents += promoSubsidyCents;
    rollup.milestoneCount += 1;

    return {
      dealId,
      milestoneId,
      platformFeeCents,
      promoSubsidyCents,
      sellerNetCents,
    };
  }

  function refundUnreleasedDeal(dealId) {
    const deal = deals.get(dealId);
    if (!deal) return { refundedCents: 0, cancelledCount: 0 };
    let refundedCents = 0;
    let cancelledCount = 0;
    for (const ms of deal.milestones.values()) {
      if (ms.status === 'pending') {
        ms.status = 'cancelled';
        refundedCents += ms.grossCents;
        cancelledCount += 1;
      }
    }
    return { refundedCents, cancelledCount };
  }

  function getSellerRollup(sellerId) {
    const r = ensureRollup(sellerId);
    return { ...r };
  }

  return {
    fundDeal,
    addMilestone,
    releaseMilestone,
    refundUnreleasedDeal,
    getSellerRollup,
  };
}`,

  okCore: `export function createEscrowLedger() {
  const deals = new Map();
  const sellerRollups = new Map();

  function ensureRollup(sellerId) {
    let r = sellerRollups.get(sellerId);
    if (!r) {
      r = {
        sellerId,
        releasedGrossCents: 0,
        platformFeeCents: 0,
        payoutNetCents: 0,
        promoSubsidyCents: 0,
        milestoneCount: 0,
      };
      sellerRollups.set(sellerId, r);
    }
    return r;
  }

  function fundDeal(dealId, sellerId, totalCents, feeBps) {
    if (deals.has(dealId)) return false;
    deals.set(dealId, {
      dealId,
      sellerId,
      totalCents,
      allocatedCents: 0,
      feeBps,
      milestones: new Map(),
    });
    ensureRollup(sellerId);
    return true;
  }

  function addMilestone(dealId, milestoneId, grossCents, promoDiscountCents = 0) {
    const deal = deals.get(dealId);
    if (!deal || deal.milestones.has(milestoneId)) return null;
    if (deal.allocatedCents + grossCents > deal.totalCents) return null;

    const ms = {
      milestoneId,
      grossCents,
      promoDiscountCents,
      status: 'pending',
    };
    deal.allocatedCents += grossCents;
    deal.milestones.set(milestoneId, ms);
    return { ...ms };
  }

  function releaseMilestone(dealId, milestoneId) {
    const deal = deals.get(dealId);
    if (!deal) return null;
    const ms = deal.milestones.get(milestoneId);
    if (!ms || ms.status !== 'pending') return null;

    const rawFeeCents = Math.floor((ms.grossCents * deal.feeBps) / 10000);
    const promoSubsidyCents = Math.min(rawFeeCents, ms.promoDiscountCents);
    const platformFeeCents = rawFeeCents - promoSubsidyCents;
    const sellerNetCents = ms.grossCents - platformFeeCents;
    ms.status = 'released';

    const rollup = ensureRollup(deal.sellerId);
    rollup.releasedGrossCents += ms.grossCents;
    rollup.platformFeeCents += platformFeeCents;
    rollup.payoutNetCents += sellerNetCents;
    rollup.promoSubsidyCents += promoSubsidyCents;
    rollup.milestoneCount += 1;

    return {
      dealId,
      milestoneId,
      platformFeeCents,
      promoSubsidyCents,
      sellerNetCents,
    };
  }

  function refundUnreleasedDeal(dealId) {
    const deal = deals.get(dealId);
    if (!deal) return { refundedCents: 0, cancelledCount: 0 };
    let refundedCents = 0;
    let cancelledCount = 0;
    for (const ms of deal.milestones.values()) {
      if (ms.status === 'pending') {
        ms.status = 'cancelled';
        refundedCents += ms.grossCents;
        cancelledCount += 1;
      }
    }
    return { refundedCents, cancelledCount };
  }

  function getSellerRollup(sellerId) {
    const r = ensureRollup(sellerId);
    return { ...r };
  }

  return {
    fundDeal,
    addMilestone,
    releaseMilestone,
    refundUnreleasedDeal,
    getSellerRollup,
  };
}`,

  workerJs: `function buildWireTransferRow(rollup) {
  return {
    sellerId: rollup.sellerId,
    wireAmountCents: rollup.payoutNetCents,
    subsidyAppliedCents: rollup.promoSubsidyCents || 0,
    milestoneCount: rollup.milestoneCount,
  };
}

export function executePayoutDisbursement(core, releases, sellerIds) {
  const receipts = [];
  for (let i = 0; i < releases.length; i += 1) {
    const rel = core.releaseMilestone(releases[i].dealId, releases[i].milestoneId);
    if (rel) receipts.push(rel);
  }

  const wires = sellerIds.map((sellerId) => buildWireTransferRow(core.getSellerRollup(sellerId)));
  return { receipts, wires };
}

export function processCancelQueue(core, dealIds) {
  return dealIds.map((dealId) => ({
    dealId,
    ...core.refundUnreleasedDeal(dealId),
  }));
}`,

  gatewayJs: `export function createEscrowCheckoutEndpoint(core, payload) {
  const funded = core.fundDeal(
    payload.dealId,
    payload.sellerId,
    payload.totalCents,
    payload.feeBps,
  );
  if (!funded) return { status: 409, createdMilestones: 0 };

  let created = 0;
  for (let i = 0; i < payload.milestones.length; i += 1) {
    const m = payload.milestones[i];
    const res = core.addMilestone(
      payload.dealId,
      m.milestoneId,
      m.grossCents,
      m.promoDiscountCents || 0,
    );
    if (!res) {
      return { status: 422, createdMilestones: created };
    }
    created += 1;
  }
  return { status: 201, createdMilestones: created };
}

export function getSellerDashboardSummary(core, sellerId) {
  const r = core.getSellerRollup(sellerId);
  return {
    status: 200,
    sellerId: r.sellerId,
    netEarnedCents: r.payoutNetCents,
    completedMilestones: r.milestoneCount,
    promoSavingsCents: r.promoSubsidyCents || 0,
  };
}`,

  auditJs: `function buildSeller1099Entry(rollup) {
  const splitSumCents = rollup.payoutNetCents + rollup.platformFeeCents;
  const varianceCents = rollup.releasedGrossCents - splitSumCents;
  return {
    sellerId: rollup.sellerId,
    form1099GrossCents: rollup.releasedGrossCents,
    sellerNetCents: rollup.payoutNetCents,
    retainedFeeCents: rollup.platformFeeCents,
    promoSubsidyCents: rollup.promoSubsidyCents || 0,
    varianceCents,
  };
}

export function buildTax1099ReconciliationSheet(core, sellerIds) {
  const filings = [];
  let totalClearingVarianceCents = 0;

  for (let i = 0; i < sellerIds.length; i += 1) {
    const entry = buildSeller1099Entry(core.getSellerRollup(sellerIds[i]));
    totalClearingVarianceCents += Math.abs(entry.varianceCents);
    filings.push(entry);
  }

  return {
    totalClearingVarianceCents,
    filings,
  };
}`,
};

export const REPOS = [
  LEDGER_CURSOR_REPO,
  ARTIFACT_CACHE_REPO,
  RATE_FEDERATION_REPO,
  CIRCUIT_ROUTER_REPO,
  SCHEMA_MIGRATOR_REPO,
  ESCROW_SPLIT_REPO,
];
