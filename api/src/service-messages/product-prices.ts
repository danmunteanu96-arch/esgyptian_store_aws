import { z } from 'zod';

export const priceRequest = z.strictObject({
  productIds: z.array(z.uuidv4().transform(id => id.toLowerCase())).min(1).max(50)
    .refine(ids => new Set(ids).size === ids.length, 'Duplicate product ID'),
});
export type PriceRequest = z.infer<typeof priceRequest>;
export const productPrice = z.object({
  id: z.uuidv4(),
  priceInCents: z.number().int().nonnegative(),
  currency: z.string().regex(/^[A-Z]{3}$/),
});
export const priceResponse = z.strictObject({ prices: z.array(productPrice).max(50) });
export type ProductPrice = z.infer<typeof productPrice>;
export type PriceQuote = { unitPriceInCents: number; currency: string };
