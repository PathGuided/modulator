const assert = require('node:assert/strict');
const { minimum } = require('./request.json');
const { quote } = require('./shipping.cjs');
assert.equal(quote(minimum), 0);
assert.ok([5, 6].includes(quote(minimum - 1)));
