import { z } from 'zod';
import { couponCodeSchema } from './coupon.js';

export const centsSchema = z.number().int().nonnegative();
export const currencySchema = z.string().regex(/^[A-Z]{3}$/);
export const ownerIdSchema = z
  .string()
  .regex(/^\d{12}:[A-Za-z0-9+=,.@_:/-]{1,256}$/);

const checkoutLineSchema = z.strictObject({
  productId: z.uuidv4(),
  quantity: z.number().int().min(1).max(99),
  unitPriceInCents: centsSchema,
  lineTotalInCents: centsSchema,
});

const checkoutEventVersion = 1;

export const checkoutEventSchema = z.strictObject({
  version: z.literal(checkoutEventVersion),
  checkoutId: z.uuidv4(),
  ownerId: ownerIdSchema,
  items: z.array(checkoutLineSchema).min(1).max(50),
  currency: currencySchema,
  subtotalInCents: centsSchema,
  discountInCents: centsSchema,
  totalPriceInCents: centsSchema,
  couponCode: couponCodeSchema.optional(),
});

export type CheckoutLine = z.infer<typeof checkoutLineSchema>;
export type CheckoutEvent = z.infer<typeof checkoutEventSchema>;

export function createCheckoutEvent(data: Omit<CheckoutEvent, 'version'>): CheckoutEvent {
  return { version: checkoutEventVersion, ...data };
}

export function hasConsistentTotals(event: CheckoutEvent): boolean {
  let subtotal = 0;
  for (const item of event.items) {
    if (item.unitPriceInCents * item.quantity !== item.lineTotalInCents)
      return false;
    subtotal += item.lineTotalInCents;
    if (!Number.isSafeInteger(subtotal)) return false;
  }
  return (
    subtotal === event.subtotalInCents &&
    subtotal - event.discountInCents === event.totalPriceInCents
  );
}
