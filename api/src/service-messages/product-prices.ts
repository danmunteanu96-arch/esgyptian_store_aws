import { z } from 'zod';

// Only these fields from the existing GET /product/{id} response are needed by Basket.
export const productPrice = z.object({
  id: z.uuidv4(),
  priceInCents: z.number().int().nonnegative(),
  currency: z.string().regex(/^[A-Z]{3}$/),
});
export type PriceQuote = { unitPriceInCents: number; currency: string };
