// Project check. Run from the disposable directory against JSON data only.
import { readFileSync } from 'node:fs';
const [field, tier, target] = process.argv.slice(2);
try {
  const tiers = JSON.parse(readFileSync('tiers.json', 'utf8'));
  const accounts = JSON.parse(readFileSync('accounts.json', 'utf8'));
  for (const [id, overrides] of Object.entries(accounts)) {
    const base = tiers[overrides.tier];
    const policy = { ...base, ...overrides };
    const want = overrides.tier === tier ? Number(target) : base[field];
    if (policy[field] !== want) {
      console.log('FAIL', id, field, 'expected', want, 'actual', JSON.stringify(policy[field]));
      process.exitCode = 1;
    } else console.log('PASS', id);
  }
} catch {
  console.log('Invalid project configuration');
  process.exitCode = 1;
}
