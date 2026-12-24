import { z } from 'zod';
import { centsSchema, currencySchema } from '../service-messages/checkout-event.js';
import { percentageSchema } from '../service-messages/coupon.js';

const minimumSpend = z.strictObject({ currency: currencySchema, amountInCents: centsSchema.min(1) });
const terms = { percentage: percentageSchema, minimumSpend: minimumSpend.optional() };
export const createCouponsSchema = z.strictObject({ quantity: z.number().int().min(1).max(25), ...terms });
export const replaceCouponSchema = z.strictObject(terms);
export type CreateCoupons = z.infer<typeof createCouponsSchema>;
export type ReplaceCoupon = z.infer<typeof replaceCouponSchema>;
