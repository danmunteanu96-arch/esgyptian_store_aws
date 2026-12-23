import { randomUUID } from 'node:crypto';
import {
  ConflictException,
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { BasketRepository } from './basket.repository.js';
import type {
  Basket,
  BasketCheckoutInput,
  BasketInput,
  PricedBasket,
} from './basket.schema.js';
import { CheckoutPublisher } from './checkout.publisher.js';
import { ProductPricesRepository } from './product-prices.repository.js';

@Injectable()
export class BasketService {
  constructor(
    private readonly baskets: BasketRepository,
    private readonly checkoutPublisher: CheckoutPublisher,
    private readonly productPrices: ProductPricesRepository,
    private readonly config: ConfigService,
  ) {}

  async save(ownerId: string, input: BasketInput): Promise<PricedBasket> {
    const prices = await this.productPrices.read(
      input.items.map((item) => item.productId),
    );
    let currency: string | null = null;
    let subtotalInCents = 0;

    // A basket has one currency, and all arithmetic stays in exact integer cents.
    const items = input.items.map((item) => {
      const price = prices.get(item.productId);
      if (!price) throw new UnprocessableEntityException('Product not found');
      if (currency !== null && currency !== price.currency) {
        throw new UnprocessableEntityException('Basket must use one currency');
      }
      currency = price.currency;
      const lineTotalInCents = price.unitPriceInCents * item.quantity;
      subtotalInCents += lineTotalInCents;
      if (
        !Number.isSafeInteger(lineTotalInCents) ||
        !Number.isSafeInteger(subtotalInCents)
      ) {
        throw new UnprocessableEntityException(
          'Basket total exceeds the supported range',
        );
      }
      return {
        ...item,
        unitPriceInCents: price.unitPriceInCents,
        lineTotalInCents,
      };
    });

    const basket = {
      items,
      currency,
      subtotalInCents,
      discountInCents: 0,
      totalPriceInCents: subtotalInCents,
      updatedAt: new Date().toISOString(),
    };
    await this.baskets.save(ownerId, basket);
    return basket;
  }

  async read(ownerId: string): Promise<Basket> {
    const basket = await this.baskets.read(ownerId);
    if (!basket) throw new NotFoundException('Basket not found');
    return basket;
  }

  async checkout(
    ownerId: string,
    { couponCode }: BasketCheckoutInput,
  ): Promise<{ eventId: string }> {
    if (
      couponCode &&
      (couponCode !== 'TEST20' || this.config.get('APP_ENV') !== 'dev')
    ) {
      throw new UnprocessableEntityException('Coupon is unavailable');
    }
    const basket = await this.read(ownerId);
    if (!basket.items.length) throw new ConflictException('Basket is empty');
    if (!('totalPriceInCents' in basket) || !basket.currency) {
      throw new ConflictException('Save the basket again before checkout');
    }
    let { subtotalInCents, discountInCents, totalPriceInCents } = basket;
    if (couponCode || basket.couponCode) {
      // Always start from the original subtotal. Retrying cannot stack the discount.
      subtotalInCents ??= totalPriceInCents;
      discountInCents = couponCode ? Number(BigInt(subtotalInCents) / 5n) : 0;
      totalPriceInCents = subtotalInCents - discountInCents;
      await this.baskets.save(
        ownerId,
        {
          items: basket.items,
          currency: basket.currency,
          subtotalInCents,
          discountInCents,
          totalPriceInCents,
          ...(couponCode ? { couponCode } : {}),
          updatedAt: new Date(
            Math.max(Date.now(), Date.parse(basket.updatedAt) + 1),
          ).toISOString(),
        },
        basket.updatedAt,
      );
    }

    // Acceptance means the bus took this event; it does not mean an order exists.
    const eventId = await this.checkoutPublisher.publish({
      version: 1,
      checkoutId: randomUUID(),
      ownerId,
      items: basket.items,
      subtotalInCents,
      discountInCents,
      couponCode,
      totalPriceInCents,
      currency: basket.currency,
    });
    return { eventId };
  }
}
