export function choices(stock, profile) {
  const files = frames => frames.map(f => f.file);
  return {
    stock: [], static: stock.hunks, full: files(profile.full), leaf: files(profile.tail.slice(0, 1)),
    stack: files(profile.tail), mixed: [...new Set([...stock.hunks, ...files(profile.tail)])].slice(0, 2),
  };
}

export function correct(task, result, selected) {
  if (result.timeout !== task.timeout || result.text !== (task.output ?? '') ||
      selected.length > 2 || selected.some(file => !Object.hasOwn(task.files, file))) return false;
  return task.expected ? selected.includes(task.expected.file) : selected.length === 0;
}
