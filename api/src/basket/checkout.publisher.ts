import {
  EventBridgeClient,
  PutEventsCommand,
} from '@aws-sdk/client-eventbridge';
import { BadGatewayException, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { PricedBasket } from './basket.schema.js';

export interface CheckoutEvent extends Pick<
  PricedBasket,
  | 'items'
  | 'subtotalInCents'
  | 'discountInCents'
  | 'couponCode'
  | 'totalPriceInCents'
> {
  currency: string;
  version: 1;
  checkoutId: string;
  ownerId: string;
}

// Preserve the SDK code and request ID for the global logger, not the client response.
class CheckoutPublishException extends BadGatewayException {
  constructor(
    readonly code: string,
    readonly $metadata?: { requestId?: string },
  ) {
    super('Checkout event was not accepted');
  }
}

@Injectable()
export class CheckoutPublisher {
  constructor(
    private readonly client: EventBridgeClient,
    private readonly config: ConfigService,
  ) {}

  async publish(detail: CheckoutEvent): Promise<string> {
    const result = await this.client.send(
      new PutEventsCommand({
        Entries: [
          {
            EventBusName: this.config.getOrThrow<string>(
              'BASKET_EVENT_BUS_NAME',
            ),
            Source: 'basket',
            DetailType: 'place_order',
            Detail: JSON.stringify(detail),
          },
        ],
      }),
    );
    const entry = result.Entries?.[0];
    // PutEvents can return HTTP 200 with a rejected entry.
    if (
      result.FailedEntryCount !== 0 ||
      !entry?.EventId ||
      entry.ErrorCode ||
      entry.ErrorMessage
    ) {
      throw new CheckoutPublishException(
        entry?.ErrorCode ?? 'MissingEventAcceptance',
        result.$metadata,
      );
    }
    return entry.EventId;
  }
}
