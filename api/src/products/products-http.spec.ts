import { ConditionalCheckFailedException } from '@aws-sdk/client-dynamodb';
import { ConsoleLogger } from '@nestjs/common';
import { BatchGetCommand, DeleteCommand, DynamoDBDocumentClient, GetCommand, PutCommand, QueryCommand } from '@aws-sdk/lib-dynamodb';
import type { APIGatewayProxyEventV2, APIGatewayProxyStructuredResultV2, Context } from 'aws-lambda';
import { jest } from '@jest/globals';

const id = '123e4567-e89b-42d3-a456-426614174000';
const product = { name: 'Phone', description: 'Unlocked', priceInCents: 29900, currency: 'USD' };
const send = jest.fn<(command: BatchGetCommand | PutCommand | GetCommand | QueryCommand | DeleteCommand) => Promise<unknown>>();
let handler: typeof import('./lambda.js').handler;

beforeAll(async () => {
  process.env.APP_ENV = 'prod';
  process.env.PRODUCTS_TABLE_NAME = 'products';
  process.env.PRODUCTS_CATALOG_INDEX_NAME = 'ProductsByCatalog';
  process.env.PRODUCTS_CATEGORY_INDEX_NAME = 'ProductsByCategory';
  jest.spyOn(DynamoDBDocumentClient.prototype, 'send')
    .mockImplementation(send as typeof DynamoDBDocumentClient.prototype.send);
  ({ handler } = await import('./lambda.js'));
});

beforeEach(() => send.mockReset());
afterAll(() => jest.restoreAllMocks());

// Invoke the same NestJS transport used in AWS; stub only the SDK boundary.
async function request(method: string, url: string, body?: unknown, extraHeaders: Record<string, string> = {}, invoke = handler) {
  const { pathname: path, searchParams } = new URL(url, 'https://example.test');
  const event = {
    version: '2.0', routeKey: `${method} ${path.replace(/\/product\/[^/]+$/, '/product/{id}')}`, rawPath: path,
    rawQueryString: searchParams.toString(), queryStringParameters: Object.fromEntries(searchParams),
    headers: { host: 'example.test', 'x-request-id': 'untrusted-client-id', ...(body === undefined ? {} : { 'content-type': 'application/json' }), ...extraHeaders },
    requestContext: {
      accountId: '111111111111', apiId: 'test-api', domainName: 'example.test', domainPrefix: 'example',
      requestId: 'gateway-test-id', routeKey: `${method} ${path}`, stage: '$default', time: '01/Jan/2026:00:00:00 +0000', timeEpoch: 1767225600000,
      http: { method, path, protocol: 'HTTP/1.1', sourceIp: '127.0.0.1', userAgent: 'test' },
    },
    body: body === undefined ? undefined : JSON.stringify(body),
    isBase64Encoded: false,
  } as APIGatewayProxyEventV2;
  return (await invoke(event, { awsRequestId: 'lambda-test-id' } as Context)) as APIGatewayProxyStructuredResultV2;
}

test('creates, reads, lists, replaces, and deletes products through the Lambda', async () => {
  send.mockResolvedValueOnce({});
  const created = await request('POST', '/product', product);
  expect(created.statusCode).toBe(201);
  const stored = JSON.parse(created.body!);
  expect(stored).toEqual({ ...product, id: expect.any(String) });
  expect(send.mock.calls[0][0]).toBeInstanceOf(PutCommand);
  expect(send.mock.calls[0][0].input).toMatchObject({
    Item: { ...stored, catalog: 'PRODUCT' }, ConditionExpression: 'attribute_not_exists(id)',
  });

  const path = `/product/${stored.id}`;
  send.mockResolvedValueOnce({ Item: { ...stored, catalog: 'PRODUCT' } });
  const fetched = await request('GET', path);
  expect(fetched.statusCode).toBe(200);
  expect(JSON.parse(fetched.body!)).toEqual(stored);
  expect(send.mock.calls[1][0]).toBeInstanceOf(GetCommand);
  expect(send.mock.calls[1][0].input).toMatchObject({ Key: { id: stored.id }, ConsistentRead: true });

  send.mockResolvedValueOnce({ Items: [{ ...stored, catalog: 'PRODUCT' }] });
  const listed = await request('GET', '/product');
  expect(listed.statusCode).toBe(200);
  expect(JSON.parse(listed.body!)).toEqual({ items: [stored] });
  expect(send.mock.calls[2][0]).toBeInstanceOf(QueryCommand);

  send.mockResolvedValueOnce({});
  const replacement = { name: 'Phone Pro', priceInCents: 39900, currency: 'USD' };
  const updated = await request('PUT', path, replacement);
  expect(updated.statusCode).toBe(200);
  expect(JSON.parse(updated.body!)).toEqual({ id: stored.id, ...replacement });
  const replacementCommand = send.mock.calls[3][0] as PutCommand;
  expect(replacementCommand).toBeInstanceOf(PutCommand);
  expect(replacementCommand.input.ConditionExpression).toBe('attribute_exists(id)');
  expect(replacementCommand.input.Item).toEqual({ id: stored.id, catalog: 'PRODUCT', ...replacement });

  send.mockResolvedValueOnce({});
  const deleted = await request('DELETE', path);
  expect(deleted.statusCode).toBe(204);
  expect(deleted.body ?? '').toBe('');
  expect(send.mock.calls[4][0]).toBeInstanceOf(DeleteCommand);
  expect((send.mock.calls[4][0] as DeleteCommand).input.Key).toEqual({ id: stored.id });
});

test('batch prices retry only unfinished keys and omit genuinely missing products', async () => {
  const second = '123e4567-e89b-42d3-a456-426614174001';
  send.mockResolvedValueOnce({ Responses: { products: [{ id, ...product }] },
    UnprocessedKeys: { products: { Keys: [{ id: second }] } } }).mockResolvedValueOnce({});
  const reply = await request('POST', '/product/prices', { productIds: [id, second] });
  expect(reply.statusCode).toBe(200);
  expect(JSON.parse(reply.body!)).toEqual({ prices: [{ id, priceInCents: 29900, currency: 'USD' }] });
  expect(send.mock.calls[0][0]).toBeInstanceOf(BatchGetCommand);
  expect((send.mock.calls[1][0] as BatchGetCommand).input.RequestItems?.products).toMatchObject({
    Keys: [{ id: second }], ConsistentRead: true,
  });
});

test('incomplete catalog reads fail instead of reporting missing prices', async () => {
  send.mockResolvedValue({ UnprocessedKeys: { products: { Keys: [{ id }] } } });
  expect((await request('POST', '/product/prices', { productIds: [id] })).statusCode).toBe(503);
  expect(send).toHaveBeenCalledTimes(4);
});

test('rejects invalid or duplicate batch keys before reading', async () => {
  for (const productIds of [[], ['bad'], [id, id.toUpperCase()], Array(51).fill(id)]) {
    expect((await request('POST', '/product/prices', { productIds })).statusCode).toBe(400);
  }
  expect(send).not.toHaveBeenCalled();
});

// Products can enter and leave the category index without changing their ID.
test('accepts, queries, and removes an optional category through HTTP', async () => {
  send.mockResolvedValueOnce({});
  const created = await request('POST', '/product', { ...product, category: 'Phones' });
  expect(created.statusCode).toBe(201);
  const stored = JSON.parse(created.body!);
  expect(stored.category).toBe('phones');
  expect((send.mock.calls[0][0] as PutCommand).input.Item?.category).toBe('phones');

  send.mockResolvedValueOnce({ Items: [{ ...stored, catalog: 'PRODUCT' }] });
  const listed = await request('GET', '/product?category=Phones&limit=1');
  expect(listed.statusCode).toBe(200);
  expect(JSON.parse(listed.body!)).toEqual({ items: [stored] });
  expect((send.mock.calls[1][0] as QueryCommand).input.IndexName).toBe('ProductsByCategory');

  send.mockResolvedValueOnce({});
  const replaced = await request('PUT', '/product/' + stored.id, product);
  expect(replaced.statusCode).toBe(200);
  expect((send.mock.calls[2][0] as PutCommand).input.Item).not.toHaveProperty('category');
  expect((await request('GET', '/product?category=')).statusCode).toBe(400);
  expect(send).toHaveBeenCalledTimes(3);
});

test('rejects invalid writes and returns 404 for missing reads and replacements', async () => {
  expect((await request('POST', '/product', { ...product, priceInCents: -1 })).statusCode).toBe(400);
  expect((await request('POST', '/product', { ...product, catalog: 'OTHER' })).statusCode).toBe(400);
  expect((await request('PUT', `/product/${id}`, { name: 'Partial' })).statusCode).toBe(400);
  expect((await request('GET', '/product/invalid-id')).statusCode).toBe(400);
  expect(send).not.toHaveBeenCalled();

  send.mockResolvedValueOnce({});
  expect((await request('GET', `/product/${id}`)).statusCode).toBe(404);
  send.mockRejectedValueOnce(new ConditionalCheckFailedException({ $metadata: {}, message: 'Conditional check failed' }));
  expect((await request('PUT', `/product/${id}`, product)).statusCode).toBe(404);
});

// An unexpected SDK failure must be diagnosable without disclosing its contents.
test('returns a safe 500 and logs diagnostic metadata with matching request IDs', async () => {
  const logger = jest.spyOn(ConsoleLogger.prototype, 'error').mockImplementation(() => undefined);
  try {
    send.mockRejectedValueOnce(Object.assign(new Error('sensitive-upstream-detail'), {
      name: 'AccessDeniedException',
      $metadata: { requestId: 'ddb-test-id' },
    }));
    const response = await request('GET', `/product/${id}?ignored=private-value`);
    expect(response.statusCode).toBe(500);
    expect(response.headers?.['x-request-id']).toBe('gateway-test-id');
    expect(JSON.parse(response.body!)).toEqual({
      statusCode: 500, error: 'Internal Server Error', message: 'An unexpected error occurred.', requestId: 'gateway-test-id',
    });
    expect(logger).toHaveBeenCalledTimes(1);
    expect(logger.mock.calls[0][0]).toEqual(expect.objectContaining({
      requestId: 'gateway-test-id', lambdaRequestId: 'lambda-test-id', route: 'GET /product/{id}',
      statusCode: 500, errorType: 'AccessDeniedException', upstreamRequestId: 'ddb-test-id',
      stackFrames: expect.arrayContaining([expect.stringContaining('products-http.spec.ts')]),
    }));
    expect(logger.mock.calls[0][0]).not.toHaveProperty('development');
    expect(JSON.stringify(logger.mock.calls)).not.toMatch(/sensitive-upstream-detail|private-value|untrusted-client-id/);
  } finally {
    logger.mockRestore();
  }
});

// Dev records selected diagnostics; caller credentials and free text remain excluded.
test('only logs bounded dev diagnostics and keeps the same public 500', async () => {
  process.env.APP_ENV = 'dev';
  try {
    // ConfigModule loads environment on startup; boot a separate module graph for dev.
    await jest.isolateModulesAsync(async () => {
      const { DynamoDBDocumentClient: DevClient } = await import('@aws-sdk/lib-dynamodb');
      const { ConsoleLogger: DevLogger } = await import('@nestjs/common');
      const { handler: devHandler } = await import('./lambda.js');
      const devSend = jest.spyOn(DevClient.prototype, 'send');
      const logger = jest.spyOn(DevLogger.prototype, 'error').mockImplementation(() => undefined);
      try {
        devSend.mockImplementationOnce(() => { throw new Error('DynamoDB write temporarily unavailable'); });
        const response = await request('POST', '/product?limit=2&ignored=private-query', {
          ...product, name: 'private-product-name', category: 'phones',
        }, { authorization: 'Bearer private-credential', cookie: 'private-cookie' }, devHandler);
        expect(response.statusCode).toBe(500);
        expect(JSON.parse(response.body!).message).toBe('An unexpected error occurred.');
        expect(logger.mock.calls[0][0]).toMatchObject({
          development: {
            exceptionMessage: 'DynamoDB write temporarily unavailable',
            headers: { contentType: 'application/json' },
            query: { limit: 2 },
            body: { category: 'phones', priceInCents: 29900, currency: 'USD', nameLength: 20 },
          },
        });

        devSend.mockImplementationOnce(() => { throw new Error('token=private-upstream-token'); });
        await request('POST', '/product', product, {}, devHandler);
        expect(logger.mock.calls[1][0]).toMatchObject({ development: { exceptionMessage: '[redacted]' } });
        expect(JSON.stringify(logger.mock.calls)).not.toMatch(/private-query|private-product-name|private-credential|private-cookie|private-upstream-token/);
      } finally {
        logger.mockRestore();
        devSend.mockRestore();
      }
    });
  } finally {
    process.env.APP_ENV = 'prod';
  }
});

// Keep the HTTP status, but do not echo the submitted field names or raw URL.
test('returns a stable validation error without exposing submitted details', async () => {
  const response = await request('POST', '/product', { ...product, 'private-field': 'private-value' });
  expect(response.statusCode).toBe(400);
  expect(JSON.parse(response.body!)).toEqual({
    statusCode: 400, error: 'Bad Request', message: 'Invalid request.', requestId: 'gateway-test-id',
  });
  expect(send).not.toHaveBeenCalled();
});
