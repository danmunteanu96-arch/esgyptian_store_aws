import { ConditionalCheckFailedException } from '@aws-sdk/client-dynamodb';
import {
  DynamoDBDocumentClient,
  GetCommand,
  PutCommand,
  QueryCommand,
} from '@aws-sdk/lib-dynamodb';
import { defaultPageSize } from '../http/page-size.js';
import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { OrderItem } from './order-item.model.js';
import type { CheckoutEvent } from '../service-messages/checkout-event.js';

@Injectable()
export class OrderRepository {
  constructor(
    private readonly db: DynamoDBDocumentClient,
    private readonly config: ConfigService,
  ) {}

  private get table() {
    return this.config.getOrThrow<string>('ORDERS_TABLE_NAME');
  }

  async create(event: CheckoutEvent) {
    const { checkoutId: orderId, ...snapshot } = event;
    const item: OrderItem = {
      ...snapshot,
      orderId,
      createdAt: new Date().toISOString(),
    };
    try {
      await this.db.send(
        new PutCommand({
          TableName: this.table,
          Item: item,
          ConditionExpression: 'attribute_not_exists(orderId)',
        }),
      );
    } catch (error) {
      // Standard SQS can redeliver. Never replace the original order.
      if (!(error instanceof ConditionalCheckFailedException)) throw error;
    }
  }

  async get(ownerId: string, orderId: string) {
    return (
      await this.db.send(
        new GetCommand({
          TableName: this.table,
          Key: { ownerId, orderId },
          ConsistentRead: true,
        }),
      )
    ).Item as OrderItem | undefined;
  }

  async list(ownerId: string, cursor?: string, limit = defaultPageSize) {
    const result = await this.db.send(
      new QueryCommand({
        TableName: this.table,
        KeyConditionExpression: 'ownerId = :owner',
        ExpressionAttributeValues: { ':owner': ownerId },
        ConsistentRead: true,
        Limit: limit,
        ExclusiveStartKey: cursor ? { ownerId, orderId: cursor } : undefined,
      }),
    );
    return {
      items: (result.Items ?? []) as OrderItem[],
      nextCursor: result.LastEvaluatedKey?.orderId as string | undefined,
    };
  }
}
