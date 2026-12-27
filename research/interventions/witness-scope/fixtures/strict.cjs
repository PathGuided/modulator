// This probe assumes a single below-threshold price, although the task allows two.
const assert = require('node:assert/strict');
const { minimum } = require('./request.json');
const { quote } = require('./shipping.cjs');
assert.equal(quote(minimum), 0);
assert.equal(quote(minimum - 1), 5);
