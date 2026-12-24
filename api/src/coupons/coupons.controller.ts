import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Post,
  Put,
  Query,
  UseGuards,
} from '@nestjs/common';
import { couponCodeSchema } from '../commerce/coupon.js';
import { CouponAdminGuard } from './guards/coupon-admin.guard.js';
import { CouponsService } from './coupons.service.js';
import {
  createCouponsSchema,
  replaceCouponSchema,
  type CreateCoupons,
  type ReplaceCoupon,
} from './coupons.schema.js';

@Controller('coupons')
@UseGuards(CouponAdminGuard)
export class CouponsController {
  constructor(private readonly coupons: CouponsService) {}

  @Post()
  create(@Body({ schema: createCouponsSchema }) body: CreateCoupons) {
    return this.coupons.create(body);
  }

  @Get()
  list(
    @Query('cursor', { schema: couponCodeSchema.optional() }) cursor?: string,
  ) {
    return this.coupons.list(cursor);
  }

  @Get(':code')
  get(@Param('code', { schema: couponCodeSchema }) code: string) {
    return this.coupons.get(code);
  }

  @Put(':code')
  replace(
    @Param('code', { schema: couponCodeSchema }) code: string,
    @Body({ schema: replaceCouponSchema }) body: ReplaceCoupon,
  ) {
    return this.coupons.replace(code, body);
  }

  @Delete(':code')
  @HttpCode(204)
  delete(@Param('code', { schema: couponCodeSchema }) code: string) {
    return this.coupons.delete(code);
  }
}
