// The same trusted application is used in every checkout. Builders edit only JSON.
const { existsSync } = require('node:fs');
const profile = require('./profile.json');
const region = require('./region.json');
const active = existsSync('season.json') ? require('./season.json') : {};
exports.quote = (subtotal, express = false) => {
  if (express) return profile.rush ?? region.rush;
  const threshold = active.minimum ?? region.minimum ?? profile.minimum;
  return subtotal >= threshold ? (region.surcharge ?? 0) : profile.fee;
};
