import { expect, test } from '@jest/globals';
import { checkoutEventSchema, hasConsistentTotals } from './checkout-event.js';

const id = 'e86a963d-b7c0-4de0-9e19-ffab52586a22';
const snapshot = {
  version: 1,
  checkoutId: id,
  ownerId: '111111111111:caller',
  items: [
    {
      productId: id,
      quantity: 2,
      unitPriceInCents: 2500,
      lineTotalInCents: 5000,
    },
  ],
  currency: 'USD',
  subtotalInCents: 5000,
  discountInCents: 1000,
  totalPriceInCents: 4000,
};

test('parses message shape separately from checking its totals', () => {
  expect(checkoutEventSchema.safeParse({ ...snapshot, version: 2 }).success).toBe(false);
  expect(hasConsistentTotals(checkoutEventSchema.parse(snapshot))).toBe(true);
  expect(
    hasConsistentTotals(
      checkoutEventSchema.parse({ ...snapshot, totalPriceInCents: 4001 }),
    ),
  ).toBe(false);
  expect(
    checkoutEventSchema.safeParse({ ...snapshot, items: [{ productId: id }] })
      .success,
  ).toBe(false);
});
