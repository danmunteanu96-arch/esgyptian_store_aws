import { ConditionalCheckFailedException } from '@aws-sdk/client-dynamodb';
import { InvokeCommand, LambdaClient } from '@aws-sdk/client-lambda';
import {
  EventBridgeClient,
  PutEventsCommand,
} from '@aws-sdk/client-eventbridge';
import {
  BatchGetCommand,
  DeleteCommand,
  DynamoDBDocumentClient,
  GetCommand,
  PutCommand,
} from '@aws-sdk/lib-dynamodb';
import { HttpException, type INestApplication } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { jest } from '@jest/globals';

const items = [
  { productId: '123e4567-e89b-42d3-a456-426614174000', quantity: 2 },
];
const ownerId = '111111111111:caller-a';
const updatedAt = '2026-01-01T00:00:00.000Z';
const priced = {
  items: [{ ...items[0], unitPriceInCents: 1250, lineTotalInCents: 2500 }],
  totalPriceInCents: 2500,
  currency: 'USD',
  updatedAt,
};
const ddb =
  jest.fn<
    (
      command: BatchGetCommand | GetCommand | PutCommand | DeleteCommand,
    ) => Promise<unknown>
  >();
const events = jest.fn<(command: PutEventsCommand) => Promise<unknown>>();
const invoke = jest.fn<(command: InvokeCommand) => Promise<unknown>>();
let app: INestApplication;
let url: string;

beforeAll(async () => {
  process.env.APP_ENV = 'prod';
  process.env.BASKET_TABLE_NAME = 'baskets';
  process.env.COUPON_EVALUATOR_FUNCTION_NAME = 'coupon-evaluator';
  jest
    .spyOn(LambdaClient.prototype, 'send')
    .mockImplementation(invoke as typeof LambdaClient.prototype.send);
  process.env.PRODUCTS_TABLE_NAME = 'products';
  process.env.BASKET_EVENT_BUS_NAME = 'basket-events';
  jest
    .spyOn(DynamoDBDocumentClient.prototype, 'send')
    .mockImplementation(ddb as typeof DynamoDBDocumentClient.prototype.send);
  jest
    .spyOn(EventBridgeClient.prototype, 'send')
    .mockImplementation(events as typeof EventBridgeClient.prototype.send);
  const { createBasketApp } = await import('./main.js');
  app = await createBasketApp();
  await app.listen(0, '127.0.0.1');
  url = await app.getUrl();
});

beforeEach(() => {
  ddb.mockReset();
  events.mockReset();
  invoke.mockReset();
});
afterAll(async () => {
  await app?.close();
  jest.restoreAllMocks();
});

// Mimic the headers inserted by Lambda Web Adapter; replace only the two AWS SDK clients.
function request(
  method: string,
  path: string,
  input?: unknown,
  userId: string | null = 'caller-a',
) {
  const headers = new Headers();
  if (userId) {
    headers.set(
      'x-amzn-request-context',
      JSON.stringify({
        requestId: 'gateway-test',
        routeKey: method + ' ' + path,
        authorizer: { iam: { accountId: '111111111111', userId } },
      }),
    );
  }
  if (input !== undefined) headers.set('content-type', 'application/json');
  return fetch(url + path, {
    method,
    headers,
    body: input === undefined ? undefined : JSON.stringify(input),
  });
}

// The adapter's readiness check does not represent an authenticated caller.
test('serves container readiness without invoking AWS', async () => {
  const response = await request('GET', '/_ready', undefined, null);
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({ status: 'ok' });
  expect(response.headers.get('cache-control')).toBe('no-store');
  expect(ddb).not.toHaveBeenCalled();
  expect(events).not.toHaveBeenCalled();
});

// Developers can identify the service and runtime without disclosing versions or configuration values.
test('includes only the allowlisted readiness metadata in dev', async () => {
  const config = jest
    .spyOn(app.get(ConfigService), 'get')
    .mockReturnValueOnce('dev');
  try {
    const response = await request('GET', '/_ready', undefined, null);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      status: 'ok',
      service: 'basket',
      runtime: 'node',
      configuration: 'valid',
    });
    expect(ddb).not.toHaveBeenCalled();
    expect(events).not.toHaveBeenCalled();
  } finally {
    config.mockRestore();
  }
});

// Trigger HTTP exceptions within NestJS to exercise the same filter on each status.
test.each([
  [400, 'Bad Request', 'Invalid request.'],
  [401, 'Unauthorized', 'Authentication required.'],
  [403, 'Forbidden', 'Access denied.'],
  [404, 'Not Found', 'Resource not found.'],
  [409, 'Conflict', 'Request conflicts with the current resource state.'],
  [415, 'Unsupported Media Type', 'Unsupported Media Type'],
  [422, 'Unprocessable Entity', 'Invalid request data.'],
  [429, 'Too Many Requests', 'Too many requests. Try again later.'],
  [503, 'Service Unavailable', 'An unexpected error occurred.'],
])(
  'preserves HTTP %i while suppressing internal exception details',
  async (status, error, message) => {
    ddb.mockRejectedValueOnce(
      new HttpException({ message: 'private details' }, status),
    );
    const response = await request('GET', '/basket');
    expect(response.status).toBe(status);
    expect(response.headers.get('x-request-id')).toBe('gateway-test');
    expect(await response.json()).toEqual({
      statusCode: status,
      error,
      message,
      requestId: 'gateway-test',
    });
  },
);

test('prices one basket in a batch on write and reads the snapshot with one get', async () => {
  const second = {
    productId: '123e4567-e89b-42d3-a456-426614174001',
    quantity: 3,
  };
  ddb
    .mockResolvedValueOnce({
      Responses: {
        products: [
          { id: second.productId, priceInCents: 100, currency: 'USD' },
          { id: items[0].productId, priceInCents: 1250, currency: 'USD' },
        ],
      },
    })
    .mockResolvedValueOnce({});

  const saved = await request('PUT', '/basket', { items: [...items, second] });
  expect(saved.status).toBe(200);
  const basket = await saved.json();
  expect(basket).toEqual({
    items: [
      ...priced.items,
      { ...second, unitPriceInCents: 100, lineTotalInCents: 300 },
    ],
    subtotalInCents: 2800,
    discountInCents: 0,
    totalPriceInCents: 2800,
    currency: 'USD',
    updatedAt: expect.any(String),
  });
  const batch = ddb.mock.calls[0][0];
  expect(batch).toBeInstanceOf(BatchGetCommand);
  expect((batch as BatchGetCommand).input.RequestItems?.products).toMatchObject(
    {
      Keys: [{ id: items[0].productId }, { id: second.productId }],
      ConsistentRead: true,
      ProjectionExpression: 'id, priceInCents, currency',
    },
  );
  expect((ddb.mock.calls[1][0] as PutCommand).input).toMatchObject({
    TableName: 'baskets',
    Item: { ...basket, ownerId },
  });
  ddb.mockResolvedValueOnce({ Item: { ownerId, ...basket } });
  const read = await request('GET', '/basket');
  expect(read.status).toBe(200);
  expect(await read.json()).toEqual(basket);
  expect(ddb).toHaveBeenCalledTimes(3);
  expect((ddb.mock.calls[2][0] as GetCommand).input).toMatchObject({
    TableName: 'baskets',
    Key: { ownerId },
    ConsistentRead: true,
  });

  ddb.mockResolvedValueOnce({});
  expect((await request('GET', '/basket', undefined, 'caller-b')).status).toBe(
    404,
  );
  expect((ddb.mock.calls[3][0] as GetCommand).input.Key).toEqual({
    ownerId: '111111111111:caller-b',
  });
});

test('evaluates the saved subtotal, publishes the frozen total, then consumes the basket', async () => {
  ddb
    .mockResolvedValueOnce({ Item: priced })
    .mockResolvedValueOnce({})
    .mockResolvedValueOnce({})
    .mockResolvedValueOnce({});
  invoke.mockResolvedValueOnce({
    StatusCode: 200,
    Payload: Buffer.from(JSON.stringify({ eligible: true, percentage: 20 })),
  });
  events.mockImplementationOnce(async () => {
    expect(ddb).toHaveBeenCalledTimes(2);
    return { FailedEntryCount: 0, Entries: [{ EventId: 'event-1' }] };
  });
  const response = await request('POST', '/basket/checkout', {
    couponCode: 'example',
  });
  expect(response.status).toBe(202);
  const { orderId } = await response.json();
  expect(invoke.mock.calls[0][0].input.FunctionName).toBe('coupon-evaluator');
  expect(
    JSON.parse(
      Buffer.from(
        invoke.mock.calls[0][0].input.Payload as Uint8Array,
      ).toString(),
    ),
  ).toEqual({
    couponCode: 'EXAMPLE',
    currency: 'USD',
    subtotalInCents: 2500,
  });
  expect(ddb.mock.calls[2][0]).toBeInstanceOf(DeleteCommand);
  expect(
    JSON.parse(events.mock.calls[0][0].input.Entries![0].Detail!),
  ).toMatchObject({
    checkoutId: orderId,
    subtotalInCents: 2500,
    discountInCents: 500,
    totalPriceInCents: 2000,
  });
  expect((await request('GET', '/basket')).status).toBe(404);
});

test.each([
  [{ StatusCode: 200, Payload: Buffer.from('{"eligible":false}') }, 422],
  [
    { StatusCode: 200, FunctionError: 'Unhandled', Payload: Buffer.from('{}') },
    503,
  ],
  [
    {
      StatusCode: 200,
      Payload: Buffer.from('{"eligible":true,"percentage":200}'),
    },
    503,
  ],
])(
  'invalid or unavailable evaluator results leave the basket unchanged',
  async (result, status) => {
    ddb.mockResolvedValueOnce({ Item: priced });
    invoke.mockResolvedValueOnce(result);
    expect(
      (await request('POST', '/basket/checkout', { couponCode: 'MISSING' }))
        .status,
    ).toBe(status);
    expect(ddb).toHaveBeenCalledTimes(1);
    expect(events).not.toHaveBeenCalled();
  },
);

test('a failed publish leaves the frozen checkout intact for retry', async () => {
  ddb.mockResolvedValueOnce({ Item: priced }).mockResolvedValueOnce({});
  events.mockResolvedValueOnce({
    FailedEntryCount: 1,
    Entries: [{ ErrorCode: 'InternalFailure' }],
  });
  expect((await request('POST', '/basket/checkout')).status).toBe(502);
  expect(
    ddb.mock.calls.some(([command]) => command instanceof DeleteCommand),
  ).toBe(false);
  const frozen = (ddb.mock.calls[1][0] as PutCommand).input.Item;
  expect(frozen).toHaveProperty('checkout');
  ddb.mockResolvedValueOnce({ Item: frozen }).mockResolvedValueOnce({});
  events.mockResolvedValueOnce({
    FailedEntryCount: 0,
    Entries: [{ EventId: 'accepted' }],
  });
  expect((await request('POST', '/basket/checkout')).status).toBe(202);
  expect(events.mock.calls[0][0].input.Entries![0].Detail).toBe(
    events.mock.calls[1][0].input.Entries![0].Detail,
  );
});

test('a concurrent save blocks a stale checkout from being published', async () => {
  ddb.mockResolvedValueOnce({ Item: priced }).mockRejectedValueOnce(
    new ConditionalCheckFailedException({
      message: 'changed',
      $metadata: {},
    }),
  );
  expect((await request('POST', '/basket/checkout')).status).toBe(409);
  expect(events).not.toHaveBeenCalled();
});

test('rejects missing products, mixed currency, and unsafe totals before saving', async () => {
  const second = {
    productId: '123e4567-e89b-42d3-a456-426614174001',
    quantity: 1,
  };
  ddb.mockResolvedValueOnce({ Responses: { products: [] } });
  expect((await request('PUT', '/basket', { items })).status).toBe(422);

  ddb.mockResolvedValueOnce({
    Responses: {
      products: [
        { id: items[0].productId, priceInCents: 100, currency: 'USD' },
        { id: second.productId, priceInCents: 100, currency: 'EUR' },
      ],
    },
  });
  expect(
    (await request('PUT', '/basket', { items: [...items, second] })).status,
  ).toBe(422);

  ddb.mockResolvedValueOnce({
    Responses: {
      products: [
        {
          id: items[0].productId,
          priceInCents: Number.MAX_SAFE_INTEGER,
          currency: 'USD',
        },
      ],
    },
  });
  expect((await request('PUT', '/basket', { items })).status).toBe(422);
  expect(
    ddb.mock.calls.every(([command]) => command instanceof BatchGetCommand),
  ).toBe(true);
  expect(ddb).toHaveBeenCalledTimes(3);
});

test('retries unprocessed price keys and saves only after receiving the prices', async () => {
  const keys = {
    Keys: [{ id: items[0].productId }],
    ConsistentRead: true,
    ProjectionExpression: 'id, priceInCents, currency',
  };
  ddb
    .mockResolvedValueOnce({ UnprocessedKeys: { products: keys } })
    .mockResolvedValueOnce({
      Responses: {
        products: [
          { id: items[0].productId, priceInCents: 1250, currency: 'USD' },
        ],
      },
    })
    .mockResolvedValueOnce({});
  const saved = await request('PUT', '/basket', { items });
  expect(saved.status).toBe(200);
  expect((ddb.mock.calls[1][0] as BatchGetCommand).input.RequestItems).toEqual({
    products: keys,
  });
  expect(ddb.mock.calls[2][0]).toBeInstanceOf(PutCommand);
});

// A throttled price read must not overwrite the caller's current basket.
test('does not write a basket when catalog price retries are exhausted', async () => {
  ddb.mockResolvedValue({
    UnprocessedKeys: { products: { Keys: [{ id: items[0].productId }] } },
  });
  expect((await request('PUT', '/basket', { items })).status).toBe(503);
  expect(ddb).toHaveBeenCalledTimes(4);
  expect(
    ddb.mock.calls.every(([command]) => command instanceof BatchGetCommand),
  ).toBe(true);
});

test('clears a basket without reading the catalog', async () => {
  ddb.mockResolvedValueOnce({});
  const response = await request('PUT', '/basket', { items: [] });
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({
    items: [],
    subtotalInCents: 0,
    discountInCents: 0,
    totalPriceInCents: 0,
    currency: null,
    updatedAt: expect.any(String),
  });
  expect(ddb).toHaveBeenCalledTimes(1);
  expect(ddb.mock.calls[0][0]).toBeInstanceOf(PutCommand);
});

test('keeps legacy baskets readable but does not check out without a saved price', async () => {
  ddb
    .mockResolvedValueOnce({ Item: { items, updatedAt } })
    .mockResolvedValueOnce({ Item: { items, updatedAt } });
  expect(await (await request('GET', '/basket')).json()).toEqual({
    items,
    updatedAt,
  });
  expect((await request('POST', '/basket/checkout')).status).toBe(409);
  expect(
    ddb.mock.calls.every(([command]) => command instanceof GetCommand),
  ).toBe(true);
  expect(events).not.toHaveBeenCalled();
});

test('rejects invalid items, spoofed owner fields, and missing IAM context before writing', async () => {
  expect(
    (await request('PUT', '/basket', { items: [items[0], items[0]] })).status,
  ).toBe(400);
  expect(
    (await request('PUT', '/basket', { items: [{ ...items[0], quantity: 0 }] }))
      .status,
  ).toBe(400);
  expect(
    (await request('PUT', '/basket', { items, ownerId: 'spoofed' })).status,
  ).toBe(400);
  expect(
    (
      await request('PUT', '/basket', {
        items: [{ ...items[0], unitPriceInCents: 1 }],
      })
    ).status,
  ).toBe(400);
  expect(
    (await request('PUT', '/basket', { items, totalPriceInCents: 1 })).status,
  ).toBe(400);
  expect((await request('GET', '/basket', undefined, null)).status).toBe(403);
  expect(ddb).not.toHaveBeenCalled();
});

test('empty baskets cannot check out', async () => {
  ddb.mockResolvedValueOnce({ Item: { ...priced, items: [] } });
  expect((await request('POST', '/basket/checkout')).status).toBe(409);
  expect(events).not.toHaveBeenCalled();
});
