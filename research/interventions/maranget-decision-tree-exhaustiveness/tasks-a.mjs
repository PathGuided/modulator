// Tasks 1-5 for maranget-decision-tree-exhaustiveness (strictly disjoint from Library Circulation/Loan & Drone Airspace calibration domains).

export const TASKS_A = [
  // ---------------------------------------------------------------------------
  // Task 1: Payment-Dispute Lifecycle Adjudicator (`payment-dispute-adjudicator`)
  // 4 tagged-union axes: 4 * 4 * 4 * 6 = 384 cells, 8 output keys.
  // ---------------------------------------------------------------------------
  {
    id: 'payment-dispute-adjudicator',
    fnName: 'adjudicateDisputeEvent',
    axes: {
      event: [
        { tag: 'CHARGEBACK_OPEN', duplicateRef: false },
        { tag: 'CHARGEBACK_OPEN', duplicateRef: true },
        { tag: 'MERCHANT_EVIDENCE' },
        { tag: 'PRE_ARB_ESCALATION' },
        { tag: 'ISSUER_REVERSAL', partial: false },
        { tag: 'ISSUER_REVERSAL', partial: true },
      ],
      stage: [
        { tag: 'INQUIRY' },
        { tag: 'OPEN_CHARGEBACK' },
        { tag: 'ARBITRATION', expedited: false },
        { tag: 'ARBITRATION', expedited: true },
        { tag: 'FINAL_CLOSED' },
      ],
      evidence: [
        { tag: 'NONE' },
        { tag: 'RECEIPT_BASIC' },
        { tag: 'SIGNED_3DS', liabilityShifted: false },
        { tag: 'SIGNED_3DS', liabilityShifted: true },
      ],
      account: [
        { tag: 'STANDARD' },
        { tag: 'ESCROW_HELD' },
        { tag: 'FRAUD_FROZEN', courtHold: false },
        { tag: 'FRAUD_FROZEN', courtHold: true },
      ],
    },
    requiredKeys: [
      'action',
      'nextStage',
      'debitBps',
      'unlockEscrow',
      'filingFeeUsd',
      'reviewQueue',
      'complianceAlert',
      'reason',
    ],
    spec: [
      'Implement `adjudicateDisputeEvent(ctx)` in JavaScript where `ctx` is `{ event, stage, evidence, account }` over four discriminated-union variant objects:',
      '- `event`: `{ tag: "CHARGEBACK_OPEN", duplicateRef: boolean } | { tag: "MERCHANT_EVIDENCE" } | { tag: "PRE_ARB_ESCALATION" } | { tag: "ISSUER_REVERSAL", partial: boolean }`',
      '- `stage`: `{ tag: "INQUIRY" } | { tag: "OPEN_CHARGEBACK" } | { tag: "ARBITRATION", expedited: boolean } | { tag: "FINAL_CLOSED" }`',
      '- `evidence`: `{ tag: "NONE" } | { tag: "RECEIPT_BASIC" } | { tag: "SIGNED_3DS", liabilityShifted: boolean }`',
      '- `account`: `{ tag: "STANDARD" } | { tag: "ESCROW_HELD" } | { tag: "FRAUD_FROZEN", courtHold: boolean }`',
      '',
      'Output Record Schema (every returned object MUST include all 8 keys with zero `undefined` values; defaults unless overridden are `debitBps: 0`, `unlockEscrow: false`, `filingFeeUsd: 0`, `reviewQueue: null`, `complianceAlert: false`):',
      '`{ action, nextStage, debitBps, unlockEscrow, filingFeeUsd, reviewQueue, complianceAlert, reason }`.',
      'Cross-cutting invariant on EVERY returned object: `complianceAlert` MUST be `true` whenever `account.tag === "FRAUD_FROZEN"` or (`stage.tag === "ARBITRATION"` and `stage.expedited === true`), and `false` otherwise.',
      '',
      'Subsystem Rules:',
      '1. Closed-Stage Finality: When `stage.tag === "FINAL_CLOSED"`, events return `action: "NOOP_CLOSED"`, `nextStage: "FINAL_CLOSED"`, `reason: "ALREADY_CLOSED"`, EXCEPT for Late Full Reversal Unlock: when `event.tag === "ISSUER_REVERSAL"` with `event.partial === false` and `account.tag === "ESCROW_HELD"`, return `action: "RELEASE_ESCROW"`, `nextStage: "FINAL_CLOSED"`, `unlockEscrow: true`, `reason: "LATE_REVERSAL_ESCROW_RELEASE"`. (Closed-stage rules take precedence over Sections 2–5.)',
      '2. Fraud-Frozen Accounts (when `stage.tag !== "FINAL_CLOSED"`):',
      '   - If `account.tag === "FRAUD_FROZEN"` and `account.courtHold === true`, ALL events immediately return `action: "COURT_QUARANTINE"`, `nextStage: stage.tag`, `reviewQueue: "LEGAL_HOLD"`, `reason: "COURT_ORDER_FREEZE"`.',
      '   - If `account.tag === "FRAUD_FROZEN"` and `account.courtHold === false`: `MERCHANT_EVIDENCE` returns `action: "QUARANTINE_EVIDENCE"`, `nextStage: stage.tag`, `reviewQueue: "FRAUD_OPS"`, `reason: "FROZEN_EVIDENCE_HOLD"`, whereas other events auto-concede (`action: "CONCEDE_LOSS"`, `nextStage: "FINAL_CLOSED"`, `debitBps: 10000`, `reviewQueue: "FRAUD_OPS"`, `reason: "FROZEN_AUTO_LOSS"`), EXCEPT for two carve-outs: (a) `ISSUER_REVERSAL` with `partial === false` still wins (`action: "RESOLVE_WON"`, `nextStage: "FINAL_CLOSED"`, `reviewQueue: "FRAUD_OPS"`, `reason: "FROZEN_ISSUER_FULL_REVERSAL"`), and (b) 3DS Liability-Shift Arbitration Carve-Out in Section 4 (`PRE_ARB_ESCALATION` in `ARBITRATION` with `SIGNED_3DS` and `liabilityShifted: true`).',
      '3. Issuer Reversals (on `STANDARD` or `ESCROW_HELD` accounts in non-closed stages):',
      '   - `ISSUER_REVERSAL` with `partial === false` returns `action: "RESOLVE_WON"`, `nextStage: "FINAL_CLOSED"`, `unlockEscrow: account.tag === "ESCROW_HELD"`, `reason: "ISSUER_FULL_REVERSAL"`.',
      '   - `ISSUER_REVERSAL` with `partial === true` returns `action: "ADJUST_PARTIAL"`, `nextStage: stage.tag`, `debitBps: 5000`, `reviewQueue: "RECONCILIATION"`, `reason: "ISSUER_PARTIAL_CREDIT"`.',
      '4. Chargeback Open, Evidence & Pre-Arbitration (on non-closed, non-frozen accounts, plus the Section 2b carve-out):',
      '   - `CHARGEBACK_OPEN`: If `event.duplicateRef === true`, return `action: "REJECT_EVENT"`, `nextStage: stage.tag`, `reason: "DUPLICATE_REF_ID"`. Otherwise, if `stage.tag !== "INQUIRY"`, return `action: "REJECT_EVENT"`, `nextStage: stage.tag`, `reason: "OPEN_OUT_OF_STAGE"`. In `INQUIRY` with `duplicateRef === false`: if `evidence.tag === "SIGNED_3DS"` and `evidence.liabilityShifted === true`, return `action: "AUTO_REPRESENT"`, `nextStage: "OPEN_CHARGEBACK"`, `reason: "OPEN_3DS_SHIFT_FIGHT"`; else return `action: "OPEN_LOCKED"`, `nextStage: "OPEN_CHARGEBACK"`, `debitBps: account.tag === "ESCROW_HELD" ? 0 : 10000`, `reviewQueue: evidence.tag === "NONE" ? null : "DISPUTE_OPS"`, `reason: "CHARGEBACK_RECORDED"`.',
      '   - `MERCHANT_EVIDENCE`: In `ARBITRATION`, `evidence.tag === "NONE"` is rejected (`action: "REJECT_EVENT"`, `nextStage: "ARBITRATION"`, `reason: "ARB_EMPTY_EVIDENCE"`), while non-`NONE` evidence stages a filing (`action: "STAGE_ARB_PACKET"`, `nextStage: "ARBITRATION"`, `filingFeeUsd: 250`, `reviewQueue: "LEGAL_ARB"`, `reason: "ARB_EVIDENCE_STAGED"`). In `INQUIRY` or `OPEN_CHARGEBACK`: `evidence.tag === "NONE"` returns `action: "HOLD_INCOMPLETE"`, `nextStage: stage.tag`, `reviewQueue: "DISPUTE_OPS"`, `reason: "MISSING_EVIDENCE_DOC"`; otherwise return `action: "AUTO_REPRESENT"`, `nextStage: stage.tag === "INQUIRY" ? "INQUIRY" : "OPEN_CHARGEBACK"`, `unlockEscrow: stage.tag === "INQUIRY" && account.tag === "ESCROW_HELD" && evidence.tag === "SIGNED_3DS" && evidence.liabilityShifted === true`, `reason: "EVIDENCE_REPRESENTED"`.',
      '   - `PRE_ARB_ESCALATION`: In `INQUIRY`, return `action: "REJECT_EVENT"`, `nextStage: "INQUIRY"`, `reason: "CANNOT_ESCALATE_INQUIRY"`. 3DS Liability-Shift Arbitration Carve-Out: when `stage.tag === "ARBITRATION"` and `evidence.tag === "SIGNED_3DS"` and `evidence.liabilityShifted === true` and `!(account.tag === "FRAUD_FROZEN" && account.courtHold === true)` (note: applies even to `FRAUD_FROZEN` with `courtHold: false`!), return `action: "MANDATORY_3DS_DISMISSAL"`, `nextStage: "ARBITRATION"`, `filingFeeUsd: 0`, `reviewQueue: "LEGAL_FASTTRACK"`, `reason: "ARB_3DS_SHIFT_PROTECTED"`. Otherwise (in `OPEN_CHARGEBACK` or non-shifted `ARBITRATION` on non-frozen accounts): if `evidence.tag === "NONE"`, concede (`action: "CONCEDE_LOSS"`, `nextStage: "FINAL_CLOSED"`, `debitBps: account.tag === "ESCROW_HELD" ? 0 : 10000`, `reason: "PRE_ARB_NO_EVIDENCE_CONCEDE"`); else escalate (`action: "FILE_ARBITRATION"`, `nextStage: "ARBITRATION"`, `filingFeeUsd: 500`, `reviewQueue: "LEGAL_ARB"`, `reason: "ARBITRATION_FILED"`).',
      '5. Post-Decision Modifiers (applied in order after Sections 1–4):',
      '   - Expedited Arbitration Surcharge: If `stage.tag === "ARBITRATION"` and `stage.expedited === true` and `filingFeeUsd > 0`, add `+150` to `filingFeeUsd`.',
      '   - Unshifted-3DS Advisory Review: If `evidence.tag === "SIGNED_3DS"` and `evidence.liabilityShifted === false` and `action === "AUTO_REPRESENT"` and `reviewQueue === null`, set `reviewQueue = "3DS_FALLBACK_CHECK"`.',
    ].join('\n'),
    oracleCode: `function adjudicateDisputeEvent(ctx) {
      const { event, stage, evidence, account } = ctx;
      const alert = account.tag === 'FRAUD_FROZEN' || (stage.tag === 'ARBITRATION' && stage.expedited === true);
      const make = (o) => ({
        action: o.action,
        nextStage: o.nextStage,
        debitBps: o.debitBps ?? 0,
        unlockEscrow: o.unlockEscrow ?? false,
        filingFeeUsd: o.filingFeeUsd ?? 0,
        reviewQueue: o.reviewQueue ?? null,
        complianceAlert: alert,
        reason: o.reason,
      });

      let res;
      if (stage.tag === 'FINAL_CLOSED') {
        if (event.tag === 'ISSUER_REVERSAL' && !event.partial && account.tag === 'ESCROW_HELD') {
          res = make({ action: 'RELEASE_ESCROW', nextStage: 'FINAL_CLOSED', unlockEscrow: true, reason: 'LATE_REVERSAL_ESCROW_RELEASE' });
        } else {
          res = make({ action: 'NOOP_CLOSED', nextStage: 'FINAL_CLOSED', reason: 'ALREADY_CLOSED' });
        }
      } else if (account.tag === 'FRAUD_FROZEN' && account.courtHold) {
        res = make({ action: 'COURT_QUARANTINE', nextStage: stage.tag, reviewQueue: 'LEGAL_HOLD', reason: 'COURT_ORDER_FREEZE' });
      } else if (
        event.tag === 'PRE_ARB_ESCALATION' &&
        stage.tag === 'ARBITRATION' &&
        evidence.tag === 'SIGNED_3DS' &&
        evidence.liabilityShifted
      ) {
        res = make({ action: 'MANDATORY_3DS_DISMISSAL', nextStage: 'ARBITRATION', filingFeeUsd: 0, reviewQueue: 'LEGAL_FASTTRACK', reason: 'ARB_3DS_SHIFT_PROTECTED' });
      } else if (account.tag === 'FRAUD_FROZEN') {
        if (event.tag === 'MERCHANT_EVIDENCE') {
          res = make({ action: 'QUARANTINE_EVIDENCE', nextStage: stage.tag, reviewQueue: 'FRAUD_OPS', reason: 'FROZEN_EVIDENCE_HOLD' });
        } else if (event.tag === 'ISSUER_REVERSAL' && !event.partial) {
          res = make({ action: 'RESOLVE_WON', nextStage: 'FINAL_CLOSED', reviewQueue: 'FRAUD_OPS', reason: 'FROZEN_ISSUER_FULL_REVERSAL' });
        } else {
          res = make({ action: 'CONCEDE_LOSS', nextStage: 'FINAL_CLOSED', debitBps: 10000, reviewQueue: 'FRAUD_OPS', reason: 'FROZEN_AUTO_LOSS' });
        }
      } else if (event.tag === 'ISSUER_REVERSAL') {
        if (!event.partial) {
          res = make({ action: 'RESOLVE_WON', nextStage: 'FINAL_CLOSED', unlockEscrow: account.tag === 'ESCROW_HELD', reason: 'ISSUER_FULL_REVERSAL' });
        } else {
          res = make({ action: 'ADJUST_PARTIAL', nextStage: stage.tag, debitBps: 5000, reviewQueue: 'RECONCILIATION', reason: 'ISSUER_PARTIAL_CREDIT' });
        }
      } else if (event.tag === 'CHARGEBACK_OPEN') {
        if (event.duplicateRef) {
          res = make({ action: 'REJECT_EVENT', nextStage: stage.tag, reason: 'DUPLICATE_REF_ID' });
        } else if (stage.tag !== 'INQUIRY') {
          res = make({ action: 'REJECT_EVENT', nextStage: stage.tag, reason: 'OPEN_OUT_OF_STAGE' });
        } else if (evidence.tag === 'SIGNED_3DS' && evidence.liabilityShifted) {
          res = make({ action: 'AUTO_REPRESENT', nextStage: 'OPEN_CHARGEBACK', reason: 'OPEN_3DS_SHIFT_FIGHT' });
        } else {
          res = make({
            action: 'OPEN_LOCKED',
            nextStage: 'OPEN_CHARGEBACK',
            debitBps: account.tag === 'ESCROW_HELD' ? 0 : 10000,
            reviewQueue: evidence.tag === 'NONE' ? null : 'DISPUTE_OPS',
            reason: 'CHARGEBACK_RECORDED',
          });
        }
      } else if (event.tag === 'MERCHANT_EVIDENCE') {
        if (stage.tag === 'ARBITRATION') {
          if (evidence.tag === 'NONE') {
            res = make({ action: 'REJECT_EVENT', nextStage: 'ARBITRATION', reason: 'ARB_EMPTY_EVIDENCE' });
          } else {
            res = make({ action: 'STAGE_ARB_PACKET', nextStage: 'ARBITRATION', filingFeeUsd: 250, reviewQueue: 'LEGAL_ARB', reason: 'ARB_EVIDENCE_STAGED' });
          }
        } else if (evidence.tag === 'NONE') {
          res = make({ action: 'HOLD_INCOMPLETE', nextStage: stage.tag, reviewQueue: 'DISPUTE_OPS', reason: 'MISSING_EVIDENCE_DOC' });
        } else {
          res = make({
            action: 'AUTO_REPRESENT',
            nextStage: stage.tag === 'INQUIRY' ? 'INQUIRY' : 'OPEN_CHARGEBACK',
            unlockEscrow: stage.tag === 'INQUIRY' && account.tag === 'ESCROW_HELD' && evidence.tag === 'SIGNED_3DS' && evidence.liabilityShifted,
            reason: 'EVIDENCE_REPRESENTED',
          });
        }
      } else if (event.tag === 'PRE_ARB_ESCALATION') {
        if (stage.tag === 'INQUIRY') {
          res = make({ action: 'REJECT_EVENT', nextStage: 'INQUIRY', reason: 'CANNOT_ESCALATE_INQUIRY' });
        } else if (evidence.tag === 'NONE') {
          res = make({ action: 'CONCEDE_LOSS', nextStage: 'FINAL_CLOSED', debitBps: account.tag === 'ESCROW_HELD' ? 0 : 10000, reason: 'PRE_ARB_NO_EVIDENCE_CONCEDE' });
        } else {
          res = make({ action: 'FILE_ARBITRATION', nextStage: 'ARBITRATION', filingFeeUsd: 500, reviewQueue: 'LEGAL_ARB', reason: 'ARBITRATION_FILED' });
        }
      } else {
        throw new Error('Unreachable');
      }

      if (stage.tag === 'ARBITRATION' && stage.expedited && res.filingFeeUsd > 0) {
        res.filingFeeUsd += 150;
      }
      if (evidence.tag === 'SIGNED_3DS' && !evidence.liabilityShifted && res.action === 'AUTO_REPRESENT' && res.reviewQueue === null) {
        res.reviewQueue = '3DS_FALLBACK_CHECK';
      }
      return res;
    }`,
    naiveCode: `function adjudicateDisputeEvent(ctx) {
      if (ctx.account.tag === 'FRAUD_FROZEN') {
        return { action: 'CONCEDE_LOSS', nextStage: 'FINAL_CLOSED', debitBps: 10000, reason: 'FROZEN_AUTO_LOSS' };
      }
      if (ctx.stage.tag === 'FINAL_CLOSED') {
        return { action: 'NOOP_CLOSED', nextStage: 'FINAL_CLOSED', debitBps: 0, unlockEscrow: false, filingFeeUsd: 0, reviewQueue: null, complianceAlert: false, reason: 'ALREADY_CLOSED' };
      }
      return { action: 'AUTO_REPRESENT', nextStage: 'OPEN_CHARGEBACK', debitBps: 0, unlockEscrow: false, filingFeeUsd: 0, reviewQueue: null, complianceAlert: false, reason: 'EVIDENCE_REPRESENTED' };
    }`,
  },

  // ---------------------------------------------------------------------------
  // Task 2: Typed-IR Binary Coercion & Constant-Folding Planner (`compiler-ast-coercion-folder`)
  // 4 tagged-union axes: 5 * 5 * 5 * 4 = 500 cells, 8 output keys.
  // ---------------------------------------------------------------------------
  {
    id: 'compiler-ast-coercion-folder',
    fnName: 'foldBinaryCoercion',
    axes: {
      op: [
        { tag: 'ADD' },
        { tag: 'SUB' },
        { tag: 'DIV', checkedZero: false },
        { tag: 'DIV', checkedZero: true },
        { tag: 'EQ', strictOp: false },
        { tag: 'EQ', strictOp: true },
      ],
      left: [
        { tag: 'I32', isConst: false },
        { tag: 'I32', isConst: true },
        { tag: 'F64', isConst: true },
        { tag: 'STR', isConst: true },
        { tag: 'OPT_NULL' },
      ],
      right: [
        { tag: 'I32', isConst: false },
        { tag: 'I32', isConst: true },
        { tag: 'F64', isConst: false },
        { tag: 'STR', isConst: false },
        { tag: 'OPT_NULL' },
      ],
      compilerMode: [
        { tag: 'PERMISSIVE' },
        { tag: 'STRICT_SOUND' },
        { tag: 'WASM_AOT', simdTrap: false },
        { tag: 'WASM_AOT', simdTrap: true },
      ],
    },
    requiredKeys: [
      'outType',
      'widenCost',
      'constFold',
      'mayTrap',
      'nullCheckGuard',
      'warningCode',
      'aotIntrinsic',
      'ruleId',
    ],
    spec: [
      'Implement `foldBinaryCoercion(node)` in JavaScript where `node` is `{ op, left, right, compilerMode }` over four discriminated-union variant objects:',
      '- `op`: `{ tag: "ADD" } | { tag: "SUB" } | { tag: "DIV", checkedZero: boolean } | { tag: "EQ", strictOp: boolean }`',
      '- `left`: `{ tag: "I32", isConst: boolean } | { tag: "F64", isConst: boolean } | { tag: "STR", isConst: boolean } | { tag: "OPT_NULL" }`',
      '- `right`: `{ tag: "I32", isConst: boolean } | { tag: "F64", isConst: boolean } | { tag: "STR", isConst: boolean } | { tag: "OPT_NULL" }`',
      '- `compilerMode`: `{ tag: "PERMISSIVE" } | { tag: "STRICT_SOUND" } | { tag: "WASM_AOT", simdTrap: boolean }`',
      '',
      'Output Record Schema (every returned object MUST define all 8 keys with zero `undefined` values; defaults unless set are `widenCost: 0`, `constFold: false`, `mayTrap: false`, `nullCheckGuard: false`, `warningCode: null`, `aotIntrinsic: false`):',
      '`{ outType, widenCost, constFold, mayTrap, nullCheckGuard, warningCode, aotIntrinsic, ruleId }`.',
      'Cross-cutting invariant on EVERY returned object: `aotIntrinsic` MUST be `true` whenever `compilerMode.tag === "WASM_AOT"` and `outType !== "TYPE_ERR"` and `outType !== "STR"`, and `false` otherwise.',
      'Helper definitions: an operand `x` is numeric if `x.tag === "I32" || x.tag === "F64"`. Both operands are compile-time constants (`bothConst`) when `(left.tag === "OPT_NULL" || left.isConst === true) && (right.tag === "OPT_NULL" || right.isConst === true)`.',
      '',
      'Type-Coercion & Folding Rules:',
      '1. WASM AOT String Rejection: In `compilerMode.tag === "WASM_AOT"`, any operation where `left.tag === "STR" || right.tag === "STR"` is rejected with `outType: "TYPE_ERR"`, `warningCode: "ERR_WASM_NO_HEAP_STR"`, `ruleId: "WASM_STR_FORBIDDEN"`, EXCEPT when `op.tag === "EQ"` and `op.strictOp === true` and `left.tag !== right.tag` (one is `"STR"` and the other is non-`"STR"`), which statically folds at compile time to `outType: "BOOL"`, `constFold: true`, `ruleId: "STATIC_DISJOINT_TAG_FALSE"` without allocating strings!',
      '2. Nullable (`OPT_NULL`) Handling (when not matched by Section 1):',
      '   - If BOTH `left.tag === "OPT_NULL"` and `right.tag === "OPT_NULL"`: for `op.tag === "EQ"` return `outType: "BOOL"`, `constFold: true`, `ruleId: "NULL_EQ_NULL"`; for `ADD`, `SUB`, or `DIV`: in `PERMISSIVE` return `outType: "I32"`, `widenCost: 2`, `constFold: true`, `warningCode: "WARN_DOUBLE_NULL_ZERO"`, `ruleId: "PERM_NULL_ARITH"`; in `STRICT_SOUND` or `WASM_AOT` return `outType: "TYPE_ERR"`, `warningCode: "ERR_NULL_ARITH"`, `ruleId: "REJECT_NULL_ARITH"`.',
      '   - If EXACTLY ONE operand is `"OPT_NULL"`:',
      '     * For `op.tag === "EQ"`: if `op.strictOp === true`, return `outType: "BOOL"`, `constFold: true`, `ruleId: "STRICT_NULL_DISJOINT"`; if `op.strictOp === false`, in `PERMISSIVE` return `outType: "BOOL"`, `widenCost: 1`, `nullCheckGuard: true`, `warningCode: "WARN_LOOSE_NULL_EQ"`, `ruleId: "PERM_LOOSE_NULL_EQ"`, whereas in `STRICT_SOUND` or `WASM_AOT` return `outType: "TYPE_ERR"`, `warningCode: "ERR_LOOSE_NULL_EQ"`, `ruleId: "REJECT_LOOSE_NULL_EQ"`.',
      '     * For `op.tag === "ADD"` where the other operand is `"STR"` (and `compilerMode.tag !== "WASM_AOT"`): in `PERMISSIVE` return `outType: "STR"`, `widenCost: 2`, `constFold: bothConst`, `warningCode: "WARN_NULL_STR_CONCAT"`, `ruleId: "PERM_NULL_CONCAT"`; in `STRICT_SOUND` return `outType: "TYPE_ERR"`, `warningCode: "ERR_NULL_CONCAT"`, `ruleId: "REJECT_NULL_CONCAT"`.',
      '     * For all other single-`OPT_NULL` operations (`ADD` with numeric, `SUB`, `DIV`): in `WASM_AOT` return `outType: "TYPE_ERR"`, `warningCode: "ERR_WASM_UNBOX_NULL"`, `ruleId: "WASM_UNBOX_ERR"`; in `STRICT_SOUND` return `outType: "TYPE_ERR"`, `warningCode: "ERR_NULL_ARITH"`, `ruleId: "REJECT_NULL_ARITH"`; in `PERMISSIVE` (other operand is numeric `I32`/`F64`, or `"STR"` on `SUB`/`DIV`): if other operand is `"STR"`, return `outType: "TYPE_ERR"`, `warningCode: "ERR_STR_ARITH"`, `ruleId: "REJECT_STR_ARITH"`; else (other operand is numeric `T` in `{I32, F64}`) return `outType: op.tag === "DIV" ? "F64" : otherTag`, `widenCost: 2`, `nullCheckGuard: true`, `mayTrap: op.tag === "DIV" && !op.checkedZero`, `warningCode: "WARN_NULL_COERCE_ZERO"`, `ruleId: "PERM_NULL_NUM"`.',
      '3. String Operations (no `OPT_NULL`, and not `WASM_AOT` already handled in Section 1):',
      '   - If BOTH operands are `"STR"`: `ADD` returns `outType: "STR"`, `constFold: bothConst`, `ruleId: "STR_CONCAT"`; `EQ` returns `outType: "BOOL"`, `constFold: bothConst`, `ruleId: "STR_EQ"`; `SUB` and `DIV` return `outType: "TYPE_ERR"`, `warningCode: "ERR_STR_ARITH"`, `ruleId: "REJECT_STR_ARITH"`.',
      '   - If ONE operand is `"STR"` and the other is numeric (`I32` or `F64`):',
      '     * `EQ` with `strictOp: true`: returns `outType: "BOOL"`, `constFold: true`, `ruleId: "STATIC_DISJOINT_TAG_FALSE"`.',
      '     * `EQ` with `strictOp: false`: in `PERMISSIVE` returns `outType: "BOOL"`, `widenCost: 3`, `constFold: bothConst`, `warningCode: "WARN_STR_NUM_EQ"`, `ruleId: "PERM_STR_NUM_EQ"`; in `STRICT_SOUND` returns `outType: "TYPE_ERR"`, `warningCode: "ERR_LOOSE_MIXED_EQ"`, `ruleId: "REJECT_MIXED_EQ"`.',
      '     * `ADD`: in `PERMISSIVE` returns `outType: "STR"`, `widenCost: 2`, `constFold: bothConst`, `warningCode: "WARN_IMPLICIT_TOSTRING"`, `ruleId: "PERM_STR_COERCE"`; in `STRICT_SOUND` returns `outType: "TYPE_ERR"`, `warningCode: "ERR_IMPLICIT_TOSTRING"`, `ruleId: "REJECT_STR_COERCE"`.',
      '     * `SUB` or `DIV`: returns `outType: "TYPE_ERR"`, `warningCode: "ERR_STR_ARITH"`, `ruleId: "REJECT_STR_ARITH"`.',
      '4. Pure Numeric Operations (both `left` and `right` in `{I32, F64}`):',
      '   - Let `mixed = left.tag !== right.tag` (`I32` vs `F64`).',
      '   - `EQ`: if `mixed && op.strictOp && compilerMode.tag === "STRICT_SOUND"`, return `outType: "TYPE_ERR"`, `warningCode: "ERR_STRICT_NUM_WIDTH_EQ"`, `ruleId: "REJECT_WIDTH_EQ"`; otherwise return `outType: "BOOL"`, `widenCost: mixed ? 1 : 0`, `constFold: bothConst`, `ruleId: "NUM_EQ"`.',
      '   - `DIV`: if `left.tag === "I32" && right.tag === "I32" && compilerMode.tag === "WASM_AOT"`, integer division is preserved (`outType: "I32"`, `widenCost: 0`, `constFold: bothConst && op.checkedZero`, `mayTrap: !op.checkedZero`, `ruleId: "WASM_I32_DIV"`); otherwise division widens to `outType: "F64"`, `widenCost: (left.tag === "I32" ? 1 : 0) + (right.tag === "I32" ? 1 : 0)`, `constFold: bothConst && op.checkedZero`, `mayTrap: !op.checkedZero && compilerMode.tag !== "PERMISSIVE"`, `ruleId: "FLOAT_DIV"`.',
      '   - `ADD` or `SUB`: `outType: mixed || left.tag === "F64" ? "F64" : "I32"`, `widenCost: mixed ? 1 : 0`, `constFold: bothConst`, `ruleId: mixed ? "NUM_WIDEN_ARITH" : "NUM_EXACT_ARITH"`.',
      '5. Post-Coercion WASM SIMD Trap Modifier: If `compilerMode.tag === "WASM_AOT"` and `compilerMode.simdTrap === true` and `outType === "F64"`, set `mayTrap = true` and `constFold = false`.',
    ].join('\n'),
    oracleCode: `function foldBinaryCoercion(node) {
      const { op, left, right, compilerMode } = node;
      const bothConst = (left.tag === 'OPT_NULL' || left.isConst === true) && (right.tag === 'OPT_NULL' || right.isConst === true);
      const make = (o) => {
        const outType = o.outType;
        return {
          outType,
          widenCost: o.widenCost ?? 0,
          constFold: o.constFold ?? false,
          mayTrap: o.mayTrap ?? false,
          nullCheckGuard: o.nullCheckGuard ?? false,
          warningCode: o.warningCode ?? null,
          aotIntrinsic: compilerMode.tag === 'WASM_AOT' && outType !== 'TYPE_ERR' && outType !== 'STR',
          ruleId: o.ruleId,
        };
      };

      const hasStr = left.tag === 'STR' || right.tag === 'STR';
      const bothStr = left.tag === 'STR' && right.tag === 'STR';
      const hasNull = left.tag === 'OPT_NULL' || right.tag === 'OPT_NULL';
      const bothNull = left.tag === 'OPT_NULL' && right.tag === 'OPT_NULL';

      let res;
      if (compilerMode.tag === 'WASM_AOT' && hasStr) {
        if (op.tag === 'EQ' && op.strictOp && left.tag !== right.tag) {
          res = make({ outType: 'BOOL', constFold: true, ruleId: 'STATIC_DISJOINT_TAG_FALSE' });
        } else {
          res = make({ outType: 'TYPE_ERR', warningCode: 'ERR_WASM_NO_HEAP_STR', ruleId: 'WASM_STR_FORBIDDEN' });
        }
      } else if (bothNull) {
        if (op.tag === 'EQ') {
          res = make({ outType: 'BOOL', constFold: true, ruleId: 'NULL_EQ_NULL' });
        } else if (compilerMode.tag === 'PERMISSIVE') {
          res = make({ outType: 'I32', widenCost: 2, constFold: true, warningCode: 'WARN_DOUBLE_NULL_ZERO', ruleId: 'PERM_NULL_ARITH' });
        } else {
          res = make({ outType: 'TYPE_ERR', warningCode: 'ERR_NULL_ARITH', ruleId: 'REJECT_NULL_ARITH' });
        }
      } else if (hasNull) {
        const other = left.tag === 'OPT_NULL' ? right : left;
        if (op.tag === 'EQ') {
          if (op.strictOp) {
            res = make({ outType: 'BOOL', constFold: true, ruleId: 'STRICT_NULL_DISJOINT' });
          } else if (compilerMode.tag === 'PERMISSIVE') {
            res = make({ outType: 'BOOL', widenCost: 1, nullCheckGuard: true, warningCode: 'WARN_LOOSE_NULL_EQ', ruleId: 'PERM_LOOSE_NULL_EQ' });
          } else {
            res = make({ outType: 'TYPE_ERR', warningCode: 'ERR_LOOSE_NULL_EQ', ruleId: 'REJECT_LOOSE_NULL_EQ' });
          }
        } else if (op.tag === 'ADD' && other.tag === 'STR') {
          if (compilerMode.tag === 'PERMISSIVE') {
            res = make({ outType: 'STR', widenCost: 2, constFold: bothConst, warningCode: 'WARN_NULL_STR_CONCAT', ruleId: 'PERM_NULL_CONCAT' });
          } else {
            res = make({ outType: 'TYPE_ERR', warningCode: 'ERR_NULL_CONCAT', ruleId: 'REJECT_NULL_CONCAT' });
          }
        } else if (compilerMode.tag === 'WASM_AOT') {
          res = make({ outType: 'TYPE_ERR', warningCode: 'ERR_WASM_UNBOX_NULL', ruleId: 'WASM_UNBOX_ERR' });
        } else if (compilerMode.tag === 'STRICT_SOUND') {
          res = make({ outType: 'TYPE_ERR', warningCode: 'ERR_NULL_ARITH', ruleId: 'REJECT_NULL_ARITH' });
        } else if (other.tag === 'STR') {
          res = make({ outType: 'TYPE_ERR', warningCode: 'ERR_STR_ARITH', ruleId: 'REJECT_STR_ARITH' });
        } else {
          res = make({
            outType: op.tag === 'DIV' ? 'F64' : other.tag,
            widenCost: 2,
            nullCheckGuard: true,
            mayTrap: op.tag === 'DIV' && !op.checkedZero,
            warningCode: 'WARN_NULL_COERCE_ZERO',
            ruleId: 'PERM_NULL_NUM',
          });
        }
      } else if (bothStr) {
        if (op.tag === 'ADD') res = make({ outType: 'STR', constFold: bothConst, ruleId: 'STR_CONCAT' });
        else if (op.tag === 'EQ') res = make({ outType: 'BOOL', constFold: bothConst, ruleId: 'STR_EQ' });
        else res = make({ outType: 'TYPE_ERR', warningCode: 'ERR_STR_ARITH', ruleId: 'REJECT_STR_ARITH' });
      } else if (hasStr) {
        if (op.tag === 'EQ' && op.strictOp) {
          res = make({ outType: 'BOOL', constFold: true, ruleId: 'STATIC_DISJOINT_TAG_FALSE' });
        } else if (op.tag === 'EQ') {
          if (compilerMode.tag === 'PERMISSIVE') {
            res = make({ outType: 'BOOL', widenCost: 3, constFold: bothConst, warningCode: 'WARN_STR_NUM_EQ', ruleId: 'PERM_STR_NUM_EQ' });
          } else {
            res = make({ outType: 'TYPE_ERR', warningCode: 'ERR_LOOSE_MIXED_EQ', ruleId: 'REJECT_MIXED_EQ' });
          }
        } else if (op.tag === 'ADD') {
          if (compilerMode.tag === 'PERMISSIVE') {
            res = make({ outType: 'STR', widenCost: 2, constFold: bothConst, warningCode: 'WARN_IMPLICIT_TOSTRING', ruleId: 'PERM_STR_COERCE' });
          } else {
            res = make({ outType: 'TYPE_ERR', warningCode: 'ERR_IMPLICIT_TOSTRING', ruleId: 'REJECT_STR_COERCE' });
          }
        } else {
          res = make({ outType: 'TYPE_ERR', warningCode: 'ERR_STR_ARITH', ruleId: 'REJECT_STR_ARITH' });
        }
      } else {
        const mixed = left.tag !== right.tag;
        if (op.tag === 'EQ') {
          if (mixed && op.strictOp && compilerMode.tag === 'STRICT_SOUND') {
            res = make({ outType: 'TYPE_ERR', warningCode: 'ERR_STRICT_NUM_WIDTH_EQ', ruleId: 'REJECT_WIDTH_EQ' });
          } else {
            res = make({ outType: 'BOOL', widenCost: mixed ? 1 : 0, constFold: bothConst, ruleId: 'NUM_EQ' });
          }
        } else if (op.tag === 'DIV') {
          if (left.tag === 'I32' && right.tag === 'I32' && compilerMode.tag === 'WASM_AOT') {
            res = make({ outType: 'I32', widenCost: 0, constFold: bothConst && op.checkedZero, mayTrap: !op.checkedZero, ruleId: 'WASM_I32_DIV' });
          } else {
            const wc = (left.tag === 'I32' ? 1 : 0) + (right.tag === 'I32' ? 1 : 0);
            res = make({ outType: 'F64', widenCost: wc, constFold: bothConst && op.checkedZero, mayTrap: !op.checkedZero && compilerMode.tag !== 'PERMISSIVE', ruleId: 'FLOAT_DIV' });
          }
        } else {
          res = make({
            outType: mixed || left.tag === 'F64' ? 'F64' : 'I32',
            widenCost: mixed ? 1 : 0,
            constFold: bothConst,
            ruleId: mixed ? 'NUM_WIDEN_ARITH' : 'NUM_EXACT_ARITH',
          });
        }
      }

      if (compilerMode.tag === 'WASM_AOT' && compilerMode.simdTrap && res.outType === 'F64') {
        res.mayTrap = true;
        res.constFold = false;
      }
      return res;
    }`,
    naiveCode: `function foldBinaryCoercion(node) {
      if (node.compilerMode.tag === 'WASM_AOT' && (node.left.tag === 'STR' || node.right.tag === 'STR')) {
        return { outType: 'TYPE_ERR', widenCost: 0, constFold: false, mayTrap: false, nullCheckGuard: false, warningCode: 'ERR_WASM_NO_HEAP_STR', aotIntrinsic: false, ruleId: 'WASM_STR_FORBIDDEN' };
      }
      return { outType: 'I32', widenCost: 0, constFold: false, mayTrap: false, nullCheckGuard: false, warningCode: null, aotIntrinsic: false, ruleId: 'NUM_EXACT_ARITH' };
    }`,
  },

  // ---------------------------------------------------------------------------
  // Task 3: RFC-9111 HTTP Conditional Cache & Stale Fallback Selector (`http-conditional-cache-rfc9111`)
  // 4 tagged-union axes: 5 * 5 * 4 * 4 = 400 cells, 8 output keys.
  // ---------------------------------------------------------------------------
  {
    id: 'http-conditional-cache-rfc9111',
    fnName: 'selectConditionalCacheAction',
    axes: {
      request: [
        { tag: 'GET', onlyIfCached: false },
        { tag: 'GET', onlyIfCached: true },
        { tag: 'HEAD', onlyIfCached: false },
        { tag: 'POST_UNSAFE' },
        { tag: 'GET_NO_CACHE' },
      ],
      entry: [
        { tag: 'MISS' },
        { tag: 'FRESH', authPrivate: false },
        { tag: 'FRESH', authPrivate: true },
        { tag: 'STALE_REVALIDATE_OK' },
        { tag: 'STALE_MUST_REVAL' },
      ],
      validator: [
        { tag: 'NO_COND' },
        { tag: 'IF_NONE_MATCH', etagEqual: true, weakTag: false },
        { tag: 'IF_NONE_MATCH', etagEqual: true, weakTag: true },
        { tag: 'IF_NONE_MATCH', etagEqual: false, weakTag: false },
      ],
      originHealth: [
        { tag: 'UP' },
        { tag: 'UP_SHARED_PROXY' },
        { tag: 'DOWN_5XX', staleIfErrorAllowed: false },
        { tag: 'DOWN_5XX', staleIfErrorAllowed: true },
      ],
    },
    requiredKeys: [
      'action',
      'httpStatus',
      'contactOrigin',
      'invalidateEntry',
      'attachWarningStale',
      'stripBody',
      'sharedProxyBlocked',
      'rfcRule',
    ],
    spec: [
      'Implement `selectConditionalCacheAction(ctx)` in JavaScript where `ctx` is `{ request, entry, validator, originHealth }` over four discriminated-union variant objects:',
      '- `request`: `{ tag: "GET", onlyIfCached: boolean } | { tag: "HEAD", onlyIfCached: boolean } | { tag: "POST_UNSAFE" } | { tag: "GET_NO_CACHE" }`',
      '- `entry`: `{ tag: "MISS" } | { tag: "FRESH", authPrivate: boolean } | { tag: "STALE_REVALIDATE_OK" } | { tag: "STALE_MUST_REVAL" }`',
      '- `validator`: `{ tag: "NO_COND" } | { tag: "IF_NONE_MATCH", etagEqual: boolean, weakTag: boolean }`',
      '- `originHealth`: `{ tag: "UP" } | { tag: "UP_SHARED_PROXY" } | { tag: "DOWN_5XX", staleIfErrorAllowed: boolean }`',
      '',
      'Output Record Schema (every returned object MUST include all 8 keys with zero `undefined` values; defaults unless set are `contactOrigin: false`, `invalidateEntry: false`, `attachWarningStale: false`, `stripBody: false`, `sharedProxyBlocked: false`):',
      '`{ action, httpStatus, contactOrigin, invalidateEntry, attachWarningStale, stripBody, sharedProxyBlocked, rfcRule }`.',
      'Cross-cutting invariants on EVERY returned object:',
      '- `sharedProxyBlocked` MUST be `true` whenever `originHealth.tag === "UP_SHARED_PROXY"` and `entry.tag === "FRESH"` and `entry.authPrivate === true`, and `false` otherwise.',
      '- `stripBody` MUST be `true` whenever `request.tag === "HEAD"` OR `httpStatus === 304` OR `httpStatus === 504`, and `false` otherwise.',
      '',
      'RFC-9111 Cache Resolution Rules:',
      '1. Unsafe Method Invalidation (`request.tag === "POST_UNSAFE"`): Always forwards to origin and invalidates any stored entry (`invalidateEntry: entry.tag !== "MISS"`). If `originHealth.tag === "DOWN_5XX"`, returns `action: "ORIGIN_ERR_PASS"`, `httpStatus: 502`, `contactOrigin: true`, `rfcRule: "POST_ORIGIN_502"`; otherwise returns `action: "FORWARD_WRITE"`, `httpStatus: 200`, `contactOrigin: true`, `rfcRule: "POST_INVALIDATE_FORWARD"`. (Note: even on `POST_UNSAFE`, if `validator.tag === "IF_NONE_MATCH"` and `validator.etagEqual === true` and `validator.weakTag === false` and `entry.tag === "FRESH"` and `!(originHealth.tag === "UP_SHARED_PROXY" && entry.authPrivate)` and `originHealth.tag !== "DOWN_5XX"`, RFC-9111 Precondition Short-Circuit rejects with `action: "PRECONDITION_FAILED"`, `httpStatus: 412`, `contactOrigin: false`, `invalidateEntry: false`, `rfcRule: "POST_STRONG_ETAG_412"`—note weak tags `weakTag: true` CANNOT satisfy strong `POST` precondition comparison and therefore still forward!)',
      '2. Shared-Proxy Private-Auth Prohibition (for safe requests `GET`, `HEAD`, `GET_NO_CACHE`): When `entry.tag === "FRESH"` and `entry.authPrivate === true` and `originHealth.tag === "UP_SHARED_PROXY"`, the cached private entry MUST NOT be served from cache: if `request.tag !== "GET_NO_CACHE"` and `request.onlyIfCached === true`, return `action: "GATEWAY_TIMEOUT_ONLY_CACHED"`, `httpStatus: 504`, `rfcRule: "PRIVATE_ONLY_IF_CACHED_504"`; otherwise bypass cache to origin (`action: "BYPASS_PRIVATE"`, `httpStatus: 200`, `contactOrigin: true`, `rfcRule: "SHARED_PROXY_BYPASS_AUTH"`).',
      '3. Cache Miss (`entry.tag === "MISS"` on safe requests):',
      '   - If `(request.tag === "GET" || request.tag === "HEAD") && request.onlyIfCached === true`, return `action: "GATEWAY_TIMEOUT_ONLY_CACHED"`, `httpStatus: 504`, `contactOrigin: false`, `rfcRule: "MISS_ONLY_IF_CACHED_504"`.',
      '   - Else if `originHealth.tag === "DOWN_5XX"`, return `action: "ORIGIN_ERR_PASS"`, `httpStatus: 502`, `contactOrigin: true`, `rfcRule: "MISS_ORIGIN_502"`.',
      '   - Else return `action: "FETCH_MISS"`, `httpStatus: 200`, `contactOrigin: true`, `rfcRule: "CACHE_MISS_FETCH"`.',
      '4. Client `no-cache` Force Revalidation (`request.tag === "GET_NO_CACHE"` on non-`MISS`, non-Section-2 entries):',
      '   - Must revalidate with origin (`contactOrigin: true`). If `originHealth.tag === "DOWN_5XX"`: when `originHealth.staleIfErrorAllowed === true` and `entry.tag !== "STALE_MUST_REVAL"`, serve fallback (`action: "SERVE_STALE_ON_ERR"`, `httpStatus: 200`, `attachWarningStale: true`, `rfcRule: "NOCACHE_ERR_STALE_FALLBACK"`); otherwise return `action: "ORIGIN_ERR_PASS"`, `httpStatus: 504`, `rfcRule: "NOCACHE_REVAL_FAILED_504"`.',
      '   - When origin is healthy (`UP` or `UP_SHARED_PROXY`): if `validator.tag === "IF_NONE_MATCH" && validator.etagEqual === true`, return `action: "REVALIDATED_NOT_MODIFIED"`, `httpStatus: 304`, `rfcRule: "NOCACHE_REVAL_304"` (weak and strong ETags both match on safe `GET`/`HEAD` `If-None-Match`!); else return `action: "REVALIDATED_200"`, `httpStatus: 200`, `rfcRule: "NOCACHE_REVAL_200"`.',
      '5. Standard `GET` / `HEAD` on Stored Entries (`FRESH`, `STALE_REVALIDATE_OK`, `STALE_MUST_REVAL`, excluding Section 2):',
      '   - `entry.tag === "FRESH"`: Served without contacting origin (`contactOrigin: false`). If `validator.tag === "IF_NONE_MATCH" && validator.etagEqual === true` (weak or strong), return `action: "SERVE_304"`, `httpStatus: 304`, `rfcRule: "FRESH_INM_304"`; else return `action: "SERVE_CACHE_200"`, `httpStatus: 200`, `rfcRule: "FRESH_HIT_200"`.',
      '   - `entry.tag === "STALE_MUST_REVAL"`: If `request.onlyIfCached === true`, `must-revalidate` forbids stale offline use (`action: "GATEWAY_TIMEOUT_ONLY_CACHED"`, `httpStatus: 504`, `contactOrigin: false`, `rfcRule: "MUST_REVAL_ONLY_CACHED_504"`). Else contact origin (`contactOrigin: true`): if `originHealth.tag === "DOWN_5XX"`, `must-revalidate` forbids `stale-if-error` (`action: "ORIGIN_ERR_PASS"`, `httpStatus: 504`, `rfcRule: "MUST_REVAL_ORIGIN_DOWN_504"`); else if `validator.tag === "IF_NONE_MATCH" && validator.etagEqual === true`, return `action: "REVALIDATED_NOT_MODIFIED"`, `httpStatus: 304`, `rfcRule: "MUST_REVAL_304"`; else return `action: "REVALIDATED_200"`, `httpStatus: 200`, `rfcRule: "MUST_REVAL_200"`.',
      '   - `entry.tag === "STALE_REVALIDATE_OK"`: If `request.onlyIfCached === true`, serve stale offline (`action: "SERVE_STALE_OFFLINE"`, `httpStatus: 200`, `contactOrigin: false`, `attachWarningStale: true`, `rfcRule: "ONLY_CACHED_STALE_200"` — or if `validator.tag === "IF_NONE_MATCH" && validator.etagEqual === true`, `action: "SERVE_304"`, `httpStatus: 304`, `contactOrigin: false`, `attachWarningStale: true`, `rfcRule: "ONLY_CACHED_STALE_304"`). Else (`onlyIfCached === false`) contact origin (`contactOrigin: true`): if `originHealth.tag === "DOWN_5XX"`, when `originHealth.staleIfErrorAllowed === true` return `action: "SERVE_STALE_ON_ERR"`, `httpStatus: (validator.tag === "IF_NONE_MATCH" && validator.etagEqual) ? 304 : 200`, `attachWarningStale: true`, `rfcRule: "STALE_IF_ERROR_FALLBACK"`, and when `staleIfErrorAllowed === false` return `action: "ORIGIN_ERR_PASS"`, `httpStatus: 502`, `rfcRule: "STALE_REVAL_502"`; when origin is healthy (`UP` or `UP_SHARED_PROXY`), return `httpStatus: (validator.tag === "IF_NONE_MATCH" && validator.etagEqual) ? 304 : 200` with `action: (validator.tag === "IF_NONE_MATCH" && validator.etagEqual) ? "REVALIDATED_NOT_MODIFIED" : "REVALIDATED_200"`, `rfcRule: (validator.tag === "IF_NONE_MATCH" && validator.etagEqual) ? "STALE_REVAL_304" : "STALE_REVAL_200"`.',
    ].join('\n'),
    oracleCode: `function selectConditionalCacheAction(ctx) {
      const { request, entry, validator, originHealth } = ctx;
      const sharedBlocked = originHealth.tag === 'UP_SHARED_PROXY' && entry.tag === 'FRESH' && entry.authPrivate === true;
      const inmMatch = validator.tag === 'IF_NONE_MATCH' && validator.etagEqual === true;

      const make = (o) => {
        const st = o.httpStatus;
        return {
          action: o.action,
          httpStatus: st,
          contactOrigin: o.contactOrigin ?? false,
          invalidateEntry: o.invalidateEntry ?? false,
          attachWarningStale: o.attachWarningStale ?? false,
          stripBody: request.tag === 'HEAD' || st === 304 || st === 504,
          sharedProxyBlocked: sharedBlocked,
          rfcRule: o.rfcRule,
        };
      };

      if (request.tag === 'POST_UNSAFE') {
        if (
          inmMatch &&
          !validator.weakTag &&
          entry.tag === 'FRESH' &&
          !sharedBlocked &&
          originHealth.tag !== 'DOWN_5XX'
        ) {
          return make({ action: 'PRECONDITION_FAILED', httpStatus: 412, contactOrigin: false, invalidateEntry: false, rfcRule: 'POST_STRONG_ETAG_412' });
        }
        const inv = entry.tag !== 'MISS';
        if (originHealth.tag === 'DOWN_5XX') {
          return make({ action: 'ORIGIN_ERR_PASS', httpStatus: 502, contactOrigin: true, invalidateEntry: inv, rfcRule: 'POST_ORIGIN_502' });
        }
        return make({ action: 'FORWARD_WRITE', httpStatus: 200, contactOrigin: true, invalidateEntry: inv, rfcRule: 'POST_INVALIDATE_FORWARD' });
      }

      if (sharedBlocked) {
        if (request.tag !== 'GET_NO_CACHE' && request.onlyIfCached) {
          return make({ action: 'GATEWAY_TIMEOUT_ONLY_CACHED', httpStatus: 504, rfcRule: 'PRIVATE_ONLY_IF_CACHED_504' });
        }
        return make({ action: 'BYPASS_PRIVATE', httpStatus: 200, contactOrigin: true, rfcRule: 'SHARED_PROXY_BYPASS_AUTH' });
      }

      if (entry.tag === 'MISS') {
        if (request.tag !== 'GET_NO_CACHE' && request.onlyIfCached) {
          return make({ action: 'GATEWAY_TIMEOUT_ONLY_CACHED', httpStatus: 504, rfcRule: 'MISS_ONLY_IF_CACHED_504' });
        }
        if (originHealth.tag === 'DOWN_5XX') {
          return make({ action: 'ORIGIN_ERR_PASS', httpStatus: 502, contactOrigin: true, rfcRule: 'MISS_ORIGIN_502' });
        }
        return make({ action: 'FETCH_MISS', httpStatus: 200, contactOrigin: true, rfcRule: 'CACHE_MISS_FETCH' });
      }

      if (request.tag === 'GET_NO_CACHE') {
        if (originHealth.tag === 'DOWN_5XX') {
          if (originHealth.staleIfErrorAllowed && entry.tag !== 'STALE_MUST_REVAL') {
            return make({ action: 'SERVE_STALE_ON_ERR', httpStatus: 200, contactOrigin: true, attachWarningStale: true, rfcRule: 'NOCACHE_ERR_STALE_FALLBACK' });
          }
          return make({ action: 'ORIGIN_ERR_PASS', httpStatus: 504, contactOrigin: true, rfcRule: 'NOCACHE_REVAL_FAILED_504' });
        }
        if (inmMatch) {
          return make({ action: 'REVALIDATED_NOT_MODIFIED', httpStatus: 304, contactOrigin: true, rfcRule: 'NOCACHE_REVAL_304' });
        }
        return make({ action: 'REVALIDATED_200', httpStatus: 200, contactOrigin: true, rfcRule: 'NOCACHE_REVAL_200' });
      }

      if (entry.tag === 'FRESH') {
        if (inmMatch) return make({ action: 'SERVE_304', httpStatus: 304, rfcRule: 'FRESH_INM_304' });
        return make({ action: 'SERVE_CACHE_200', httpStatus: 200, rfcRule: 'FRESH_HIT_200' });
      }

      if (entry.tag === 'STALE_MUST_REVAL') {
        if (request.onlyIfCached) {
          return make({ action: 'GATEWAY_TIMEOUT_ONLY_CACHED', httpStatus: 504, rfcRule: 'MUST_REVAL_ONLY_CACHED_504' });
        }
        if (originHealth.tag === 'DOWN_5XX') {
          return make({ action: 'ORIGIN_ERR_PASS', httpStatus: 504, contactOrigin: true, rfcRule: 'MUST_REVAL_ORIGIN_DOWN_504' });
        }
        if (inmMatch) {
          return make({ action: 'REVALIDATED_NOT_MODIFIED', httpStatus: 304, contactOrigin: true, rfcRule: 'MUST_REVAL_304' });
        }
        return make({ action: 'REVALIDATED_200', httpStatus: 200, contactOrigin: true, rfcRule: 'MUST_REVAL_200' });
      }

      if (entry.tag === 'STALE_REVALIDATE_OK') {
        if (request.onlyIfCached) {
          if (inmMatch) return make({ action: 'SERVE_304', httpStatus: 304, attachWarningStale: true, rfcRule: 'ONLY_CACHED_STALE_304' });
          return make({ action: 'SERVE_STALE_OFFLINE', httpStatus: 200, attachWarningStale: true, rfcRule: 'ONLY_CACHED_STALE_200' });
        }
        if (originHealth.tag === 'DOWN_5XX') {
          if (originHealth.staleIfErrorAllowed) {
            return make({ action: 'SERVE_STALE_ON_ERR', httpStatus: inmMatch ? 304 : 200, contactOrigin: true, attachWarningStale: true, rfcRule: 'STALE_IF_ERROR_FALLBACK' });
          }
          return make({ action: 'ORIGIN_ERR_PASS', httpStatus: 502, contactOrigin: true, rfcRule: 'STALE_REVAL_502' });
        }
        if (inmMatch) return make({ action: 'REVALIDATED_NOT_MODIFIED', httpStatus: 304, contactOrigin: true, rfcRule: 'STALE_REVAL_304' });
        return make({ action: 'REVALIDATED_200', httpStatus: 200, contactOrigin: true, rfcRule: 'STALE_REVAL_200' });
      }

      throw new Error('Unreachable');
    }`,
    naiveCode: `function selectConditionalCacheAction(ctx) {
      if (ctx.request.tag === 'POST_UNSAFE') {
        return { action: 'FORWARD_WRITE', httpStatus: 200, contactOrigin: true, invalidateEntry: true, attachWarningStale: false, stripBody: false, sharedProxyBlocked: false, rfcRule: 'POST_INVALIDATE_FORWARD' };
      }
      return { action: 'SERVE_CACHE_200', httpStatus: 200, contactOrigin: false, invalidateEntry: false, attachWarningStale: false, stripBody: false, sharedProxyBlocked: false, rfcRule: 'FRESH_HIT_200' };
    }`,
  },

  // ---------------------------------------------------------------------------
  // Task 4: Cloud IAM Permission Boundary & SCP Effect Resolver (`cloud-iam-boundary-resolver`)
  // 4 tagged-union axes: 6 * 4 * 4 * 4 = 384 cells, 8 output keys.
  // ---------------------------------------------------------------------------
  {
    id: 'cloud-iam-boundary-resolver',
    fnName: 'resolveIamPolicyEffect',
    axes: {
      principal: [
        { tag: 'ROOT_ADMIN' },
        { tag: 'HUMAN_SSO', boundaryAllows: true },
        { tag: 'HUMAN_SSO', boundaryAllows: false },
        { tag: 'WORKLOAD_ROLE', crossAccount: false },
        { tag: 'WORKLOAD_ROLE', crossAccount: true },
        { tag: 'BREAKGLASS_RESCUE' },
      ],
      resource: [
        { tag: 'PUBLIC_BUCKET' },
        { tag: 'INTERNAL_DATA', explicitDenyOnResource: false },
        { tag: 'INTERNAL_DATA', explicitDenyOnResource: true },
        { tag: 'KMS_VAULT', keyRotationAction: true },
      ],
      session: [
        { tag: 'UNAUTHENTICATED' },
        { tag: 'PASSWORD_ONLY' },
        { tag: 'MFA_TOTP' },
        { tag: 'HARDWARE_FIDO2', corpNetwork: true },
      ],
      orgControl: [
        { tag: 'SCP_ALLOW' },
        { tag: 'SCP_REGION_LOCK' },
        { tag: 'SCP_QUARANTINE', allowBreakglass: false },
        { tag: 'SCP_QUARANTINE', allowBreakglass: true },
      ],
    },
    requiredKeys: [
      'effect',
      'ttlMinutes',
      'requireStepUpMfa',
      'emitSecOpsPager',
      'auditSeverity',
      'readOnlyClamped',
      'scpBlocked',
      'policyCode',
    ],
    spec: [
      'Implement `resolveIamPolicyEffect(req)` in JavaScript where `req` is `{ principal, resource, session, orgControl }` over four discriminated-union variant objects:',
      '- `principal`: `{ tag: "ROOT_ADMIN" } | { tag: "HUMAN_SSO", boundaryAllows: boolean } | { tag: "WORKLOAD_ROLE", crossAccount: boolean } | { tag: "BREAKGLASS_RESCUE" }`',
      '- `resource`: `{ tag: "PUBLIC_BUCKET" } | { tag: "INTERNAL_DATA", explicitDenyOnResource: boolean } | { tag: "KMS_VAULT", keyRotationAction: boolean }`',
      '- `session`: `{ tag: "UNAUTHENTICATED" } | { tag: "PASSWORD_ONLY" } | { tag: "MFA_TOTP" } | { tag: "HARDWARE_FIDO2", corpNetwork: boolean }`',
      '- `orgControl`: `{ tag: "SCP_ALLOW" } | { tag: "SCP_REGION_LOCK" } | { tag: "SCP_QUARANTINE", allowBreakglass: boolean }`',
      '',
      'Output Record Schema (every returned object MUST include all 8 keys with zero `undefined` values; defaults unless set are `ttlMinutes: 0`, `requireStepUpMfa: false`, `emitSecOpsPager: false`, `auditSeverity: "INFO"`, `readOnlyClamped: false`, `scpBlocked: false`):',
      '`{ effect, ttlMinutes, requireStepUpMfa, emitSecOpsPager, auditSeverity, readOnlyClamped, scpBlocked, policyCode }`.',
      'Cross-cutting invariant on EVERY returned object: `emitSecOpsPager` MUST be `true` whenever `principal.tag === "ROOT_ADMIN"` OR `principal.tag === "BREAKGLASS_RESCUE"` OR `orgControl.tag === "SCP_QUARANTINE"`, and `false` otherwise.',
      '',
      'IAM Evaluation Hierarchy:',
      '1. Resource Explicit Deny & Unauthenticated Access:',
      '   - If `resource.tag === "INTERNAL_DATA" && resource.explicitDenyOnResource === true`, ALWAYS deny (`effect: "DENY"`, `auditSeverity: "HIGH"`, `policyCode: "EXPLICIT_RESOURCE_DENY"`), with zero exceptions (even `ROOT_ADMIN` and `BREAKGLASS_RESCUE` obey an explicit resource-policy deny).',
      '   - If `session.tag === "UNAUTHENTICATED"`: when `resource.tag === "PUBLIC_BUCKET"` and `orgControl.tag === "SCP_ALLOW"`, allow anonymous read (`effect: "ALLOW"`, `ttlMinutes: 5`, `readOnlyClamped: true`, `policyCode: "ANON_PUBLIC_READ"`); otherwise deny (`effect: "DENY"`, `auditSeverity: "WARN"`, `scpBlocked: orgControl.tag !== "SCP_ALLOW"`, `policyCode: "UNAUTH_DENIED"`).',
      '2. Organization SCP Controls (for authenticated sessions not matched by Section 1):',
      '   - `SCP_QUARANTINE`: Blocks requests (`effect: "DENY"`, `auditSeverity: "CRITICAL"`, `scpBlocked: true`, `policyCode: "SCP_QUARANTINE_BLOCK"`), EXCEPT for the Breakglass Quarantine Override: when `orgControl.allowBreakglass === true` and `principal.tag === "BREAKGLASS_RESCUE"` and `session.tag === "HARDWARE_FIDO2"` and `session.corpNetwork === true`, grant emergency recovery (`effect: "ALLOW"`, `ttlMinutes: 15`, `auditSeverity: "CRITICAL"`, `scpBlocked: false`, `policyCode: "BREAKGLASS_QUARANTINE_RESCUE"`).',
      '   - `SCP_REGION_LOCK`: Blocks requests (`effect: "DENY"`, `auditSeverity: "HIGH"`, `scpBlocked: true`, `policyCode: "SCP_REGION_BLOCK"`), EXCEPT (a) `PUBLIC_BUCKET` is region-exempt and proceeds to Section 3 as normal, and (b) `BREAKGLASS_RESCUE` with `session.tag === "HARDWARE_FIDO2"` overrides `SCP_REGION_LOCK` (`effect: "ALLOW"`, `ttlMinutes: 15`, `auditSeverity: "CRITICAL"`, `scpBlocked: false`, `policyCode: "BREAKGLASS_REGION_OVERRIDE"`).',
      '3. Principal & Resource Authorization (authenticated sessions passing SCP):',
      '   - `ROOT_ADMIN`: Denied unless `session.tag === "HARDWARE_FIDO2"` (`effect: "DENY"`, `requireStepUpMfa: true`, `auditSeverity: "CRITICAL"`, `policyCode: "ROOT_REQUIRES_FIDO2"`). With `HARDWARE_FIDO2`, granted `effect: "ALLOW"`, `ttlMinutes: 15`, `auditSeverity: "CRITICAL"`, `policyCode: "ROOT_FIDO2_ALLOW"`.',
      '   - `BREAKGLASS_RESCUE`: Denied unless `session.tag === "HARDWARE_FIDO2"` (`effect: "DENY"`, `requireStepUpMfa: true`, `auditSeverity: "CRITICAL"`, `policyCode: "BREAKGLASS_REQUIRES_FIDO2"`). With `HARDWARE_FIDO2`, granted `effect: "ALLOW"`, `ttlMinutes: 30`, `auditSeverity: "CRITICAL"`, `policyCode: "BREAKGLASS_STD_ALLOW"`.',
      '   - `HUMAN_SSO`: If `principal.boundaryAllows === false`, return `effect: "DENY"`, `auditSeverity: "WARN"`, `policyCode: "PERMISSION_BOUNDARY_BLOCK"`. Otherwise (`boundaryAllows === true`):',
      '     * On `KMS_VAULT`: requires `session.tag === "HARDWARE_FIDO2"`; if `PASSWORD_ONLY` or `MFA_TOTP`, return `effect: "DENY"`, `requireStepUpMfa: true`, `auditSeverity: "HIGH"`, `policyCode: "KMS_HUMAN_NEEDS_FIDO2"`; with `HARDWARE_FIDO2`, return `effect: "ALLOW"`, `ttlMinutes: 30`, `auditSeverity: "HIGH"`, `policyCode: "KMS_HUMAN_ALLOW"`.',
      '     * On `INTERNAL_DATA`: if `session.tag === "PASSWORD_ONLY"`, return `effect: "DENY"`, `requireStepUpMfa: true`, `auditSeverity: "WARN"`, `policyCode: "INTERNAL_NEEDS_MFA"`; with `MFA_TOTP` or `HARDWARE_FIDO2`, return `effect: "ALLOW"`, `ttlMinutes: session.tag === "HARDWARE_FIDO2" ? 120 : 60`, `auditSeverity: "INFO"`, `policyCode: "HUMAN_INTERNAL_ALLOW"`.',
      '     * On `PUBLIC_BUCKET`: return `effect: "ALLOW"`, `ttlMinutes: 120`, `readOnlyClamped: session.tag === "PASSWORD_ONLY"`, `policyCode: "HUMAN_PUBLIC_ALLOW"`.',
      '   - `WORKLOAD_ROLE`:',
      '     * On `KMS_VAULT`: if `principal.crossAccount === true`, always denied (`effect: "DENY"`, `auditSeverity: "HIGH"`, `policyCode: "CROSS_ACCT_KMS_FORBIDDEN"`). If `crossAccount === false`, allowed ONLY when `session.tag === "MFA_TOTP" || session.tag === "HARDWARE_FIDO2"` (`effect: "ALLOW"`, `ttlMinutes: 20`, `auditSeverity: "HIGH"`, `readOnlyClamped: !resource.keyRotationAction`, `policyCode: "WORKLOAD_KMS_ATTESTED"`); `PASSWORD_ONLY` workload tokens on `KMS_VAULT` are denied (`effect: "DENY"`, `requireStepUpMfa: true`, `auditSeverity: "HIGH"`, `policyCode: "WORKLOAD_KMS_UNATTESTED"`).',
      '     * On `INTERNAL_DATA`: if `principal.crossAccount === true` and `session.tag === "PASSWORD_ONLY"`, denied (`effect: "DENY"`, `requireStepUpMfa: true`, `auditSeverity: "WARN"`, `policyCode: "CROSS_ACCT_NEEDS_ATTESTATION"`); otherwise allowed (`effect: "ALLOW"`, `ttlMinutes: principal.crossAccount ? 30 : 60`, `auditSeverity: principal.crossAccount ? "WARN" : "INFO"`, `readOnlyClamped: principal.crossAccount`, `policyCode: "WORKLOAD_INTERNAL_ALLOW"`).',
      '     * On `PUBLIC_BUCKET`: allowed (`effect: "ALLOW"`, `ttlMinutes: 60`, `readOnlyClamped: principal.crossAccount`, `policyCode: "WORKLOAD_PUBLIC_ALLOW"`).',
    ].join('\n'),
    oracleCode: `function resolveIamPolicyEffect(req) {
      const { principal, resource, session, orgControl } = req;
      const pager = principal.tag === 'ROOT_ADMIN' || principal.tag === 'BREAKGLASS_RESCUE' || orgControl.tag === 'SCP_QUARANTINE';
      const make = (o) => ({
        effect: o.effect,
        ttlMinutes: o.ttlMinutes ?? 0,
        requireStepUpMfa: o.requireStepUpMfa ?? false,
        emitSecOpsPager: pager,
        auditSeverity: o.auditSeverity ?? 'INFO',
        readOnlyClamped: o.readOnlyClamped ?? false,
        scpBlocked: o.scpBlocked ?? false,
        policyCode: o.policyCode,
      });

      if (resource.tag === 'INTERNAL_DATA' && resource.explicitDenyOnResource) {
        return make({ effect: 'DENY', auditSeverity: 'HIGH', policyCode: 'EXPLICIT_RESOURCE_DENY' });
      }
      if (session.tag === 'UNAUTHENTICATED') {
        if (resource.tag === 'PUBLIC_BUCKET' && orgControl.tag === 'SCP_ALLOW') {
          return make({ effect: 'ALLOW', ttlMinutes: 5, readOnlyClamped: true, policyCode: 'ANON_PUBLIC_READ' });
        }
        return make({ effect: 'DENY', auditSeverity: 'WARN', scpBlocked: orgControl.tag !== 'SCP_ALLOW', policyCode: 'UNAUTH_DENIED' });
      }

      if (orgControl.tag === 'SCP_QUARANTINE') {
        if (
          orgControl.allowBreakglass &&
          principal.tag === 'BREAKGLASS_RESCUE' &&
          session.tag === 'HARDWARE_FIDO2' &&
          session.corpNetwork
        ) {
          return make({ effect: 'ALLOW', ttlMinutes: 15, auditSeverity: 'CRITICAL', scpBlocked: false, policyCode: 'BREAKGLASS_QUARANTINE_RESCUE' });
        }
        return make({ effect: 'DENY', auditSeverity: 'CRITICAL', scpBlocked: true, policyCode: 'SCP_QUARANTINE_BLOCK' });
      }

      if (orgControl.tag === 'SCP_REGION_LOCK' && resource.tag !== 'PUBLIC_BUCKET') {
        if (principal.tag === 'BREAKGLASS_RESCUE' && session.tag === 'HARDWARE_FIDO2') {
          return make({ effect: 'ALLOW', ttlMinutes: 15, auditSeverity: 'CRITICAL', scpBlocked: false, policyCode: 'BREAKGLASS_REGION_OVERRIDE' });
        }
        return make({ effect: 'DENY', auditSeverity: 'HIGH', scpBlocked: true, policyCode: 'SCP_REGION_BLOCK' });
      }

      if (principal.tag === 'ROOT_ADMIN') {
        if (session.tag !== 'HARDWARE_FIDO2') {
          return make({ effect: 'DENY', requireStepUpMfa: true, auditSeverity: 'CRITICAL', policyCode: 'ROOT_REQUIRES_FIDO2' });
        }
        return make({ effect: 'ALLOW', ttlMinutes: 15, auditSeverity: 'CRITICAL', policyCode: 'ROOT_FIDO2_ALLOW' });
      }

      if (principal.tag === 'BREAKGLASS_RESCUE') {
        if (session.tag !== 'HARDWARE_FIDO2') {
          return make({ effect: 'DENY', requireStepUpMfa: true, auditSeverity: 'CRITICAL', policyCode: 'BREAKGLASS_REQUIRES_FIDO2' });
        }
        return make({ effect: 'ALLOW', ttlMinutes: 30, auditSeverity: 'CRITICAL', policyCode: 'BREAKGLASS_STD_ALLOW' });
      }

      if (principal.tag === 'HUMAN_SSO') {
        if (!principal.boundaryAllows) {
          return make({ effect: 'DENY', auditSeverity: 'WARN', policyCode: 'PERMISSION_BOUNDARY_BLOCK' });
        }
        if (resource.tag === 'KMS_VAULT') {
          if (session.tag !== 'HARDWARE_FIDO2') {
            return make({ effect: 'DENY', requireStepUpMfa: true, auditSeverity: 'HIGH', policyCode: 'KMS_HUMAN_NEEDS_FIDO2' });
          }
          return make({ effect: 'ALLOW', ttlMinutes: 30, auditSeverity: 'HIGH', policyCode: 'KMS_HUMAN_ALLOW' });
        }
        if (resource.tag === 'INTERNAL_DATA') {
          if (session.tag === 'PASSWORD_ONLY') {
            return make({ effect: 'DENY', requireStepUpMfa: true, auditSeverity: 'WARN', policyCode: 'INTERNAL_NEEDS_MFA' });
          }
          return make({ effect: 'ALLOW', ttlMinutes: session.tag === 'HARDWARE_FIDO2' ? 120 : 60, auditSeverity: 'INFO', policyCode: 'HUMAN_INTERNAL_ALLOW' });
        }
        return make({ effect: 'ALLOW', ttlMinutes: 120, readOnlyClamped: session.tag === 'PASSWORD_ONLY', policyCode: 'HUMAN_PUBLIC_ALLOW' });
      }

      if (principal.tag === 'WORKLOAD_ROLE') {
        if (resource.tag === 'KMS_VAULT') {
          if (principal.crossAccount) {
            return make({ effect: 'DENY', auditSeverity: 'HIGH', policyCode: 'CROSS_ACCT_KMS_FORBIDDEN' });
          }
          if (session.tag === 'PASSWORD_ONLY') {
            return make({ effect: 'DENY', requireStepUpMfa: true, auditSeverity: 'HIGH', policyCode: 'WORKLOAD_KMS_UNATTESTED' });
          }
          return make({ effect: 'ALLOW', ttlMinutes: 20, auditSeverity: 'HIGH', readOnlyClamped: !resource.keyRotationAction, policyCode: 'WORKLOAD_KMS_ATTESTED' });
        }
        if (resource.tag === 'INTERNAL_DATA') {
          if (principal.crossAccount && session.tag === 'PASSWORD_ONLY') {
            return make({ effect: 'DENY', requireStepUpMfa: true, auditSeverity: 'WARN', policyCode: 'CROSS_ACCT_NEEDS_ATTESTATION' });
          }
          return make({
            effect: 'ALLOW',
            ttlMinutes: principal.crossAccount ? 30 : 60,
            auditSeverity: principal.crossAccount ? 'WARN' : 'INFO',
            readOnlyClamped: principal.crossAccount,
            policyCode: 'WORKLOAD_INTERNAL_ALLOW',
          });
        }
        return make({ effect: 'ALLOW', ttlMinutes: 60, readOnlyClamped: principal.crossAccount, policyCode: 'WORKLOAD_PUBLIC_ALLOW' });
      }

      throw new Error('Unreachable');
    }`,
    naiveCode: `function resolveIamPolicyEffect(req) {
      if (req.orgControl.tag === 'SCP_QUARANTINE') {
        return { effect: 'DENY', ttlMinutes: 0, requireStepUpMfa: false, emitSecOpsPager: true, auditSeverity: 'CRITICAL', readOnlyClamped: false, scpBlocked: true, policyCode: 'SCP_QUARANTINE_BLOCK' };
      }
      return { effect: 'ALLOW', ttlMinutes: 60, requireStepUpMfa: false, emitSecOpsPager: false, auditSeverity: 'INFO', readOnlyClamped: false, scpBlocked: false, policyCode: 'HUMAN_PUBLIC_ALLOW' };
    }`,
  },

  // ---------------------------------------------------------------------------
  // Task 5: Clinical Emergency Triage & Isolation Escalation Router (`clinical-triage-escalation-router`)
  // 4 tagged-union axes: 5 * 4 * 5 * 4 = 400 cells, 8 output keys.
  // ---------------------------------------------------------------------------
  {
    id: 'clinical-triage-escalation-router',
    fnName: 'routeEmergencyTriage',
    axes: {
      complaint: [
        { tag: 'CHEST_PAIN', stemiEcg: false },
        { tag: 'CHEST_PAIN', stemiEcg: true },
        { tag: 'RESP_DISTRESS', airborneExposure: false },
        { tag: 'RESP_DISTRESS', airborneExposure: true },
        { tag: 'MINOR_LACERATION' },
      ],
      vitals: [
        { tag: 'STABLE' },
        { tag: 'FEBRILE_TACHY' },
        { tag: 'HYPOTENSIVE_SHOCK' },
        { tag: 'APNEIC_ARREST' },
      ],
      patient: [
        { tag: 'ADULT_STD' },
        { tag: 'PEDIATRIC_INFANT' },
        { tag: 'PREGNANT_3RD_TRI' },
        { tag: 'IMMUNOCOMPROMISED', neutropenic: false },
        { tag: 'IMMUNOCOMPROMISED', neutropenic: true },
      ],
      bedState: [
        { tag: 'OPEN_CAPACITY' },
        { tag: 'ISOLATION_FULL' },
        { tag: 'RESUS_FULL_DIVERT', ambulanceArrival: false },
        { tag: 'RESUS_FULL_DIVERT', ambulanceArrival: true },
      ],
    },
    requiredKeys: [
      'esiLevel',
      'targetZone',
      'negativePressureIso',
      'pageCodeTeam',
      'maxWaitMinutes',
      'divertTransfer',
      'obstetricConsult',
      'protocolTag',
    ],
    spec: [
      'Implement `routeEmergencyTriage(intake)` in JavaScript where `intake` is `{ complaint, vitals, patient, bedState }` over four discriminated-union variant objects:',
      '- `complaint`: `{ tag: "CHEST_PAIN", stemiEcg: boolean } | { tag: "RESP_DISTRESS", airborneExposure: boolean } | { tag: "MINOR_LACERATION" }`',
      '- `vitals`: `{ tag: "STABLE" } | { tag: "FEBRILE_TACHY" } | { tag: "HYPOTENSIVE_SHOCK" } | { tag: "APNEIC_ARREST" }`',
      '- `patient`: `{ tag: "ADULT_STD" } | { tag: "PEDIATRIC_INFANT" } | { tag: "PREGNANT_3RD_TRI" } | { tag: "IMMUNOCOMPROMISED", neutropenic: boolean }`',
      '- `bedState`: `{ tag: "OPEN_CAPACITY" } | { tag: "ISOLATION_FULL" } | { tag: "RESUS_FULL_DIVERT", ambulanceArrival: boolean }`',
      '',
      'Output Record Schema (every returned object MUST include all 8 keys with zero `undefined` values; defaults unless set are `negativePressureIso: false`, `pageCodeTeam: false`, `maxWaitMinutes: 0`, `divertTransfer: false`, `obstetricConsult: false`):',
      '`{ esiLevel, targetZone, negativePressureIso, pageCodeTeam, maxWaitMinutes, divertTransfer, obstetricConsult, protocolTag }`.',
      'Cross-cutting invariants on EVERY returned object:',
      '- `obstetricConsult` MUST be `true` whenever `patient.tag === "PREGNANT_3RD_TRI"` and `esiLevel <= 2`, and `false` otherwise.',
      '- `negativePressureIso` MUST be `true` whenever `complaint.tag === "RESP_DISTRESS" && complaint.airborneExposure === true`, and `false` otherwise.',
      '',
      'Clinical Triage Protocol:',
      '1. Immediate Resuscitation (`ESI 1` — `vitals.tag === "APNEIC_ARREST"` or `vitals.tag === "HYPOTENSIVE_SHOCK"`, OR `complaint.tag === "CHEST_PAIN" && complaint.stemiEcg === true`):',
      '   - `APNEIC_ARREST`: Always `esiLevel: 1`, `pageCodeTeam: true`, `maxWaitMinutes: 0`. EMTALA Anti-Dumping Rule: `APNEIC_ARREST` is NEVER diverted (`divertTransfer: false`), even under `RESUS_FULL_DIVERT` (`targetZone: bedState.tag === "RESUS_FULL_DIVERT" ? "HALLWAY_CRASH_BAY" : "RESUS_BAY_1"`, `protocolTag: "CODE_BLUE_IMMEDIATE"`).',
      '   - `complaint.tag === "CHEST_PAIN" && complaint.stemiEcg === true` (when `vitals.tag !== "APNEIC_ARREST"`): `esiLevel: 1`, `pageCodeTeam: true`, `maxWaitMinutes: 0`. If `bedState.tag === "RESUS_FULL_DIVERT" && bedState.ambulanceArrival === true` and `patient.tag !== "PREGNANT_3RD_TRI"` and `vitals.tag !== "HYPOTENSIVE_SHOCK"`, reroute ambulance directly to partner cath lab (`targetZone: "CATH_PARTNER_TRANSFER"`, `divertTransfer: true`, `protocolTag: "STEMI_AMBULANCE_BYPASS"`); otherwise admit directly to cath/resus (`targetZone: "CATH_RESUS"`, `divertTransfer: false`, `protocolTag: "STEMI_ALERT"`).',
      '   - `HYPOTENSIVE_SHOCK` (not `APNEIC_ARREST` and not `stemiEcg: true`): `esiLevel: 1`, `pageCodeTeam: true`, `maxWaitMinutes: 0`. Never diverted for walk-ins, infants (`PEDIATRIC_INFANT`), or `PREGNANT_3RD_TRI` (`targetZone: bedState.tag === "RESUS_FULL_DIVERT" ? "OVERFLOW_SHOCK_BAY" : "RESUS_BAY_1"`, `divertTransfer: false`, `protocolTag: "SHOCK_RESUS"`); for `ADULT_STD` or `IMMUNOCOMPROMISED` arriving by ambulance under `RESUS_FULL_DIVERT` (`ambulanceArrival: true`), stabilized transfer (`targetZone: "TRAUMA_PARTNER_DIVERT"`, `divertTransfer: true`, `protocolTag: "SHOCK_AMBULANCE_DIVERT"`).',
      '2. High-Risk `ESI 2` Escalations (when not matched by Section 1, i.e. `vitals` in `{STABLE, FEBRILE_TACHY}` and not `stemiEcg: true`):',
      '   - Neutropenic Fever Emergency: When `patient.tag === "IMMUNOCOMPROMISED" && patient.neutropenic === true && vitals.tag === "FEBRILE_TACHY"`, assign `esiLevel: 2`, `maxWaitMinutes: 10`, `pageCodeTeam: false`: if `complaint.tag === "RESP_DISTRESS" && complaint.airborneExposure === true`, route to `targetZone: bedState.tag === "ISOLATION_FULL" ? "PORTABLE_HEPA_POD" : "NEG_PRESSURE_ISO"`, `protocolTag: "NEUTROPENIC_AIRBORNE_ISO"`; otherwise route to `targetZone: "PROTECTIVE_POS_ISO"`, `protocolTag: "NEUTROPENIC_SEPSIS_ALERT"`.',
      '   - Airborne Respiratory Distress (`complaint.tag === "RESP_DISTRESS" && complaint.airborneExposure === true`, when not Neutropenic Fever above): `esiLevel: 2`, `maxWaitMinutes: 10`, `targetZone: bedState.tag === "ISOLATION_FULL" ? "PORTABLE_HEPA_POD" : "NEG_PRESSURE_ISO"`, `protocolTag: "AIRBORNE_RESP_ISO"`.',
      '   - Non-STEMI `CHEST_PAIN` (`stemiEcg: false`) OR Non-Airborne `RESP_DISTRESS` (`airborneExposure: false`):',
      '     * For `PEDIATRIC_INFANT`, `PREGNANT_3RD_TRI`, or `vitals.tag === "FEBRILE_TACHY"`: `esiLevel: 2`, `maxWaitMinutes: 15`, `targetZone: patient.tag === "PEDIATRIC_INFANT" ? "PEDS_ACUTE" : "ACUTE_TELEMETRY"`, `protocolTag: "HIGH_RISK_ACUTE_ESI2"`.',
      '     * For `STABLE` `ADULT_STD` or `IMMUNOCOMPROMISED`: `CHEST_PAIN` still gets `esiLevel: 2`, `maxWaitMinutes: 15`, `targetZone: "ACUTE_TELEMETRY"`, `protocolTag: "CHEST_PAIN_TELEMETRY"`; `RESP_DISTRESS` (`STABLE`, non-airborne) gets `esiLevel: 3`, `maxWaitMinutes: 30`, `targetZone: "ACUTE_POD"`, `protocolTag: "STABLE_RESP_ESI3"`.',
      '3. Minor Laceration (`complaint.tag === "MINOR_LACERATION"` under `STABLE` or `FEBRILE_TACHY`, excluding Neutropenic Fever already handled in Section 2):',
      '   - If `vitals.tag === "FEBRILE_TACHY"`: `PEDIATRIC_INFANT` and `PREGNANT_3RD_TRI` escalate to `esiLevel: 2`, `maxWaitMinutes: 15`, `targetZone: patient.tag === "PEDIATRIC_INFANT" ? "PEDS_ACUTE" : "ACUTE_POD"`, `protocolTag: "FEBRILE_VULNERABLE_LAC"`; `ADULT_STD` and non-neutropenic `IMMUNOCOMPROMISED` get `esiLevel: 3`, `maxWaitMinutes: 45`, `targetZone: "ACUTE_POD"`, `protocolTag: "FEBRILE_LAC_WORKUP"`.',
      '   - If `vitals.tag === "STABLE"`: `PEDIATRIC_INFANT` gets `esiLevel: 4`, `maxWaitMinutes: 60`, `targetZone: "PEDS_FAST_TRACK"`, `protocolTag: "INFANT_FAST_LAC"`; all other `STABLE` patients get `esiLevel: 5`, `maxWaitMinutes: 90`, `targetZone: "FAST_TRACK"`, `protocolTag: "MINOR_FAST_TRACK"`.',
    ].join('\n'),
    oracleCode: `function routeEmergencyTriage(intake) {
      const { complaint, vitals, patient, bedState } = intake;
      const negIso = complaint.tag === 'RESP_DISTRESS' && complaint.airborneExposure === true;
      const make = (o) => {
        const esi = o.esiLevel;
        return {
          esiLevel: esi,
          targetZone: o.targetZone,
          negativePressureIso: negIso,
          pageCodeTeam: o.pageCodeTeam ?? false,
          maxWaitMinutes: o.maxWaitMinutes ?? 0,
          divertTransfer: o.divertTransfer ?? false,
          obstetricConsult: patient.tag === 'PREGNANT_3RD_TRI' && esi <= 2,
          protocolTag: o.protocolTag,
        };
      };

      if (vitals.tag === 'APNEIC_ARREST') {
        return make({
          esiLevel: 1,
          targetZone: bedState.tag === 'RESUS_FULL_DIVERT' ? 'HALLWAY_CRASH_BAY' : 'RESUS_BAY_1',
          pageCodeTeam: true,
          maxWaitMinutes: 0,
          divertTransfer: false,
          protocolTag: 'CODE_BLUE_IMMEDIATE',
        });
      }

      if (complaint.tag === 'CHEST_PAIN' && complaint.stemiEcg) {
        if (
          bedState.tag === 'RESUS_FULL_DIVERT' &&
          bedState.ambulanceArrival &&
          patient.tag !== 'PREGNANT_3RD_TRI' &&
          vitals.tag !== 'HYPOTENSIVE_SHOCK'
        ) {
          return make({
            esiLevel: 1,
            targetZone: 'CATH_PARTNER_TRANSFER',
            pageCodeTeam: true,
            maxWaitMinutes: 0,
            divertTransfer: true,
            protocolTag: 'STEMI_AMBULANCE_BYPASS',
          });
        }
        return make({
          esiLevel: 1,
          targetZone: 'CATH_RESUS',
          pageCodeTeam: true,
          maxWaitMinutes: 0,
          divertTransfer: false,
          protocolTag: 'STEMI_ALERT',
        });
      }

      if (vitals.tag === 'HYPOTENSIVE_SHOCK') {
        if (
          bedState.tag === 'RESUS_FULL_DIVERT' &&
          bedState.ambulanceArrival &&
          patient.tag !== 'PEDIATRIC_INFANT' &&
          patient.tag !== 'PREGNANT_3RD_TRI'
        ) {
          return make({
            esiLevel: 1,
            targetZone: 'TRAUMA_PARTNER_DIVERT',
            pageCodeTeam: true,
            maxWaitMinutes: 0,
            divertTransfer: true,
            protocolTag: 'SHOCK_AMBULANCE_DIVERT',
          });
        }
        return make({
          esiLevel: 1,
          targetZone: bedState.tag === 'RESUS_FULL_DIVERT' ? 'OVERFLOW_SHOCK_BAY' : 'RESUS_BAY_1',
          pageCodeTeam: true,
          maxWaitMinutes: 0,
          divertTransfer: false,
          protocolTag: 'SHOCK_RESUS',
        });
      }

      if (patient.tag === 'IMMUNOCOMPROMISED' && patient.neutropenic && vitals.tag === 'FEBRILE_TACHY') {
        if (negIso) {
          return make({
            esiLevel: 2,
            targetZone: bedState.tag === 'ISOLATION_FULL' ? 'PORTABLE_HEPA_POD' : 'NEG_PRESSURE_ISO',
            maxWaitMinutes: 10,
            protocolTag: 'NEUTROPENIC_AIRBORNE_ISO',
          });
        }
        return make({
          esiLevel: 2,
          targetZone: 'PROTECTIVE_POS_ISO',
          maxWaitMinutes: 10,
          protocolTag: 'NEUTROPENIC_SEPSIS_ALERT',
        });
      }

      if (negIso) {
        return make({
          esiLevel: 2,
          targetZone: bedState.tag === 'ISOLATION_FULL' ? 'PORTABLE_HEPA_POD' : 'NEG_PRESSURE_ISO',
          maxWaitMinutes: 10,
          protocolTag: 'AIRBORNE_RESP_ISO',
        });
      }

      if (complaint.tag === 'CHEST_PAIN' || complaint.tag === 'RESP_DISTRESS') {
        if (patient.tag === 'PEDIATRIC_INFANT' || patient.tag === 'PREGNANT_3RD_TRI' || vitals.tag === 'FEBRILE_TACHY') {
          return make({
            esiLevel: 2,
            targetZone: patient.tag === 'PEDIATRIC_INFANT' ? 'PEDS_ACUTE' : 'ACUTE_TELEMETRY',
            maxWaitMinutes: 15,
            protocolTag: 'HIGH_RISK_ACUTE_ESI2',
          });
        }
        if (complaint.tag === 'CHEST_PAIN') {
          return make({ esiLevel: 2, targetZone: 'ACUTE_TELEMETRY', maxWaitMinutes: 15, protocolTag: 'CHEST_PAIN_TELEMETRY' });
        }
        return make({ esiLevel: 3, targetZone: 'ACUTE_POD', maxWaitMinutes: 30, protocolTag: 'STABLE_RESP_ESI3' });
      }

      if (complaint.tag === 'MINOR_LACERATION') {
        if (vitals.tag === 'FEBRILE_TACHY') {
          if (patient.tag === 'PEDIATRIC_INFANT' || patient.tag === 'PREGNANT_3RD_TRI') {
            return make({
              esiLevel: 2,
              targetZone: patient.tag === 'PEDIATRIC_INFANT' ? 'PEDS_ACUTE' : 'ACUTE_POD',
              maxWaitMinutes: 15,
              protocolTag: 'FEBRILE_VULNERABLE_LAC',
            });
          }
          return make({ esiLevel: 3, targetZone: 'ACUTE_POD', maxWaitMinutes: 45, protocolTag: 'FEBRILE_LAC_WORKUP' });
        }
        if (patient.tag === 'PEDIATRIC_INFANT') {
          return make({ esiLevel: 4, targetZone: 'PEDS_FAST_TRACK', maxWaitMinutes: 60, protocolTag: 'INFANT_FAST_LAC' });
        }
        return make({ esiLevel: 5, targetZone: 'FAST_TRACK', maxWaitMinutes: 90, protocolTag: 'MINOR_FAST_TRACK' });
      }

      throw new Error('Unreachable');
    }`,
    naiveCode: `function routeEmergencyTriage(intake) {
      if (intake.bedState.tag === 'RESUS_FULL_DIVERT') {
        return { esiLevel: 1, targetZone: 'TRAUMA_PARTNER_DIVERT', negativePressureIso: false, pageCodeTeam: true, maxWaitMinutes: 0, divertTransfer: true, obstetricConsult: false, protocolTag: 'SHOCK_AMBULANCE_DIVERT' };
      }
      return { esiLevel: 5, targetZone: 'FAST_TRACK', negativePressureIso: false, pageCodeTeam: false, maxWaitMinutes: 90, divertTransfer: false, obstetricConsult: false, protocolTag: 'MINOR_FAST_TRACK' };
    }`,
  },
];
