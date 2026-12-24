import { Module, type DynamicModule } from '@nestjs/common';
import { BunRuntimeModule } from '../http/bun-runtime.module.js';
import { ReadinessController } from '../http/readiness.controller.js';
import { CouponEvaluationController } from './coupon-evaluation.controller.js';
import { CouponRepository } from './coupon.repository.js';
import { CouponsController } from './coupons.controller.js';
import { CouponsService } from './coupons.service.js';
import { CouponAdminGuard } from './guards/coupon-admin.guard.js';

@Module({})
export class CouponsAppModule {
  static forRole(role: 'api' | 'evaluator'): DynamicModule {
    return {
      module: CouponsAppModule,
      imports: [BunRuntimeModule.withRequiredTable('COUPONS_TABLE_NAME')],
      controllers: [ReadinessController, role === 'api' ? CouponsController : CouponEvaluationController],
      providers: [CouponRepository, CouponsService, ...(role === 'api' ? [CouponAdminGuard] : [])],
    };
  }
}
