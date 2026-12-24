import { Module, type DynamicModule } from '@nestjs/common';
import { BunRuntimeModule } from '../http/bun-runtime.module.js';
import { ReadinessController } from '../http/readiness.controller.js';
import { OrderEventsController } from './order-events.controller.js';
import { OrderRepository } from './order.repository.js';
import { OrdersController } from './orders.controller.js';
import { OrdersService } from './orders.service.js';

@Module({})
export class OrdersAppModule {
  static forRole(role: 'api' | 'worker'): DynamicModule {
    return {
      module: OrdersAppModule,
      imports: [BunRuntimeModule.withRequiredTable('ORDERS_TABLE_NAME')],
      controllers: [ReadinessController, role === 'api' ? OrdersController : OrderEventsController],
      providers: [OrderRepository, OrdersService],
    };
  }
}
