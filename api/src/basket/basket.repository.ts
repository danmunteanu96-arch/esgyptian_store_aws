import { ConditionalCheckFailedException } from '@aws-sdk/client-dynamodb';
import {
  DynamoDBDocumentClient,
  GetCommand,
  PutCommand,
} from '@aws-sdk/lib-dynamodb';
import { ConflictException, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Basket, PricedBasket } from './basket.schema.js';

@Injectable()
export class BasketRepository {
  constructor(
    private readonly client: DynamoDBDocumentClient,
    private readonly config: ConfigService,
  ) {}

  async save(
    ownerId: string,
    basket: PricedBasket,
    expectedUpdatedAt?: string,
  ): Promise<void> {
    try {
      await this.client.send(
        new PutCommand({
          TableName: this.config.getOrThrow<string>('BASKET_TABLE_NAME'),
          Item: { ownerId, ...basket },
          ...(expectedUpdatedAt !== undefined
            ? {
                ConditionExpression: '#updatedAt = :expected',
                ExpressionAttributeNames: { '#updatedAt': 'updatedAt' },
                ExpressionAttributeValues: { ':expected': expectedUpdatedAt },
              }
            : {}),
        }),
      );
    } catch (error) {
      if (error instanceof ConditionalCheckFailedException) {
        throw new ConflictException('Basket changed during checkout');
      }
      throw error;
    }
  }

  async read(ownerId: string): Promise<Basket | undefined> {
    // The current IAM principal is the only partition this request can see.
    const { Item } = await this.client.send(
      new GetCommand({
        TableName: this.config.getOrThrow<string>('BASKET_TABLE_NAME'),
        Key: { ownerId },
        ConsistentRead: true,
      }),
    );
    if (!Item) return undefined;
    const basket = Item as Basket;
    const { items, updatedAt } = basket;
    // Return the stored snapshot as-is; do not look up or recompute prices here.
    return 'totalPriceInCents' in basket
      ? {
          items: basket.items,
          updatedAt,
          subtotalInCents: basket.subtotalInCents,
          discountInCents: basket.discountInCents,
          couponCode: basket.couponCode,
          totalPriceInCents: basket.totalPriceInCents,
          currency: basket.currency,
        }
      : { items, updatedAt };
  }
}
