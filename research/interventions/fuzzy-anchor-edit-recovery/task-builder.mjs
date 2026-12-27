// Helper to assemble realistic 9-file (~700-line) ESM workspaces with 12 sibling exports
// per primary service module (placing target functions at lines 185..245) and 3 verified
// multi-file negative-control mutant patches per task for Study BA-1.
import { normalizePosix } from './runtime.mjs';

export function generateDomainSiblingExports(domainPrefix, errorClass, names) {
  const blocks = [];
  for (let i = 0; i < names.length; i++) {
    const fn = names[i];
    const scale = 10 + i * 7;
    blocks.push(`export function ${fn}(records, multiplier = 1) {
  if (!Array.isArray(records)) {
    throw new ${errorClass}('${domainPrefix}_INVALID_RECORDS');
  }
  let total = 0;
  let active = 0;
  for (let idx = 0; idx < records.length; idx++) {
    const item = records[idx];
    if (item && item.disabled !== true) {
      const w = Number.isFinite(item.weight) ? item.weight : 1;
      total += w * multiplier;
      active += 1;
    }
  }
  return { metric: '${fn}', total: total * ${scale}, active, capacity: records.length };
}`);
  }
  return blocks.join('\n\n');
}

export function generateValidatorRulesPrefix(ruleBaseName, count = 40) {
  const blocks = [];
  for (let i = 1; i <= count; i++) {
    blocks.push(`export function ${ruleBaseName}${i}(token) {
  if (typeof token !== 'string') return false;
  return token.trim().length >= ${(i % 5) + 1};
}`);
  }
  return blocks.join('\n\n');
}

export function cloneFilesMap(objOrMap) {
  if (objOrMap instanceof Map) return new Map(objOrMap);
  return new Map(Object.entries(objOrMap).map(([k, v]) => [normalizePosix(k), String(v).replace(/\r\n?/g, '\n')]));
}
