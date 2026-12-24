import { ConflictException } from '@nestjs/common';
import { z } from 'zod';
import {
  checkoutEventSchema,
  centsSchema,
  currencySchema,
  hasConsistentTotals,
  type CheckoutEvent,
} from '../service-messages/checkout-event.js';
import { basketInputSchema } from './basket.schema.js';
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

const metadata = {
  updatedAt: z.iso.datetime(),
  revision: z.string().min(1).optional(),
};
const legacyRow = basketInputSchema.extend(metadata);
const pricedLine = z.strictObject({
  productId: z.uuidv4(),
  quantity: z.number().int().min(1).max(99),
  unitPriceInCents: centsSchema,
  lineTotalInCents: centsSchema,
});
const pricedRow = z.strictObject({
  ...metadata,
  items: z.array(pricedLine).max(50),
  currency: currencySchema.nullable(),
  totalPriceInCents: centsSchema,
  subtotalInCents: centsSchema.optional(),
  discountInCents: z.literal(0).optional(),
  checkout: checkoutEventSchema.optional(),
});

export function parseBasketRecord(
  item: Record<string, unknown>,
  ownerId: string,
) {
  const { ownerId: storedOwner, ...fields } = item;
  const invalid = () =>
    new ConflictException('Invalid stored basket; save the basket again');
  if (storedOwner !== ownerId) throw invalid();
  if (!('totalPriceInCents' in fields)) {
    const legacy = legacyRow.safeParse(fields);
    if (!legacy.success) throw invalid();
    return legacy.data;
  }
  const parsed = pricedRow.safeParse(fields);
  if (!parsed.success) throw invalid();
  const basket = parsed.data;
  const { items, checkout } = basket;
  const subtotal = items.reduce((sum, line) => sum + line.lineTotalInCents, 0);
  if (
    items.some(
      (line) => line.quantity * line.unitPriceInCents !== line.lineTotalInCents,
    ) ||
    new Set(items.map((line) => line.productId)).size !== items.length ||
    !Number.isSafeInteger(subtotal) ||
    subtotal !== basket.totalPriceInCents ||
    (basket.subtotalInCents !== undefined &&
      subtotal !== basket.subtotalInCents) ||
    items.length > 0 !== (basket.currency !== null)
  )
    throw invalid();

  if (
    checkout &&
    (checkout.ownerId !== ownerId ||
      checkout.currency !== basket.currency ||
      checkout.subtotalInCents !== subtotal ||
      !hasConsistentTotals(checkout) ||
      checkout.items.length !== items.length ||
      items.some((line, i) => {
        const other = checkout.items[i];
        return (
          line.productId !== other.productId ||
          line.quantity !== other.quantity ||
          line.unitPriceInCents !== other.unitPriceInCents ||
          line.lineTotalInCents !== other.lineTotalInCents
        );
      }))
  )
    throw invalid();
  return basket;
}
