import { z } from 'zod';
import { centsSchema, currencySchema } from './checkout-event.js';
import { couponCodeSchema, percentageSchema } from './coupon.js';

export const couponEvaluationSchema = z.strictObject({
  couponCode: couponCodeSchema,
  currency: currencySchema,
  subtotalInCents: centsSchema,
});

export const couponDecisionSchema = z.discriminatedUnion('eligible', [
  z.strictObject({ eligible: z.literal(false) }),
  z.strictObject({ eligible: z.literal(true), percentage: percentageSchema }),
]);

export type CouponEvaluation = z.infer<typeof couponEvaluationSchema>;
export type CouponDecision = z.infer<typeof couponDecisionSchema>;
