import { Body, Controller, HttpCode, Post } from '@nestjs/common';
import {
  couponEvaluationSchema,
  type CouponEvaluation,
} from '../service-messages/coupon-evaluation.js';
import { CouponsService } from './coupons.service.js';

@Controller('events')
export class CouponEvaluationController {
  constructor(private readonly coupons: CouponsService) {}

  @Post()
  @HttpCode(200)
  evaluate(
    @Body({ schema: couponEvaluationSchema }) request: CouponEvaluation,
  ) {
    return this.coupons.evaluate(request);
  }
}
