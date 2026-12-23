import type { IncomingMessage, ServerResponse } from 'node:http';
import { requestContext } from '../http/request-context.js';

export interface BasketRequest extends IncomingMessage {
  basketOwnerId?: string;
}
interface GatewayContext {
  requestId?: string;
  routeKey?: string;
  authorizer?: { iam?: { accountId?: string; userId?: string } };
}
interface LambdaContext {
  requestId?: string;
  request_id?: string;
}

// Lambda Web Adapter overwrites these headers with the invocation context.
export function bindBasketContext(
  request: BasketRequest,
  _response: ServerResponse,
  next: () => void,
): void {
  const gateway = jsonHeader<GatewayContext>(
    request.headers['x-amzn-request-context'],
  );
  const lambda = jsonHeader<LambdaContext>(
    request.headers['x-amzn-lambda-context'],
  );
  const iam = gateway?.authorizer?.iam;
  if (
    typeof iam?.accountId === 'string' &&
    /^\d{12}$/.test(iam.accountId) &&
    typeof iam.userId === 'string' &&
    /^[A-Za-z0-9+=,.@_:/-]{1,256}$/.test(iam.userId)
  ) {
    request.basketOwnerId = iam.accountId + ':' + iam.userId;
  }
  requestContext.run(
    {
      requestId: gateway?.requestId,
      route: gateway?.routeKey,
      lambdaRequestId: lambda?.requestId ?? lambda?.request_id,
    },
    next,
  );
}

function jsonHeader<T extends object>(
  value: string | string[] | undefined,
): T | undefined {
  if (typeof value !== 'string' || value.length > 16_384) return undefined;
  try {
    const parsed: unknown = JSON.parse(value);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as T)
      : undefined;
  } catch {
    return undefined;
  }
}
