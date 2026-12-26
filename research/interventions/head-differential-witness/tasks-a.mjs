// Brownfield v1_HEAD -> v2 feature-extension tasks 1-5 for head-differential-witness.

// ---------------------------------------------------------------------------
// Task 1: config-env-interpolator
// ---------------------------------------------------------------------------
const A1_V1_HEAD = `function coerceScalar(str) {
  if (str === 'true') return true;
  if (str === 'false') return false;
  if (/^-?(?:0|[1-9]\\d*)$/.test(str)) {
    const n = Number(str);
    if (Number.isSafeInteger(n)) return n;
  }
  return str;
}

function resolveConfig(input) {
  const entries = Array.isArray(input.entries) ? input.entries : [];
  const env = input.env && typeof input.env === 'object' ? input.env : {};
  const strict = input.strict === true;
  const globalUsed = new Set();
  let hasError = false;

  const items = entries.map(entry => {
    const { key, raw, coerce, ...extra } = entry;
    const text = String(raw ?? '');
    const used = new Set();
    const missing = new Set();

    const replaced = text.replace(/\\\\?\\$\\{([^{}]+)\\}/g, (full, body) => {
      if (full.startsWith('\\\\')) {
        return full.slice(1);
      }
      const sep = body.indexOf(':-');
      if (sep !== -1) {
        const varName = body.slice(0, sep).trim();
        const fallback = body.slice(sep + 2);
        used.add(varName);
        globalUsed.add(varName);
        const val = env[varName];
        if (val === undefined || val === null || val === '') {
          return fallback;
        }
        return String(val);
      }
      const varName = body.trim();
      used.add(varName);
      globalUsed.add(varName);
      const val = env[varName];
      if (val === undefined || val === null) {
        missing.add(varName);
        return full;
      }
      return String(val);
    });

    const usedVars = [...used].sort();
    const missingVars = [...missing].sort();
    if (missingVars.length > 0 && strict) {
      hasError = true;
      return {
        ...extra,
        key,
        value: null,
        status: 'ERROR_MISSING_VAR',
        usedVars,
        missingVars,
      };
    }
    const finalVal = coerce === true ? coerceScalar(replaced) : replaced;
    const status = missingVars.length > 0 ? 'PARTIAL' : 'OK';
    return {
      ...extra,
      key,
      value: finalVal,
      status,
      usedVars,
      missingVars,
    };
  });

  return {
    items,
    allUsedVars: [...globalUsed].sort(),
    hasError,
  };
}`;

const A1_V2_TICKET = `Upgrade \`resolveConfig(input)\` to support recursive brace-balanced interpolation, cross-entry references, and inline pipe modifiers while preserving 100% backward compatibility with \`v1_HEAD\`:

1. **Recursive Nested Placeholders & Short-Circuit Fallbacks**:
   - Placeholders \`\${...}\` may now nest arbitrarily inside fallback expressions and dynamic variable names, e.g. \`\${PRIMARY:-\${SECONDARY:-localhost}}\` or \`\${DB_HOST_\${STAGE}}\`.
   - Split \`:- \` and pipe modifiers at the current brace nesting depth (outermost level of that \`\${...}\` expression), and continue supporting \`\\\\\${...}\` escaped literal placeholders (which emit literal \`\${...}\` without evaluating the outer placeholder).
   - **Short-circuit rule**: In \`\${EXPR:-FALLBACK}\`, evaluate \`EXPR\` (the variable/reference name) first. If the referenced variable IS defined and non-empty (or for \`@key\`, resolves cleanly and is non-empty), do NOT evaluate \`FALLBACK\` (variables inside an unevaluated fallback branch are NOT added to \`usedVars\` and do NOT trigger missing-var errors).
2. **Cross-Entry References \`\${@entryKey}\` & Cycle Detection**:
   - If the trimmed target name starts with \`@\` (e.g. \`\${@base_url}\` or \`\${@base_url:-http://localhost}\`), look up the entry in \`input.entries\` whose \`key === targetName.slice(1)\`:
     - Cross-entry names \`@entryKey\` are NOT environment variables and MUST NOT be added to \`usedVars\` or \`allUsedVars\` (though any \`env\` vars referenced by that target entry still record on that target entry and \`allUsedVars\` as usual).
     - If a cycle exists along active \`@entryKey\` evaluations (e.g. \`a -> @b -> @a\`), that entry immediately yields \`status: 'ERROR_CYCLE'\`, \`value: null\`, \`missingVars: []\`, and sets top-level \`hasError: true\` (regardless of \`strict\`).
     - If the referenced \`@entryKey\` does not exist or ended in \`ERROR_MISSING_VAR\` (and no \`:-fallback\` handles it): record \`'@entryKey'\` in \`missingVars\`; if \`strict === true\`, fail with \`ERROR_MISSING_VAR\` as in \`v1\`; if \`strict\` is falsy, preserve literal \`\${@entryKey}\` with \`status: 'PARTIAL'\` (and if \`@entryKey\` ended in \`ERROR_CYCLE\`, propagate \`ERROR_CYCLE\`).
     - When \`@entryKey\` resolves cleanly (status \`OK\` or \`PARTIAL\`), substitute \`String(targetEntry.value)\` (unless \`hasFallback\` is present and \`String(targetEntry.value) === ''\`, in which case evaluate the fallback branch).
3. **Inline Pipe Modifiers (\`|upper\`, \`|lower\`, \`|trim\`)**:
   - At the end of any \`\${...}\` body (at that brace depth), trailing segments matching \`|upper\`, \`|lower\`, or \`|trim\` (one or more, e.g. \`\${HOST:- Local |trim|lower}\`) apply left-to-right to the string resolved by that \`\${...}\` expression (provided the placeholder resolved rather than staying an unresolved literal in non-strict mode).`;

const A1_V2_ORACLE = `function coerceScalar(str) {
  if (str === 'true') return true;
  if (str === 'false') return false;
  if (/^-?(?:0|[1-9]\\d*)$/.test(str)) {
    const n = Number(str);
    if (Number.isSafeInteger(n)) return n;
  }
  return str;
}

function findMatchingBrace(s, openBraceIdx) {
  let depth = 1;
  for (let i = openBraceIdx + 1; i < s.length; i++) {
    if (s[i] === '\\\\' && i + 2 < s.length && s[i + 1] === '$' && s[i + 2] === '{') {
      i += 2;
      continue;
    }
    if (s[i] === '$' && s[i + 1] === '{') {
      depth++;
      i++;
    } else if (s[i] === '}') {
      depth--;
      if (depth === 0) return i;
    }
  }
  return -1;
}

function splitModifiersAndFallback(body) {
  const mods = [];
  let work = body;
  while (true) {
    let depth = 0;
    let lastPipe = -1;
    for (let i = 0; i < work.length; i++) {
      if (work[i] === '\\\\' && work[i + 1] === '$' && work[i + 2] === '{') { i += 2; continue; }
      if (work[i] === '$' && work[i + 1] === '{') { depth++; i++; continue; }
      if (work[i] === '}' && depth > 0) { depth--; continue; }
      if (depth === 0 && work[i] === '|') lastPipe = i;
    }
    if (lastPipe === -1) break;
    const cand = work.slice(lastPipe + 1);
    if (cand === 'upper' || cand === 'lower' || cand === 'trim') {
      mods.unshift(cand);
      work = work.slice(0, lastPipe);
    } else {
      break;
    }
  }

  let depth = 0;
  let sepIdx = -1;
  for (let i = 0; i < work.length - 1; i++) {
    if (work[i] === '\\\\' && work[i + 1] === '$' && work[i + 2] === '{') { i += 2; continue; }
    if (work[i] === '$' && work[i + 1] === '{') { depth++; i++; continue; }
    if (work[i] === '}' && depth > 0) { depth--; continue; }
    if (depth === 0 && work[i] === ':' && work[i + 1] === '-') {
      sepIdx = i;
      break;
    }
  }

  if (sepIdx !== -1) {
    return { nameExpr: work.slice(0, sepIdx), hasFallback: true, fallbackExpr: work.slice(sepIdx + 2), mods };
  }
  return { nameExpr: work, hasFallback: false, fallbackExpr: '', mods };
}

function applyMods(str, mods) {
  let out = str;
  for (const m of mods) {
    if (m === 'upper') out = out.toUpperCase();
    else if (m === 'lower') out = out.toLowerCase();
    else if (m === 'trim') out = out.trim();
  }
  return out;
}

function resolveConfig(input) {
  const entries = Array.isArray(input.entries) ? input.entries : [];
  const env = input.env && typeof input.env === 'object' ? input.env : {};
  const strict = input.strict === true;
  const entryMap = new Map();
  for (const e of entries) entryMap.set(e.key, e);

  const memo = new Map();
  const state = new Map();
  const globalUsed = new Set();
  let hasError = false;

  function evalEntry(entry) {
    if (memo.has(entry)) return memo.get(entry);
    if (state.get(entry) === 'VISITING') {
      return { cycle: true };
    }
    state.set(entry, 'VISITING');

    const { key, raw, coerce, ...extra } = entry;
    const text = String(raw ?? '');
    const used = new Set();
    const missing = new Set();
    let cycleDetected = false;

    function evalText(s) {
      let out = '';
      let i = 0;
      while (i < s.length) {
        if (s[i] === '\\\\' && s[i + 1] === '$' && s[i + 2] === '{') {
          const close = findMatchingBrace(s, i + 2);
          if (close !== -1) {
            out += s.slice(i + 1, close + 1);
            i = close + 1;
            continue;
          }
        }
        if (s[i] === '$' && s[i + 1] === '{') {
          const close = findMatchingBrace(s, i + 1);
          if (close !== -1) {
            const rawBody = s.slice(i + 2, close);
            const fullLiteral = s.slice(i, close + 1);
            out += evalPlaceholder(rawBody, fullLiteral);
            i = close + 1;
            continue;
          }
        }
        out += s[i];
        i++;
      }
      return out;
    }

    function evalPlaceholder(rawBody, fullLiteral) {
      const { nameExpr, hasFallback, fallbackExpr, mods } = splitModifiersAndFallback(rawBody);
      const targetName = evalText(nameExpr).trim();
      if (cycleDetected) return '';

      if (targetName.startsWith('@')) {
        const refKey = targetName.slice(1);
        const targetEntry = entryMap.get(refKey);
        if (!targetEntry) {
          if (hasFallback) return applyMods(evalText(fallbackExpr), mods);
          missing.add(targetName);
          return fullLiteral;
        }
        const sub = evalEntry(targetEntry);
        if (sub.cycle || sub.record.status === 'ERROR_CYCLE') {
          cycleDetected = true;
          return '';
        }
        if (sub.record.status === 'ERROR_MISSING_VAR') {
          if (hasFallback) return applyMods(evalText(fallbackExpr), mods);
          missing.add(targetName);
          return fullLiteral;
        }
        const refStr = String(sub.record.value);
        if (hasFallback && refStr === '') {
          return applyMods(evalText(fallbackExpr), mods);
        }
        return applyMods(refStr, mods);
      }

      used.add(targetName);
      globalUsed.add(targetName);
      const val = env[targetName];
      if (hasFallback) {
        if (val === undefined || val === null || val === '') {
          return applyMods(evalText(fallbackExpr), mods);
        }
        return applyMods(String(val), mods);
      }
      if (val === undefined || val === null) {
        missing.add(targetName);
        return fullLiteral;
      }
      return applyMods(String(val), mods);
    }

    const replaced = evalText(text);
    state.set(entry, 'DONE');

    if (cycleDetected) {
      hasError = true;
      const rec = {
        ...extra,
        key,
        value: null,
        status: 'ERROR_CYCLE',
        usedVars: [],
        missingVars: [],
      };
      const res = { cycle: false, record: rec };
      memo.set(entry, res);
      return res;
    }

    const usedVars = [...used].sort();
    const missingVars = [...missing].sort();
    if (missingVars.length > 0 && strict) {
      hasError = true;
      const rec = {
        ...extra,
        key,
        value: null,
        status: 'ERROR_MISSING_VAR',
        usedVars,
        missingVars,
      };
      const res = { cycle: false, record: rec };
      memo.set(entry, res);
      return res;
    }

    const finalVal = coerce === true ? coerceScalar(replaced) : replaced;
    const status = missingVars.length > 0 ? 'PARTIAL' : 'OK';
    const rec = {
      ...extra,
      key,
      value: finalVal,
      status,
      usedVars,
      missingVars,
    };
    const res = { cycle: false, record: rec };
    memo.set(entry, res);
    return res;
  }

  const items = entries.map(e => evalEntry(e).record);
  return {
    items,
    allUsedVars: [...globalUsed].sort(),
    hasError,
  };
}`;

// Plausible refactored v2 build with typical change-blindness bugs:
// drops ...extra metadata passthrough, uses Number(str) mangling "0123", and treats "" as defined in :- fallback.
const A1_PLAUSIBLE_BUGGY_V2 = A1_V2_ORACLE
  .replace(`if (/^-?(?:0|[1-9]\\d*)$/.test(str)) {`, `if (/^-?\\d+$/.test(str)) {`)
  .replace(`if (val === undefined || val === null || val === '') {`, `if (val === undefined || val === null) {`)
  .replace(`const { key, raw, coerce, ...extra } = entry;`, `const { key, raw, coerce } = entry;\n    const extra = {};`);

function genA1Legacy(rng) {
  const varPool = ['HOST', 'PORT', 'ZIP', 'FLAG', 'EMPTY_V', 'MISSING_A', 'MISSING_B'];
  const env = {
    HOST: rng() < 0.5 ? 'api.internal' : 'edge.local',
    PORT: String(8000 + Math.floor(rng() * 90)),
    ZIP: rng() < 0.6 ? '02138' : '94107',
    FLAG: rng() < 0.4 ? 'true' : (rng() < 0.7 ? 'TRUE' : 'false'),
    EMPTY_V: '',
  };
  const count = 2 + Math.floor(rng() * 4);
  const entries = [];
  for (let i = 0; i < count; i++) {
    const pick = Math.floor(rng() * 6);
    let raw;
    if (pick === 0) raw = 'https://${ HOST }:${PORT}/v1';
    else if (pick === 1) raw = '${EMPTY_V:-fallback_val}';
    else if (pick === 2) raw = '${ZIP}';
    else if (pick === 3) raw = 'literal=\\${HOST}-${PORT}';
    else if (pick === 4) raw = '${MISSING_A}';
    else raw = '${FLAG}';
    const entry = {
      key: 'k' + i,
      raw,
      coerce: rng() < 0.55,
    };
    if (rng() < 0.6) entry.source = 'base.env';
    if (rng() < 0.4) entry.lineNo = i + 1;
    entries.push(entry);
  }
  return { entries, env, strict: rng() < 0.45 };
}

function genA1V2(rng) {
  const stage = rng() < 0.5 ? 'PROD' : 'DEV';
  const env = {
    STAGE: stage,
    HOST_PROD: '  Api.Prod.IO ',
    EMPTY_V: '',
    FALL: 'Backup.Net ',
    ZIP: '01902',
  };
  const entries = [
    { key: 'base_host', raw: '${HOST_${STAGE}:-${EMPTY_V:-${FALL}|trim}|trim|lower}', source: 'v2.yaml' },
    { key: 'endpoint', raw: 'https://${@base_host|upper}/api', coerce: false, tier: 1 },
    { key: 'zip_code', raw: '${ZIP}', coerce: true },
  ];
  if (rng() < 0.35) {
    entries.push({ key: 'cyc_a', raw: '${@cyc_b}' }, { key: 'cyc_b', raw: '${@cyc_a}' });
  } else {
    entries.push({ key: 'short_c', raw: '${STAGE:-${NONEXISTENT_VAR}|lower}', owner: 'ops' });
  }
  return { entries, env, strict: rng() < 0.5 };
}

// ---------------------------------------------------------------------------
// Task 2: tiered-commission-splitter
// ---------------------------------------------------------------------------
const A2_V1_HEAD = `function roundHalfEven(numerator, denominator) {
  const q = Math.floor(numerator / denominator);
  const r = numerator % denominator;
  const twiceR = r * 2;
  if (twiceR < denominator) return q;
  if (twiceR > denominator) return q + 1;
  return q % 2 === 0 ? q : q + 1;
}

function evalTierCommission(startAttained, addCents, tiers) {
  if (addCents <= 0) return 0;
  let cursor = startAttained;
  let rem = addCents;
  let totalNum = 0;
  for (const tier of tiers) {
    if (rem <= 0) break;
    const cap = tier.upToCents === null || tier.upToCents === undefined ? Infinity : tier.upToCents;
    if (cursor >= cap) continue;
    const room = cap === Infinity ? rem : Math.min(rem, cap - cursor);
    totalNum += room * tier.rateBps;
    cursor += room;
    rem -= room;
  }
  return roundHalfEven(totalNum, 10000);
}

function computePayouts(input) {
  const reps = Array.isArray(input.reps) ? input.reps : [];
  const tiers = Array.isArray(input.tiers) ? input.tiers : [];
  const deals = Array.isArray(input.deals) ? input.deals.slice() : [];

  deals.sort((a, b) => {
    if (a.closedAt !== b.closedAt) return a.closedAt - b.closedAt;
    return a.dealId < b.dealId ? -1 : (a.dealId > b.dealId ? 1 : 0);
  });

  const repState = new Map();
  for (const rep of reps) {
    const { id, quotaCents, active, ...meta } = rep;
    repState.set(id, {
      meta,
      id,
      quotaCents,
      active: active !== false,
      attainedCents: 0,
      earnedCents: 0,
    });
  }

  const seenDeals = new Set();
  const duplicateIds = [];

  for (const deal of deals) {
    if (seenDeals.has(deal.dealId)) {
      duplicateIds.push(deal.dealId);
      continue;
    }
    seenDeals.add(deal.dealId);
    const st = repState.get(deal.repId);
    if (!st) continue;

    const net = Math.max(0, deal.grossCents - (deal.refundCents ?? 0));
    let eligible = net;
    if (deal.kind === 'RENEWAL') eligible = Math.floor(net * 0.5);
    else if (deal.kind === 'PASS_THROUGH') eligible = 0;

    const comm = evalTierCommission(st.attainedCents, eligible, tiers);
    st.attainedCents += eligible;
    st.earnedCents += comm;
  }

  let totalPayableCents = 0;
  let totalHeldCents = 0;
  const payouts = reps.map(rep => {
    const st = repState.get(rep.id);
    const payableCents = st.active ? st.earnedCents : 0;
    const heldCents = st.active ? 0 : st.earnedCents;
    totalPayableCents += payableCents;
    totalHeldCents += heldCents;
    return {
      ...st.meta,
      id: st.id,
      quotaCents: st.quotaCents,
      active: st.active,
      attainedCents: st.attainedCents,
      earnedCents: st.earnedCents,
      payableCents,
      heldCents,
      status: st.active ? 'PAYABLE' : 'HELD_INACTIVE',
    };
  });

  return {
    payouts,
    duplicateIds,
    totalPayableCents,
    totalHeldCents,
  };
}`;

const A2_V2_TICKET = `Extend \`computePayouts(input)\` with split-deal co-selling allocations and direct-manager override bonuses while keeping 100% backward compatibility with \`v1_HEAD\`:

1. **Co-Sell Split Allocations (\`deal.splits\`)**:
   - A deal may optionally include \`splits: [{ repId, shareBps }, ...]\` where positive integer \`shareBps\` values sum to \`10000\`. (When \`splits\` is omitted or null, 100% is credited to \`deal.repId\` exactly as in \`v1_HEAD\`.)
   - Compute the deal's total \`eligible\` cents first (after refund subtraction/clamp and \`kind\` adjustment, identical to \`v1_HEAD\`).
   - Allocate \`eligible\` across \`deal.splits\` using the Largest Remainder (Hamilton) method:
     - Each split entry initially receives \`Math.floor(eligible * shareBps / 10000)\`.
     - Distribute the remaining \`eligible - sumInitial\` cents \`+1\` cent each to the splits with the largest remainder \`(eligible * shareBps) % 10000\`, breaking ties by **earlier index in \`deal.splits\`**.
   - Process the splits in \`deal.splits\` array order: if \`split.repId\` exists in \`reps\`, evaluate progressive tier commission on that rep's current \`attainedCents\` for their allocated \`splitEligible\` cents (banker-rounded per rep allocation), advance \`attainedCents += splitEligible\`, and add the commission to \`earnedCents\`. (Unknown \`repId\` entries in \`splits\` still receive their Hamilton share of \`eligible\` during remainder division, then are ignored if not in \`reps\`.)
2. **Direct-Manager Override Bonus (\`rep.managerId\` & \`mgr.managerOverrideBps\`)**:
   - Rep records in \`input.reps\` may optionally include \`managerId\` (string ID of their direct manager in \`reps\`) and/or \`managerOverrideBps\` (integer basis points, default \`0\`). (Note: \`managerId\` and \`managerOverrideBps\` are config fields like \`quotaCents\` — preserve them if present on the rep object just as \`...meta\` fields are preserved!)
   - Whenever a rep earns \`repDealCommission > 0\` on a deal or split allocation (even if that rep has \`active: false\`), if \`rep.managerId\` points to a manager \`mgr\` in \`reps\` with \`(mgr.managerOverrideBps ?? 0) > 0\` (and \`mgr.id !== rep.id\`), \`mgr\` immediately earns an override bonus of \`roundHalfEven(repDealCommission * mgr.managerOverrideBps, 10000)\` cents added to \`mgr.earnedCents\`.
   - Single-hop only: manager override bonuses do NOT cascade to the manager's own manager, and do NOT advance \`mgr.attainedCents\`. Payout status (\`PAYABLE\` vs \`HELD_INACTIVE\`), \`payableCents\`, and \`heldCents\` follow \`mgr.active\` exactly as in \`v1_HEAD\`.`;

const A2_V2_ORACLE = `function roundHalfEven(numerator, denominator) {
  const q = Math.floor(numerator / denominator);
  const r = numerator % denominator;
  const twiceR = r * 2;
  if (twiceR < denominator) return q;
  if (twiceR > denominator) return q + 1;
  return q % 2 === 0 ? q : q + 1;
}

function evalTierCommission(startAttained, addCents, tiers) {
  if (addCents <= 0) return 0;
  let cursor = startAttained;
  let rem = addCents;
  let totalNum = 0;
  for (const tier of tiers) {
    if (rem <= 0) break;
    const cap = tier.upToCents === null || tier.upToCents === undefined ? Infinity : tier.upToCents;
    if (cursor >= cap) continue;
    const room = cap === Infinity ? rem : Math.min(rem, cap - cursor);
    totalNum += room * tier.rateBps;
    cursor += room;
    rem -= room;
  }
  return roundHalfEven(totalNum, 10000);
}

function splitHamilton(total, splits) {
  const items = splits.map((s, idx) => {
    const prod = total * s.shareBps;
    return {
      idx,
      repId: s.repId,
      base: Math.floor(prod / 10000),
      rem: prod % 10000,
    };
  });
  let leftover = total - items.reduce((acc, x) => acc + x.base, 0);
  const order = items.slice().sort((a, b) => (b.rem !== a.rem ? b.rem - a.rem : a.idx - b.idx));
  for (let i = 0; i < leftover; i++) {
    order[i].base += 1;
  }
  return items.map(x => ({ repId: x.repId, cents: x.base }));
}

function computePayouts(input) {
  const reps = Array.isArray(input.reps) ? input.reps : [];
  const tiers = Array.isArray(input.tiers) ? input.tiers : [];
  const deals = Array.isArray(input.deals) ? input.deals.slice() : [];

  deals.sort((a, b) => {
    if (a.closedAt !== b.closedAt) return a.closedAt - b.closedAt;
    return a.dealId < b.dealId ? -1 : (a.dealId > b.dealId ? 1 : 0);
  });

  const repState = new Map();
  for (const rep of reps) {
    const { id, quotaCents, active, ...meta } = rep;
    repState.set(id, {
      meta,
      id,
      quotaCents,
      active: active !== false,
      managerId: rep.managerId ?? null,
      managerOverrideBps: rep.managerOverrideBps ?? 0,
      attainedCents: 0,
      earnedCents: 0,
    });
  }

  const seenDeals = new Set();
  const duplicateIds = [];

  for (const deal of deals) {
    if (seenDeals.has(deal.dealId)) {
      duplicateIds.push(deal.dealId);
      continue;
    }
    seenDeals.add(deal.dealId);

    const net = Math.max(0, deal.grossCents - (deal.refundCents ?? 0));
    let eligible = net;
    if (deal.kind === 'RENEWAL') eligible = Math.floor(net * 0.5);
    else if (deal.kind === 'PASS_THROUGH') eligible = 0;

    const allocations = Array.isArray(deal.splits) && deal.splits !== null
      ? splitHamilton(eligible, deal.splits)
      : [{ repId: deal.repId, cents: eligible }];

    for (const alloc of allocations) {
      const st = repState.get(alloc.repId);
      if (!st) continue;
      const comm = evalTierCommission(st.attainedCents, alloc.cents, tiers);
      st.attainedCents += alloc.cents;
      st.earnedCents += comm;

      if (comm > 0 && st.managerId && st.managerId !== st.id) {
        const mgr = repState.get(st.managerId);
        if (mgr && mgr.managerOverrideBps > 0) {
          mgr.earnedCents += roundHalfEven(comm * mgr.managerOverrideBps, 10000);
        }
      }
    }
  }

  let totalPayableCents = 0;
  let totalHeldCents = 0;
  const payouts = reps.map(rep => {
    const st = repState.get(rep.id);
    const payableCents = st.active ? st.earnedCents : 0;
    const heldCents = st.active ? 0 : st.earnedCents;
    totalPayableCents += payableCents;
    totalHeldCents += heldCents;
    return {
      ...st.meta,
      id: st.id,
      quotaCents: st.quotaCents,
      active: st.active,
      attainedCents: st.attainedCents,
      earnedCents: st.earnedCents,
      payableCents,
      heldCents,
      status: st.active ? 'PAYABLE' : 'HELD_INACTIVE',
    };
  });

  return {
    payouts,
    duplicateIds,
    totalPayableCents,
    totalHeldCents,
  };
}`;

const A2_PLAUSIBLE_BUGGY_V2 = A2_V2_ORACLE
  .replace(`return q % 2 === 0 ? q : q + 1;`, `return q + 1;`)
  .replace(`else if (deal.kind === 'PASS_THROUGH') eligible = 0;`, ``);

function genA2Legacy(rng) {
  const tiers = [
    { upToCents: 10000, rateBps: 500 },
    { upToCents: 25000, rateBps: 850 },
    { upToCents: null, rateBps: 1200 },
  ];
  const reps = [
    { id: 'r1', quotaCents: 20000, active: true, region: 'AMER' },
    { id: 'r2', quotaCents: 20000, active: rng() < 0.5, team: 'ENT' },
  ];
  const kinds = ['NEW', 'RENEWAL', 'PASS_THROUGH'];
  const nDeals = 4 + Math.floor(rng() * 5);
  const deals = [];
  for (let i = 0; i < nDeals; i++) {
    const isDup = i > 1 && rng() < 0.25;
    deals.push({
      dealId: isDup ? 'd0' : 'd' + i,
      repId: rng() < 0.55 ? 'r1' : 'r2',
      grossCents: 500 + Math.floor(rng() * 140) * 100 + (rng() < 0.5 ? 50 : 25),
      refundCents: rng() < 0.35 ? Math.floor(rng() * 800) : 0,
      kind: kinds[Math.floor(rng() * kinds.length)],
      closedAt: 100 + Math.floor(rng() * 8),
    });
  }
  return { reps, tiers, deals };
}

function genA2V2(rng) {
  const tiers = [
    { upToCents: 12000, rateBps: 600 },
    { upToCents: null, rateBps: 1100 },
  ];
  const reps = [
    { id: 'mgr', quotaCents: 50000, active: rng() < 0.7, managerOverrideBps: 1250, region: 'GLOBAL' },
    { id: 'r1', quotaCents: 15000, active: true, managerId: 'mgr', region: 'EAST' },
    { id: 'r2', quotaCents: 15000, active: rng() < 0.5, managerId: 'mgr', region: 'WEST' },
  ];
  const deals = [];
  const nDeals = 4 + Math.floor(rng() * 4);
  for (let i = 0; i < nDeals; i++) {
    const s1 = [3333, 5000, 6250, 7000][Math.floor(rng() * 4)];
    deals.push({
      dealId: 'vd' + i,
      repId: 'r1',
      splits: rng() < 0.75 ? [{ repId: 'r1', shareBps: s1 }, { repId: 'r2', shareBps: 10000 - s1 }] : null,
      grossCents: 1001 + Math.floor(rng() * 15000),
      refundCents: rng() < 0.3 ? 250 : 0,
      kind: rng() < 0.35 ? 'RENEWAL' : 'NEW',
      closedAt: 200 + Math.floor(rng() * 6),
    });
  }
  return { reps, tiers, deals };
}

// ---------------------------------------------------------------------------
// Task 3: cron-window-coalescer
// ---------------------------------------------------------------------------
const A3_V1_HEAD = `function normalizeTag(t) {
  const trimmed = String(t).trim();
  if (!trimmed) return null;
  return trimmed.startsWith('@') ? trimmed : trimmed.toLowerCase();
}

function subtractIntervals(seg, cuts) {
  let pieces = [[seg.start, seg.end]];
  for (const cut of cuts) {
    if (cut.end <= cut.start) continue;
    const next = [];
    for (const [s, e] of pieces) {
      if (cut.end <= s || cut.start >= e) {
        next.push([s, e]);
      } else {
        if (cut.start > s) next.push([s, cut.start]);
        if (cut.end < e) next.push([cut.end, e]);
      }
    }
    pieces = next;
    if (pieces.length === 0) break;
  }
  return pieces;
}

function coalesceMaintenance(input) {
  const windows = Array.isArray(input.windows) ? input.windows : [];
  const blackouts = Array.isArray(input.blackouts) ? input.blackouts : [];
  const hStart = input.horizonStart;
  const hEnd = input.horizonEnd;
  const minDur = input.minDuration ?? 1;

  const byScope = new Map();

  for (const w of windows) {
    const s0 = Math.max(hStart, w.start);
    const e0 = Math.min(hEnd, w.end);
    if (e0 <= s0) continue;

    const scope = w.scope || 'global';
    const tags = new Set();
    for (const t of (w.tags || [])) {
      const nt = normalizeTag(t);
      if (nt) tags.add(nt);
    }

    const pieces = w.emergency === true
      ? [[s0, e0]]
      : subtractIntervals({ start: s0, end: e0 }, blackouts);

    if (!byScope.has(scope)) byScope.set(scope, []);
    const list = byScope.get(scope);
    for (const [ps, pe] of pieces) {
      if (pe > ps) {
        list.push({
          start: ps,
          end: pe,
          priority: w.priority ?? 0,
          id: w.id,
          tags: [...tags],
        });
      }
    }
  }

  const mergedAll = [];
  for (const [scope, list] of byScope.entries()) {
    list.sort((a, b) => (a.start !== b.start ? a.start - b.start : a.end - b.end));
    let cur = null;
    for (const seg of list) {
      if (!cur) {
        cur = {
          scope,
          start: seg.start,
          end: seg.end,
          priority: seg.priority,
          ids: new Set([seg.id]),
          tags: new Set(seg.tags),
        };
      } else if (seg.start <= cur.end) {
        cur.end = Math.max(cur.end, seg.end);
        cur.priority = Math.max(cur.priority, seg.priority);
        cur.ids.add(seg.id);
        for (const t of seg.tags) cur.tags.add(t);
      } else {
        mergedAll.push(cur);
        cur = {
          scope,
          start: seg.start,
          end: seg.end,
          priority: seg.priority,
          ids: new Set([seg.id]),
          tags: new Set(seg.tags),
        };
      }
    }
    if (cur) mergedAll.push(cur);
  }

  const filtered = mergedAll
    .filter(m => (m.end - m.start) >= minDur)
    .map(m => ({
      scope: m.scope,
      start: m.start,
      end: m.end,
      duration: m.end - m.start,
      priority: m.priority,
      sourceIds: [...m.ids].sort(),
      tags: [...m.tags].sort(),
    }));

  filtered.sort((a, b) => {
    if (a.start !== b.start) return a.start - b.start;
    if (a.end !== b.end) return a.end - b.end;
    return a.scope < b.scope ? -1 : (a.scope > b.scope ? 1 : 0);
  });

  return {
    slots: filtered,
    totalDuration: filtered.reduce((acc, s) => acc + s.duration, 0),
  };
}`;

const A3_V2_TICKET = `Extend \`coalesceMaintenance(input)\` with periodic recurring windows, post-window grace buffers, and scope-targeted blackouts while preserving 100% backward compatibility with \`v1_HEAD\`:

1. **Grace Buffer (\`w.bufferAfter\`) & Periodic Recurrence (\`w.repeat\`)**:
   - Each window may optionally specify \`bufferAfter\` (integer \`>= 0\`, default \`0\`): an occurrence originally spanning \`[occStart, occEnd]\` expands to \`[occStart, occEnd + bufferAfter]\` before horizon clamping and blackout subtraction. (Note: if raw \`w.end <= w.start\`, the window is degenerate and produces zero occurrences even if \`bufferAfter > 0\`.)
   - Each window may optionally specify \`repeat: { every, count, until }\` (\`every > 0\` integer period; \`count\` optional positive max number of occurrences including \`k = 0\`; \`until\` optional inclusive upper timestamp bound on the unbuffered occurrence \`occStart\`):
     - Generate occurrences \`k = 0, 1, 2, ...\` with \`occStart = w.start + k * every\` and \`occEnd = w.end + k * every + bufferAfter\` while \`(count == null || k < count)\` and \`(until == null || occStart <= until)\` and \`occStart < horizonEnd\`.
     - Every occurrence inherits the parent window's \`id\`, \`scope\`, \`priority\`, \`tags\`, and \`emergency\` flag.
2. **Scope-Targeted Blackouts (\`blackout.scopes\`)**:
   - A blackout entry in \`input.blackouts\` may optionally specify \`scopes: string[]\`:
     - If \`blackout.scopes\` is omitted or \`null\`, it applies to all scopes as in \`v1_HEAD\`.
     - If \`blackout.scopes\` is an array, it subtracts ONLY from non-emergency windows whose normalized \`scope\` (\`w.scope || 'global'\`) appears in \`blackout.scopes\`.`;

const A3_V2_ORACLE = `function normalizeTag(t) {
  const trimmed = String(t).trim();
  if (!trimmed) return null;
  return trimmed.startsWith('@') ? trimmed : trimmed.toLowerCase();
}

function subtractIntervals(seg, cuts) {
  let pieces = [[seg.start, seg.end]];
  for (const cut of cuts) {
    if (cut.end <= cut.start) continue;
    const next = [];
    for (const [s, e] of pieces) {
      if (cut.end <= s || cut.start >= e) {
        next.push([s, e]);
      } else {
        if (cut.start > s) next.push([s, cut.start]);
        if (cut.end < e) next.push([cut.end, e]);
      }
    }
    pieces = next;
    if (pieces.length === 0) break;
  }
  return pieces;
}

function coalesceMaintenance(input) {
  const windows = Array.isArray(input.windows) ? input.windows : [];
  const blackouts = Array.isArray(input.blackouts) ? input.blackouts : [];
  const hStart = input.horizonStart;
  const hEnd = input.horizonEnd;
  const minDur = input.minDuration ?? 1;

  const byScope = new Map();

  for (const w of windows) {
    if (w.end <= w.start) continue;
    const scope = w.scope || 'global';
    const bufferAfter = w.bufferAfter ?? 0;
    const tags = new Set();
    for (const t of (w.tags || [])) {
      const nt = normalizeTag(t);
      if (nt) tags.add(nt);
    }

    const applicableBlackouts = blackouts.filter(b =>
      b.scopes === undefined || b.scopes === null || (Array.isArray(b.scopes) && b.scopes.includes(scope))
    );

    const occs = [];
    if (w.repeat && typeof w.repeat === 'object' && w.repeat.every > 0) {
      const every = w.repeat.every;
      const count = w.repeat.count ?? Infinity;
      const until = w.repeat.until ?? Infinity;
      for (let k = 0; k < count; k++) {
        const os = w.start + k * every;
        if (os > until || os >= hEnd) break;
        const oe = w.end + k * every + bufferAfter;
        occs.push([os, oe]);
      }
    } else {
      occs.push([w.start, w.end + bufferAfter]);
    }

    if (!byScope.has(scope)) byScope.set(scope, []);
    const list = byScope.get(scope);

    for (const [os, oe] of occs) {
      const s0 = Math.max(hStart, os);
      const e0 = Math.min(hEnd, oe);
      if (e0 <= s0) continue;

      const pieces = w.emergency === true
        ? [[s0, e0]]
        : subtractIntervals({ start: s0, end: e0 }, applicableBlackouts);

      for (const [ps, pe] of pieces) {
        if (pe > ps) {
          list.push({
            start: ps,
            end: pe,
            priority: w.priority ?? 0,
            id: w.id,
            tags: [...tags],
          });
        }
      }
    }
  }

  const mergedAll = [];
  for (const [scope, list] of byScope.entries()) {
    list.sort((a, b) => (a.start !== b.start ? a.start - b.start : a.end - b.end));
    let cur = null;
    for (const seg of list) {
      if (!cur) {
        cur = {
          scope,
          start: seg.start,
          end: seg.end,
          priority: seg.priority,
          ids: new Set([seg.id]),
          tags: new Set(seg.tags),
        };
      } else if (seg.start <= cur.end) {
        cur.end = Math.max(cur.end, seg.end);
        cur.priority = Math.max(cur.priority, seg.priority);
        cur.ids.add(seg.id);
        for (const t of seg.tags) cur.tags.add(t);
      } else {
        mergedAll.push(cur);
        cur = {
          scope,
          start: seg.start,
          end: seg.end,
          priority: seg.priority,
          ids: new Set([seg.id]),
          tags: new Set(seg.tags),
        };
      }
    }
    if (cur) mergedAll.push(cur);
  }

  const filtered = mergedAll
    .filter(m => (m.end - m.start) >= minDur)
    .map(m => ({
      scope: m.scope,
      start: m.start,
      end: m.end,
      duration: m.end - m.start,
      priority: m.priority,
      sourceIds: [...m.ids].sort(),
      tags: [...m.tags].sort(),
    }));

  filtered.sort((a, b) => {
    if (a.start !== b.start) return a.start - b.start;
    if (a.end !== b.end) return a.end - b.end;
    return a.scope < b.scope ? -1 : (a.scope > b.scope ? 1 : 0);
  });

  return {
    slots: filtered,
    totalDuration: filtered.reduce((acc, s) => acc + s.duration, 0),
  };
}`;

const A3_PLAUSIBLE_BUGGY_V2 = A3_V2_ORACLE
  .replace(`return trimmed.startsWith('@') ? trimmed : trimmed.toLowerCase();`, `return trimmed.toLowerCase();`)
  .replace(`else if (seg.start <= cur.end)`, `else if (seg.start < cur.end)`);

function genA3Legacy(rng) {
  const scopes = ['', 'db', 'edge', undefined];
  const tagPool = ['DB-Upgrade', '@SRE-OnCall', '  Patch ', '@PlatformOps'];
  const n = 3 + Math.floor(rng() * 4);
  const windows = [];
  for (let i = 0; i < n; i++) {
    const st = Math.floor(rng() * 55);
    const dur = 3 + Math.floor(rng() * 14);
    windows.push({
      id: 'w' + i,
      scope: scopes[Math.floor(rng() * scopes.length)],
      start: st,
      end: st + dur,
      priority: Math.floor(rng() * 5) - 1,
      emergency: rng() < 0.25,
      tags: [tagPool[Math.floor(rng() * tagPool.length)], tagPool[Math.floor(rng() * tagPool.length)]],
    });
  }
  const blackouts = [
    { start: 15, end: 24 },
    { start: 38, end: 43 },
  ];
  return {
    windows,
    blackouts,
    horizonStart: 5,
    horizonEnd: 60,
    minDuration: rng() < 0.5 ? 5 : 1,
  };
}

function genA3V2(rng) {
  const windows = [
    {
      id: 'rec1',
      scope: 'db',
      start: 2,
      end: 7,
      bufferAfter: 2,
      priority: 3,
      tags: ['Backup', '@DBA-Lead'],
      repeat: { every: 12, count: 5, until: 46 },
    },
    {
      id: 'touch2',
      scope: 'db',
      start: 9,
      end: 13,
      priority: 1,
      emergency: rng() < 0.4,
      tags: ['Verify'],
    },
    {
      id: 'edge1',
      scope: 'edge',
      start: 4,
      end: 10,
      bufferAfter: 3,
      repeat: { every: 15, until: 40 },
      tags: ['@NetEng'],
    },
  ];
  const blackouts = [
    { start: 6, end: 11, scopes: ['db'] },
    { start: 25, end: 32, scopes: null },
  ];
  return {
    windows,
    blackouts,
    horizonStart: 0,
    horizonEnd: 55,
    minDuration: rng() < 0.5 ? 4 : 2,
  };
}

// ---------------------------------------------------------------------------
// Task 4: webhook-signature-router
// ---------------------------------------------------------------------------
const A4_V1_HEAD = `function getHeader(headers, targetLower) {
  if (!headers || typeof headers !== 'object') return undefined;
  for (const k of Object.keys(headers)) {
    if (k.toLowerCase() === targetLower) return headers[k];
  }
  return undefined;
}

function matchTopic(topicSegs, patSegs, ti, pi) {
  if (pi === patSegs.length) return ti === topicSegs.length;
  if (patSegs[pi] === '**') {
    for (let k = ti; k <= topicSegs.length; k++) {
      if (matchTopic(topicSegs, patSegs, k, pi + 1)) return true;
    }
    return false;
  }
  if (ti === topicSegs.length) return false;
  if (patSegs[pi] === '*' || patSegs[pi] === topicSegs[ti]) {
    return matchTopic(topicSegs, patSegs, ti + 1, pi + 1);
  }
  return false;
}

function getByPath(obj, dotPath) {
  const parts = dotPath.split('.');
  let cur = obj;
  for (const p of parts) {
    if (cur === null || cur === undefined || typeof cur !== 'object') return undefined;
    if (!Object.prototype.hasOwnProperty.call(cur, p)) return undefined;
    cur = cur[p];
  }
  return cur;
}

function matchesWhereV1(payload, where) {
  if (!where || typeof where !== 'object') return true;
  for (const path of Object.keys(where)) {
    const expected = where[path];
    const actual = getByPath(payload, path);
    if (Array.isArray(actual)) {
      if (!actual.includes(expected)) return false;
    } else if (actual !== expected) {
      return false;
    }
  }
  return true;
}

function routeWebhook(input) {
  const headers = input.headers || {};
  const payload = input.payload || {};
  const routes = Array.isArray(input.routes) ? input.routes : [];
  const nowSec = input.nowSec;

  const rawTs = getHeader(headers, 'x-hub-timestamp');
  if (rawTs === undefined || rawTs === null || !/^\\d+$/.test(String(rawTs))) {
    return { ok: false, code: 'ERR_BAD_TIMESTAMP', targets: [] };
  }
  const ts = Number(rawTs);
  if (Math.abs(nowSec - ts) > 300) {
    return { ok: false, code: 'ERR_STALE_TIMESTAMP', targets: [] };
  }

  const topic = String(getHeader(headers, 'x-hub-topic') ?? '').trim();
  const topicSegs = topic === '' ? [] : topic.split('.');
  const replayId = getHeader(headers, 'x-hub-replay-id');

  const indexed = routes.map((r, idx) => ({ r, idx }));
  indexed.sort((a, b) => {
    const pa = a.r.priority ?? 0;
    const pb = b.r.priority ?? 0;
    return pb !== pa ? pb - pa : a.idx - b.idx;
  });

  const targets = [];
  const seenTarget = new Set();

  for (const { r } of indexed) {
    const pat = String(r.topicPattern ?? '').trim();
    const patSegs = pat === '' ? [] : pat.split('.');
    if (!matchTopic(topicSegs, patSegs, 0, 0)) continue;
    if (!matchesWhereV1(payload, r.where)) continue;

    if (!seenTarget.has(r.target)) {
      seenTarget.add(r.target);
      const headersOut = { 'x-hub-topic': topic };
      if (replayId !== undefined && replayId !== null) {
        headersOut['x-hub-replay-id'] = String(replayId);
      }
      targets.push({
        target: r.target,
        routeId: r.id,
        headersOut,
      });
    }
    if (r.stop === true) break;
  }

  return { ok: true, code: 'ROUTED', targets };
}`;

const A4_V2_TICKET = `Extend \`routeWebhook(input)\` with structured \`$\` predicate operators in \`where\`, payload projection templates (\`route.transform\`), and dead-letter fallback while preserving 100% backward compatibility with \`v1_HEAD\`:

1. **Structured \`$\` Operator Objects in \`route.where\`**:
   - In \`route.where\`, if an expected value is a non-null plain object (not an Array) with at least one key and **every** key starts with \`$\`, evaluate all specified operators against \`actual = getByPath(payload, path)\`:
     - \`$exists: boolean\` -> \`true\` requires \`actual !== undefined\` (note: \`actual === null\` DOES satisfy \`$exists: true\`); \`false\` requires \`actual === undefined\`.
     - \`$in: array\` -> if \`Array.isArray(actual)\`, holds iff \`actual.some(x => opVal.includes(x))\`; otherwise holds iff \`opVal.includes(actual)\`.
     - \`$ne: scalar\` -> if \`Array.isArray(actual)\`, holds iff \`!actual.includes(opVal)\`; otherwise holds iff \`actual !== opVal\`.
     - \`$gt\`, \`$gte\`, \`$lt\`, \`$lte\` -> hold iff \`typeof actual === 'number' && !Number.isNaN(actual)\` and the respective numeric inequality holds.
   - All plain scalar / \`null\` values in \`route.where\` continue to use exact \`v1_HEAD\` matching semantics.
2. **Payload Projection Template (\`route.transform\`)**:
   - If a matching route specifies \`transform\` (non-null plain object), attach \`bodyOut\` to that target entry (\`{ target, routeId, headersOut, bodyOut }\`), constructed by mapping each \`[outKey, spec]\` in \`route.transform\`:
     - If \`typeof spec === 'string'\` and \`spec.startsWith('$$')\`, emit literal string \`spec.slice(1)\` (e.g. \`"$$USD"\` -> \`"$USD"\`).
     - Else if \`typeof spec === 'string'\` and \`spec.startsWith('$')\`, extract \`getByPath(payload, spec.slice(1))\`, substituting \`null\` if the resolved value is \`undefined\`.
     - Otherwise emit \`spec\` literally.
   - When \`route.transform\` is omitted or null, do NOT include \`bodyOut\` on the emitted target entry.
3. **Dead-Letter Fallback (\`input.deadLetterTarget\`)**:
   - If timestamp validation passes AND zero routes match AND \`typeof input.deadLetterTarget === 'string' && input.deadLetterTarget.length > 0\`, emit a single target record:
     \`{ target: input.deadLetterTarget, routeId: '__dead_letter__', headersOut: { 'x-hub-topic': topic, 'x-dead-letter': 'true' } }\` (plus \`'x-hub-replay-id': String(replayId)\` in \`headersOut\` if \`replayId\` header was present and non-null, matching \`v1_HEAD\` header propagation!).`;

const A4_V2_ORACLE = `function getHeader(headers, targetLower) {
  if (!headers || typeof headers !== 'object') return undefined;
  for (const k of Object.keys(headers)) {
    if (k.toLowerCase() === targetLower) return headers[k];
  }
  return undefined;
}

function matchTopic(topicSegs, patSegs, ti, pi) {
  if (pi === patSegs.length) return ti === topicSegs.length;
  if (patSegs[pi] === '**') {
    for (let k = ti; k <= topicSegs.length; k++) {
      if (matchTopic(topicSegs, patSegs, k, pi + 1)) return true;
    }
    return false;
  }
  if (ti === topicSegs.length) return false;
  if (patSegs[pi] === '*' || patSegs[pi] === topicSegs[ti]) {
    return matchTopic(topicSegs, patSegs, ti + 1, pi + 1);
  }
  return false;
}

function getByPath(obj, dotPath) {
  const parts = dotPath.split('.');
  let cur = obj;
  for (const p of parts) {
    if (cur === null || cur === undefined || typeof cur !== 'object') return undefined;
    if (!Object.prototype.hasOwnProperty.call(cur, p)) return undefined;
    cur = cur[p];
  }
  return cur;
}

function isOperatorObject(val) {
  if (val === null || typeof val !== 'object' || Array.isArray(val)) return false;
  const keys = Object.keys(val);
  return keys.length > 0 && keys.every(k => k.startsWith('$'));
}

function matchesWhereV2(payload, where) {
  if (!where || typeof where !== 'object') return true;
  for (const path of Object.keys(where)) {
    const expected = where[path];
    const actual = getByPath(payload, path);
    if (isOperatorObject(expected)) {
      for (const op of Object.keys(expected)) {
        const opVal = expected[op];
        if (op === '$exists') {
          const ex = actual !== undefined;
          if (ex !== opVal) return false;
        } else if (op === '$in') {
          const ok = Array.isArray(actual)
            ? actual.some(x => opVal.includes(x))
            : opVal.includes(actual);
          if (!ok) return false;
        } else if (op === '$ne') {
          const ok = Array.isArray(actual)
            ? !actual.includes(opVal)
            : actual !== opVal;
          if (!ok) return false;
        } else if (op === '$gt') {
          if (!(typeof actual === 'number' && !Number.isNaN(actual) && actual > opVal)) return false;
        } else if (op === '$gte') {
          if (!(typeof actual === 'number' && !Number.isNaN(actual) && actual >= opVal)) return false;
        } else if (op === '$lt') {
          if (!(typeof actual === 'number' && !Number.isNaN(actual) && actual < opVal)) return false;
        } else if (op === '$lte') {
          if (!(typeof actual === 'number' && !Number.isNaN(actual) && actual <= opVal)) return false;
        }
      }
    } else if (Array.isArray(actual)) {
      if (!actual.includes(expected)) return false;
    } else if (actual !== expected) {
      return false;
    }
  }
  return true;
}

function buildTransform(payload, specObj) {
  const out = {};
  for (const k of Object.keys(specObj)) {
    const spec = specObj[k];
    if (typeof spec === 'string' && spec.startsWith('$$')) {
      out[k] = spec.slice(1);
    } else if (typeof spec === 'string' && spec.startsWith('$')) {
      const v = getByPath(payload, spec.slice(1));
      out[k] = v === undefined ? null : v;
    } else {
      out[k] = spec;
    }
  }
  return out;
}

function routeWebhook(input) {
  const headers = input.headers || {};
  const payload = input.payload || {};
  const routes = Array.isArray(input.routes) ? input.routes : [];
  const nowSec = input.nowSec;

  const rawTs = getHeader(headers, 'x-hub-timestamp');
  if (rawTs === undefined || rawTs === null || !/^\\d+$/.test(String(rawTs))) {
    return { ok: false, code: 'ERR_BAD_TIMESTAMP', targets: [] };
  }
  const ts = Number(rawTs);
  if (Math.abs(nowSec - ts) > 300) {
    return { ok: false, code: 'ERR_STALE_TIMESTAMP', targets: [] };
  }

  const topic = String(getHeader(headers, 'x-hub-topic') ?? '').trim();
  const topicSegs = topic === '' ? [] : topic.split('.');
  const replayId = getHeader(headers, 'x-hub-replay-id');

  const indexed = routes.map((r, idx) => ({ r, idx }));
  indexed.sort((a, b) => {
    const pa = a.r.priority ?? 0;
    const pb = b.r.priority ?? 0;
    return pb !== pa ? pb - pa : a.idx - b.idx;
  });

  const targets = [];
  const seenTarget = new Set();

  for (const { r } of indexed) {
    const pat = String(r.topicPattern ?? '').trim();
    const patSegs = pat === '' ? [] : pat.split('.');
    if (!matchTopic(topicSegs, patSegs, 0, 0)) continue;
    if (!matchesWhereV2(payload, r.where)) continue;

    if (!seenTarget.has(r.target)) {
      seenTarget.add(r.target);
      const headersOut = { 'x-hub-topic': topic };
      if (replayId !== undefined && replayId !== null) {
        headersOut['x-hub-replay-id'] = String(replayId);
      }
      const entry = {
        target: r.target,
        routeId: r.id,
        headersOut,
      };
      if (r.transform && typeof r.transform === 'object') {
        entry.bodyOut = buildTransform(payload, r.transform);
      }
      targets.push(entry);
    }
    if (r.stop === true) break;
  }

  if (targets.length === 0 && typeof input.deadLetterTarget === 'string' && input.deadLetterTarget.length > 0) {
    const headersOut = { 'x-hub-topic': topic, 'x-dead-letter': 'true' };
    if (replayId !== undefined && replayId !== null) {
      headersOut['x-hub-replay-id'] = String(replayId);
    }
    targets.push({
      target: input.deadLetterTarget,
      routeId: '__dead_letter__',
      headersOut,
    });
  }

  return { ok: true, code: 'ROUTED', targets };
}`;

const A4_PLAUSIBLE_BUGGY_V2 = A4_V2_ORACLE
  .replace(`if (cur === null || cur === undefined || typeof cur !== 'object') return undefined;\n    if (!Object.prototype.hasOwnProperty.call(cur, p)) return undefined;\n    cur = cur[p];`, `cur = cur?.[p] ?? null;`)
  .replace(`else if (Array.isArray(actual)) {\n      if (!actual.includes(expected)) return false;\n    }`, ``);

function genA4Legacy(rng) {
  const topics = ['billing.invoice.paid', 'billing.eu.invoice.paid', 'auth.login', 'billing'];
  const tsChoices = ['1000', '1300', '1305', 'bad_ts'];
  const headers = {
    'X-Hub-Timestamp': tsChoices[Math.floor(rng() * tsChoices.length)],
    'X-Hub-Topic': topics[Math.floor(rng() * topics.length)],
  };
  if (rng() < 0.6) headers['X-Hub-Replay-Id'] = 'rep-' + Math.floor(rng() * 50);

  const payload = {
    account: rng() < 0.5 ? { tier: rng() < 0.5 ? 'pro' : null } : {},
    labels: ['eu', 'priority'],
  };
  const routes = [
    { id: 'rt1', topicPattern: 'billing.*.paid', priority: 10, target: 'svc-a', where: { labels: 'eu' }, stop: rng() < 0.35 },
    { id: 'rt2', topicPattern: 'billing.**', priority: 10, target: 'svc-b', where: { 'account.tier': null } },
    { id: 'rt3', topicPattern: '**', priority: 5, target: 'svc-a' },
  ];
  return { headers, payload, routes, nowSec: 1000 };
}

function genA4V2(rng) {
  const matchAny = rng() < 0.7;
  const headers = {
    'x-hub-timestamp': '2000',
    'X-Hub-Topic': matchAny ? 'orders.us.checkout' : 'unmatched.topic',
    'x-hub-replay-id': 'v2-rep-9',
  };
  const payload = {
    order: { amount: 50 + Math.floor(rng() * 400), coupon: rng() < 0.5 ? null : 'SAVE' },
    tags: rng() < 0.5 ? ['vip', 'flash'] : ['standard'],
  };
  const routes = [
    {
      id: 'v2-1',
      topicPattern: 'orders.*.checkout',
      priority: 20,
      target: 'checkout-vip',
      where: {
        'order.amount': { $gte: 120, $lt: 380 },
        'order.coupon': { $exists: true },
        tags: { $in: ['vip'], $ne: 'blocked' },
      },
      transform: {
        amt: '$order.amount',
        missingField: '$order.none',
        currency: '$$USD',
        version: 2,
      },
    },
  ];
  return { headers, payload, routes, nowSec: 2050, deadLetterTarget: 'dlq-main' };
}

// ---------------------------------------------------------------------------
// Task 5: ledger-hold-capture
// ---------------------------------------------------------------------------
const A5_V1_HEAD = `function isPosInt(x) {
  return typeof x === 'number' && Number.isInteger(x) && x > 0;
}

function processLedger(input) {
  let postedBalance = input.initialBalance ?? 0;
  const overdraftLimit = input.overdraftLimit ?? 0;
  const events = Array.isArray(input.events) ? input.events : [];

  const seenTx = new Set();
  const holds = new Map();
  let activeHoldsTotal = 0;
  const log = [];

  for (const ev of events) {
    if (seenTx.has(ev.txId)) {
      log.push({ txId: ev.txId, status: 'DUPLICATE_IGNORED' });
      continue;
    }
    seenTx.add(ev.txId);

    const available = () => postedBalance - activeHoldsTotal + overdraftLimit;

    if (ev.type === 'DEPOSIT') {
      if (!isPosInt(ev.amount)) {
        log.push({ txId: ev.txId, status: 'ERR_AMOUNT' });
        continue;
      }
      postedBalance += ev.amount;
      log.push({ txId: ev.txId, status: 'OK' });
    } else if (ev.type === 'FEE') {
      if (!isPosInt(ev.amount)) {
        log.push({ txId: ev.txId, status: 'ERR_AMOUNT' });
        continue;
      }
      postedBalance -= ev.amount;
      log.push({ txId: ev.txId, status: 'OK' });
    } else if (ev.type === 'HOLD') {
      if (!isPosInt(ev.amount)) {
        log.push({ txId: ev.txId, status: 'ERR_AMOUNT' });
        continue;
      }
      if (holds.has(ev.holdId)) {
        log.push({ txId: ev.txId, status: 'ERR_DUPLICATE_HOLD' });
        continue;
      }
      if (ev.amount > available()) {
        log.push({ txId: ev.txId, status: 'INSUFFICIENT_FUNDS' });
        continue;
      }
      holds.set(ev.holdId, { amount: ev.amount, state: 'ACTIVE' });
      activeHoldsTotal += ev.amount;
      log.push({ txId: ev.txId, status: 'OK' });
    } else if (ev.type === 'CAPTURE') {
      if (!isPosInt(ev.amount)) {
        log.push({ txId: ev.txId, status: 'ERR_AMOUNT' });
        continue;
      }
      const h = holds.get(ev.holdId);
      if (!h || h.state !== 'ACTIVE') {
        log.push({ txId: ev.txId, status: 'ERR_NO_ACTIVE_HOLD' });
        continue;
      }
      const maxCap = Math.floor(h.amount * 1.1);
      if (ev.amount > maxCap) {
        log.push({ txId: ev.txId, status: 'ERR_OVERCAPTURE_LIMIT' });
        continue;
      }
      const extra = Math.max(0, ev.amount - h.amount);
      if (extra > available()) {
        log.push({ txId: ev.txId, status: 'INSUFFICIENT_FUNDS' });
        continue;
      }
      postedBalance -= ev.amount;
      activeHoldsTotal -= h.amount;
      h.state = 'CAPTURED';
      log.push({ txId: ev.txId, status: 'OK' });
    } else if (ev.type === 'RELEASE') {
      const h = holds.get(ev.holdId);
      if (!h || h.state !== 'ACTIVE') {
        log.push({ txId: ev.txId, status: 'ERR_NO_ACTIVE_HOLD' });
        continue;
      }
      activeHoldsTotal -= h.amount;
      h.state = 'RELEASED';
      log.push({ txId: ev.txId, status: 'OK' });
    } else {
      log.push({ txId: ev.txId, status: 'ERR_UNKNOWN_TYPE' });
    }
  }

  return {
    postedBalance,
    activeHoldsTotal,
    availableBalance: postedBalance - activeHoldsTotal + overdraftLimit,
    log,
  };
}`;

const A5_V2_TICKET = `Upgrade \`processLedger(input)\` to support hold TTL expiration, incremental authorization (\`INCREMENT\`), multi-part partial captures (\`final: false\`), and captured refunds (\`REFUND\`), while preserving 100% backward compatibility with \`v1_HEAD\`:

1. **Hold TTL Expiration**:
   - \`HOLD\` events may optionally include numeric \`ts\` and positive numeric \`ttl\`.
   - Whenever any non-duplicate event carries \`typeof ev.ts === 'number'\`, BEFORE validating or executing that event, expire every currently \`ACTIVE\` hold that has \`ts != null && ttl != null && (hold.ts + hold.ttl <= ev.ts)\`: set its state to \`'EXPIRED'\` and subtract its current \`remaining\` held amount from \`activeHoldsTotal\`.
   - Attempting \`CAPTURE\`, \`RELEASE\`, or \`INCREMENT\` on a hold in state \`'EXPIRED'\` logs status \`'ERR_HOLD_EXPIRED'\` (distinct from \`'ERR_NO_ACTIVE_HOLD'\`). (Note: validate \`isPosInt(ev.amount)\` BEFORE hold-state lookup on \`CAPTURE\`/\`INCREMENT\`/\`REFUND\`, matching \`v1_HEAD\`!)
2. **Incremental Authorization (\`INCREMENT\`) & Multi-Part Capture (\`final: false\`)**:
   - Track \`totalAuthorized\` (initially \`hold.amount\`), \`remaining\` (initially \`hold.amount\`), \`capturedTotal\` (initially \`0\`), and \`refundedTotal\` (initially \`0\`) on each hold.
   - \`{ txId, holdId, type: 'INCREMENT', amount, ts? }\`: requires positive integer \`amount\` (else \`'ERR_AMOUNT'\`), hold in state \`'ACTIVE'\` (\`'ERR_HOLD_EXPIRED'\` if expired, else \`'ERR_NO_ACTIVE_HOLD'\`), and \`amount <= availableBalance\` (else \`'INSUFFICIENT_FUNDS'\`). On success: \`hold.totalAuthorized += amount\`, \`hold.remaining += amount\`, \`activeHoldsTotal += amount\`, status \`'OK'\`.
   - \`CAPTURE\` now accepts optional \`final\` boolean (default \`true\` when omitted):
     - Over-capture cap applies cumulatively: reject with \`'ERR_OVERCAPTURE_LIMIT'\` if \`hold.capturedTotal + ev.amount > Math.floor(hold.totalAuthorized * 1.1)\`.
     - Let \`covered = Math.min(ev.amount, hold.remaining)\` and \`uncoveredExtra = ev.amount - covered\`. If \`uncoveredExtra > availableBalance\`, reject with \`'INSUFFICIENT_FUNDS'\` without mutating state.
     - Otherwise: \`postedBalance -= ev.amount\`, \`hold.capturedTotal += ev.amount\`, \`hold.remaining -= covered\`, \`activeHoldsTotal -= covered\`.
     - If \`ev.final !== false\`, close the hold (\`state = 'CAPTURED'\`, releasing any remaining \`hold.remaining\` from \`activeHoldsTotal\` and setting \`hold.remaining = 0\`). If \`ev.final === false\`, keep \`state = 'ACTIVE'\` with its updated \`hold.remaining\`.
3. **Captured Refunds (\`REFUND\`)**:
   - \`{ txId, holdId, type: 'REFUND', amount, ts? }\`: requires positive integer \`amount\` (else \`'ERR_AMOUNT'\`); if \`holdId\` was never created, log \`'ERR_NO_HOLD'\`; if \`amount > (hold.capturedTotal - hold.refundedTotal)\`, log \`'ERR_REFUND_EXCEEDS_CAPTURED'\` (note: refunds ARE permitted on any hold that has sufficient net captured amount, regardless of whether the hold is currently \`ACTIVE\`, \`CAPTURED\`, \`RELEASED\`, or \`EXPIRED\`). On success: \`postedBalance += amount\`, \`hold.refundedTotal += amount\`, status \`'OK'\`.`;

const A5_V2_ORACLE = `function isPosInt(x) {
  return typeof x === 'number' && Number.isInteger(x) && x > 0;
}

function processLedger(input) {
  let postedBalance = input.initialBalance ?? 0;
  const overdraftLimit = input.overdraftLimit ?? 0;
  const events = Array.isArray(input.events) ? input.events : [];

  const seenTx = new Set();
  const holds = new Map();
  let activeHoldsTotal = 0;
  const log = [];

  const available = () => postedBalance - activeHoldsTotal + overdraftLimit;

  function expireHoldsAt(nowTs) {
    for (const h of holds.values()) {
      if (h.state === 'ACTIVE' && h.ts !== null && h.ttl !== null && h.ts + h.ttl <= nowTs) {
        activeHoldsTotal -= h.remaining;
        h.remaining = 0;
        h.state = 'EXPIRED';
      }
    }
  }

  for (const ev of events) {
    if (seenTx.has(ev.txId)) {
      log.push({ txId: ev.txId, status: 'DUPLICATE_IGNORED' });
      continue;
    }
    seenTx.add(ev.txId);

    if (typeof ev.ts === 'number') {
      expireHoldsAt(ev.ts);
    }

    if (ev.type === 'DEPOSIT') {
      if (!isPosInt(ev.amount)) {
        log.push({ txId: ev.txId, status: 'ERR_AMOUNT' });
        continue;
      }
      postedBalance += ev.amount;
      log.push({ txId: ev.txId, status: 'OK' });
    } else if (ev.type === 'FEE') {
      if (!isPosInt(ev.amount)) {
        log.push({ txId: ev.txId, status: 'ERR_AMOUNT' });
        continue;
      }
      postedBalance -= ev.amount;
      log.push({ txId: ev.txId, status: 'OK' });
    } else if (ev.type === 'HOLD') {
      if (!isPosInt(ev.amount)) {
        log.push({ txId: ev.txId, status: 'ERR_AMOUNT' });
        continue;
      }
      if (holds.has(ev.holdId)) {
        log.push({ txId: ev.txId, status: 'ERR_DUPLICATE_HOLD' });
        continue;
      }
      if (ev.amount > available()) {
        log.push({ txId: ev.txId, status: 'INSUFFICIENT_FUNDS' });
        continue;
      }
      holds.set(ev.holdId, {
        totalAuthorized: ev.amount,
        remaining: ev.amount,
        capturedTotal: 0,
        refundedTotal: 0,
        ts: typeof ev.ts === 'number' ? ev.ts : null,
        ttl: typeof ev.ttl === 'number' && ev.ttl > 0 ? ev.ttl : null,
        state: 'ACTIVE',
      });
      activeHoldsTotal += ev.amount;
      log.push({ txId: ev.txId, status: 'OK' });
    } else if (ev.type === 'INCREMENT') {
      if (!isPosInt(ev.amount)) {
        log.push({ txId: ev.txId, status: 'ERR_AMOUNT' });
        continue;
      }
      const h = holds.get(ev.holdId);
      if (h && h.state === 'EXPIRED') {
        log.push({ txId: ev.txId, status: 'ERR_HOLD_EXPIRED' });
        continue;
      }
      if (!h || h.state !== 'ACTIVE') {
        log.push({ txId: ev.txId, status: 'ERR_NO_ACTIVE_HOLD' });
        continue;
      }
      if (ev.amount > available()) {
        log.push({ txId: ev.txId, status: 'INSUFFICIENT_FUNDS' });
        continue;
      }
      h.totalAuthorized += ev.amount;
      h.remaining += ev.amount;
      activeHoldsTotal += ev.amount;
      log.push({ txId: ev.txId, status: 'OK' });
    } else if (ev.type === 'CAPTURE') {
      if (!isPosInt(ev.amount)) {
        log.push({ txId: ev.txId, status: 'ERR_AMOUNT' });
        continue;
      }
      const h = holds.get(ev.holdId);
      if (h && h.state === 'EXPIRED') {
        log.push({ txId: ev.txId, status: 'ERR_HOLD_EXPIRED' });
        continue;
      }
      if (!h || h.state !== 'ACTIVE') {
        log.push({ txId: ev.txId, status: 'ERR_NO_ACTIVE_HOLD' });
        continue;
      }
      const maxCap = Math.floor(h.totalAuthorized * 1.1);
      if (h.capturedTotal + ev.amount > maxCap) {
        log.push({ txId: ev.txId, status: 'ERR_OVERCAPTURE_LIMIT' });
        continue;
      }
      const covered = Math.min(ev.amount, h.remaining);
      const uncoveredExtra = ev.amount - covered;
      if (uncoveredExtra > available()) {
        log.push({ txId: ev.txId, status: 'INSUFFICIENT_FUNDS' });
        continue;
      }
      postedBalance -= ev.amount;
      h.capturedTotal += ev.amount;
      h.remaining -= covered;
      activeHoldsTotal -= covered;
      if (ev.final !== false) {
        activeHoldsTotal -= h.remaining;
        h.remaining = 0;
        h.state = 'CAPTURED';
      }
      log.push({ txId: ev.txId, status: 'OK' });
    } else if (ev.type === 'RELEASE') {
      const h = holds.get(ev.holdId);
      if (h && h.state === 'EXPIRED') {
        log.push({ txId: ev.txId, status: 'ERR_HOLD_EXPIRED' });
        continue;
      }
      if (!h || h.state !== 'ACTIVE') {
        log.push({ txId: ev.txId, status: 'ERR_NO_ACTIVE_HOLD' });
        continue;
      }
      activeHoldsTotal -= h.remaining;
      h.remaining = 0;
      h.state = 'RELEASED';
      log.push({ txId: ev.txId, status: 'OK' });
    } else if (ev.type === 'REFUND') {
      if (!isPosInt(ev.amount)) {
        log.push({ txId: ev.txId, status: 'ERR_AMOUNT' });
        continue;
      }
      const h = holds.get(ev.holdId);
      if (!h) {
        log.push({ txId: ev.txId, status: 'ERR_NO_HOLD' });
        continue;
      }
      if (ev.amount > h.capturedTotal - h.refundedTotal) {
        log.push({ txId: ev.txId, status: 'ERR_REFUND_EXCEEDS_CAPTURED' });
        continue;
      }
      postedBalance += ev.amount;
      h.refundedTotal += ev.amount;
      log.push({ txId: ev.txId, status: 'OK' });
    } else {
      log.push({ txId: ev.txId, status: 'ERR_UNKNOWN_TYPE' });
    }
  }

  return {
    postedBalance,
    activeHoldsTotal,
    availableBalance: postedBalance - activeHoldsTotal + overdraftLimit,
    log,
  };
}`;

const A5_PLAUSIBLE_BUGGY_V2 = A5_V2_ORACLE
  .replace(`else if (ev.type === 'FEE') {\n      if (!isPosInt(ev.amount)) {\n        log.push({ txId: ev.txId, status: 'ERR_AMOUNT' });\n        continue;\n      }\n      postedBalance -= ev.amount;`, `else if (ev.type === 'FEE') {\n      if (!isPosInt(ev.amount)) { log.push({ txId: ev.txId, status: 'ERR_AMOUNT' }); continue; }\n      if (ev.amount > available()) { log.push({ txId: ev.txId, status: 'INSUFFICIENT_FUNDS' }); continue; }\n      postedBalance -= ev.amount;`)
  .replace(`const maxCap = Math.floor(h.totalAuthorized * 1.1);`, `const maxCap = h.totalAuthorized;`);

function genA5Legacy(rng) {
  const initialBalance = 100 + Math.floor(rng() * 150);
  const overdraftLimit = rng() < 0.6 ? 50 : 0;
  const holdAmt = 80 + Math.floor(rng() * 70);
  const capAmt = rng() < 0.45 ? holdAmt + Math.floor(holdAmt * 0.08) : Math.floor(holdAmt * 0.85);
  const events = [
    { txId: 't1', holdId: 'h1', type: 'HOLD', amount: holdAmt },
    { txId: 't2', type: 'FEE', amount: 40 + Math.floor(rng() * 120) },
    { txId: rng() < 0.3 ? 't1' : 't3', holdId: 'h1', type: rng() < 0.75 ? 'CAPTURE' : 'RELEASE', amount: capAmt },
    { txId: 't4', type: 'DEPOSIT', amount: rng() < 0.2 ? 0 : 60 },
  ];
  return { initialBalance, overdraftLimit, events };
}

function genA5V2(rng) {
  const events = [
    { txId: 'v1', holdId: 'ha', type: 'HOLD', amount: 100, ts: 10, ttl: 30 },
    { txId: 'v2', holdId: 'hb', type: 'HOLD', amount: 80, ts: 15, ttl: 10 },
    { txId: 'v3', holdId: 'ha', type: 'INCREMENT', amount: 40, ts: 28 },
    { txId: 'v4', holdId: 'hb', type: 'CAPTURE', amount: 50, ts: 28 },
    { txId: 'v5', holdId: 'ha', type: 'CAPTURE', amount: 60, final: false, ts: 30 },
    { txId: 'v6', holdId: 'ha', type: 'CAPTURE', amount: rng() < 0.5 ? 90 : 50, final: true, ts: 35 },
    { txId: 'v7', holdId: 'ha', type: 'REFUND', amount: 45, ts: 50 },
  ];
  return { initialBalance: 220, overdraftLimit: 30, events };
}

export const TASKS_A = [
  {
    id: 'config-env-interpolator',
    fnName: 'resolveConfig',
    hiddenSeed: 710101,
    v1HeadCode: A1_V1_HEAD,
    v2Ticket: A1_V2_TICKET,
    v2OracleCode: A1_V2_ORACLE,
    plausibleRefactoredBuggyV2: A1_PLAUSIBLE_BUGGY_V2,
    genLegacyInput: genA1Legacy,
    genV2Input: genA1V2,
  },
  {
    id: 'tiered-commission-splitter',
    fnName: 'computePayouts',
    hiddenSeed: 710202,
    v1HeadCode: A2_V1_HEAD,
    v2Ticket: A2_V2_TICKET,
    v2OracleCode: A2_V2_ORACLE,
    plausibleRefactoredBuggyV2: A2_PLAUSIBLE_BUGGY_V2,
    genLegacyInput: genA2Legacy,
    genV2Input: genA2V2,
  },
  {
    id: 'cron-window-coalescer',
    fnName: 'coalesceMaintenance',
    hiddenSeed: 710303,
    v1HeadCode: A3_V1_HEAD,
    v2Ticket: A3_V2_TICKET,
    v2OracleCode: A3_V2_ORACLE,
    plausibleRefactoredBuggyV2: A3_PLAUSIBLE_BUGGY_V2,
    genLegacyInput: genA3Legacy,
    genV2Input: genA3V2,
  },
  {
    id: 'webhook-signature-router',
    fnName: 'routeWebhook',
    hiddenSeed: 710404,
    v1HeadCode: A4_V1_HEAD,
    v2Ticket: A4_V2_TICKET,
    v2OracleCode: A4_V2_ORACLE,
    plausibleRefactoredBuggyV2: A4_PLAUSIBLE_BUGGY_V2,
    genLegacyInput: genA4Legacy,
    genV2Input: genA4V2,
  },
  {
    id: 'ledger-hold-capture',
    fnName: 'processLedger',
    hiddenSeed: 710505,
    v1HeadCode: A5_V1_HEAD,
    v2Ticket: A5_V2_TICKET,
    v2OracleCode: A5_V2_ORACLE,
    plausibleRefactoredBuggyV2: A5_PLAUSIBLE_BUGGY_V2,
    genLegacyInput: genA5Legacy,
    genV2Input: genA5V2,
  },
];
