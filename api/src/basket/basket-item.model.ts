import type { CheckoutEvent } from '../commerce/checkout-event.js';
import type { PricedBasketItem } from './basket.schema.js';

// Shape of a new DynamoDB basket row. Legacy rows may omit revision or all pricing fields.
export interface BasketItemRecord {
  ownerId: string; // Partition key: one basket per caller.
  revision: string;
  items: PricedBasketItem[];
  currency: string | null;
  subtotalInCents?: number;
  discountInCents?: number;
  totalPriceInCents: number;
  updatedAt: string;
  checkout?: CheckoutEvent; // Private retry state; never returned over HTTP.
}
