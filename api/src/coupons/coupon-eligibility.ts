import type {
  CouponDecision,
  CouponEvaluation,
} from '../service-messages/coupon-evaluation.js';
import type { CouponItem } from './coupon-item.model.js';

export function evaluateCoupon(
  coupon: CouponItem | undefined,
  input: CouponEvaluation,
): CouponDecision {
  if (!coupon) return { eligible: false };
  const minimum = coupon.minimumSpend;
  if (
    minimum &&
    (input.currency !== minimum.currency ||
      input.subtotalInCents < minimum.amountInCents)
  ) {
    return { eligible: false };
  }
  return { eligible: true, percentage: coupon.percentage };
}
