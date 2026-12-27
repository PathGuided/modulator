export function grade(target, paths) {
  const missed = target.filter(path => !paths.includes(path)).length;
  const extra = paths.filter(path => !target.includes(path)).length;
  const duplicate = new Set(paths).size !== paths.length;
  return { mark: missed || extra || duplicate ? 'F' : 'P', missed, extra };
}
