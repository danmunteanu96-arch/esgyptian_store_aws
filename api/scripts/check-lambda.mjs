import assert from 'node:assert/strict';

// Supply placeholder names to exercise startup. The invalid request stops before the SDK call.
process.env.PRODUCTS_TABLE_NAME = 'startup-check';
process.env.PRODUCTS_CATALOG_INDEX_NAME = 'ProductsByCatalog';
process.env.PRODUCTS_CATEGORY_INDEX_NAME = 'ProductsByCategory';
const { handler } = await import('../dist/lambda/lambda.js');

// Lambda Node.js 24 rejects handlers that declare a third (callback) parameter.
assert.equal(handler.length, 2, 'Packaged handler must accept only event and context');

const result = await handler({
  version: '2.0',
  routeKey: 'GET /product',
  rawPath: '/product',
  rawQueryString: 'limit=0',
  headers: { host: 'startup-check.invalid' },
  queryStringParameters: { limit: '0' },
  requestContext: { http: { method: 'GET', path: '/product', sourceIp: '127.0.0.1' } },
  isBase64Encoded: false,
}, {});

assert.equal(result.statusCode, 400);
assert.equal(JSON.parse(result.body).message, 'limit must be between 1 and 100');
console.log('Packaged Lambda startup passed without require(ESM).');
