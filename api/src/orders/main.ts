import { createBunApp } from '../http/create-bun-app.js';
import { OrdersAppModule } from './orders-app.module.js';

export function createOrdersApp(role: string | undefined) {
  if (role !== 'api' && role !== 'worker') throw new Error('ORDERS_ROLE must be api or worker');
  return createBunApp(OrdersAppModule.forRole(role));
}

if (import.meta.main) {
  const app = await createOrdersApp(process.env.ORDERS_ROLE);
  await app.listen(Number(process.env.PORT ?? 8080), '0.0.0.0');
}
