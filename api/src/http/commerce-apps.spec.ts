import { ConditionalCheckFailedException } from '@aws-sdk/client-dynamodb';
import {
  DynamoDBDocumentClient,
  GetCommand,
  PutCommand,
  QueryCommand,
  TransactWriteCommand,
} from '@aws-sdk/lib-dynamodb';
import {
  afterAll,
  beforeAll,
  beforeEach,
  expect,
  jest,
  test,
} from '@jest/globals';
import type { INestApplication } from '@nestjs/common';

const send = jest.fn<(command: unknown) => Promise<unknown>>();
const adminArn = 'arn:aws:iam::111111111111:user/operator';
const id = 'e86a963d-b7c0-4de0-9e19-ffab52586a22';
const price = {
  currency: 'USD',
  subtotalInCents: 5000,
  discountInCents: 1000,
  totalPriceInCents: 4000,
};
const detail = {
  version: 1,
  checkoutId: id,
  ownerId: '111111111111:caller',
  ...price,
  items: [
    {
      productId: id,
      quantity: 2,
      unitPriceInCents: 2500,
      lineTotalInCents: 5000,
    },
  ],
};
const coupon = {
  scope: 'coupons',
  code: 'EXAMPLE',
  percentage: 20,
  minimumSpend: { currency: 'USD', amountInCents: 5000 },
};
const apps: INestApplication[] = [];
let ordersApi: string,
  ordersWorker: string,
  couponsApi: string,
  evaluator: string;

async function listen(app: INestApplication) {
  apps.push(app);
  await app.listen(0, '127.0.0.1');
  return app.getUrl();
}

beforeAll(async () => {
  Object.assign(process.env, {
    ORDERS_TABLE_NAME: 'orders',
    COUPONS_TABLE_NAME: 'coupons',
    COUPON_ADMIN_ARN: adminArn,
  });
  jest
    .spyOn(DynamoDBDocumentClient.prototype, 'send')
    .mockImplementation(send as typeof DynamoDBDocumentClient.prototype.send);
  const { createOrdersApp } = await import('../orders/main.js');
  const { createCouponsApp } = await import('../coupons/main.js');
  ordersApi = await listen(await createOrdersApp('api'));
  ordersWorker = await listen(await createOrdersApp('worker'));
  couponsApi = await listen(await createCouponsApp('api'));
  evaluator = await listen(await createCouponsApp('evaluator'));
});
beforeEach(() => {
  send.mockReset();
});
afterAll(async () => {
  await Promise.all(apps.map((app) => app.close()));
  jest.restoreAllMocks();
});

function call(
  base: string,
  path: string,
  method = 'GET',
  body?: unknown,
  user?: { id: string; arn?: string },
) {
  const headers = new Headers();
  if (body !== undefined) headers.set('content-type', 'application/json');
  if (user)
    headers.set(
      'x-amzn-request-context',
      JSON.stringify({
        requestId: 'test',
        authorizer: {
          iam: {
            accountId: '111111111111',
            userId: user.id,
            userArn: user.arn,
          },
        },
      }),
    );
  return fetch(base + path, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}
const admin = { id: 'operator', arn: adminArn };
const shopper = { id: 'caller' };
const message = (data: unknown = detail) => ({
  Records: [
    {
      body: JSON.stringify({
        source: 'basket',
        'detail-type': 'place_order',
        detail: data,
      }),
    },
  ],
});

test('only the Orders worker accepts events; duplicate writes acknowledge and failed writes do not', async () => {
  expect(
    (await call(ordersApi, '/events', 'POST', message(), shopper)).status,
  ).toBe(404);
  expect(
    (await call(ordersWorker, '/orders', 'GET', undefined, shopper)).status,
  ).toBe(404);
  send
    .mockResolvedValueOnce({})
    .mockRejectedValueOnce(
      new ConditionalCheckFailedException({
        $metadata: {},
        message: 'duplicate',
      }),
    )
    .mockRejectedValueOnce(new Error('write failed'));
  expect((await call(ordersWorker, '/events', 'POST', message())).status).toBe(
    204,
  );
  expect((send.mock.calls[0][0] as PutCommand).input).toMatchObject({
    TableName: 'orders',
    Item: { orderId: id, ownerId: detail.ownerId, totalPriceInCents: 4000 },
    ConditionExpression: 'attribute_not_exists(orderId)',
  });
  expect((await call(ordersWorker, '/events', 'POST', message())).status).toBe(
    204,
  );
  expect((await call(ordersWorker, '/events', 'POST', message())).status).toBe(
    500,
  );
  expect(
    (
      await call(
        ordersWorker,
        '/events',
        'POST',
        message({ ...detail, totalPriceInCents: 4001 }),
      )
    ).status,
  ).toBe(500);
  expect(send).toHaveBeenCalledTimes(3);
});

test('Orders detail and pagination use the IAM owner in the key', async () => {
  send
    .mockResolvedValueOnce({
      Item: {
        ...detail,
        orderId: id,
        createdAt: '2026-12-23T00:00:00Z',
        internal: true,
      },
    })
    .mockResolvedValueOnce({})
    .mockResolvedValueOnce({ Items: [] });
  const response = await call(
    ordersApi,
    '/orders/' + id,
    'GET',
    undefined,
    shopper,
  );
  expect(response.status).toBe(200);
  expect(await response.json()).not.toHaveProperty('internal');
  expect((send.mock.calls[0][0] as GetCommand).input.Key).toEqual({
    ownerId: detail.ownerId,
    orderId: id,
  });
  expect(
    (await call(ordersApi, '/orders/' + id, 'GET', undefined, { id: 'other' }))
      .status,
  ).toBe(404);
  expect(
    (await call(ordersApi, '/orders?cursor=' + id, 'GET', undefined, shopper))
      .status,
  ).toBe(200);
  expect(
    (send.mock.calls[2][0] as QueryCommand).input.ExclusiveStartKey,
  ).toEqual({ ownerId: detail.ownerId, orderId: id });
  expect(
    (await call(ordersApi, '/orders?cursor=bad', 'GET', undefined, shopper))
      .status,
  ).toBe(400);
});

test.each(['orders', 'coupons'])('%s list validates limit and resumes from cursor', async route => {
  const base = route === 'orders' ? ordersApi : couponsApi;
  const user = route === 'orders' ? shopper : admin;
  const cursor = route === 'orders' ? id : coupon.code;
  send.mockResolvedValue({ Items: [] });
  for (const invalid of ['0', '101', '1.2', 'abc']) {
    expect((await call(base, '/' + route + '?limit=' + invalid, 'GET', undefined, user)).status).toBe(400);
  }
  expect(send).not.toHaveBeenCalled();
  await call(base, '/' + route, 'GET', undefined, user);
  expect((send.mock.calls[0][0] as QueryCommand).input.Limit).toBe(25);
  await call(base, '/' + route + '?limit=3&cursor=' + cursor, 'GET', undefined, user);
  expect((send.mock.calls[1][0] as QueryCommand).input).toMatchObject({
    Limit: 3, ExclusiveStartKey: route === 'orders'
      ? { ownerId: detail.ownerId, orderId: id } : { scope: 'coupons', code: coupon.code },
  });
});

test('missing coupon on delete is 404, unexpected storage failure is not', async () => {
  send.mockRejectedValueOnce(new ConditionalCheckFailedException({ $metadata: {}, message: 'absent' }))
    .mockRejectedValueOnce(new Error('storage unavailable'));
  expect((await call(couponsApi, '/coupons/EXAMPLE', 'DELETE', undefined, admin)).status).toBe(404);
  expect((await call(couponsApi, '/coupons/EXAMPLE', 'DELETE', undefined, admin)).status).toBe(500);
});

test('coupon management is admin-only and creates distinct codes atomically', async () => {
  const input = {
    quantity: 2,
    percentage: 20,
    minimumSpend: coupon.minimumSpend,
  };
  expect(
    (await call(couponsApi, '/coupons', 'POST', input, shopper)).status,
  ).toBe(403);
  expect(
    (
      await call(
        couponsApi,
        '/coupons',
        'POST',
        { ...input, quantity: 26 },
        admin,
      )
    ).status,
  ).toBe(400);
  expect((await call(evaluator, '/coupons', 'POST', input, admin)).status).toBe(
    404,
  );
  expect(send).not.toHaveBeenCalled();
  send.mockResolvedValueOnce({});
  expect(
    (await call(couponsApi, '/coupons', 'POST', input, admin)).status,
  ).toBe(201);
  const writes = (send.mock.calls[0][0] as TransactWriteCommand).input
    .TransactItems!;
  expect(new Set(writes.map((entry) => entry.Put?.Item?.code)).size).toBe(2);
  expect(
    writes.every(
      (entry) =>
        entry.Put?.Item?.minimumSpend.amountInCents === 5000 &&
        entry.Put.ConditionExpression === 'attribute_not_exists(code)',
    ),
  ).toBe(true);
});

test('coupon administration fails closed if the admin ARN is unset', async () => {
  delete process.env.COUPON_ADMIN_ARN;
  try {
    expect((await call(couponsApi, '/coupons', 'GET', undefined, admin)).status).toBe(403);
    expect(send).not.toHaveBeenCalled();
  } finally {
    process.env.COUPON_ADMIN_ARN = adminArn;
  }
});

test('coupon CRUD preserves the row shape and only evaluator applies it', async () => {
  send
    .mockResolvedValueOnce({ Item: coupon })
    .mockResolvedValueOnce({ Items: [coupon] })
    .mockResolvedValueOnce({})
    .mockResolvedValueOnce({ Item: coupon })
    .mockResolvedValueOnce({});
  expect(
    await (
      await call(couponsApi, '/coupons/EXAMPLE', 'GET', undefined, admin)
    ).json(),
  ).toEqual({
    code: 'EXAMPLE',
    percentage: 20,
    minimumSpend: coupon.minimumSpend,
  });
  expect(
    (await call(couponsApi, '/coupons', 'GET', undefined, admin)).status,
  ).toBe(200);
  expect(
    (
      await call(
        couponsApi,
        '/coupons/EXAMPLE',
        'PUT',
        { percentage: 30 },
        admin,
      )
    ).status,
  ).toBe(200);
  expect((send.mock.calls[2][0] as PutCommand).input.Item).toEqual({
    scope: 'coupons',
    code: 'EXAMPLE',
    percentage: 30,
  });
  const input = {
    couponCode: 'example',
    currency: 'USD',
    subtotalInCents: 5000,
  };
  expect((await call(couponsApi, '/events', 'POST', input, admin)).status).toBe(
    404,
  );
  expect(
    await (await call(evaluator, '/events', 'POST', input)).json(),
  ).toEqual({ eligible: true, percentage: 20 });
  expect(
    (await call(couponsApi, '/coupons/EXAMPLE', 'DELETE', undefined, admin))
      .status,
  ).toBe(204);
});
