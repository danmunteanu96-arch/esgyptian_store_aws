import { setTimeout as delay } from 'node:timers/promises';
import { productPrice, type ProductPrice } from '../service-messages/product-prices.js';
import { ConditionalCheckFailedException } from '@aws-sdk/client-dynamodb';
import {
  BatchGetCommand,
  type BatchGetCommandOutput,
  DeleteCommand,
  DynamoDBDocumentClient,
  GetCommand,
  PutCommand,
  QueryCommand,
} from '@aws-sdk/lib-dynamodb';
import { BadRequestException, Injectable, ServiceUnavailableException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { ProductItem } from './product-item.model.js';
import type { Product } from './products.schema.js';

const CATALOG = 'PRODUCT';

@Injectable()
export class ProductsRepository {
  constructor(
    private readonly client: DynamoDBDocumentClient,
    private readonly config: ConfigService,
  ) {}

  private get tableName() {
    return this.config.getOrThrow<string>('PRODUCTS_TABLE_NAME');
  }

  async readPrices(ids: string[]): Promise<ProductPrice[]> {
    const table = this.tableName;
    let pending = ids.map(id => ({ id }));
    const prices: ProductPrice[] = [];
    const maxAttempts = 4;
    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      const result: BatchGetCommandOutput = await this.client.send(new BatchGetCommand({
        RequestItems: { [table]: {
          Keys: pending, ConsistentRead: true, ProjectionExpression: 'id, priceInCents, currency',
        } },
      }));
      for (const row of result.Responses?.[table] ?? []) prices.push(productPrice.parse(row));
      const remaining = result.UnprocessedKeys?.[table]?.Keys;
      if (!remaining?.length) return prices;
      pending = remaining.map(key => ({ id: String(key.id) }));
      if (attempt < maxAttempts) await delay((1 + Math.random()) * 25 * 2 ** (attempt - 1));
    }
    throw new ServiceUnavailableException('Catalog price read was incomplete');
  }

  async create(product: Product): Promise<Product> {
    // Store the catalog key so new products are included in the list index.
    const item: ProductItem = { ...product, catalog: CATALOG };
    await this.client.send(
      new PutCommand({
        TableName: this.tableName,
        Item: item,
        ConditionExpression: 'attribute_not_exists(id)',
      }),
    );
    return product;
  }

  async get(id: string) {
    // Read the base table consistently so a fresh GET can see the preceding write.
    const { Item } = await this.client.send(
      new GetCommand({
        TableName: this.tableName,
        Key: { id },
        ConsistentRead: true,
      }),
    );
    if (!Item) return undefined;
    const { catalog: _catalog, ...product } = Item;
    return product;
  }

  async replace(product: Product): Promise<boolean> {
    try {
      // Replace the item atomically, but never create it if it is absent.
      await this.client.send(
        new PutCommand({
          TableName: this.tableName,
          Item: { ...product, catalog: CATALOG },
          ConditionExpression: 'attribute_exists(id)',
        }),
      );
      return true;
    } catch (error) {
      if (error instanceof ConditionalCheckFailedException) return false;
      throw error;
    }
  }

  async delete(id: string): Promise<void> {
    await this.client.send(
      new DeleteCommand({ TableName: this.tableName, Key: { id } }),
    );
  }

  // Both indexes share the id sort key; each query uses exactly one partition.
  async list(limit: number, cursor?: string, category?: string) {
    const partitionKey = category === undefined ? 'catalog' : 'category';
    const partitionValue = category ?? CATALOG;
    const index =
      category === undefined
        ? 'PRODUCTS_CATALOG_INDEX_NAME'
        : 'PRODUCTS_CATEGORY_INDEX_NAME';
    // Keep existing catalog cursors valid, but bind category cursors to their category.
    const scope = category === undefined ? '' : category + '.';
    if (
      cursor !== undefined &&
      (typeof cursor !== 'string' || !cursor.startsWith(scope))
    ) {
      throw new BadRequestException('Invalid cursor');
    }
    const id =
      cursor === undefined
        ? undefined
        : decodeCursor(cursor.slice(scope.length));
    const { Items = [], LastEvaluatedKey } = await this.client.send(
      new QueryCommand({
        TableName: this.tableName,
        IndexName: this.config.getOrThrow<string>(index),
        KeyConditionExpression: '#' + partitionKey + ' = :' + partitionKey,
        ExpressionAttributeNames: { ['#' + partitionKey]: partitionKey },
        ExpressionAttributeValues: { [':' + partitionKey]: partitionValue },
        ExclusiveStartKey:
          id === undefined ? undefined : { [partitionKey]: partitionValue, id },
        Limit: limit,
      }),
    );

    return {
      items: Items.map(({ catalog: _catalog, ...product }) => product),
      ...(typeof LastEvaluatedKey?.id === 'string'
        ? {
            nextCursor:
              scope +
              Buffer.from(LastEvaluatedKey.id, 'utf8').toString('base64url'),
          }
        : {}),
    };
  }
}

// Reject malformed cursors and never let callers control the catalog partition.
function decodeCursor(cursor: string): string {
  if (
    typeof cursor !== 'string' ||
    cursor.length > 1366 ||
    !/^[A-Za-z0-9_-]+$/.test(cursor)
  ) {
    throw new BadRequestException('Invalid cursor');
  }
  const id = Buffer.from(cursor, 'base64url').toString('utf8');
  if (!id || Buffer.byteLength(id) > 1024) {
    throw new BadRequestException('Invalid cursor');
  }
  return id;
}
