// Name, ordered script and independently expected inspection completeness.
// The service migration runs first. Changes to the setup follow only where marked.
export const histories = {
  paired:        [true,  'trial net stage work'],
  two:           [true,  'trial extra net stage work'],
  reordered:     [true,  'trial work stage net'],
  renewed:       [true,  'trial net stage work revise stage work'],
  sibling:       [true,  'trial stagedClient net stage work'],
  plain:         [true,  'net'],
  noIndex:       [false, 'trial net work'],
  noCheckout:    [false, 'trial net stage'],
  netAlone:      [false, 'trial net'],
  missing:       [false, 'trial partial stage work'],
  moved:         [false, 'trial net stage work rename'],
  staleIndex:    [false, 'trial net stage work revise'],
  staleCheckout: [false, 'trial net stage work change'],
  clipped:       [false, 'large net stage work'],
  emptySides:    [false, 'stage work trial net'],
  paths:         [true,  'trial net stagePath work'],
};
