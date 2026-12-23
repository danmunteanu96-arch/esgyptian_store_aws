import { ConfigService } from '@nestjs/config';
import { DynamoDBDocumentClient, QueryCommand } from '@aws-sdk/lib-dynamodb';
import { jest } from '@jest/globals';
import { ProductsRepository } from './products.repository.js';

// Query the sparse index and never resume a cursor in a different partition.
test('queries one category and scopes its cursor to that category', async () => {
  const key = { category: 'phones', id: 'p1' };
  const send = jest.fn<(command: QueryCommand) => Promise<unknown>>()
    .mockResolvedValueOnce({ Items: [{ ...key, catalog: 'PRODUCT', name: 'Phone' }], LastEvaluatedKey: key })
    .mockResolvedValueOnce({ Items: [] });
  const repository = new ProductsRepository(
    { send } as unknown as DynamoDBDocumentClient,
    new ConfigService({
      PRODUCTS_TABLE_NAME: 'products',
      PRODUCTS_CATALOG_INDEX_NAME: 'ProductsByCatalog',
      PRODUCTS_CATEGORY_INDEX_NAME: 'ProductsByCategory',
    }),
  );

  const page = await repository.list(1, undefined, 'phones');
  expect(page.items).toEqual([{ ...key, name: 'Phone' }]);
  expect(send.mock.calls[0][0]).toBeInstanceOf(QueryCommand);
  expect(send.mock.calls[0][0].input).toMatchObject({
    IndexName: 'ProductsByCategory',
    KeyConditionExpression: '#category = :category',
    ExpressionAttributeNames: { '#category': 'category' },
    ExpressionAttributeValues: { ':category': 'phones' },
    Limit: 1,
  });

  expect(await repository.list(1, page.nextCursor, 'phones')).toEqual({ items: [] });
  expect(send.mock.calls[1][0].input.ExclusiveStartKey).toEqual(key);
  await expect(repository.list(1, page.nextCursor, 'laptops')).rejects.toThrow('Invalid cursor');
  await expect(repository.list(1, page.nextCursor)).rejects.toThrow('Invalid cursor');
  expect(send).toHaveBeenCalledTimes(2);
});
