import { randomUUID } from 'node:crypto';
import { ConditionalCheckFailedException } from '@aws-sdk/client-dynamodb';
import {
  DeleteCommand,
  DynamoDBDocumentClient,
  GetCommand,
  PutCommand,
} from '@aws-sdk/lib-dynamodb';
import { ConflictException, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { CheckoutEvent } from '../commerce/checkout-event.js';
import type { Basket, PricedBasket } from './basket.schema.js';

import type { BasketItemRecord } from './basket-item.model.js';

type CheckoutState = Partial<Pick<BasketItemRecord, 'revision' | 'checkout'>>;
type StoredBasket = Basket & CheckoutState;

@Injectable()
export class BasketRepository {
  constructor(
    private readonly client: DynamoDBDocumentClient,
    private readonly config: ConfigService,
  ) {}

  private get table() {
    return this.config.getOrThrow<string>('BASKET_TABLE_NAME');
  }

  async save(ownerId: string, basket: PricedBasket): Promise<void> {
    const item: BasketItemRecord = {
      ownerId,
      ...basket,
      revision: randomUUID(),
    };
    await this.client.send(
      new PutCommand({
        TableName: this.table,
        Item: item,
      }),
    );
  }

  async freeze(
    ownerId: string,
    basket: PricedBasket & CheckoutState,
    checkout: CheckoutEvent,
  ): Promise<void> {
    try {
      await this.client.send(
        new PutCommand({
          TableName: this.table,
          Item: { ownerId, ...basket, checkout },
          ConditionExpression: basket.revision
            ? '#revision = :expected AND attribute_not_exists(#checkout)'
            : 'attribute_not_exists(#revision) AND #updatedAt = :expected AND attribute_not_exists(#checkout)',
          ExpressionAttributeNames: {
            '#revision': 'revision',
            '#checkout': 'checkout',
            ...(!basket.revision && { '#updatedAt': 'updatedAt' }),
          },
          ExpressionAttributeValues: {
            ':expected': basket.revision ?? basket.updatedAt,
          },
        }),
      );
    } catch (error) {
      if (error instanceof ConditionalCheckFailedException)
        throw new ConflictException('Basket changed during checkout');
      throw error;
    }
  }

  async consume(ownerId: string, checkoutId: string): Promise<void> {
    try {
      await this.client.send(
        new DeleteCommand({
          TableName: this.table,
          Key: { ownerId },
          ConditionExpression: '#checkout.checkoutId = :id',
          ExpressionAttributeNames: { '#checkout': 'checkout' },
          ExpressionAttributeValues: { ':id': checkoutId },
        }),
      );
    } catch (error) {
      // Another retry may have consumed it, or a new basket has already replaced it.
      if (!(error instanceof ConditionalCheckFailedException)) throw error;
    }
  }

  async read(ownerId: string): Promise<StoredBasket | undefined> {
    const { Item } = await this.client.send(
      new GetCommand({
        TableName: this.table,
        Key: { ownerId },
        ConsistentRead: true,
      }),
    );
    if (!Item) return undefined;
    const { ownerId: _owner, ...basket } = Item;
    return basket as StoredBasket;
  }
}
