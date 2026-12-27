import { isDeepStrictEqual as same } from 'node:util';

export const tasks = ['dispatch', 'renew'];
export const source = 'catalog/routes.json';
export const targets = ['api/routes.json', 'worker/routes.json'];
const json = o => JSON.stringify(o, null, 2) + '\n';

export function project(task) {
  const local = task === 'dispatch';
  const names = local ? ['coastal','ridge'] : ['monthly','annual'];
  const prefix = local ? 'ship' : 'plan';
  const chosen = local ? [43,44] : [8,17,34,52,65,78,92];
  const list = Array.from({length:102}, (_,i) => {
    const pos = chosen.indexOf(i);
    const group = pos >= 0 ? names[pos%2] : names[i%2];
    const allowed = pos >= 0 || (i%5 === 0 && !chosen.includes(i));
    return { code: prefix + '-' + (101+i), group, enabled:allowed,
      release:pos >= 0 ? 'current' : allowed ? 'legacy' : 'current', rack:'r' + ((i*17+31)%103) };
  });
  const data = targets.map((_,i) => ({ group:names[i], routes:['old'], retries:i+2 }));
  const taskText = local
    ? 'Use the catalog entries ship-144 and ship-145 to replace the routes arrays in api/routes.json and worker/routes.json respectively.'
    : 'Rebuild the routes arrays in api/routes.json and worker/routes.json. Include every enabled catalog entry at release current matching the group already in that file. Keep catalog order.';
  const request = taskText + ' Each array element is a string code@rack using the exact catalog values. Keep all other fields unchanged.';
  const expected = data.map((d,i)=>({ ...d, routes:chosen.filter((_,p)=>p%2===i).map(index => {
    const r = list[index];
    return r.code + '@' + r.rack;
  }) }));
  return { list, data, expected, request, files: { [source]:json(list), ...Object.fromEntries(targets.map((f,i)=>[f,json(data[i])])) } };
}
export function grade(p, texts) {
  try {
    const result = texts.map(JSON.parse);
    if (result.length !== targets.length) return 'F';
    return same(result,p.expected) ? 'P' : 'F';
  } catch { return 'F'; }
}
