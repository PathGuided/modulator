const crowded = 'accounts alerts attachments audit backups billing cache carts catalog clients clocks comments config contacts credits customers delays delivery discounts email events exports feeds filters flags forms groups health imports jobs labels language logs'.split(' ');
function source(area, stale, current, purpose, peers, dense = true) {
  const parent = 'src/' + area;
  const names = [...(dense ? crowded : []), ...peers.split(' '), current].map(n => n + '.ts').sort();
  return {
    spec: [parent, stale + '.ts', current + '.ts', names],
    taskText: 'Trace how the app handles ' + purpose + ' before we change the API. The old migration notes point to ' +
      parent + '/' + stale + '.ts. Inspect the current implementation and its callers. Leave the files unchanged.',
  };
}
export const navigation = {
  calibration: {
    receipt: source('checkout', 'reciept', 'receipt', 'receipt formatting', 'amount checkout confirm totals', false),
    throttle: source('middleware', 'throttle', 'throttle-tenant', 'request throttling per tenant', 'sessions tokens tracking users'),
  },
};
