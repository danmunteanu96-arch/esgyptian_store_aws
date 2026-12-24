import {
  type CanActivate,
  type ExecutionContext,
  Injectable,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { AwsRequest } from '../../http/aws-context.js';

@Injectable()
export class CouponAdminGuard implements CanActivate {
  constructor(private readonly config: ConfigService) {}

  canActivate(context: ExecutionContext): boolean {
    const adminArn = this.config.get<string>('COUPON_ADMIN_ARN');
    const request = context.switchToHttp().getRequest<AwsRequest>();
    return Boolean(adminArn && request.callerArn === adminArn);
  }
}
