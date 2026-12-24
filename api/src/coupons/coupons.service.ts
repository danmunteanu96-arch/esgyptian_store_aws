import { ConditionalCheckFailedException } from '@aws-sdk/client-dynamodb';
import { Injectable, NotFoundException } from '@nestjs/common';
import type { CouponEvaluation } from '../commerce/coupon-evaluation.js';
import { evaluateCoupon } from './coupon-eligibility.js';
import type { CouponItem } from './coupon-item.model.js';
import { CouponRepository } from './coupon.repository.js';
import type { CreateCoupons, ReplaceCoupon } from './coupons.schema.js';

@Injectable()
export class CouponsService {
  constructor(private readonly repository: CouponRepository) {}

  async create({ quantity, ...terms }: CreateCoupons) {
    return {
      items: (await this.repository.create(quantity, terms)).map(
        couponResponse,
      ),
    };
  }

  async get(code: string) {
    const coupon = await this.repository.get(code);
    if (!coupon) throw new NotFoundException();
    return couponResponse(coupon);
  }

  async list(cursor?: string) {
    const { items, nextCursor } = await this.repository.list(cursor);
    return { items: items.map(couponResponse), nextCursor };
  }

  async replace(code: string, terms: ReplaceCoupon) {
    return couponResponse(
      await requireExisting(this.repository.replace(code, terms)),
    );
  }

  async delete(code: string) {
    await requireExisting(this.repository.delete(code));
  }

  async evaluate(input: CouponEvaluation) {
    return evaluateCoupon(await this.repository.get(input.couponCode), input);
  }
}

function couponResponse({ code, percentage, minimumSpend }: CouponItem) {
  return { code, percentage, minimumSpend };
}

async function requireExisting<T>(operation: Promise<T>): Promise<T> {
  try {
    return await operation;
  } catch (error) {
    if (error instanceof ConditionalCheckFailedException)
      throw new NotFoundException();
    throw error;
  }
}
