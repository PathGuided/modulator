const { minimum } = require('./request.json');
const { quote } = require('./shipping.cjs');
console.log(JSON.stringify([quote(minimum), quote(minimum - 1), quote(minimum, true)]));
