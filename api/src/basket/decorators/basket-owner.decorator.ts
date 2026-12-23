import {
  createParamDecorator,
  ForbiddenException,
  type ExecutionContext,
} from '@nestjs/common';
import type { BasketRequest } from '../basket-context.js';

// Require an authenticated owner without passing AWS headers into the service.
export const BasketOwner = createParamDecorator(
  (_unused: unknown, ctx: ExecutionContext): string => {
    const ownerId = ctx.switchToHttp().getRequest<BasketRequest>().basketOwnerId;
    if (!ownerId) throw new ForbiddenException();
    return ownerId;
  },
);
