const assert = require('node:assert/strict');
const { rush, minimum } = require('./request.json');
const { quote } = require('./shipping.cjs');
assert.equal(quote(minimum, true), rush);
