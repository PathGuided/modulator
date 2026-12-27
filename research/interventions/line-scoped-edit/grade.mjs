export function exact(expected, files) {
  return Object.keys(expected).length === Object.keys(files).length &&
    Object.entries(expected).every(([path, text]) => files[path] === text);
}
