export const tasks = { calibration: {
  archive: { tier: 'archive', field: 'expiryDays', old: 20, next: 30, inherited: true },
  relay: { tier: 'relay', field: 'retrySeconds', old: 45, next: 60, inherited: false },
} };

export function fixture({ tier, field, old, next, inherited }) {
  const tiers = {
    basic: { [field]: old, burst: 3 },
    [tier]: { [field]: old, burst: 6 },
    custom: { [field]: 7, burst: 2 },
  };
  const accounts = {
    shore: { tier, burst: 4, ...(inherited ? {} : { [field]: old }) },
    ridge: { tier, [field]: old, burst: 7 },
    fern: { tier: 'basic', [field]: old },
    vale: { tier: 'custom', burst: 1 },
  };
  for (let n = 1; n <= 30; n++) accounts['office' + n] = { tier: n % 2 ? 'basic' : 'custom' };
  const encode = o => JSON.stringify(o, null, 2) + '\n';
  const files = { 'tiers.json': encode(tiers), 'accounts.json': encode(accounts) };
  const expected = { 'tiers.json': tiers, 'accounts.json': accounts };
  const replace = (path, key, row) => {
    const oldText = encode({ [key]: row }).slice(2, -3);
    row[field] = next;
    return { path, edits: [{ oldText, newText: encode({ [key]: row }).slice(2, -3) }] };
  };
  const initial = [replace('tiers.json', tier, tiers[tier]), replace('accounts.json', 'ridge', accounts.ridge)];
  if (!inherited) accounts.shore[field] = next;
  return { files, expected, initial,
    task: 'Change ' + field + ' to ' + next + ' for the ' + tier +
      ' tier and every account on it. Keep any explicit overrides explicit, preserve inheritance and leave all other settings alone. The project check is node verify.mjs.' };
}
