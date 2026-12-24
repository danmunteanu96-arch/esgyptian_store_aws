import { randomUUID } from 'node:crypto';
import {
  DeleteCommand,
  DynamoDBDocumentClient,
  GetCommand,
  PutCommand,
  QueryCommand,
  TransactWriteCommand,
} from '@aws-sdk/lib-dynamodb';
import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { couponKey, couponScope } from '../commerce/coupon.js';
import type { CouponItem, CouponTerms } from './coupon-item.model.js';

@Injectable()
export class CouponRepository {
  constructor(
    private readonly db: DynamoDBDocumentClient,
    private readonly config: ConfigService,
  ) {}

  private get table() {
    return this.config.getOrThrow<string>('COUPONS_TABLE_NAME');
  }

  private item(code: string, terms: CouponTerms): CouponItem {
    // Omit optional fields rather than storing undefined in DynamoDB.
    return {
      ...couponKey(code),
      percentage: terms.percentage,
      ...(terms.minimumSpend ? { minimumSpend: terms.minimumSpend } : {}),
    };
  }

  async create(quantity: number, terms: CouponTerms): Promise<CouponItem[]> {
    const items = Array.from({ length: quantity }, () =>
      this.item(randomUUID().replaceAll('-', '').toUpperCase(), terms),
    );
    await this.db.send(
      new TransactWriteCommand({
        TransactItems: items.map((Item) => ({
          Put: {
            TableName: this.table,
            Item,
            ConditionExpression: 'attribute_not_exists(code)',
          },
        })),
      }),
    );
    return items;
  }

  async get(code: string): Promise<CouponItem | undefined> {
    const { Item } = await this.db.send(
      new GetCommand({
        TableName: this.table,
        Key: couponKey(code),
        ConsistentRead: true,
      }),
    );
    return Item as CouponItem | undefined;
  }

  async list(cursor?: string) {
    const result = await this.db.send(
      new QueryCommand({
        TableName: this.table,
        KeyConditionExpression: '#scope = :scope',
        ExpressionAttributeNames: { '#scope': 'scope' },
        ExpressionAttributeValues: { ':scope': couponScope },
        Limit: 25,
        ExclusiveStartKey: cursor ? couponKey(cursor) : undefined,
      }),
    );
    return {
      items: (result.Items ?? []) as CouponItem[],
      nextCursor: result.LastEvaluatedKey?.code as string | undefined,
    };
  }

  async replace(code: string, terms: CouponTerms): Promise<CouponItem> {
    const Item = this.item(code, terms);
    await this.db.send(
      new PutCommand({
        TableName: this.table,
        Item,
        ConditionExpression: 'attribute_exists(code)',
      }),
    );
    return Item;
  }

  async delete(code: string) {
    await this.db.send(
      new DeleteCommand({
        TableName: this.table,
        Key: couponKey(code),
        ConditionExpression: 'attribute_exists(code)',
      }),
    );
  }
}
