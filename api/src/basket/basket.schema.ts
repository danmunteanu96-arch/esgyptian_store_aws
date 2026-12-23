import { z } from 'zod';

// Only the server can set the owner, prices, totals, and timestamps.
export const basketInputSchema = z.strictObject({
  items: z
    .array(
      z.strictObject({
        productId: z.uuidv4().transform((id) => id.toLowerCase()),
        quantity: z.number().int().min(1).max(99),
      }),
    )
    .max(50)
    .refine(
      (items) =>
        new Set(items.map((item) => item.productId)).size === items.length,
      {
        message: 'Each product can appear only once',
      },
    ),
});

export const basketCheckoutSchema = z
  .strictObject({
    couponCode: z
      .string()
      .trim()
      .regex(/^[A-Za-z0-9][A-Za-z0-9-]{0,31}$/)
      .transform((code) => code.toUpperCase())
      .optional(),
  })
  .default({});
export type BasketCheckoutInput = z.infer<typeof basketCheckoutSchema>;

export type BasketInput = z.infer<typeof basketInputSchema>;
export type BasketItem = BasketInput['items'][number];
export type PricedBasketItem = BasketItem & {
  unitPriceInCents: number;
  lineTotalInCents: number;
};
export type PricedBasket = {
  items: PricedBasketItem[];
  totalPriceInCents: number;
  // Optional for baskets written before coupon support.
  subtotalInCents?: number;
  discountInCents?: number;
  couponCode?: string;
  currency: string | null;
  updatedAt: string;
};

// Older items stay readable but must be saved again before checkout.
export type Basket =
  PricedBasket | (Pick<BasketInput, 'items'> & { updatedAt: string });
