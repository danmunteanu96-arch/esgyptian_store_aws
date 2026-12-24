import { createBunApp } from '../http/create-bun-app.js';
import { CouponsAppModule } from './coupons-app.module.js';

export function createCouponsApp(role: string | undefined) {
  if (role !== 'api' && role !== 'evaluator')
    throw new Error('COUPONS_ROLE must be api or evaluator');
  return createBunApp(CouponsAppModule.forRole(role));
}

if (import.meta.main) {
  const app = await createCouponsApp(process.env.COUPONS_ROLE);
  await app.listen(Number(process.env.PORT ?? 8080), '0.0.0.0');
}
