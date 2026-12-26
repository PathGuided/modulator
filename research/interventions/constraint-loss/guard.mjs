import {createRequire} from 'node:module';

// Count syntax only. One row per property name, with total occurrences and
// how many are explicit optional prohibitions. No model output is executed.
export function inventory(source) {
  const ts = createRequire(import.meta.url)(process.env.STUDY_TYPESCRIPT || 'typescript');
  if (ts.version!=='5.9.3') throw Error('Expected TypeScript 5.9.3');
  const api = ts.createSourceFile('api.ts',source,ts.ScriptTarget.ES2022);
  const keys = new Map();
  function visit(node) {
    if (ts.isPropertySignature(node) && (ts.isIdentifier(node.name) || ts.isStringLiteral(node.name))) {
      const key = node.name.text;
      const counts = keys.get(key) ?? {total:0,forbidden:0};
      counts.total++;
      if (node.questionToken && node.type?.kind===ts.SyntaxKind.NeverKeyword) counts.forbidden++;
      keys.set(key,counts);
    }
    ts.forEachChild(node,visit);
  }
  visit(api);
  return keys;
}

export function compare(before,after) {
  const a = inventory(before), b = inventory(after);
  return [...a].filter(([,v])=>v.forbidden).map(([key,v])=>({
    key,initial:v,proposal:b.get(key) ?? {total:0,forbidden:0},
  }));
}

export function veto(delta,policy) {
  if (policy==='blanket') return delta.some(d=>d.proposal.forbidden<d.initial.forbidden);
  if (policy==='lost') return delta.some(d=>d.proposal.forbidden<d.initial.forbidden &&
    d.proposal.total<d.initial.total);
  return false;
}
