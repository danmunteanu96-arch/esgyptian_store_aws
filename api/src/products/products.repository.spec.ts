import { ConfigService } from '@nestjs/config';
import { DynamoDBDocumentClient, QueryCommand } from '@aws-sdk/lib-dynamodb';
import { jest } from '@jest/globals';
import { ProductsRepository } from './products.repository.js';

// Capture the SDK command without calling AWS; exercise both pages of a query.
test('queries the catalog index and resumes from the returned cursor', async () => {
  const lastKey = { catalog: 'PRODUCT', id: 'p1' };
  const send = jest
    .fn<(command: QueryCommand) => Promise<unknown>>()
    .mockResolvedValueOnce({
      Items: [{ ...lastKey, name: 'Phone' }],
      LastEvaluatedKey: lastKey,
    })
    .mockResolvedValueOnce({ Items: [] });
  const repository = new ProductsRepository(
    { send } as unknown as DynamoDBDocumentClient,
    new ConfigService({
      PRODUCTS_TABLE_NAME: 'products',
      PRODUCTS_CATALOG_INDEX_NAME: 'ProductsByCatalog',
    }),
  );

  const page = await repository.list(1);
  expect(page.items).toEqual([{ id: 'p1', name: 'Phone' }]);
  expect(page.nextCursor).toEqual(expect.any(String));
  expect(send.mock.calls[0][0]).toBeInstanceOf(QueryCommand);
  expect(send.mock.calls[0][0].input).toMatchObject({
    TableName: 'products',
    IndexName: 'ProductsByCatalog',
    KeyConditionExpression: '#catalog = :catalog',
    ExpressionAttributeValues: { ':catalog': 'PRODUCT' },
    Limit: 1,
  });

  expect(await repository.list(1, page.nextCursor)).toEqual({ items: [] });
  expect(send.mock.calls[1][0].input.ExclusiveStartKey).toEqual(lastKey);
  await expect(repository.list(1, 'malformed!!')).rejects.toThrow('Invalid cursor');
  expect(send).toHaveBeenCalledTimes(2);
});
