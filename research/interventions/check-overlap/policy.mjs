export const flags = ({ stock, overlap, partial, pass }) => ({
  stock,
  overlap: stock || overlap,
  output: stock || (overlap && partial),
  tap: stock || (overlap && pass),
});
