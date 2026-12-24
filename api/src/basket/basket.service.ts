import { randomUUID } from 'node:crypto';
import {
  ConflictException,
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import type { CheckoutEvent } from '../commerce/checkout-event.js';
import { BasketRepository } from './basket.repository.js';
import type {
  Basket,
  BasketCheckoutInput,
  BasketInput,
  PricedBasket,
} from './basket.schema.js';
import { CheckoutPublisher } from './checkout.publisher.js';
import { CouponLookup } from './coupon-lookup.js';
import { ProductPricesRepository } from './product-prices.repository.js';

@Injectable()
export class BasketService {
  constructor(
    private readonly baskets: BasketRepository,
    private readonly checkoutPublisher: CheckoutPublisher,
    private readonly productPrices: ProductPricesRepository,
    private readonly coupons: CouponLookup,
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
    const {
      checkout: _checkout,
      revision: _revision,
      ...publicBasket
    } = basket;
    return publicBasket;
  }

  async checkout(
    ownerId: string,
    { couponCode }: BasketCheckoutInput,
  ): Promise<{ orderId: string; eventId: string }> {
    const basket = await this.baskets.read(ownerId);
    if (!basket) throw new NotFoundException('Basket not found');
    if (!basket.items.length) throw new ConflictException('Basket is empty');
    if (!('totalPriceInCents' in basket) || !basket.currency) {
      throw new ConflictException('Save the basket again before checkout');
    }

    let checkout = basket.checkout;
    if (checkout && checkout.couponCode !== couponCode) {
      throw new ConflictException(
        'Retry with the original coupon or save a new basket',
      );
    }

    if (!checkout) {
      const subtotalInCents =
        basket.subtotalInCents ?? basket.totalPriceInCents;
      const percentage = couponCode
        ? await this.coupons.percentage({
            couponCode,
            currency: basket.currency,
            subtotalInCents,
          })
        : 0;
      // Freeze the amount and order ID before publishing so retries cannot change the order.
      const discountInCents = Number(
        (BigInt(subtotalInCents) * BigInt(percentage)) / 100n,
      );
      checkout = {
        version: 1,
        checkoutId: randomUUID(),
        ownerId,
        items: basket.items,
        currency: basket.currency,
        subtotalInCents,
        discountInCents,
        totalPriceInCents: subtotalInCents - discountInCents,
        ...(couponCode ? { couponCode } : {}),
      } satisfies CheckoutEvent;
      await this.baskets.freeze(ownerId, basket, checkout);
    }

    const eventId = await this.checkoutPublisher.publish(checkout);
    await this.baskets.consume(ownerId, checkout.checkoutId);
    return { orderId: checkout.checkoutId, eventId };
  }
}
