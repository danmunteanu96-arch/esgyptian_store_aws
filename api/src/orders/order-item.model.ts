import type { CheckoutLine, CheckoutEvent } from '../service-messages/checkout-event.js';

export interface OrderItem {
  ownerId: string; // Partition key.
  orderId: string; // Sort key.
  version: CheckoutEvent['version'];
  items: CheckoutLine[];
  currency: string;
  subtotalInCents: number;
  discountInCents: number;
  totalPriceInCents: number;
  couponCode?: string;
  createdAt: string;
}
