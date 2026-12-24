import { ConditionalCheckFailedException } from '@aws-sdk/client-dynamodb';
import { InvokeCommand, LambdaClient } from '@aws-sdk/client-lambda';
import {
  EventBridgeClient,
  PutEventsCommand,
} from '@aws-sdk/client-eventbridge';
import {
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
  ownerId,
  items: [{ ...items[0], unitPriceInCents: 1250, lineTotalInCents: 2500 }],
  totalPriceInCents: 2500,
  currency: 'USD',
  updatedAt,
};
const ddb =
  jest.fn<
    (command: GetCommand | PutCommand | DeleteCommand) => Promise<unknown>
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
  process.env.PRODUCTS_API_URL = 'https://products.test';
  process.env.AWS_ACCESS_KEY_ID = 'local-test';
  process.env.AWS_SECRET_ACCESS_KEY = 'local-test';
  process.env.AWS_REGION = 'eu-central-1';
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
  catalog.mockReset();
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

const catalog =
  jest.fn<(url: URL, options?: RequestInit) => Promise<Response>>();
const originalFetch = globalThis.fetch;
beforeAll(() => {
  jest
    .spyOn(globalThis, 'fetch')
    .mockImplementation(((
      url: Parameters<typeof fetch>[0],
      options?: RequestInit,
    ) =>
      url instanceof URL && url.hostname === 'products.test'
        ? catalog(url, options)
        : originalFetch(url, options)) as typeof fetch);
});

function catalogReply(
  prices: Array<{
    productId: string;
    unitPriceInCents: number;
    currency: string;
  }>,
) {
  catalog.mockResolvedValueOnce(Response.json({ prices: prices.map(p => ({
    id: p.productId, priceInCents: p.unitPriceInCents, currency: p.currency,
  })) }));
}

test('uses one signed batch lookup on save and reads the basket snapshot with one get', async () => {
  const second = {
    productId: '123e4567-e89b-42d3-a456-426614174001',
    quantity: 3,
  };
  catalogReply([
    { productId: second.productId, unitPriceInCents: 100, currency: 'USD' },
    { productId: items[0].productId, unitPriceInCents: 1250, currency: 'USD' },
  ]);
  ddb.mockResolvedValueOnce({});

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
  expect(catalog).toHaveBeenCalledTimes(1);
  const [url, options] = catalog.mock.calls[0];
  expect(url.pathname).toBe('/product/prices');
  expect(options?.method).toBe('POST');
  if (typeof options?.body !== 'string') throw new Error('Expected a JSON request body');
  expect(JSON.parse(options.body)).toEqual({ productIds: [items[0].productId, second.productId] });
  for (const [, options] of catalog.mock.calls) {
    expect(new Headers(options?.headers).get('authorization')).toContain(
      '/execute-api/aws4_request',
    );
  }
  expect(invoke).not.toHaveBeenCalled();
  expect((ddb.mock.calls[0][0] as PutCommand).input).toMatchObject({
    TableName: 'baskets',
    Item: { ...basket, ownerId },
  });
  ddb.mockResolvedValueOnce({ Item: { ownerId, ...basket } });
  const read = await request('GET', '/basket');
  expect(read.status).toBe(200);
  expect(await read.json()).toEqual(basket);
  expect(ddb).toHaveBeenCalledTimes(2);
  expect((ddb.mock.calls[1][0] as GetCommand).input).toMatchObject({
    TableName: 'baskets',
    Key: { ownerId },
    ConsistentRead: true,
  });

  ddb.mockResolvedValueOnce({});
  expect((await request('GET', '/basket', undefined, 'caller-b')).status).toBe(
    404,
  );
  expect((ddb.mock.calls[2][0] as GetCommand).input.Key).toEqual({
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

test.each([null, {}, { version: 2 }])(
  'invalid pending checkout is never republished',
  async (checkout) => {
    ddb.mockResolvedValueOnce({ Item: { ...priced, checkout } });
    expect((await request('POST', '/basket/checkout')).status).toBe(409);
    expect(events).not.toHaveBeenCalled();
    expect(ddb).toHaveBeenCalledTimes(1);
  },
);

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
  catalogReply([]);
  expect((await request('PUT', '/basket', { items })).status).toBe(422);
  catalogReply([
    { productId: items[0].productId, unitPriceInCents: 100, currency: 'USD' },
    { productId: second.productId, unitPriceInCents: 100, currency: 'EUR' },
  ]);
  expect(
    (await request('PUT', '/basket', { items: [...items, second] })).status,
  ).toBe(422);
  catalogReply([
    {
      productId: items[0].productId,
      unitPriceInCents: Number.MAX_SAFE_INTEGER,
      currency: 'USD',
    },
  ]);
  expect((await request('PUT', '/basket', { items })).status).toBe(422);
  expect(ddb).not.toHaveBeenCalled();
});

test('does not overwrite the basket when the catalog lookup fails', async () => {
  catalog.mockResolvedValueOnce(new Response(null, { status: 503 }));
  expect((await request('PUT', '/basket', { items })).status).toBe(503);
  expect(ddb).not.toHaveBeenCalled();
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
    .mockResolvedValueOnce({ Item: { ownerId, items, updatedAt } })
    .mockResolvedValueOnce({ Item: { ownerId, items, updatedAt } });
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
  ddb.mockResolvedValueOnce({
    Item: { ...priced, items: [], totalPriceInCents: 0, currency: null },
  });
  expect((await request('POST', '/basket/checkout')).status).toBe(409);
  expect(events).not.toHaveBeenCalled();
});
