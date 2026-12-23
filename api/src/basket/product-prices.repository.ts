import { setTimeout } from 'node:timers/promises';
import {
  BatchGetCommand,
  DynamoDBDocumentClient,
  type BatchGetCommandInput,
  type BatchGetCommandOutput,
} from '@aws-sdk/lib-dynamodb';
import { Injectable, ServiceUnavailableException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

interface ProductPrice {
  unitPriceInCents: number;
  currency: string;
}

@Injectable()
export class ProductPricesRepository {
  constructor(
    private readonly client: DynamoDBDocumentClient,
    private readonly config: ConfigService,
  ) {}

  async read(
    productIds: readonly string[],
  ): Promise<ReadonlyMap<string, ProductPrice>> {
    const prices = new Map<string, ProductPrice>();
    if (!productIds.length) return prices;

    const table = this.config.getOrThrow<string>('PRODUCTS_TABLE_NAME');
    const options = {
      ConsistentRead: true,
      ProjectionExpression: 'id, priceInCents, currency',
    };
    let pending: BatchGetCommandInput['RequestItems'] = {
      [table]: { ...options, Keys: productIds.map((id) => ({ id })) },
    };

    // BatchGet can succeed with unprocessed keys. Retry only those keys with bounded backoff.
    for (let attempt = 0; attempt < 4; attempt++) {
      const result: BatchGetCommandOutput = await this.client.send(
        new BatchGetCommand({ RequestItems: pending }),
      );
      for (const { id, priceInCents, currency } of result.Responses?.[table] ??
        []) {
        if (
          typeof id !== 'string' ||
          typeof priceInCents !== 'number' ||
          !Number.isSafeInteger(priceInCents) ||
          priceInCents < 0 ||
          typeof currency !== 'string' ||
          !/^[A-Z]{3}$/.test(currency)
        ) {
          throw new ServiceUnavailableException('Catalog price is invalid');
        }
        prices.set(id, { unitPriceInCents: priceInCents, currency });
      }

      const keys = result.UnprocessedKeys?.[table]?.Keys;
      if (!keys?.length) return prices;
      if (attempt < 3) {
        pending = { [table]: { ...options, Keys: keys } };
        await setTimeout(25 * 2 ** attempt + Math.floor(Math.random() * 25));
      }
    }

    // Never treat a throttled or incomplete read as an authoritative missing price.
    throw new ServiceUnavailableException(
      'Catalog prices are temporarily unavailable',
    );
  }
}
