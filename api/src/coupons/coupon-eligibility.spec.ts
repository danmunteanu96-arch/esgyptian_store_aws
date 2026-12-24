import { expect, test } from '@jest/globals';
import { evaluateCoupon } from './coupon-eligibility.js';

const coupon = { scope: 'coupons' as const, code: 'SAVE20', percentage: 20, minimumSpend: { currency: 'USD', amountInCents: 5000 } };

test.each([[4999, 'USD', false], [5000, 'USD', true], [5001, 'USD', true], [5000, 'EUR', false]] as const)(
  'checks the inclusive minimum spend (%i %s)', (subtotalInCents, currency, eligible) => {
    expect(evaluateCoupon(coupon, { couponCode: coupon.code, subtotalInCents, currency })).toEqual(
      eligible ? { eligible: true, percentage: 20 } : { eligible: false },
    );
  },
);

test('keeps existing coupons usable without a minimum', () => {
  const { minimumSpend: _minimumSpend, ...legacy } = coupon;
  expect(evaluateCoupon(legacy, { couponCode: legacy.code, subtotalInCents: 100, currency: 'EUR' })).toEqual({ eligible: true, percentage: 20 });
  expect(evaluateCoupon(undefined, { couponCode: legacy.code, subtotalInCents: 100, currency: 'EUR' })).toEqual({ eligible: false });
});
