import { randomUUID } from 'node:crypto';
import {
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { createCheckoutEvent, type CheckoutEvent } from '../service-messages/checkout-event.js';
import { priceBasket } from './price-basket.js';
import { BasketRepository } from './basket.repository.js';
import type {
  Basket,
  BasketCheckoutInput,
  BasketInput,
  PricedBasket,
} from './basket.schema.js';
import { CheckoutPublisher } from './checkout.publisher.js';
import { CouponLookup } from './coupon-lookup.js';
import { ProductPricesClient } from './product-prices.client.js';

@Injectable()
export class BasketService {
  constructor(
    private readonly baskets: BasketRepository,
    private readonly checkoutPublisher: CheckoutPublisher,
    private readonly productPrices: ProductPricesClient,
    private readonly coupons: CouponLookup,
  ) {}

  async save(ownerId: string, input: BasketInput): Promise<PricedBasket> {
    const prices = await this.productPrices.read(
      input.items.map((item) => item.productId),
    );
    const basket = priceBasket(input.items, prices, new Date().toISOString());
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

    const checkout = basket.checkout
      ? this.resumeCheckout(basket.checkout, couponCode)
      : await this.startCheckout(ownerId, basket, basket.currency, couponCode);

    const eventId = await this.checkoutPublisher.publish(checkout);
    await this.baskets.consume(ownerId, checkout.checkoutId);
    return { orderId: checkout.checkoutId, eventId };
  }

  private resumeCheckout(
    pending: CheckoutEvent,
    couponCode?: string,
  ): CheckoutEvent {
    if (pending.couponCode !== couponCode)
      throw new ConflictException(
        'Retry with the original coupon or save a new basket',
      );
    return pending;
  }

  private async startCheckout(
    ownerId: string,
    basket: PricedBasket,
    currency: string,
    couponCode?: string,
  ) {
    const subtotalInCents = basket.subtotalInCents ?? basket.totalPriceInCents;
    const percentage = couponCode
      ? await this.coupons.percentage({
          couponCode,
          currency,
          subtotalInCents,
        })
      : 0;
    // Freeze the amount and order ID before publishing so retries cannot change the order.
    const discountInCents = Number(
      (BigInt(subtotalInCents) * BigInt(percentage)) / 100n,
    );
    const checkout = createCheckoutEvent({
      checkoutId: randomUUID(),
      ownerId,
      items: basket.items,
      currency,
      subtotalInCents,
      discountInCents,
      totalPriceInCents: subtotalInCents - discountInCents,
      ...(couponCode ? { couponCode } : {}),
    });

    await this.baskets.recordPendingCheckout(ownerId, basket, checkout);
    return checkout;
  }
}
