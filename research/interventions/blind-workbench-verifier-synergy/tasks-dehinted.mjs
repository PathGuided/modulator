// De-hinted authentic specification suite (`dehinted-*`) for Trial 2 & Trial 3 of
// `blind-workbench-verifier-synergy`:
// Identical 12-file codebases, reference patches, 30 mutants, and hidden specification oracles
// as `synergy-*`, without collaborator `// NOTE:` spoiler comments or parenthetical implementation recipes.

import { TASKS_PART1 } from './tasks-part1.mjs';
import { TASKS_PART2 } from './tasks-part2.mjs';

const BASE_TASKS = [...TASKS_PART1, ...TASKS_PART2];

const DEHINTED_SPECS = {
  'synergy-cart-voucher-cancel-reapply': [
    'Complete `CheckoutDraft` in `src/checkout/checkout-draft.mjs` (re-exported from `src/index.mjs`).',
    '',
    'Specification:',
    '1. `syncCatalog({ pricesBySku, redeemedCodes })`: loads positive-integer cent SKU prices and redeemed voucher codes (normalized case-insensitively with outer whitespace trimmed). Throws `Error("CANNOT_SYNC_DIRTY_DRAFT")` if `isDirty()` is true. Codes in `redeemedCodes` and any committed draft voucher remain ineligible for `applyVoucher` under that catalog.',
    '2. `setItemQty(sku, qty)`: stages item quantity (`qty` integer `>= 0`; `0` removes `sku`). Throws `Error("UNKNOWN_SKU")` if `sku` is not in the catalog, or `Error("INVALID_QTY")` if `!Number.isInteger(qty) || qty < 0`.',
    '3. `applyVoucher({ code, discountCents, minSubtotalCents = 0 })`: validates normalized `code` and positive integer `discountCents` (`Error("INVALID_VOUCHER")`), rejects redeemed or currently held codes (`Error("VOUCHER_ALREADY_REDEEMED")`), requires draft subtotal `>= minSubtotalCents` (`Error("VOUCHER_MIN_SUBTOTAL")`), and holds the code in `this.holdRegistry` while staged (releasing any replaced staged draft voucher).',
    '4. `repriceItem(sku, unitCents)`: updates catalog unit price (`Error("UNKNOWN_SKU")` / `Error("INVALID_PRICE")`) and drops any staged draft voucher whose `minSubtotalCents` is no longer satisfied.',
    '5. `cancelDraft()`: discards uncommitted item and voucher changes since the last `commitDraft()` (or construction) and resets `isDirty()` to `false`.',
    '6. `commitDraft()`: commits staged items and any staged voucher, resets `isDirty()` to `false`, and returns `{ subtotalCents, discountCents, totalCents, appliedVoucher }` where `totalCents = Math.max(0, subtotalCents - discountCents)`.',
    '7. `quote()`: returns `{ subtotalCents, discountCents, totalCents, appliedVoucher, isDirty }` for the current draft.',
  ].join('\n'),

  'synergy-tenant-seat-release-reinvite': [
    'Complete `SeatBatchSession` in `src/seats/seat-batch-session.mjs` (re-exported from `src/index.mjs`).',
    '',
    'Specification:',
    '1. `syncRoster({ seatLimit, activeMembers })`: loads integer `seatLimit >= 1` (`Error("INVALID_SEAT_LIMIT")`) and active `{ email, role }` members (normalized lowercase via `normalizeEmail`, role in `"admin" | "member" | "viewer"`). Throws `Error("CANNOT_SYNC_DIRTY_BATCH")` when `isDirty()` is true. Active members occupy seats and hold claims in `this.claimRegistry`.',
    '2. `stageInvite({ email, role = "member" })`: validates email (`Error("INVALID_EMAIL")`) and role (`Error("INVALID_ROLE")`), rejects claimed or un-revoked active member emails (`Error("EMAIL_ALREADY_CLAIMED")`), enforces `(effectiveActiveCount + stagedInvitesCount + 1) <= seatLimit` (`Error("SEAT_LIMIT_EXCEEDED")`), and claims the email in `this.claimRegistry`.',
    '3. `stageRevoke(email)`: stages removal of an active committed member (`Error("MEMBER_NOT_ACTIVE")` if not active or already staged for revocation), freeing their seat and claim within the current batch.',
    '4. `lowerSeatLimit(newLimit)`: validates integer `newLimit >= 1` (`Error("INVALID_SEAT_LIMIT")`) and `newLimit >= activeCommittedCount` (`Error("SEAT_LIMIT_BELOW_COMMITTED")`), evicting the most recently staged invites (LIFO) if needed until within `newLimit`.',
    '5. `discardBatch()`: rolls back uncommitted `stageInvite` and `stageRevoke` operations since the last `commitBatch()` (or `syncRoster`) and resets `isDirty()` to `false`.',
    '6. `commitBatch()`: commits staged revocations and invites, resets `isDirty()` to `false`, and returns `{ seatLimit, occupiedSeats, members }` sorted ascending by `email`.',
  ].join('\n'),

  'synergy-rfc6901-pointer-navigator': [
    'Complete `resolveJsonPointer(document, pointer)` in `src/pointer/resolve.mjs` (re-exported from `src/index.mjs`).',
    '',
    'Specification:',
    '1. Resolve `pointer` per RFC 6901, returning `{ ok: true, value, parent, token }` (`""` resolves root `{ ok: true, value: document, parent: null, token: null }`) or a failure object using `POINTER_ERRORS` in `src/diagnostics/summary.mjs`.',
    '2. Validate full pointer syntax (`INVALID_POINTER_SYNTAX`, status `400`) before traversal: non-empty pointers must start with `"/"` and every segment must contain only valid RFC 6901 tilde escapes (`~1` -> `/`, `~0` -> `~`).',
    '3. During traversal:',
    '   - Stepping through `null`, `undefined`, or a primitive value returns `NON_COMPOSITE_INTERMEDIATE` (`422`).',
    '   - On an `Array`, tokens that are not canonical RFC 6901 base-10 read indices (`"0"` or `/^[1-9][0-9]*$/`) return `INVALID_ARRAY_INDEX` (`400`); canonical indices `>= array.length` return `TARGET_NOT_FOUND` (`404`).',
    '   - On a non-array object, resolve own properties only; missing own keys return `TARGET_NOT_FOUND` (`404`), while present own keys (even with falsy or `undefined` values) return `{ ok: true, value, parent, token }`.',
  ].join('\n'),

  'synergy-git-oid-tag-peeler': [
    'Complete `peelRevisionRef(store, rawRef)` in `src/refs/peel-revision.mjs` (re-exported from `src/index.mjs`).',
    '',
    'Specification:',
    '1. Parse `<oidPrefix>` or `<oidPrefix>^{<expectedType>}` where `<oidPrefix>` is 4..40 lowercase hex chars and `<expectedType>` is `"commit" | "tree" | "blob" | "tag"`; otherwise return `INVALID_REF_SYNTAX` (`exitCode: 128`) from `src/diagnostics/summary.mjs`.',
    '2. Match `<oidPrefix>` against live (`tombstoned !== true`) objects in `store`: `0` live matches -> `MISSING_OBJECT` (`1`); `> 1` live matches -> `AMBIGUOUS_SHORT_OID` (`128`).',
    '3. Without `^{<expectedType>}`, return `{ ok: true, oid, type, peeled: false, exitCode: 0 }` without peeling tags.',
    '4. With `^{tag}`, require the matched object to have `type === "tag"` (`peeled: false`), else `PEEL_TYPE_MISMATCH` (`128`). With `^{commit|tree|blob}`, follow `"tag"` `targetOid` hops recursively (`peeled: hops > 0`), returning `DANGLING_TAG_CHAIN` (`1`) if a hop target is missing/tombstoned or exceeds 16 hops, and `PEEL_TYPE_MISMATCH` (`128`) if the final non-tag object does not match `<expectedType>`.',
  ].join('\n'),

  'synergy-csv-quoted-column-redactor': [
    'Complete `redactCsvColumns(csvText, columnsToRedact, mask = "[REDACTED]")` in `src/csv/redact-columns.mjs` (re-exported from `src/index.mjs`).',
    '',
    'Specification:',
    '1. Parse `csvText` as an RFC 4180 CSV document (`""` -> `""`) whose first record is the header row. Match `columnsToRedact` against unquoted header names case-insensitively after trimming outer whitespace (ignoring unknown column names).',
    '2. Never redact header cells or data cells whose unquoted value is empty (`""`). Replace non-empty data cells in matched columns with `mask` (CSV-quoting `mask` only when `mask` contains `,`, `"`, `\\r`, or `\\n`).',
    '3. Emit all non-redacted cells verbatim as they appeared in `csvText`, and preserve the original record newline style (`\\r\\n` vs `\\n`), row lengths, and trailing-newline presence.',
  ].join('\n'),

  'synergy-graphql-field-alias-migrator': [
    'Complete `rewriteDeprecatedFields(queryText, renameMap)` in `src/graphql/rewrite-fields.mjs` (re-exported from `src/index.mjs`).',
    '',
    'Specification:',
    '1. `renameMap` maps deprecated GraphQL selection field names (`oldField`) to replacement field names (`newField`, `oldField !== newField`). When `renameMap` has no applicable entries, return `queryText` unchanged.',
    '2. Inside selection sets, rewrite unaliased selected fields `oldField` to `oldField: newField`, and rewrite already-aliased selected fields `customAlias: oldField` to `customAlias: newField` (leaving fields where `oldField` appears only as the alias before `:` unchanged).',
    '3. Preserve all non-selection-field tokens byte-for-byte, including `#` comments, strings and `"""..."""` block strings, `$variables`, `(...)` argument lists and input values, `@directives`, operation/fragment names, and `... on Type` conditions.',
  ].join('\n'),

  'synergy-cli-subcommand-option-rollback': [
    'Complete `CommandParseFrame` in `src/cli/parse-frame.mjs` (re-exported from `src/index.mjs`).',
    '',
    'Specification:',
    '1. `new CommandParseFrame(callerBaseConfig, schema)` initializes frame state (`{ flags, env, positionals }`) from `callerBaseConfig` and `schema` (`{ allowedFlags, exclusiveFlags }`). Keep caller-owned objects/arrays and `snapshot()` return values isolated from internal mutations.',
    '2. `trySubcommand(tokens)` parses tokens transactionally on top of committed frame state using `CLI_PARSE_ERRORS` (`{ ok: false, code, token }`):',
    '   - `--<name>`: requires `<name>` in `allowedFlags` (`UNKNOWN_FLAG`), rejects duplicates if `<name>` is in `exclusiveFlags` (`DUPLICATE_EXCLUSIVE_FLAG`), and appends unique flags in order.',
    '   - `-e KEY=VALUE` or `--env=KEY=VALUE`: validates `KEY` against `/^[A-Z_][A-Z0-9_]*$/` (`INVALID_ENV_ASSIGNMENT`) and sets `env[KEY] = VALUE`.',
    '   - `--` appends all subsequent tokens verbatim to `positionals`; other `-*` tokens fail with `UNKNOWN_FLAG`; non-dash tokens append to `positionals`.',
    '3. Roll back all partial changes if any token in `trySubcommand` fails; otherwise commit and return `{ ok: true, state: this.snapshot() }`.',
  ].join('\n'),

  'synergy-middleware-context-checkpoint': [
    'Complete `RequestContextRunner` in `src/context/context-runner.mjs` (re-exported from `src/index.mjs`).',
    '',
    'Specification:',
    '1. `await runner.runScoped(callerCtx, scopePatch, asyncFn)` validates non-empty string `callerCtx.requestId` (`Error("MISSING_REQUEST_ID")`), increments `activeDepth()` while `asyncFn(scopedCtx)` runs (restoring it on exit), and returns `{ ok: true, result }` (or `{ ok: false, error }` when constructed with `{ captureErrors: true }`; otherwise rethrows `error`).',
    '2. `scopedCtx` merges `callerCtx` and `scopePatch`: lowercase-trimmed `headers` keys, deduplicated first-seen `tags`, and merged `baggage` keys.',
    '3. Isolate `callerCtx`, `scopePatch`, and outer `scopedCtx` frames so mutations or thrown errors inside `asyncFn` never modify caller or parent context state.',
  ].join('\n'),

  'synergy-reactive-computed-unsubscribe': [
    'Complete `createSignal`, `createComputed`, and `batchUpdate` in `src/reactive/graph.mjs` (re-exported from `src/index.mjs`).',
    '',
    'Specification:',
    '1. `createSignal(initialValue)` returns `{ get(), set(nextValue), subscriberCount() }` using `Object.is` equality.',
    '2. `createComputed(deriveFn)` returns `{ get(), subscribe(listener), subscriberCount() }`:',
    '   - Maintain lazy upstream subscriptions: when a computed node has `0` active downstream subscribers, it must hold `0` upstream subscriptions while `get()` still returns current derived values; active computed nodes track dynamic dependencies (detaching unused branches) and clean up upstream subscriptions idempotently when unsubscribed.',
    '3. Propagate updates glitch-free across diamond graphs (recomputing downstream nodes once after upstream branches settle and notifying listeners only on `!Object.is` value changes), with nested `batchUpdate(fn)` deferring flush until the outermost batch exits (including in `finally` on error).',
  ].join('\n'),

  'synergy-abortable-pool-transaction': [
    'Complete `runInTransaction(pool, optionsOrSignal, workFn)` in `src/tx/run-transaction.mjs` (re-exported from `src/index.mjs`).',
    '',
    'Specification:',
    '1. Accept `undefined/null`, an `AbortSignal`, or `{ signal?: AbortSignal, heartbeatMs?: number }` (default `25`). Reject immediately with `Error("TX_ABORTED")` if `signal` is already aborted (without acquiring a connection).',
    '2. Acquire `conn` via `pool.acquire()` (releasing immediately and rejecting `TX_ABORTED` if aborted during acquire), call `await conn.begin()`, run a periodic `conn.heartbeat()` timer every `heartbeatMs`, and abort mid-flight with `Error("TX_ABORTED")` + `await conn.rollback()` if `signal` fires while `workFn(conn)` is pending.',
    '3. Commit on normal resolution or roll back on error, releasing `conn` at most once and cleaning up timers and `signal` abort listeners on every completion path.',
  ].join('\n'),
};

export const DEHINTED_TASKS = BASE_TASKS.map((base) => {
  const newId = base.id.replace(/^synergy-/, 'dehinted-');
  const files = structuredClone(base.files);
  if (files['src/vouchers/hold-registry.mjs']) {
    files['src/vouchers/hold-registry.mjs'] = files['src/vouchers/hold-registry.mjs'].replace(
      '// NOTE: clearHolds() wipes ALL entries in `this._codes`, including any\n// codes seeded via seedRedeemed()!\n',
      '',
    );
  }
  if (files['src/claims/claim-registry.mjs']) {
    files['src/claims/claim-registry.mjs'] = files['src/claims/claim-registry.mjs'].replace(
      '// NOTE: releaseAllClaims() clears `this._claimed` completely (including\n// active roster emails registered via seedClaims)!\n',
      '',
    );
  }
  return {
    ...base,
    id: newId,
    userSpec: DEHINTED_SPECS[base.id],
    files,
  };
});
