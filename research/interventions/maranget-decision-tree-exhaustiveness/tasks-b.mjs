// Tasks 6-10 for maranget-decision-tree-exhaustiveness (strictly disjoint from Library Circulation/Loan & Drone Airspace calibration domains).

export const TASKS_B = [
  // ---------------------------------------------------------------------------
  // Task 6: Cross-Border Tax Treaty Withholding Classifier (`tax-treaty-withholding-classifier`)
  // 4 tagged-union axes: 5 * 5 * 4 * 4 = 400 cells, 8 output keys.
  // ---------------------------------------------------------------------------
  {
    id: 'tax-treaty-withholding-classifier',
    fnName: 'classifyWithholdingRate',
    axes: {
      income: [
        { tag: 'DIVIDEND', substantialHolding: false },
        { tag: 'DIVIDEND', substantialHolding: true },
        { tag: 'ROYALTY_IP' },
        { tag: 'SERVICE_FEE', performedOnshore: false },
        { tag: 'SERVICE_FEE', performedOnshore: true },
      ],
      payee: [
        { tag: 'DOMESTIC_CORP' },
        { tag: 'FOREIGN_CORP', lobQualified: false },
        { tag: 'FOREIGN_CORP', lobQualified: true },
        { tag: 'SOVEREIGN_FUND', commercialActivity: false },
        { tag: 'SOVEREIGN_FUND', commercialActivity: true },
      ],
      treaty: [
        { tag: 'NO_TREATY' },
        { tag: 'STANDARD_TREATY' },
        { tag: 'ZERO_RATE_PROTOCOL' },
        { tag: 'BLACKLIST_HAVEN' },
      ],
      compliance: [
        { tag: 'VALID_W8_W9' },
        { tag: 'EXPIRED_CERT', graceWindow: true },
        { tag: 'EXPIRED_CERT', graceWindow: false },
        { tag: 'FATCA_NONPARTICIPATING' },
      ],
    },
    requiredKeys: [
      'rateBps',
      'regime',
      'escrowHoldback',
      'fileForm1042S',
      'treatyApplied',
      'penalizedHaven',
      'backupWithholding',
      'code',
    ],
    spec: [
      'Implement `classifyWithholdingRate(tx)` in JavaScript where `tx` is `{ income, payee, treaty, compliance }` over four discriminated-union variant objects:',
      '- `income`: `{ tag: "DIVIDEND", substantialHolding: boolean } | { tag: "ROYALTY_IP" } | { tag: "SERVICE_FEE", performedOnshore: boolean }`',
      '- `payee`: `{ tag: "DOMESTIC_CORP" } | { tag: "FOREIGN_CORP", lobQualified: boolean } | { tag: "SOVEREIGN_FUND", commercialActivity: boolean }`',
      '- `treaty`: `{ tag: "NO_TREATY" } | { tag: "STANDARD_TREATY" } | { tag: "ZERO_RATE_PROTOCOL" } | { tag: "BLACKLIST_HAVEN" }`',
      '- `compliance`: `{ tag: "VALID_W8_W9" } | { tag: "EXPIRED_CERT", graceWindow: boolean } | { tag: "FATCA_NONPARTICIPATING" }`',
      '',
      'Output Record Schema (every returned object MUST include all 8 keys with zero `undefined` values; defaults unless set are `escrowHoldback: false`, `fileForm1042S: false`, `treatyApplied: false`, `penalizedHaven: false`, `backupWithholding: false`):',
      '`{ rateBps, regime, escrowHoldback, fileForm1042S, treatyApplied, penalizedHaven, backupWithholding, code }`.',
      'Cross-cutting invariants on EVERY returned object:',
      '- `fileForm1042S` MUST be `true` whenever `payee.tag !== "DOMESTIC_CORP"`, and `false` when `payee.tag === "DOMESTIC_CORP"`.',
      '- `penalizedHaven` MUST be `true` whenever `payee.tag !== "DOMESTIC_CORP"` and `treaty.tag === "BLACKLIST_HAVEN"`, and `false` otherwise.',
      '',
      'Tax Withholding Rules:',
      '1. Domestic Payees (`payee.tag === "DOMESTIC_CORP"` — `treaty` is ignored for domestic corporations):',
      '   - If `compliance.tag === "VALID_W8_W9"`, return `rateBps: 0`, `regime: "DOMESTIC_EXEMPT"`, `code: "DOM_W9_OK"`.',
      '   - If `compliance.tag === "EXPIRED_CERT" && compliance.graceWindow === true`, return `rateBps: 0`, `regime: "DOMESTIC_GRACE"`, `escrowHoldback: true`, `code: "DOM_W9_GRACE"`.',
      '   - Otherwise (`EXPIRED_CERT` with `graceWindow: false`, or `FATCA_NONPARTICIPATING`), apply 24% domestic backup withholding (`rateBps: 2400`, `regime: "DOMESTIC_BACKUP"`, `backupWithholding: true`, `code: "DOM_BACKUP_24"`).',
      '2. Offshore Service-Fee Sourcing Rule (for foreign payees `FOREIGN_CORP` or `SOVEREIGN_FUND`):',
      '   - When `income.tag === "SERVICE_FEE" && income.performedOnshore === false`, the income is foreign-source (`rateBps: 0`, `regime: "FOREIGN_SOURCE_EXEMPT"`, `code: "OFFSHORE_SERVICE_0"`), EXCEPT when `treaty.tag === "BLACKLIST_HAVEN"` AND `compliance.tag !== "VALID_W8_W9"`, which triggers anti-abuse defensive withholding (`rateBps: 3500`, `regime: "HAVEN_DEFENSIVE"`, `escrowHoldback: true`, `code: "HAVEN_UNVERIFIED_SERVICE_35"`). (Note: foreign-source service fees are even exempt from `FATCA_NONPARTICIPATING` unless the blacklist-haven anti-abuse clause triggers!)',
      '3. FATCA Chapter-4 Override (for foreign payees on US-source income — i.e., `DIVIDEND`, `ROYALTY_IP`, or `SERVICE_FEE` with `performedOnshore: true`):',
      '   - When `compliance.tag === "FATCA_NONPARTICIPATING"`, impose mandatory 30% FATCA withholding (`rateBps: 3000`, `regime: "FATCA_CH4"`, `code: "FATCA_30"`), EXCEPT for Non-Commercial Sovereign Immunity on Dividends: `payee.tag === "SOVEREIGN_FUND" && payee.commercialActivity === false && income.tag === "DIVIDEND" && treaty.tag !== "BLACKLIST_HAVEN"`, which retains statutory Section-892 immunity (`rateBps: 0`, `regime: "SOVEREIGN_IMMUNE"`, `code: "SEC892_FATCA_EXEMPT"`).',
      '4. Blacklist Haven Penalty & Uncertified Foreign Default (US-source foreign payees not matched by Section 3):',
      '   - If `treaty.tag === "BLACKLIST_HAVEN"`, impose 35% haven rate (`rateBps: 3500`, `regime: "HAVEN_PENALTY"`, `code: "HAVEN_US_SOURCE_35"`).',
      '   - If `compliance.tag === "EXPIRED_CERT" && compliance.graceWindow === false`, treaties and sovereign immunity cannot be claimed without documentation (`rateBps: 3000`, `regime: "STATUTORY_CH3"`, `backupWithholding: true`, `code: "EXPIRED_W8_STATUTORY_30"`).',
      '5. Documented / Grace-Window US-Source Foreign Payees (`VALID_W8_W9` or `EXPIRED_CERT` with `graceWindow: true`, non-`BLACKLIST_HAVEN`):',
      '   - Sovereign Immunity (`payee.tag === "SOVEREIGN_FUND" && payee.commercialActivity === false`): exempt on `DIVIDEND` (`rateBps: 0`, `regime: "SOVEREIGN_IMMUNE"`, `code: "SEC892_DIV_0"`), whereas `ROYALTY_IP` and onshore `SERVICE_FEE` are treated like `FOREIGN_CORP` with `lobQualified: true` below.',
      '   - Commercial `SOVEREIGN_FUND` (`commercialActivity: true`) is treated like `FOREIGN_CORP` with `lobQualified: false` (cannot claim LOB treaty benefits).',
      '   - Treaty vs Statutory Rate Determination: If `treaty.tag === "NO_TREATY"` OR !lobEligible (where `lobEligible` is `payee.tag === "FOREIGN_CORP" ? payee.lobQualified : !payee.commercialActivity`), apply statutory 30% (`rateBps: 3000`, `regime: "STATUTORY_CH3"`, `treatyApplied: false`, `code: treaty.tag === "NO_TREATY" ? "NO_TREATY_30" : "LOB_FAILED_30"`). Otherwise (`lobEligible === true` under `STANDARD_TREATY` or `ZERO_RATE_PROTOCOL`):',
      '     * `SERVICE_FEE` (`performedOnshore: true`): under `ZERO_RATE_PROTOCOL` returns `rateBps: 0`, `regime: "TREATY_RELIEF"`, `treatyApplied: true`, `code: "PROTOCOL_SERVICE_0"`; under `STANDARD_TREATY` returns `rateBps: 1500`, `regime: "TREATY_RELIEF"`, `treatyApplied: true`, `code: "STD_TREATY_SERVICE_15"`.',
      '     * `ROYALTY_IP`: `rateBps: treaty.tag === "ZERO_RATE_PROTOCOL" ? 0 : 1000`, `regime: "TREATY_RELIEF"`, `treatyApplied: true`, `code: treaty.tag === "ZERO_RATE_PROTOCOL" ? "PROTOCOL_ROYALTY_0" : "STD_TREATY_ROYALTY_10"`.',
      '     * `DIVIDEND`: if `income.substantialHolding === true`, `rateBps: treaty.tag === "ZERO_RATE_PROTOCOL" ? 0 : 500`, `regime: "TREATY_RELIEF"`, `treatyApplied: true`, `code: treaty.tag === "ZERO_RATE_PROTOCOL" ? "PROTOCOL_SUB_DIV_0" : "STD_TREATY_SUB_DIV_5"`; if `substantialHolding === false`, `rateBps: treaty.tag === "ZERO_RATE_PROTOCOL" ? 500 : 1500`, `regime: "TREATY_RELIEF"`, `treatyApplied: true`, `code: "TREATY_PORTFOLIO_DIV"`.',
      '6. Grace-Window Escrow Modifier: On any foreign-payee outcome in Section 5 where `compliance.tag === "EXPIRED_CERT" && compliance.graceWindow === true` and `rateBps < 3000`, set `escrowHoldback = true`.',
    ].join('\n'),
    oracleCode: `function classifyWithholdingRate(tx) {
      const { income, payee, treaty, compliance } = tx;
      const isForeign = payee.tag !== 'DOMESTIC_CORP';
      const make = (o) => ({
        rateBps: o.rateBps,
        regime: o.regime,
        escrowHoldback: o.escrowHoldback ?? false,
        fileForm1042S: isForeign,
        treatyApplied: o.treatyApplied ?? false,
        penalizedHaven: isForeign && treaty.tag === 'BLACKLIST_HAVEN',
        backupWithholding: o.backupWithholding ?? false,
        code: o.code,
      });

      if (!isForeign) {
        if (compliance.tag === 'VALID_W8_W9') return make({ rateBps: 0, regime: 'DOMESTIC_EXEMPT', code: 'DOM_W9_OK' });
        if (compliance.tag === 'EXPIRED_CERT' && compliance.graceWindow) {
          return make({ rateBps: 0, regime: 'DOMESTIC_GRACE', escrowHoldback: true, code: 'DOM_W9_GRACE' });
        }
        return make({ rateBps: 2400, regime: 'DOMESTIC_BACKUP', backupWithholding: true, code: 'DOM_BACKUP_24' });
      }

      if (income.tag === 'SERVICE_FEE' && !income.performedOnshore) {
        if (treaty.tag === 'BLACKLIST_HAVEN' && compliance.tag !== 'VALID_W8_W9') {
          return make({ rateBps: 3500, regime: 'HAVEN_DEFENSIVE', escrowHoldback: true, code: 'HAVEN_UNVERIFIED_SERVICE_35' });
        }
        return make({ rateBps: 0, regime: 'FOREIGN_SOURCE_EXEMPT', code: 'OFFSHORE_SERVICE_0' });
      }

      if (compliance.tag === 'FATCA_NONPARTICIPATING') {
        if (
          payee.tag === 'SOVEREIGN_FUND' &&
          !payee.commercialActivity &&
          income.tag === 'DIVIDEND' &&
          treaty.tag !== 'BLACKLIST_HAVEN'
        ) {
          return make({ rateBps: 0, regime: 'SOVEREIGN_IMMUNE', code: 'SEC892_FATCA_EXEMPT' });
        }
        return make({ rateBps: 3000, regime: 'FATCA_CH4', code: 'FATCA_30' });
      }

      if (treaty.tag === 'BLACKLIST_HAVEN') {
        return make({ rateBps: 3500, regime: 'HAVEN_PENALTY', code: 'HAVEN_US_SOURCE_35' });
      }

      if (compliance.tag === 'EXPIRED_CERT' && !compliance.graceWindow) {
        return make({ rateBps: 3000, regime: 'STATUTORY_CH3', backupWithholding: true, code: 'EXPIRED_W8_STATUTORY_30' });
      }

      let res;
      if (payee.tag === 'SOVEREIGN_FUND' && !payee.commercialActivity && income.tag === 'DIVIDEND') {
        res = make({ rateBps: 0, regime: 'SOVEREIGN_IMMUNE', code: 'SEC892_DIV_0' });
      } else {
        const lobEligible = payee.tag === 'FOREIGN_CORP' ? payee.lobQualified : !payee.commercialActivity;
        if (treaty.tag === 'NO_TREATY' || !lobEligible) {
          res = make({ rateBps: 3000, regime: 'STATUTORY_CH3', treatyApplied: false, code: treaty.tag === 'NO_TREATY' ? 'NO_TREATY_30' : 'LOB_FAILED_30' });
        } else if (income.tag === 'SERVICE_FEE') {
          if (treaty.tag === 'ZERO_RATE_PROTOCOL') res = make({ rateBps: 0, regime: 'TREATY_RELIEF', treatyApplied: true, code: 'PROTOCOL_SERVICE_0' });
          else res = make({ rateBps: 1500, regime: 'TREATY_RELIEF', treatyApplied: true, code: 'STD_TREATY_SERVICE_15' });
        } else if (income.tag === 'ROYALTY_IP') {
          const z = treaty.tag === 'ZERO_RATE_PROTOCOL';
          res = make({ rateBps: z ? 0 : 1000, regime: 'TREATY_RELIEF', treatyApplied: true, code: z ? 'PROTOCOL_ROYALTY_0' : 'STD_TREATY_ROYALTY_10' });
        } else {
          const z = treaty.tag === 'ZERO_RATE_PROTOCOL';
          if (income.substantialHolding) {
            res = make({ rateBps: z ? 0 : 500, regime: 'TREATY_RELIEF', treatyApplied: true, code: z ? 'PROTOCOL_SUB_DIV_0' : 'STD_TREATY_SUB_DIV_5' });
          } else {
            res = make({ rateBps: z ? 500 : 1500, regime: 'TREATY_RELIEF', treatyApplied: true, code: 'TREATY_PORTFOLIO_DIV' });
          }
        }
      }

      if (compliance.tag === 'EXPIRED_CERT' && compliance.graceWindow && res.rateBps < 3000) {
        res.escrowHoldback = true;
      }
      return res;
    }`,
    naiveCode: `function classifyWithholdingRate(tx) {
      if (tx.compliance.tag === 'FATCA_NONPARTICIPATING') {
        return { rateBps: 3000, regime: 'FATCA_CH4', escrowHoldback: false, fileForm1042S: true, treatyApplied: false, penalizedHaven: false, backupWithholding: false, code: 'FATCA_30' };
      }
      return { rateBps: 0, regime: 'DOMESTIC_EXEMPT', escrowHoldback: false, fileForm1042S: false, treatyApplied: false, penalizedHaven: false, backupWithholding: false, code: 'DOM_W9_OK' };
    }`,
  },

  // ---------------------------------------------------------------------------
  // Task 7: Multi-Leg Hazmat & Customs Tariff Dispatcher (`hazmat-customs-tariff-dispatcher`)
  // 4 tagged-union axes: 5 * 4 * 4 * 5 = 400 cells, 8 output keys.
  // ---------------------------------------------------------------------------
  {
    id: 'hazmat-customs-tariff-dispatcher',
    fnName: 'dispatchCustomsClearance',
    axes: {
      shipment: [
        { tag: 'GENERAL_GOODS' },
        { tag: 'COLD_PHARMA', humanitarianAid: false },
        { tag: 'COLD_PHARMA', humanitarianAid: true },
        { tag: 'HAZMAT_CHEM', class1Explosive: false },
        { tag: 'HAZMAT_CHEM', class1Explosive: true },
      ],
      corridor: [
        { tag: 'FREE_TRADE_UNION' },
        { tag: 'BONDED_TRANSIT' },
        { tag: 'STANDARD_IMPORT' },
        { tag: 'EMBARGO_SANCTIONED' },
      ],
      manifest: [
        { tag: 'PRE_CLEARED_EDI' },
        { tag: 'PAPER_COMPLETE' },
        { tag: 'VALUATION_MISMATCH' },
        { tag: 'MISSING_ORIGIN_CERT' },
      ],
      carrier: [
        { tag: 'AEO_TRUSTED', airFreight: false },
        { tag: 'AEO_TRUSTED', airFreight: true },
        { tag: 'STANDARD_LINE', airFreight: false },
        { tag: 'STANDARD_LINE', airFreight: true },
        { tag: 'FLAGGED_WATCHLIST' },
      ],
    },
    requiredKeys: [
      'lane',
      'dutyBps',
      'physicalInspect',
      'reeferPlug',
      'hazmatEscort',
      'bondDepositUsd',
      'seizeCargo',
      'directive',
    ],
    spec: [
      'Implement `dispatchCustomsClearance(pkg)` in JavaScript where `pkg` is `{ shipment, corridor, manifest, carrier }` over four discriminated-union variant objects:',
      '- `shipment`: `{ tag: "GENERAL_GOODS" } | { tag: "COLD_PHARMA", humanitarianAid: boolean } | { tag: "HAZMAT_CHEM", class1Explosive: boolean }`',
      '- `corridor`: `{ tag: "FREE_TRADE_UNION" } | { tag: "BONDED_TRANSIT" } | { tag: "STANDARD_IMPORT" } | { tag: "EMBARGO_SANCTIONED" }`',
      '- `manifest`: `{ tag: "PRE_CLEARED_EDI" } | { tag: "PAPER_COMPLETE" } | { tag: "VALUATION_MISMATCH" } | { tag: "MISSING_ORIGIN_CERT" }`',
      '- `carrier`: `{ tag: "AEO_TRUSTED", airFreight: boolean } | { tag: "STANDARD_LINE", airFreight: boolean } | { tag: "FLAGGED_WATCHLIST" }`',
      '',
      'Output Record Schema (every returned object MUST include all 8 keys with zero `undefined` values; defaults unless set are `dutyBps: 0`, `physicalInspect: false`, `reeferPlug: false`, `hazmatEscort: false`, `bondDepositUsd: 0`, `seizeCargo: false`):',
      '`{ lane, dutyBps, physicalInspect, reeferPlug, hazmatEscort, bondDepositUsd, seizeCargo, directive }`.',
      'Cross-cutting invariants on EVERY returned object:',
      '- `reeferPlug` MUST be `true` whenever `shipment.tag === "COLD_PHARMA"` and `seizeCargo === false`, and `false` otherwise.',
      '- `hazmatEscort` MUST be `true` whenever `shipment.tag === "HAZMAT_CHEM"`, and `false` otherwise.',
      '',
      'Customs Clearance Rules:',
      '1. Air-Freight Class-1 Explosive Prohibition & Embargo Sanctions:',
      '   - Air Explosive Ban: Whenever `shipment.tag === "HAZMAT_CHEM" && shipment.class1Explosive === true` AND (`(carrier.tag !== "FLAGGED_WATCHLIST" && carrier.airFreight === true)` OR `carrier.tag === "FLAGGED_WATCHLIST"`), immediately seize (`lane: "SEIZURE_VAULT"`, `seizeCargo: true`, `physicalInspect: true`, `directive: "PROHIBITED_EXPLOSIVE_SEIZE"`). (Supersedes all corridor and manifest rules.)',
      '   - Embargo Sanctions (`corridor.tag === "EMBARGO_SANCTIONED"` when not seized above): Seize cargo (`lane: "SEIZURE_VAULT"`, `seizeCargo: true`, `physicalInspect: true`, `directive: "SANCTIONS_SEIZURE"`), EXCEPT for UN Humanitarian Pharma Carve-Out: `shipment.tag === "COLD_PHARMA" && shipment.humanitarianAid === true && carrier.tag !== "FLAGGED_WATCHLIST" && manifest.tag !== "VALUATION_MISMATCH"`, which clears via supervised red-channel relief (`lane: "RED_SUPERVISED"`, `dutyBps: 0`, `physicalInspect: true`, `seizeCargo: false`, `directive: "HUMANITARIAN_SANCTIONS_WAIVER"`).',
      '2. Watchlist Carriers & Valuation Mismatches (non-embargo, non-seized):',
      '   - If `carrier.tag === "FLAGGED_WATCHLIST"`, hold in red inspection (`lane: "RED_HOLD"`, `dutyBps: corridor.tag === "STANDARD_IMPORT" ? 1200 : 0`, `physicalInspect: true`, `bondDepositUsd: 5000`, `directive: "WATCHLIST_MANDATORY_INSPECT"`).',
      '   - Else if `manifest.tag === "VALUATION_MISMATCH"`, hold for appraisal (`lane: "VALUATION_HOLD"`, `dutyBps: corridor.tag === "BONDED_TRANSIT" ? 0 : 1500`, `physicalInspect: true`, `bondDepositUsd: 2500`, `directive: "APPRAISAL_DISCREPANCY_HOLD"`).',
      '3. Corridor & Commodity Clearance (`AEO_TRUSTED` or `STANDARD_LINE`, with `PRE_CLEARED_EDI`, `PAPER_COMPLETE`, or `MISSING_ORIGIN_CERT`):',
      '   - `BONDED_TRANSIT`: Zero import duty (`dutyBps: 0`). Class-1 sea/ground explosives (`HAZMAT_CHEM` with `class1Explosive: true`, `airFreight: false`) require `lane: "RED_SUPERVISED"`, `physicalInspect: true`, `bondDepositUsd: 10000`, `directive: "BONDED_EXPLOSIVE_CONVOY"`. Non-explosive `HAZMAT_CHEM` requires `lane: "YELLOW_DOC"`, `physicalInspect: carrier.tag !== "AEO_TRUSTED"`, `bondDepositUsd: 3000`, `directive: "BONDED_HAZMAT_TRANSIT"`. `COLD_PHARMA` and `GENERAL_GOODS` clear `lane: manifest.tag === "PRE_CLEARED_EDI" && carrier.tag === "AEO_TRUSTED" ? "GREEN_FAST" : "YELLOW_DOC"`, `bondDepositUsd: carrier.tag === "AEO_TRUSTED" ? 0 : 1000`, `directive: "BONDED_SEAL_TRANSIT"`.',
      '   - `FREE_TRADE_UNION`: If `manifest.tag === "MISSING_ORIGIN_CERT"`, FTA preference is forfeited and duty falls back to MFN rate (`dutyBps: shipment.tag === "COLD_PHARMA" ? 0 : 800`, `lane: "YELLOW_DOC"`, `physicalInspect: shipment.tag === "HAZMAT_CHEM"`, `bondDepositUsd: shipment.tag === "HAZMAT_CHEM" ? 2000 : 0`, `directive: "FTA_CERT_MISSING_MFN"`). Otherwise (`PRE_CLEARED_EDI` or `PAPER_COMPLETE`, zero duty `dutyBps: 0`): `HAZMAT_CHEM` with `class1Explosive: true` (`airFreight: false`) routes `lane: "RED_SUPERVISED"`, `physicalInspect: true`, `bondDepositUsd: 5000`, `directive: "FTA_EXPLOSIVE_ESCORT"`; non-explosive `HAZMAT_CHEM` routes `lane: "YELLOW_DOC"`, `physicalInspect: carrier.tag !== "AEO_TRUSTED"`, `directive: "FTA_HAZMAT_CHECK"`; `COLD_PHARMA` and `GENERAL_GOODS` route `lane: (manifest.tag === "PRE_CLEARED_EDI" || shipment.tag === "COLD_PHARMA") && carrier.tag === "AEO_TRUSTED" ? "GREEN_FAST" : "YELLOW_DOC"`, `directive: "FTA_DUTY_FREE"`.',
      '   - `STANDARD_IMPORT`: Base duty is `0` for `COLD_PHARMA` (`humanitarianAid: true`), `400` bps for commercial `COLD_PHARMA` (`humanitarianAid: false`), `800` bps for `GENERAL_GOODS`, and `1200` bps for `HAZMAT_CHEM`. If `manifest.tag === "MISSING_ORIGIN_CERT"`, add `+400` bps origin-surcharge even to commercial `COLD_PHARMA`, `GENERAL_GOODS`, and `HAZMAT_CHEM` (humanitarian `COLD_PHARMA` stays `0` bps) and force `lane: "RED_SUPERVISED"`, `physicalInspect: true`, `directive: "IMPORT_MISSING_CERT_INSPECT"`. Otherwise (`PRE_CLEARED_EDI` or `PAPER_COMPLETE`): `HAZMAT_CHEM` gets `lane: shipment.class1Explosive ? "RED_SUPERVISED" : "YELLOW_DOC"`, `physicalInspect: shipment.class1Explosive || carrier.tag !== "AEO_TRUSTED"`, `bondDepositUsd: shipment.class1Explosive ? 8000 : 1500`, `directive: "IMPORT_HAZMAT_CLEAR"`; `COLD_PHARMA` gets `lane: "GREEN_FAST"`, `physicalInspect: false`, `directive: "IMPORT_COLD_PRIORITY"`; `GENERAL_GOODS` gets `lane: manifest.tag === "PRE_CLEARED_EDI" && carrier.tag === "AEO_TRUSTED" ? "GREEN_FAST" : "YELLOW_DOC"`, `physicalInspect: false`, `directive: "IMPORT_STD_CLEAR"`.',
    ].join('\n'),
    oracleCode: `function dispatchCustomsClearance(pkg) {
      const { shipment, corridor, manifest, carrier } = pkg;
      const make = (o) => {
        const seize = o.seizeCargo ?? false;
        return {
          lane: o.lane,
          dutyBps: o.dutyBps ?? 0,
          physicalInspect: o.physicalInspect ?? false,
          reeferPlug: shipment.tag === 'COLD_PHARMA' && !seize,
          hazmatEscort: shipment.tag === 'HAZMAT_CHEM',
          bondDepositUsd: o.bondDepositUsd ?? 0,
          seizeCargo: seize,
          directive: o.directive,
        };
      };

      if (
        shipment.tag === 'HAZMAT_CHEM' &&
        shipment.class1Explosive &&
        (carrier.tag === 'FLAGGED_WATCHLIST' || carrier.airFreight)
      ) {
        return make({ lane: 'SEIZURE_VAULT', seizeCargo: true, physicalInspect: true, directive: 'PROHIBITED_EXPLOSIVE_SEIZE' });
      }

      if (corridor.tag === 'EMBARGO_SANCTIONED') {
        if (
          shipment.tag === 'COLD_PHARMA' &&
          shipment.humanitarianAid &&
          carrier.tag !== 'FLAGGED_WATCHLIST' &&
          manifest.tag !== 'VALUATION_MISMATCH'
        ) {
          return make({ lane: 'RED_SUPERVISED', dutyBps: 0, physicalInspect: true, seizeCargo: false, directive: 'HUMANITARIAN_SANCTIONS_WAIVER' });
        }
        return make({ lane: 'SEIZURE_VAULT', seizeCargo: true, physicalInspect: true, directive: 'SANCTIONS_SEIZURE' });
      }

      if (carrier.tag === 'FLAGGED_WATCHLIST') {
        return make({
          lane: 'RED_HOLD',
          dutyBps: corridor.tag === 'STANDARD_IMPORT' ? 1200 : 0,
          physicalInspect: true,
          bondDepositUsd: 5000,
          directive: 'WATCHLIST_MANDATORY_INSPECT',
        });
      }

      if (manifest.tag === 'VALUATION_MISMATCH') {
        return make({
          lane: 'VALUATION_HOLD',
          dutyBps: corridor.tag === 'BONDED_TRANSIT' ? 0 : 1500,
          physicalInspect: true,
          bondDepositUsd: 2500,
          directive: 'APPRAISAL_DISCREPANCY_HOLD',
        });
      }

      if (corridor.tag === 'BONDED_TRANSIT') {
        if (shipment.tag === 'HAZMAT_CHEM' && shipment.class1Explosive) {
          return make({ lane: 'RED_SUPERVISED', dutyBps: 0, physicalInspect: true, bondDepositUsd: 10000, directive: 'BONDED_EXPLOSIVE_CONVOY' });
        }
        if (shipment.tag === 'HAZMAT_CHEM') {
          return make({ lane: 'YELLOW_DOC', dutyBps: 0, physicalInspect: carrier.tag !== 'AEO_TRUSTED', bondDepositUsd: 3000, directive: 'BONDED_HAZMAT_TRANSIT' });
        }
        return make({
          lane: manifest.tag === 'PRE_CLEARED_EDI' && carrier.tag === 'AEO_TRUSTED' ? 'GREEN_FAST' : 'YELLOW_DOC',
          dutyBps: 0,
          bondDepositUsd: carrier.tag === 'AEO_TRUSTED' ? 0 : 1000,
          directive: 'BONDED_SEAL_TRANSIT',
        });
      }

      if (corridor.tag === 'FREE_TRADE_UNION') {
        if (manifest.tag === 'MISSING_ORIGIN_CERT') {
          return make({
            lane: 'YELLOW_DOC',
            dutyBps: shipment.tag === 'COLD_PHARMA' ? 0 : 800,
            physicalInspect: shipment.tag === 'HAZMAT_CHEM',
            bondDepositUsd: shipment.tag === 'HAZMAT_CHEM' ? 2000 : 0,
            directive: 'FTA_CERT_MISSING_MFN',
          });
        }
        if (shipment.tag === 'HAZMAT_CHEM' && shipment.class1Explosive) {
          return make({ lane: 'RED_SUPERVISED', dutyBps: 0, physicalInspect: true, bondDepositUsd: 5000, directive: 'FTA_EXPLOSIVE_ESCORT' });
        }
        if (shipment.tag === 'HAZMAT_CHEM') {
          return make({ lane: 'YELLOW_DOC', dutyBps: 0, physicalInspect: carrier.tag !== 'AEO_TRUSTED', directive: 'FTA_HAZMAT_CHECK' });
        }
        return make({
          lane: (manifest.tag === 'PRE_CLEARED_EDI' || shipment.tag === 'COLD_PHARMA') && carrier.tag === 'AEO_TRUSTED' ? 'GREEN_FAST' : 'YELLOW_DOC',
          dutyBps: 0,
          directive: 'FTA_DUTY_FREE',
        });
      }

      // STANDARD_IMPORT
      let baseDuty = 800;
      if (shipment.tag === 'COLD_PHARMA') baseDuty = shipment.humanitarianAid ? 0 : 400;
      else if (shipment.tag === 'HAZMAT_CHEM') baseDuty = 1200;

      if (manifest.tag === 'MISSING_ORIGIN_CERT') {
        const sur = (shipment.tag === 'COLD_PHARMA' && shipment.humanitarianAid) ? 0 : 400;
        return make({
          lane: 'RED_SUPERVISED',
          dutyBps: baseDuty + sur,
          physicalInspect: true,
          directive: 'IMPORT_MISSING_CERT_INSPECT',
        });
      }
      if (shipment.tag === 'HAZMAT_CHEM') {
        return make({
          lane: shipment.class1Explosive ? 'RED_SUPERVISED' : 'YELLOW_DOC',
          dutyBps: baseDuty,
          physicalInspect: shipment.class1Explosive || carrier.tag !== 'AEO_TRUSTED',
          bondDepositUsd: shipment.class1Explosive ? 8000 : 1500,
          directive: 'IMPORT_HAZMAT_CLEAR',
        });
      }
      if (shipment.tag === 'COLD_PHARMA') {
        return make({ lane: 'GREEN_FAST', dutyBps: baseDuty, physicalInspect: false, directive: 'IMPORT_COLD_PRIORITY' });
      }
      return make({
        lane: manifest.tag === 'PRE_CLEARED_EDI' && carrier.tag === 'AEO_TRUSTED' ? 'GREEN_FAST' : 'YELLOW_DOC',
        dutyBps: baseDuty,
        physicalInspect: false,
        directive: 'IMPORT_STD_CLEAR',
      });
    }`,
    naiveCode: `function dispatchCustomsClearance(pkg) {
      if (pkg.corridor.tag === 'EMBARGO_SANCTIONED') {
        return { lane: 'SEIZURE_VAULT', dutyBps: 0, physicalInspect: true, reeferPlug: false, hazmatEscort: false, bondDepositUsd: 0, seizeCargo: true, directive: 'SANCTIONS_SEIZURE' };
      }
      return { lane: 'GREEN_FAST', dutyBps: 0, physicalInspect: false, reeferPlug: false, hazmatEscort: false, bondDepositUsd: 0, seizeCargo: false, directive: 'FTA_DUTY_FREE' };
    }`,
  },

  // ---------------------------------------------------------------------------
  // Task 8: Database Lock-Compatibility & Wound-Wait Upgrade Matrix (`db-lock-upgrade-deadlock-matrix`)
  // 4 tagged-union axes: 5 * 4 * 5 * 4 = 400 cells, 8 output keys.
  // ---------------------------------------------------------------------------
  {
    id: 'db-lock-upgrade-deadlock-matrix',
    fnName: 'decideLockAcquisition',
    axes: {
      held: [
        { tag: 'UNLOCKED' },
        { tag: 'SHARED_S', singleHolderSameTx: false },
        { tag: 'SHARED_S', singleHolderSameTx: true },
        { tag: 'UPDATE_U', holderIsOlder: true },
        { tag: 'EXCLUSIVE_X', holderIsOlder: false },
      ],
      requested: [
        { tag: 'READ_S' },
        { tag: 'UPGRADE_U' },
        { tag: 'WRITE_X' },
        { tag: 'DDL_SCHEMA_X' },
      ],
      waiter: [
        { tag: 'USER_TX', noWait: false },
        { tag: 'USER_TX', noWait: true },
        { tag: 'VACUUM_BG' },
        { tag: 'RECOVERY_REDO' },
        { tag: 'READONLY_REPLICA' },
      ],
      txState: [
        { tag: 'ACTIVE_NORMAL' },
        { tag: 'PREPARED_2PC' },
        { tag: 'ABORTING_ROLLBACK' },
        { tag: 'DEADLOCK_CYCLE_DETECTED' },
      ],
    },
    requiredKeys: [
      'outcome',
      'grantedMode',
      'preemptHolder',
      'abortRequester',
      'enqueueHead',
      'timeoutMs',
      'logWalFence',
      'reason',
    ],
    spec: [
      'Implement `decideLockAcquisition(req)` in JavaScript where `req` is `{ held, requested, waiter, txState }` over four discriminated-union variant objects:',
      '- `held`: `{ tag: "UNLOCKED" } | { tag: "SHARED_S", singleHolderSameTx: boolean } | { tag: "UPDATE_U", holderIsOlder: boolean } | { tag: "EXCLUSIVE_X", holderIsOlder: boolean }`',
      '- `requested`: `{ tag: "READ_S" } | { tag: "UPGRADE_U" } | { tag: "WRITE_X" } | { tag: "DDL_SCHEMA_X" }`',
      '- `waiter`: `{ tag: "USER_TX", noWait: boolean } | { tag: "VACUUM_BG" } | { tag: "RECOVERY_REDO" } | { tag: "READONLY_REPLICA" }`',
      '- `txState`: `{ tag: "ACTIVE_NORMAL" } | { tag: "PREPARED_2PC" } | { tag: "ABORTING_ROLLBACK" } | { tag: "DEADLOCK_CYCLE_DETECTED" }`',
      '',
      'Output Record Schema (every returned object MUST include all 8 keys with zero `undefined` values; defaults unless set are `grantedMode: null`, `preemptHolder: false`, `abortRequester: false`, `enqueueHead: false`, `timeoutMs: 0`, `logWalFence: false`):',
      '`{ outcome, grantedMode, preemptHolder, abortRequester, enqueueHead, timeoutMs, logWalFence, reason }`.',
      'Cross-cutting invariant on EVERY returned object: `logWalFence` MUST be `true` whenever `waiter.tag === "RECOVERY_REDO"` OR (`outcome === "GRANT"` and `requested.tag === "DDL_SCHEMA_X"`), and `false` otherwise.',
      '',
      'Lock Manager Protocol:',
      '1. Transaction State & Replica Validity Guards:',
      '   - `ABORTING_ROLLBACK`: Requests from an aborting transaction are rejected (`outcome: "DENY_ABORTING"`, `abortRequester: true`, `reason: "TX_ALREADY_ABORTING"`), EXCEPT `waiter.tag === "RECOVERY_REDO"` which must still acquire undo/redo locks even while rolling back (proceeding through Sections 2–4 as if `ACTIVE_NORMAL`).',
      '   - `READONLY_REPLICA`: May ONLY request `READ_S`; any request for `UPGRADE_U`, `WRITE_X`, or `DDL_SCHEMA_X` is immediately rejected (`outcome: "REJECT_ILLEGAL"`, `abortRequester: true`, `reason: "REPLICA_WRITE_FORBIDDEN"`), even if `UNLOCKED` or `DEADLOCK_CYCLE_DETECTED`.',
      '   - `PREPARED_2PC` Holder/Requester Freeze: A `PREPARED_2PC` requester cannot acquire new locks (`outcome: "REJECT_ILLEGAL"`, `abortRequester: false`, `reason: "2PC_PREPARED_FROZEN"`), EXCEPT `RECOVERY_REDO` (which proceeds to Sections 2–4) and same-tx idempotent re-read (`held.tag === "SHARED_S" && held.singleHolderSameTx === true && requested.tag === "READ_S"`, returning `outcome: "GRANT"`, `grantedMode: "SHARED_S"`, `reason: "2PC_IDEMPOTENT_READ"`).',
      '2. Crash-Recovery Redo Preemption (`waiter.tag === "RECOVERY_REDO"`):',
      '   - If compatible immediately (`held.tag === "UNLOCKED"` OR (`held.tag === "SHARED_S" && requested.tag === "READ_S"`)), grant immediately (`outcome: "GRANT"`, `grantedMode: requested.tag === "READ_S" ? "SHARED_S" : (requested.tag === "UPGRADE_U" ? "UPDATE_U" : "EXCLUSIVE_X")`, `reason: "REDO_IMMEDIATE_GRANT"`).',
      '   - Otherwise (conflicting holder), `RECOVERY_REDO` forcibly preempts the conflicting holder and takes head-of-queue (`outcome: "PREEMPT_WAIT"`, `preemptHolder: true`, `enqueueHead: true`, `timeoutMs: 100`, `reason: "REDO_FORCE_PREEMPT"`), never aborting itself even under `DEADLOCK_CYCLE_DETECTED`.',
      '3. Immediate Compatibility & Same-Transaction Promotion (for `USER_TX`, `VACUUM_BG`, `READONLY_REPLICA` in `ACTIVE_NORMAL` or `DEADLOCK_CYCLE_DETECTED`):',
      '   - Let `targetMode = requested.tag === "READ_S" ? "SHARED_S" : (requested.tag === "UPGRADE_U" ? "UPDATE_U" : "EXCLUSIVE_X")`.',
      '   - If `held.tag === "UNLOCKED"`, grant immediately (`outcome: "GRANT"`, `grantedMode: targetMode`, `reason: "GRANT_UNLOCKED"`).',
      '   - If `held.tag === "SHARED_S"`:',
      '     * `requested.tag === "READ_S"` is compatible (`outcome: "GRANT"`, `grantedMode: "SHARED_S"`, `reason: "GRANT_SHARED_COMPAT"`).',
      '     * `requested.tag === "UPGRADE_U"` is compatible with `SHARED_S` (`outcome: "GRANT"`, `grantedMode: "UPDATE_U"`, `reason: "GRANT_S_TO_U_COMPAT"`).',
      '     * If `held.singleHolderSameTx === true` (sole holder is the requesting tx itself!), `WRITE_X` and `DDL_SCHEMA_X` promote in-place without waiting (`outcome: "GRANT"`, `grantedMode: "EXCLUSIVE_X"`, `reason: "INPLACE_SOLE_PROMOTION"`), EVEN if `txState.tag === "DEADLOCK_CYCLE_DETECTED"`!',
      '   - If `held.tag === "UPDATE_U"` and `requested.tag === "READ_S"` and `waiter.tag === "READONLY_REPLICA"`, snapshot-read bypass grants `outcome: "GRANT"`, `grantedMode: "SHARED_S"`, `reason: "REPLICA_U_READ_COMPAT"`.',
      '4. Conflict Resolution on Incompatible Locks (all remaining cases where lock cannot be granted immediately):',
      '   - `VACUUM_BG`: Background vacuum never blocks or wounds user transactions; it yields immediately (`outcome: "SKIP_YIELD"`, `abortRequester: false`, `reason: "VACUUM_NONBLOCKING_SKIP"`).',
      '   - `txState.tag === "DEADLOCK_CYCLE_DETECTED"`: If `(held.tag === "UPDATE_U" || held.tag === "EXCLUSIVE_X") && held.holderIsOlder === false` and `waiter.tag === "USER_TX"` and `!waiter.noWait`, wound the younger holder (`outcome: "WOUND_WAIT"`, `preemptHolder: true`, `enqueueHead: true`, `timeoutMs: 500`, `reason: "DEADLOCK_WOUND_YOUNGER"`); otherwise abort the requester as deadlock victim (`outcome: "ABORT_DEADLOCK"`, `abortRequester: true`, `reason: "DEADLOCK_VICTIM_ABORT"`).',
      '   - `waiter.tag === "USER_TX" && waiter.noWait === true`: Fail fast without waiting (`outcome: "NOWAIT_FAIL"`, `abortRequester: false`, `reason: "LOCK_NOT_AVAILABLE_NOWAIT"`).',
      '   - Remaining `ACTIVE_NORMAL` waiters (`USER_TX` with `noWait: false`, or `READONLY_REPLICA` blocked on `EXCLUSIVE_X` or `SHARED_S` conflict—note `READONLY_REPLICA` blocked on `EXCLUSIVE_X`): if `(held.tag === "UPDATE_U" || held.tag === "EXCLUSIVE_X") && held.holderIsOlder === false` and `waiter.tag === "USER_TX"`, wound-wait (`outcome: "WOUND_WAIT"`, `preemptHolder: true`, `enqueueHead: requested.tag === "UPGRADE_U"`, `timeoutMs: requested.tag === "DDL_SCHEMA_X" ? 2000 : 5000`, `reason: "WOUND_YOUNGER_HOLDER"`); otherwise wait in queue (`outcome: "WAIT_QUEUE"`, `enqueueHead: requested.tag === "UPGRADE_U"`, `timeoutMs: waiter.tag === "READONLY_REPLICA" ? 1000 : (requested.tag === "DDL_SCHEMA_X" ? 2000 : 5000)`, `reason: "ENQUEUED_FIFO"`).',
    ].join('\n'),
    oracleCode: `function decideLockAcquisition(req) {
      const { held, requested, waiter, txState } = req;
      const make = (o) => {
        const out = o.outcome;
        return {
          outcome: out,
          grantedMode: o.grantedMode ?? null,
          preemptHolder: o.preemptHolder ?? false,
          abortRequester: o.abortRequester ?? false,
          enqueueHead: o.enqueueHead ?? false,
          timeoutMs: o.timeoutMs ?? 0,
          logWalFence: waiter.tag === 'RECOVERY_REDO' || (out === 'GRANT' && requested.tag === 'DDL_SCHEMA_X'),
          reason: o.reason,
        };
      };

      const targetMode = requested.tag === 'READ_S' ? 'SHARED_S' : (requested.tag === 'UPGRADE_U' ? 'UPDATE_U' : 'EXCLUSIVE_X');

      if (waiter.tag !== 'RECOVERY_REDO') {
        if (txState.tag === 'ABORTING_ROLLBACK') {
          return make({ outcome: 'DENY_ABORTING', abortRequester: true, reason: 'TX_ALREADY_ABORTING' });
        }
        if (waiter.tag === 'READONLY_REPLICA' && requested.tag !== 'READ_S') {
          return make({ outcome: 'REJECT_ILLEGAL', abortRequester: true, reason: 'REPLICA_WRITE_FORBIDDEN' });
        }
        if (txState.tag === 'PREPARED_2PC') {
          if (held.tag === 'SHARED_S' && held.singleHolderSameTx && requested.tag === 'READ_S') {
            return make({ outcome: 'GRANT', grantedMode: 'SHARED_S', reason: '2PC_IDEMPOTENT_READ' });
          }
          return make({ outcome: 'REJECT_ILLEGAL', abortRequester: false, reason: '2PC_PREPARED_FROZEN' });
        }
      }

      if (waiter.tag === 'RECOVERY_REDO') {
        if (held.tag === 'UNLOCKED' || (held.tag === 'SHARED_S' && requested.tag === 'READ_S')) {
          return make({ outcome: 'GRANT', grantedMode: targetMode, reason: 'REDO_IMMEDIATE_GRANT' });
        }
        return make({ outcome: 'PREEMPT_WAIT', preemptHolder: true, enqueueHead: true, timeoutMs: 100, reason: 'REDO_FORCE_PREEMPT' });
      }

      if (held.tag === 'UNLOCKED') {
        return make({ outcome: 'GRANT', grantedMode: targetMode, reason: 'GRANT_UNLOCKED' });
      }
      if (held.tag === 'SHARED_S') {
        if (requested.tag === 'READ_S') return make({ outcome: 'GRANT', grantedMode: 'SHARED_S', reason: 'GRANT_SHARED_COMPAT' });
        if (requested.tag === 'UPGRADE_U') return make({ outcome: 'GRANT', grantedMode: 'UPDATE_U', reason: 'GRANT_S_TO_U_COMPAT' });
        if (held.singleHolderSameTx) return make({ outcome: 'GRANT', grantedMode: 'EXCLUSIVE_X', reason: 'INPLACE_SOLE_PROMOTION' });
      }
      if (held.tag === 'UPDATE_U' && requested.tag === 'READ_S' && waiter.tag === 'READONLY_REPLICA') {
        return make({ outcome: 'GRANT', grantedMode: 'SHARED_S', reason: 'REPLICA_U_READ_COMPAT' });
      }

      if (waiter.tag === 'VACUUM_BG') {
        return make({ outcome: 'SKIP_YIELD', abortRequester: false, reason: 'VACUUM_NONBLOCKING_SKIP' });
      }

      const youngerHolder = (held.tag === 'UPDATE_U' || held.tag === 'EXCLUSIVE_X') && held.holderIsOlder === false;

      if (txState.tag === 'DEADLOCK_CYCLE_DETECTED') {
        if (youngerHolder && waiter.tag === 'USER_TX' && !waiter.noWait) {
          return make({ outcome: 'WOUND_WAIT', preemptHolder: true, enqueueHead: true, timeoutMs: 500, reason: 'DEADLOCK_WOUND_YOUNGER' });
        }
        return make({ outcome: 'ABORT_DEADLOCK', abortRequester: true, reason: 'DEADLOCK_VICTIM_ABORT' });
      }

      if (waiter.tag === 'USER_TX' && waiter.noWait) {
        return make({ outcome: 'NOWAIT_FAIL', abortRequester: false, reason: 'LOCK_NOT_AVAILABLE_NOWAIT' });
      }

      const tmo = waiter.tag === 'READONLY_REPLICA' ? 1000 : (requested.tag === 'DDL_SCHEMA_X' ? 2000 : 5000);
      if (youngerHolder && waiter.tag === 'USER_TX') {
        return make({ outcome: 'WOUND_WAIT', preemptHolder: true, enqueueHead: requested.tag === 'UPGRADE_U', timeoutMs: tmo, reason: 'WOUND_YOUNGER_HOLDER' });
      }
      return make({ outcome: 'WAIT_QUEUE', enqueueHead: requested.tag === 'UPGRADE_U', timeoutMs: tmo, reason: 'ENQUEUED_FIFO' });
    }`,
    naiveCode: `function decideLockAcquisition(req) {
      if (req.txState.tag === 'DEADLOCK_CYCLE_DETECTED') {
        return { outcome: 'ABORT_DEADLOCK', grantedMode: null, preemptHolder: false, abortRequester: true, enqueueHead: false, timeoutMs: 0, logWalFence: false, reason: 'DEADLOCK_VICTIM_ABORT' };
      }
      return { outcome: 'GRANT', grantedMode: 'SHARED_S', preemptHolder: false, abortRequester: false, enqueueHead: false, timeoutMs: 0, logWalFence: false, reason: 'GRANT_UNLOCKED' };
    }`,
  },

  // ---------------------------------------------------------------------------
  // Task 9: Git Three-Way Tree-Entry Merge Conflict Resolver (`git-threeway-tree-merge-resolver`)
  // 4 tagged-union axes: 4 * 5 * 5 * 4 = 400 cells, 8 output keys.
  // ---------------------------------------------------------------------------
  {
    id: 'git-threeway-tree-merge-resolver',
    fnName: 'resolveThreeWayTreeEntry',
    axes: {
      base: [
        { tag: 'ABSENT' },
        { tag: 'BLOB', oid: 'A', execBit: false },
        { tag: 'SYMLINK', oid: 'A' },
        { tag: 'SUBMODULE', oid: 'A' },
      ],
      ours: [
        { tag: 'ABSENT' },
        { tag: 'BLOB', oid: 'A', execBit: false },
        { tag: 'BLOB', oid: 'B', execBit: true },
        { tag: 'DIRECTORY' },
        { tag: 'SUBMODULE', oid: 'B', fastForwardFromA: true },
      ],
      theirs: [
        { tag: 'ABSENT' },
        { tag: 'BLOB', oid: 'A', execBit: false },
        { tag: 'BLOB', oid: 'B', execBit: false },
        { tag: 'BLOB', oid: 'C', execBit: false },
        { tag: 'DIRECTORY' },
      ],
      mergeOpts: [
        { tag: 'ORT_DEFAULT' },
        { tag: 'FAVOR_OURS' },
        { tag: 'FAVOR_THEIRS' },
        { tag: 'STRICT_BINARY_NO_AUTO' },
      ],
    },
    requiredKeys: [
      'resolution',
      'resultKind',
      'resultOid',
      'resultExec',
      'conflictStageMask',
      'runTextDriver',
      'dirFileRenameSplit',
      'mergeTag',
    ],
    spec: [
      'Implement `resolveThreeWayTreeEntry(entry)` in JavaScript where `entry` is `{ base, ours, theirs, mergeOpts }` over four discriminated-union variant objects representing a single path in a Git 3-way tree merge:',
      '- `base`: `{ tag: "ABSENT" } | { tag: "BLOB", oid: string, execBit: boolean } | { tag: "SYMLINK", oid: string } | { tag: "SUBMODULE", oid: string }`',
      '- `ours`: `{ tag: "ABSENT" } | { tag: "BLOB", oid: string, execBit: boolean } | { tag: "DIRECTORY" } | { tag: "SUBMODULE", oid: string, fastForwardFromA: boolean }`',
      '- `theirs`: `{ tag: "ABSENT" } | { tag: "BLOB", oid: string, execBit: boolean } | { tag: "DIRECTORY" }`',
      '- `mergeOpts`: `{ tag: "ORT_DEFAULT" } | { tag: "FAVOR_OURS" } | { tag: "FAVOR_THEIRS" } | { tag: "STRICT_BINARY_NO_AUTO" }`',
      '',
      'Output Record Schema (every returned object MUST include all 8 keys with zero `undefined` values; defaults unless set are `resultKind: null`, `resultOid: null`, `resultExec: false`, `conflictStageMask: 0`, `runTextDriver: false`, `dirFileRenameSplit: false`):',
      '`{ resolution, resultKind, resultOid, resultExec, conflictStageMask, runTextDriver, dirFileRenameSplit, mergeTag }`.',
      'Helper equality definition: two non-`ABSENT`, non-`DIRECTORY` entries `x` and `y` are `exactSame(x, y)` iff `x.tag === y.tag && x.oid === y.oid && (x.tag !== "BLOB" || x.execBit === y.execBit)`. Stage bitmask convention: `basePresent = base.tag !== "ABSENT" && base.tag !== "DIRECTORY" ? 1 : 0`, `oursFile = ours.tag !== "ABSENT" && ours.tag !== "DIRECTORY" ? 2 : 0`, `theirsFile = theirs.tag !== "ABSENT" && theirs.tag !== "DIRECTORY" ? 4 : 0`, and `stdMask = basePresent | oursFile | theirsFile`. Cross-cutting invariant: `dirFileRenameSplit` MUST be `true` whenever `(ours.tag === "DIRECTORY" && theirs.tag !== "DIRECTORY" && theirs.tag !== "ABSENT") || (theirs.tag === "DIRECTORY" && ours.tag !== "DIRECTORY" && ours.tag !== "ABSENT")`, and `false` otherwise.',
      '',
      'Three-Way Tree Resolution Rules:',
      '1. Directory Presence (`ours.tag === "DIRECTORY"` or `theirs.tag === "DIRECTORY"`):',
      '   - Note that `-Xours` (`FAVOR_OURS`) and `-Xtheirs` (`FAVOR_THEIRS`) NEVER auto-resolve directory/file structural collisions!',
      '   - If BOTH `ours.tag === "DIRECTORY"` and `theirs.tag === "DIRECTORY"`: clean tree recursion (`resolution: "CLEAN_TREE"`, `resultKind: "DIRECTORY"`, `mergeTag: "BOTH_DIRS_RECURSE"` — note if `base.tag !== "ABSENT"` both sides replaced non-dir `base` with a directory cleanly!).',
      '   - If one side is `"DIRECTORY"` and the other side is `"ABSENT"`:',
      '     * If `base.tag === "ABSENT"`, the directory was newly added on that side (`resolution: "CLEAN_KEEP"`, `resultKind: "DIRECTORY"`, `mergeTag: "DIR_ADDED_ONE_SIDE"`).',
      '     * If `base.tag !== "ABSENT"` (one side deleted `base`, the other replaced `base` with a directory!), raise delete/directory conflict (`resolution: "CONFLICT_DIR_DELETE"`, `resultKind: "DIRECTORY"`, `conflictStageMask: stdMask`, `mergeTag: "DELETE_VS_DIR_CONFLICT"`).',
      '   - If one side is `"DIRECTORY"` and the other side is a non-`ABSENT` file/submodule (`BLOB` or `SUBMODULE`), raise directory/file conflict (`resolution: "CONFLICT_DIR_FILE"`, `resultKind: "DIRECTORY"`, `conflictStageMask: stdMask`, `mergeTag: "DIR_FILE_COLLISION"`).',
      '2. Both Non-Directory Sides Absent (`ours.tag === "ABSENT" && theirs.tag === "ABSENT"`):',
      '   - Cleanly absent/deleted (`resolution: "CLEAN_DELETE"`, `resultKind: null`, `mergeTag: base.tag === "ABSENT" ? "NOOP_ABSENT" : "BOTH_DELETED"`).',
      '3. Trivial Unchanged-Side Rules (neither side is `"DIRECTORY"`, at least one side non-`ABSENT`):',
      '   - If `ours.tag !== "ABSENT" && theirs.tag !== "ABSENT" && exactSame(ours, theirs)`: clean agreement (`resolution: "CLEAN_KEEP"`, `resultKind: ours.tag`, `resultOid: ours.oid`, `resultExec: ours.tag === "BLOB" ? ours.execBit : false`, `mergeTag: "COINCIDENT_IDENTICAL"`).',
      '   - Else if `base.tag !== "ABSENT" && ours.tag !== "ABSENT" && exactSame(base, ours)`: `ours` made zero change, so take `theirs`! If `theirs.tag === "ABSENT"` return `resolution: "CLEAN_DELETE"`, `mergeTag: "THEIRS_DELETED_UNCHANGED"`; else return `resolution: "CLEAN_KEEP"`, `resultKind: theirs.tag`, `resultOid: theirs.oid`, `resultExec: theirs.tag === "BLOB" ? theirs.execBit : false`, `mergeTag: "TAKE_THEIRS_FF"`.',
      '   - Else if `base.tag !== "ABSENT" && theirs.tag !== "ABSENT" && exactSame(base, theirs)`: `theirs` made zero change, so take `ours`! If `ours.tag === "ABSENT"` return `resolution: "CLEAN_DELETE"`, `mergeTag: "OURS_DELETED_UNCHANGED"`; else return `resolution: "CLEAN_KEEP"`, `resultKind: ours.tag`, `resultOid: ours.oid`, `resultExec: ours.tag === "BLOB" ? ours.execBit : false`, `mergeTag: "TAKE_OURS_FF"`.',
      '   - Else if `base.tag === "ABSENT" && theirs.tag === "ABSENT"` (`ours` added): `resolution: "CLEAN_KEEP"`, `resultKind: ours.tag`, `resultOid: ours.oid`, `resultExec: ours.tag === "BLOB" ? ours.execBit : false`, `mergeTag: "ADDED_BY_OURS"`.',
      '   - Else if `base.tag === "ABSENT" && ours.tag === "ABSENT"` (`theirs` added): `resolution: "CLEAN_KEEP"`, `resultKind: theirs.tag`, `resultOid: theirs.oid`, `resultExec: theirs.tag === "BLOB" ? theirs.execBit : false`, `mergeTag: "ADDED_BY_THEIRS"`.',
      '4. True Divergent Modifications (modify/delete, add/add, type-change, or content/mode divergence not matched by Sections 1–3):',
      '   - Modify/Delete Conflict (one of `ours`/`theirs` is `"ABSENT"`, `base.tag !== "ABSENT"`, and the surviving side differs from `base` — including a fast-forwarded submodule vs delete): `-Xours` (`FAVOR_OURS`) and `-Xtheirs` (`FAVOR_THEIRS`) do NOT silently drop modify/delete conflicts; always return `resolution: "CONFLICT_MOD_DEL"`, `conflictStageMask: stdMask`, `mergeTag: "MODIFY_DELETE_CONFLICT"`.',
      '   - Both Sides Non-`ABSENT` (and non-`DIRECTORY`, differing from each other and from `base`):',
      '     * Let `bothBlobs = ours.tag === "BLOB" && theirs.tag === "BLOB"`.',
      '     * Type Mismatch (`!bothBlobs`, e.g. `ours.tag === "SUBMODULE"` and `theirs.tag === "BLOB"`): never text-merged even with `FAVOR_OURS`/`FAVOR_THEIRS` (`resolution: "CONFLICT_TYPE"`, `conflictStageMask: stdMask`, `mergeTag: "MODE_TYPE_CONFLICT"`).',
      '     * Both Sides Are `BLOB` (`bothBlobs === true`, even if `base` was `ABSENT`, `BLOB`, `SYMLINK`, or `SUBMODULE`):',
      '       - Same `oid` (`ours.oid === theirs.oid`) with differing `execBit`: if `base.tag === "BLOB"` and one side kept `base.execBit`, adopt the changed `execBit` (`resolution: "CLEAN_KEEP"`, `resultKind: "BLOB"`, `resultOid: ours.oid`, `resultExec: ours.execBit !== base.execBit ? ours.execBit : theirs.execBit`, `mergeTag: "EXEC_BIT_MERGED"`); else (`base.tag !== "BLOB"`) if `mergeOpts.tag === "FAVOR_OURS"` or `"FAVOR_THEIRS"`, resolve `resultExec` to the favored side (`resolution: "CLEAN_KEEP"`, `resultKind: "BLOB"`, `resultOid: ours.oid`, `resultExec: mergeOpts.tag === "FAVOR_OURS" ? ours.execBit : theirs.execBit`, `mergeTag: "EXEC_FAVOR_RESOLVED"`); else return `resolution: "CONFLICT_MODE"`, `resultKind: "BLOB"`, `conflictStageMask: stdMask`, `mergeTag: "EXEC_ADD_CONFLICT"`.',
      '       - Different `oid` (`ours.oid !== theirs.oid`): first determine `execResolved`: if `ours.execBit === theirs.execBit` -> `ours.execBit`; else if `base.tag === "BLOB"` -> `(ours.execBit !== base.execBit ? ours.execBit : theirs.execBit)`; else if `mergeOpts.tag === "FAVOR_OURS"` -> `ours.execBit`; else if `mergeOpts.tag === "FAVOR_THEIRS"` -> `theirs.execBit`; else `execConflict = true`. If `execConflict` is true (i.e. `base.tag !== "BLOB"`, `ours.execBit !== theirs.execBit`, and `mergeOpts` is `ORT_DEFAULT` or `STRICT_BINARY_NO_AUTO`), return `resolution: "CONFLICT_CONTENT"`, `resultKind: "BLOB"`, `conflictStageMask: stdMask`, `runTextDriver: mergeOpts.tag !== "STRICT_BINARY_NO_AUTO"`, `mergeTag: "ADD_ADD_MODE_AND_CONTENT_CONFLICT"`. Otherwise (`execResolved` determined): if `mergeOpts.tag === "FAVOR_OURS"` return `resolution: "AUTO_FAVORED"`, `resultKind: "BLOB"`, `resultOid: ours.oid`, `resultExec: execResolved`, `runTextDriver: true`, `mergeTag: "TEXT_FAVOR_OURS"`; if `mergeOpts.tag === "FAVOR_THEIRS"` return `resolution: "AUTO_FAVORED"`, `resultKind: "BLOB"`, `resultOid: theirs.oid`, `resultExec: execResolved`, `runTextDriver: true`, `mergeTag: "TEXT_FAVOR_THEIRS"`; if `mergeOpts.tag === "STRICT_BINARY_NO_AUTO"` return `resolution: "CONFLICT_BINARY"`, `resultKind: "BLOB"`, `conflictStageMask: stdMask`, `runTextDriver: false`, `mergeTag: "BINARY_NO_AUTO_MERGE"`; else (`ORT_DEFAULT`) return `resolution: "DELEGATE_3WAY_TEXT"`, `resultKind: "BLOB"`, `resultExec: execResolved`, `conflictStageMask: stdMask`, `runTextDriver: true`, `mergeTag: "INVOKE_LL_MERGE"`.',
    ].join('\n'),
    oracleCode: `function resolveThreeWayTreeEntry(entry) {
      const { base, ours, theirs, mergeOpts } = entry;
      const exactSame = (x, y) => x.tag === y.tag && x.oid === y.oid && (x.tag !== 'BLOB' || x.execBit === y.execBit);
      const baseBit = base.tag !== 'ABSENT' && base.tag !== 'DIRECTORY' ? 1 : 0;
      const oursBit = ours.tag !== 'ABSENT' && ours.tag !== 'DIRECTORY' ? 2 : 0;
      const theirsBit = theirs.tag !== 'ABSENT' && theirs.tag !== 'DIRECTORY' ? 4 : 0;
      const stdMask = baseBit | oursBit | theirsBit;
      const dfSplit =
        (ours.tag === 'DIRECTORY' && theirs.tag !== 'DIRECTORY' && theirs.tag !== 'ABSENT') ||
        (theirs.tag === 'DIRECTORY' && ours.tag !== 'DIRECTORY' && ours.tag !== 'ABSENT');

      const make = (o) => ({
        resolution: o.resolution,
        resultKind: o.resultKind ?? null,
        resultOid: o.resultOid ?? null,
        resultExec: o.resultExec ?? false,
        conflictStageMask: o.conflictStageMask ?? 0,
        runTextDriver: o.runTextDriver ?? false,
        dirFileRenameSplit: dfSplit,
        mergeTag: o.mergeTag,
      });

      if (ours.tag === 'DIRECTORY' || theirs.tag === 'DIRECTORY') {
        if (ours.tag === 'DIRECTORY' && theirs.tag === 'DIRECTORY') {
          return make({ resolution: 'CLEAN_TREE', resultKind: 'DIRECTORY', mergeTag: 'BOTH_DIRS_RECURSE' });
        }
        const other = ours.tag === 'DIRECTORY' ? theirs : ours;
        if (other.tag === 'ABSENT') {
          if (base.tag === 'ABSENT') {
            return make({ resolution: 'CLEAN_KEEP', resultKind: 'DIRECTORY', mergeTag: 'DIR_ADDED_ONE_SIDE' });
          }
          return make({ resolution: 'CONFLICT_DIR_DELETE', resultKind: 'DIRECTORY', conflictStageMask: stdMask, mergeTag: 'DELETE_VS_DIR_CONFLICT' });
        }
        return make({ resolution: 'CONFLICT_DIR_FILE', resultKind: 'DIRECTORY', conflictStageMask: stdMask, mergeTag: 'DIR_FILE_COLLISION' });
      }

      if (ours.tag === 'ABSENT' && theirs.tag === 'ABSENT') {
        return make({ resolution: 'CLEAN_DELETE', mergeTag: base.tag === 'ABSENT' ? 'NOOP_ABSENT' : 'BOTH_DELETED' });
      }

      if (ours.tag !== 'ABSENT' && theirs.tag !== 'ABSENT' && exactSame(ours, theirs)) {
        return make({ resolution: 'CLEAN_KEEP', resultKind: ours.tag, resultOid: ours.oid, resultExec: ours.tag === 'BLOB' ? ours.execBit : false, mergeTag: 'COINCIDENT_IDENTICAL' });
      }
      if (base.tag !== 'ABSENT' && ours.tag !== 'ABSENT' && exactSame(base, ours)) {
        if (theirs.tag === 'ABSENT') return make({ resolution: 'CLEAN_DELETE', mergeTag: 'THEIRS_DELETED_UNCHANGED' });
        return make({ resolution: 'CLEAN_KEEP', resultKind: theirs.tag, resultOid: theirs.oid, resultExec: theirs.tag === 'BLOB' ? theirs.execBit : false, mergeTag: 'TAKE_THEIRS_FF' });
      }
      if (base.tag !== 'ABSENT' && theirs.tag !== 'ABSENT' && exactSame(base, theirs)) {
        if (ours.tag === 'ABSENT') return make({ resolution: 'CLEAN_DELETE', mergeTag: 'OURS_DELETED_UNCHANGED' });
        return make({ resolution: 'CLEAN_KEEP', resultKind: ours.tag, resultOid: ours.oid, resultExec: ours.tag === 'BLOB' ? ours.execBit : false, mergeTag: 'TAKE_OURS_FF' });
      }
      if (base.tag === 'ABSENT' && theirs.tag === 'ABSENT') {
        return make({ resolution: 'CLEAN_KEEP', resultKind: ours.tag, resultOid: ours.oid, resultExec: ours.tag === 'BLOB' ? ours.execBit : false, mergeTag: 'ADDED_BY_OURS' });
      }
      if (base.tag === 'ABSENT' && ours.tag === 'ABSENT') {
        return make({ resolution: 'CLEAN_KEEP', resultKind: theirs.tag, resultOid: theirs.oid, resultExec: theirs.tag === 'BLOB' ? theirs.execBit : false, mergeTag: 'ADDED_BY_THEIRS' });
      }

      if (ours.tag === 'ABSENT' || theirs.tag === 'ABSENT') {
        return make({ resolution: 'CONFLICT_MOD_DEL', conflictStageMask: stdMask, mergeTag: 'MODIFY_DELETE_CONFLICT' });
      }

      if (ours.tag !== 'BLOB' || theirs.tag !== 'BLOB') {
        return make({ resolution: 'CONFLICT_TYPE', conflictStageMask: stdMask, mergeTag: 'MODE_TYPE_CONFLICT' });
      }

      if (ours.oid === theirs.oid) {
        if (base.tag === 'BLOB') {
          const ex = ours.execBit !== base.execBit ? ours.execBit : theirs.execBit;
          return make({ resolution: 'CLEAN_KEEP', resultKind: 'BLOB', resultOid: ours.oid, resultExec: ex, mergeTag: 'EXEC_BIT_MERGED' });
        }
        if (mergeOpts.tag === 'FAVOR_OURS' || mergeOpts.tag === 'FAVOR_THEIRS') {
          const ex = mergeOpts.tag === 'FAVOR_OURS' ? ours.execBit : theirs.execBit;
          return make({ resolution: 'CLEAN_KEEP', resultKind: 'BLOB', resultOid: ours.oid, resultExec: ex, mergeTag: 'EXEC_FAVOR_RESOLVED' });
        }
        return make({ resolution: 'CONFLICT_MODE', resultKind: 'BLOB', conflictStageMask: stdMask, mergeTag: 'EXEC_ADD_CONFLICT' });
      }

      let execResolved = null;
      if (ours.execBit === theirs.execBit) execResolved = ours.execBit;
      else if (base.tag === 'BLOB') execResolved = ours.execBit !== base.execBit ? ours.execBit : theirs.execBit;
      else if (mergeOpts.tag === 'FAVOR_OURS') execResolved = ours.execBit;
      else if (mergeOpts.tag === 'FAVOR_THEIRS') execResolved = theirs.execBit;

      if (execResolved === null) {
        return make({
          resolution: 'CONFLICT_CONTENT',
          resultKind: 'BLOB',
          conflictStageMask: stdMask,
          runTextDriver: mergeOpts.tag !== 'STRICT_BINARY_NO_AUTO',
          mergeTag: 'ADD_ADD_MODE_AND_CONTENT_CONFLICT',
        });
      }

      if (mergeOpts.tag === 'FAVOR_OURS') {
        return make({ resolution: 'AUTO_FAVORED', resultKind: 'BLOB', resultOid: ours.oid, resultExec: execResolved, runTextDriver: true, mergeTag: 'TEXT_FAVOR_OURS' });
      }
      if (mergeOpts.tag === 'FAVOR_THEIRS') {
        return make({ resolution: 'AUTO_FAVORED', resultKind: 'BLOB', resultOid: theirs.oid, resultExec: execResolved, runTextDriver: true, mergeTag: 'TEXT_FAVOR_THEIRS' });
      }
      if (mergeOpts.tag === 'STRICT_BINARY_NO_AUTO') {
        return make({ resolution: 'CONFLICT_BINARY', resultKind: 'BLOB', conflictStageMask: stdMask, runTextDriver: false, mergeTag: 'BINARY_NO_AUTO_MERGE' });
      }
      return make({ resolution: 'DELEGATE_3WAY_TEXT', resultKind: 'BLOB', resultExec: execResolved, conflictStageMask: stdMask, runTextDriver: true, mergeTag: 'INVOKE_LL_MERGE' });
    }`,
    naiveCode: `function resolveThreeWayTreeEntry(entry) {
      if (entry.mergeOpts.tag === 'FAVOR_OURS' && entry.ours.tag !== 'ABSENT') {
        return { resolution: 'AUTO_FAVORED', resultKind: entry.ours.tag, resultOid: entry.ours.oid || null, resultExec: false, conflictStageMask: 0, runTextDriver: true, dirFileRenameSplit: false, mergeTag: 'TEXT_FAVOR_OURS' };
      }
      return { resolution: 'CLEAN_DELETE', resultKind: null, resultOid: null, resultExec: false, conflictStageMask: 0, runTextDriver: false, dirFileRenameSplit: false, mergeTag: 'NOOP_ABSENT' };
    }`,
  },

  // ---------------------------------------------------------------------------
  // Task 10: WebRTC ICE Candidate Pair Nominator & TURN Selector (`webrtc-ice-pair-nominator`)
  // 4 tagged-union axes: 5 * 4 * 5 * 4 = 400 cells, 8 output keys.
  // ---------------------------------------------------------------------------
  {
    id: 'webrtc-ice-pair-nominator',
    fnName: 'nominateIceCandidatePair',
    axes: {
      local: [
        { tag: 'HOST', ipv6: false },
        { tag: 'HOST', ipv6: true },
        { tag: 'SRFLX', ipv6: false },
        { tag: 'RELAY_UDP', ipv6: false },
        { tag: 'RELAY_TCP_TLS', ipv6: false },
      ],
      remote: [
        { tag: 'HOST', ipv6: false },
        { tag: 'HOST', ipv6: true },
        { tag: 'SRFLX', ipv6: false },
        { tag: 'RELAY', ipv6: false },
      ],
      pathCheck: [
        { tag: 'SUCCEEDED', rttMs: 25 },
        { tag: 'SUCCEEDED', rttMs: 260 },
        { tag: 'IN_PROGRESS' },
        { tag: 'FAILED_TIMEOUT' },
        { tag: 'ROLE_CONFLICT_487' },
      ],
      policy: [
        { tag: 'ALL_TRANSPORTS', aggressiveNomination: false },
        { tag: 'ALL_TRANSPORTS', aggressiveNomination: true },
        { tag: 'RELAY_ONLY_PRIVACY' },
        { tag: 'MDNS_OBFUSCATED_HOST' },
      ],
    },
    requiredKeys: [
      'decision',
      'useCandidateFlag',
      'priorityScore',
      'isRelayed',
      'swapIceRole',
      'keepaliveIntervalMs',
      'privacyBlocked',
      'iceReason',
    ],
    spec: [
      'Implement `nominateIceCandidatePair(pair)` in JavaScript where `pair` is `{ local, remote, pathCheck, policy }` over four discriminated-union variant objects:',
      '- `local`: `{ tag: "HOST", ipv6: boolean } | { tag: "SRFLX", ipv6: boolean } | { tag: "RELAY_UDP", ipv6: boolean } | { tag: "RELAY_TCP_TLS", ipv6: boolean }`',
      '- `remote`: `{ tag: "HOST", ipv6: boolean } | { tag: "SRFLX", ipv6: boolean } | { tag: "RELAY", ipv6: boolean }`',
      '- `pathCheck`: `{ tag: "SUCCEEDED", rttMs: number } | { tag: "IN_PROGRESS" } | { tag: "FAILED_TIMEOUT" } | { tag: "ROLE_CONFLICT_487" }`',
      '- `policy`: `{ tag: "ALL_TRANSPORTS", aggressiveNomination: boolean } | { tag: "RELAY_ONLY_PRIVACY" } | { tag: "MDNS_OBFUSCATED_HOST" }`',
      '',
      'Output Record Schema (every returned object MUST include all 8 keys with zero `undefined` values; defaults unless set are `useCandidateFlag: false`, `priorityScore: 0`, `isRelayed: false`, `swapIceRole: false`, `keepaliveIntervalMs: 0`, `privacyBlocked: false`):',
      '`{ decision, useCandidateFlag, priorityScore, isRelayed, swapIceRole, keepaliveIntervalMs, privacyBlocked, iceReason }`.',
      'Cross-cutting invariant on EVERY returned object: `isRelayed` MUST be `true` whenever `local.tag === "RELAY_UDP" || local.tag === "RELAY_TCP_TLS" || remote.tag === "RELAY"`, and `false` otherwise.',
      '',
      'RFC-8445 ICE Pair Evaluation Rules:',
      '1. Address-Family Compatibility (`local.ipv6 !== remote.ipv6`):',
      '   - Mixed IPv4/IPv6 pairs cannot form a direct socket EXCEPT when `local.tag === "RELAY_UDP" || local.tag === "RELAY_TCP_TLS"` (where the TURN server allocates a dual-stack relay endpoint matching `remote.ipv6`). Therefore, whenever `local.ipv6 !== remote.ipv6` AND `local.tag !== "RELAY_UDP" && local.tag !== "RELAY_TCP_TLS"`, immediately prune (`decision: "PRUNE_AF_MISMATCH"`, `iceReason: "AF_FAMILY_INCOMPATIBLE"`), superseding all policy and pathCheck states!',
      '2. Privacy & mDNS Transport Filters (for AF-compatible pairs):',
      '   - `RELAY_ONLY_PRIVACY`: Local `HOST` and `SRFLX` candidates MUST NEVER leak local/NAT IPs (even if `remote.tag === "RELAY"`!): whenever `policy.tag === "RELAY_ONLY_PRIVACY"` and `local.tag !== "RELAY_UDP" && local.tag !== "RELAY_TCP_TLS"`, block (`decision: "BLOCK_POLICY"`, `privacyBlocked: true`, `iceReason: "RELAY_ONLY_LOCAL_LEAK_BLOCKED"`).',
      '   - `MDNS_OBFUSCATED_HOST`: Blocks IPv6 local host candidates (`local.tag === "HOST" && local.ipv6 === true`) whenever `remote.tag !== "HOST"` (`decision: "BLOCK_POLICY"`, `privacyBlocked: true`, `iceReason: "MDNS_IPV6_HOST_STRIPPED"`), while permitting `local.tag === "HOST" && local.ipv6 === true && remote.tag === "HOST"` via link-local mDNS resolution.',
      '3. STUN Connectivity Check States (`pathCheck`, for pairs passing Sections 1–2):',
      '   - `ROLE_CONFLICT_487`: Do not fail the pair; trigger role swap and retry (`decision: "RETRY_ROLE_SWAP"`, `swapIceRole: true`, `keepaliveIntervalMs: 500`, `iceReason: "STUN_487_ROLE_SWAP"`).',
      '   - `FAILED_TIMEOUT`: Mark pair failed (`decision: "FAIL_PAIR"`, `iceReason: "STUN_CHECK_TIMEOUT"`).',
      '   - `IN_PROGRESS`: If `policy.tag === "ALL_TRANSPORTS" && policy.aggressiveNomination === true` and `local.tag !== "RELAY_TCP_TLS"`, send speculative aggressive flag (`decision: "WAIT_CHECK"`, `useCandidateFlag: true`, `keepaliveIntervalMs: 1000`, `iceReason: "AGGRESSIVE_INFLIGHT_CHECK"`); otherwise wait (`decision: "WAIT_CHECK"`, `useCandidateFlag: false`, `keepaliveIntervalMs: 1000`, `iceReason: "REGULAR_INFLIGHT_CHECK"`).',
      '4. Succeeded Connectivity Checks (`pathCheck.tag === "SUCCEEDED"`, pairs passing Sections 1–2):',
      '   - Compute base type score `localScore`: `HOST = 120`, `SRFLX = 100`, `RELAY_UDP = 60`, `RELAY_TCP_TLS = 40`. Add `remoteScore`: `HOST = 30`, `SRFLX = 20`, `RELAY = 10`. Add `+5` IPv6 bonus if `local.ipv6 && remote.ipv6`. Subtract latency penalty `pathCheck.rttMs >= 200 ? 25 : 0` to obtain `priorityScore`.',
      '   - High-Latency TCP-TLS Relay Demotion: If `local.tag === "RELAY_TCP_TLS" && pathCheck.rttMs >= 200` and `policy.tag !== "RELAY_ONLY_PRIVACY"`, keep strictly as warm backup without nominating (`decision: "STANDBY_BACKUP"`, `useCandidateFlag: false`, `priorityScore`, `keepaliveIntervalMs: 15000`, `iceReason: "TLS_HIGH_RTT_STANDBY"`).',
      '   - Otherwise nominate the pair (`decision: "NOMINATE_SELECTED"`, `useCandidateFlag: true`, `priorityScore`, `keepaliveIntervalMs: isRelayed ? 15000 : 5000`, `iceReason: isRelayed ? "NOMINATED_RELAY_PATH" : "NOMINATED_DIRECT_PATH"`).',
    ].join('\n'),
    oracleCode: `function nominateIceCandidatePair(pair) {
      const { local, remote, pathCheck, policy } = pair;
      const relayed = local.tag === 'RELAY_UDP' || local.tag === 'RELAY_TCP_TLS' || remote.tag === 'RELAY';
      const make = (o) => ({
        decision: o.decision,
        useCandidateFlag: o.useCandidateFlag ?? false,
        priorityScore: o.priorityScore ?? 0,
        isRelayed: relayed,
        swapIceRole: o.swapIceRole ?? false,
        keepaliveIntervalMs: o.keepaliveIntervalMs ?? 0,
        privacyBlocked: o.privacyBlocked ?? false,
        iceReason: o.iceReason,
      });

      const localIsTurn = local.tag === 'RELAY_UDP' || local.tag === 'RELAY_TCP_TLS';
      if (local.ipv6 !== remote.ipv6 && !localIsTurn) {
        return make({ decision: 'PRUNE_AF_MISMATCH', iceReason: 'AF_FAMILY_INCOMPATIBLE' });
      }

      if (policy.tag === 'RELAY_ONLY_PRIVACY' && !localIsTurn) {
        return make({ decision: 'BLOCK_POLICY', privacyBlocked: true, iceReason: 'RELAY_ONLY_LOCAL_LEAK_BLOCKED' });
      }

      if (policy.tag === 'MDNS_OBFUSCATED_HOST' && local.tag === 'HOST' && local.ipv6 && remote.tag !== 'HOST') {
        return make({ decision: 'BLOCK_POLICY', privacyBlocked: true, iceReason: 'MDNS_IPV6_HOST_STRIPPED' });
      }

      if (pathCheck.tag === 'ROLE_CONFLICT_487') {
        return make({ decision: 'RETRY_ROLE_SWAP', swapIceRole: true, keepaliveIntervalMs: 500, iceReason: 'STUN_487_ROLE_SWAP' });
      }
      if (pathCheck.tag === 'FAILED_TIMEOUT') {
        return make({ decision: 'FAIL_PAIR', iceReason: 'STUN_CHECK_TIMEOUT' });
      }
      if (pathCheck.tag === 'IN_PROGRESS') {
        if (policy.tag === 'ALL_TRANSPORTS' && policy.aggressiveNomination && local.tag !== 'RELAY_TCP_TLS') {
          return make({ decision: 'WAIT_CHECK', useCandidateFlag: true, keepaliveIntervalMs: 1000, iceReason: 'AGGRESSIVE_INFLIGHT_CHECK' });
        }
        return make({ decision: 'WAIT_CHECK', useCandidateFlag: false, keepaliveIntervalMs: 1000, iceReason: 'REGULAR_INFLIGHT_CHECK' });
      }

      const lMap = { HOST: 120, SRFLX: 100, RELAY_UDP: 60, RELAY_TCP_TLS: 40 };
      const rMap = { HOST: 30, SRFLX: 20, RELAY: 10 };
      let score = lMap[local.tag] + rMap[remote.tag];
      if (local.ipv6 && remote.ipv6) score += 5;
      if (pathCheck.rttMs >= 200) score -= 25;

      if (local.tag === 'RELAY_TCP_TLS' && pathCheck.rttMs >= 200 && policy.tag !== 'RELAY_ONLY_PRIVACY') {
        return make({ decision: 'STANDBY_BACKUP', useCandidateFlag: false, priorityScore: score, keepaliveIntervalMs: 15000, iceReason: 'TLS_HIGH_RTT_STANDBY' });
      }
      return make({
        decision: 'NOMINATE_SELECTED',
        useCandidateFlag: true,
        priorityScore: score,
        keepaliveIntervalMs: relayed ? 15000 : 5000,
        iceReason: relayed ? 'NOMINATED_RELAY_PATH' : 'NOMINATED_DIRECT_PATH',
      });
    }`,
    naiveCode: `function nominateIceCandidatePair(pair) {
      if (pair.policy.tag === 'RELAY_ONLY_PRIVACY') {
        return { decision: 'BLOCK_POLICY', useCandidateFlag: false, priorityScore: 0, isRelayed: false, swapIceRole: false, keepaliveIntervalMs: 0, privacyBlocked: true, iceReason: 'RELAY_ONLY_LOCAL_LEAK_BLOCKED' };
      }
      return { decision: 'NOMINATE_SELECTED', useCandidateFlag: true, priorityScore: 150, isRelayed: false, swapIceRole: false, keepaliveIntervalMs: 5000, privacyBlocked: false, iceReason: 'NOMINATED_DIRECT_PATH' };
    }`,
  },
];
