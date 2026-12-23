import { z } from 'zod';

// Reuse one normalized category slug for writes and category queries.
export const productCategorySchema = z.string().trim().toLowerCase().max(64)
  .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/).optional();

// POST and PUT both require a complete writable representation; storage keys are server-owned.
export const productInputSchema = z.strictObject({
  name: z.string().trim().min(1).max(200),
  description: z.string().trim().max(2000).optional(),
  priceInCents: z.number().int().nonnegative(),
  currency: z.string().regex(/^[A-Z]{3}$/),
  category: productCategorySchema,
});

export type ProductInput = z.infer<typeof productInputSchema>;
export type Product = ProductInput & { id: string };
