import { UnprocessableEntityException } from '@nestjs/common';
import type { PriceQuote } from '../service-messages/product-prices.js';
import type { BasketItem, PricedBasket, PricedBasketItem } from './basket.schema.js';

export function priceBasket(
  requestedItems: readonly BasketItem[],
  prices: ReadonlyMap<string, PriceQuote>,
  updatedAt: string,
): PricedBasket {
  const items: PricedBasketItem[] = [];
  let currency: string | null = null;
  let subtotalInCents = 0;

  for (const { productId, quantity } of requestedItems) {
    const price = prices.get(productId);
    if (!price) throw new UnprocessableEntityException('Product not found');
    if (currency !== null && currency !== price.currency) {
      throw new UnprocessableEntityException('Basket must use one currency');
    }

    currency = price.currency;
    const { unitPriceInCents } = price;
    const lineTotalInCents = safeCents(unitPriceInCents * quantity);
    subtotalInCents = safeCents(subtotalInCents + lineTotalInCents);
    items.push({ productId, quantity, unitPriceInCents, lineTotalInCents });
  }

  return { items, currency, subtotalInCents, discountInCents: 0, totalPriceInCents: subtotalInCents, updatedAt };
}

function safeCents(amount: number): number {
  if (!Number.isSafeInteger(amount)) {
    throw new UnprocessableEntityException('Basket total exceeds the supported range');
  }
  return amount;
}
