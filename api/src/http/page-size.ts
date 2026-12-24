import { z } from 'zod';

export const defaultPageSize = 25;
export const pageSizeSchema = z.string().regex(/^\d+$/)
  .transform(Number).pipe(z.number().int().min(1).max(100)).optional();
