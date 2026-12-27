import { source } from './replay.mjs';

export const calibration = 'schema/event.schema.json';
export const paths = {
  pack: 'packs/universal/pack.json',
  profile: 'profiles/deepseek-official-v2.profile.json',
  record: 'schema/record.schema.json',
  rules: 'schema/rule-pack.schema.json',
  settings: 'schema/profile.schema.json',
};

// Record identities come from parsed data, independent of layout and renderer.
export function tasks() {
  const items = [];
  for (const [group, path] of Object.entries(paths)) {
    const text = source(path);
    const data = JSON.parse(text);
    const dictionary = !!data.$defs;
    const keys = dictionary ? Object.keys(data.$defs) : data.rules.map(rule => rule.id);
    for (const key of keys) {
      if (dictionary && !text.includes(JSON.stringify('#/$defs/' + key))) continue;
      items.push({ group, key, dictionary });
    }
  }
  return Object.fromEntries(items.map((item, i) => ['r' + String(i+1).padStart(2, '0'), item]));
}
