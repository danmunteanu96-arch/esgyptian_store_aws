import { z } from 'zod';

export const couponCodeSchema = z
  .string()
  .trim()
  .regex(/^[A-Za-z0-9][A-Za-z0-9-]{0,31}$/)
  .transform((code) => code.toUpperCase());
export const percentageSchema = z.number().int().min(1).max(100);
