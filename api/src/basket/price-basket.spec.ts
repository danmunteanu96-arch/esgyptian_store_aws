import { priceBasket } from './price-basket.js';

const items = [{ productId: 'a', quantity: 2 }, { productId: 'b', quantity: 3 }];
const updatedAt = '2026-01-01T00:00:00.000Z';
function prices(a: number, b: number, secondCurrency = 'USD') {
  return new Map([
    ['a', { productId: 'a', unitPriceInCents: a, currency: 'USD' }],
    ['b', { productId: 'b', unitPriceInCents: b, currency: secondCurrency }],
  ]);
}

test('prices quantities in integer cents before any checkout discount', () => {
  expect(priceBasket(items, prices(250, 99), updatedAt)).toEqual({
    items: [
      { ...items[0], unitPriceInCents: 250, lineTotalInCents: 500 },
      { ...items[1], unitPriceInCents: 99, lineTotalInCents: 297 },
    ],
    currency: 'USD', subtotalInCents: 797, discountInCents: 0, totalPriceInCents: 797, updatedAt,
  });
});

test('empty basket has zero total and no currency', () => {
  expect(priceBasket([], new Map(), updatedAt)).toMatchObject({ items: [], currency: null, totalPriceInCents: 0 });
});

test('rejects missing quotes and mixed currencies', () => {
  expect(() => priceBasket(items, new Map(), updatedAt)).toThrow('Product not found');
  expect(() => priceBasket(items, prices(1, 1, 'EUR'), updatedAt)).toThrow('Basket must use one currency');
});

test('rejects overflow on a single line or when summing otherwise safe lines', () => {
  const max = Number.MAX_SAFE_INTEGER;
  expect(() => priceBasket(items, prices(max, 1), updatedAt)).toThrow('exceeds the supported range');
  expect(() => priceBasket(items, prices(Math.floor(max / 2), 1), updatedAt)).toThrow('exceeds the supported range');
});
