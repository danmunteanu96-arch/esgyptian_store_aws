import type { CheckoutLine } from '../commerce/checkout-event.js';

export interface OrderItem {
  ownerId: string; // Partition key.
  orderId: string; // Sort key.
  version: 1;
  items: CheckoutLine[];
  currency: string;
  subtotalInCents: number;
  discountInCents: number;
  totalPriceInCents: number;
  couponCode?: string;
  createdAt: string;
}
