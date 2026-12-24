export interface MinimumSpend {
  currency: string;
  amountInCents: number;
}

export interface CouponTerms {
  percentage: number;
  minimumSpend?: MinimumSpend;
}

export interface CouponItem extends CouponTerms {
  scope: 'coupons'; // Partition key; supports a paginated admin list.
  code: string; // Sort key; normalized uppercase.
}
