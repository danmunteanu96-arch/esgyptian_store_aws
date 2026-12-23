import { ConditionalCheckFailedException } from '@aws-sdk/client-dynamodb';
import { DeleteCommand, DynamoDBDocumentClient, GetCommand, PutCommand, QueryCommand } from '@aws-sdk/lib-dynamodb';
import type { APIGatewayProxyEventV2, APIGatewayProxyStructuredResultV2, Context } from 'aws-lambda';
import { jest } from '@jest/globals';

const id = '123e4567-e89b-42d3-a456-426614174000';
const product = { name: 'Phone', description: 'Unlocked', priceInCents: 29900, currency: 'USD' };
const send = jest.fn<(command: PutCommand | GetCommand | QueryCommand | DeleteCommand) => Promise<unknown>>();
let handler: typeof import('../lambda.js').handler;

beforeAll(async () => {
  process.env.PRODUCTS_TABLE_NAME = 'products';
  process.env.PRODUCTS_CATALOG_INDEX_NAME = 'ProductsByCatalog';
  process.env.PRODUCTS_CATEGORY_INDEX_NAME = 'ProductsByCategory';
  jest.spyOn(DynamoDBDocumentClient.prototype, 'send')
    .mockImplementation(send as typeof DynamoDBDocumentClient.prototype.send);
  ({ handler } = await import('../lambda.js'));
});

beforeEach(() => send.mockReset());
afterAll(() => jest.restoreAllMocks());

// Invoke the same NestJS transport used in AWS; stub only the SDK boundary.
async function request(method: string, url: string, body?: unknown) {
  const { pathname: path, searchParams } = new URL(url, 'https://example.test');
  const event = {
    version: '2.0', routeKey: `${method} ${path}`, rawPath: path,
    rawQueryString: searchParams.toString(), queryStringParameters: Object.fromEntries(searchParams),
    headers: { host: 'example.test', ...(body === undefined ? {} : { 'content-type': 'application/json' }) },
    requestContext: { http: { method, path, sourceIp: '127.0.0.1' } },
    body: body === undefined ? undefined : JSON.stringify(body),
    isBase64Encoded: false,
  } as APIGatewayProxyEventV2;
  return (await handler(event, {} as Context)) as APIGatewayProxyStructuredResultV2;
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
  send.mockRejectedValueOnce(new ConditionalCheckFailedException({ $metadata: {} }));
  expect((await request('PUT', `/product/${id}`, product)).statusCode).toBe(404);
});
