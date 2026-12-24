import type { IncomingMessage, ServerResponse } from 'node:http';
import { ownerIdSchema } from '../service-messages/checkout-event.js';
import { requestContext } from './request-context.js';

export interface AwsRequest extends IncomingMessage {
  ownerId?: string;
  callerArn?: string;
}

interface GatewayContext {
  requestId?: string;
  routeKey?: string;
  authorizer?: {
    iam?: { accountId?: string; userId?: string; userArn?: string };
  };
}
interface LambdaContext {
  requestId?: string;
  request_id?: string;
}

// Only expose explicit API Gateway routes; Lambda Web Adapter supplies the context.
export function bindAwsContext(
  request: AwsRequest,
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
  if (typeof iam?.accountId === 'string' && typeof iam.userId === 'string') {
    const owner = ownerIdSchema.safeParse(iam.accountId + ':' + iam.userId);
    if (owner.success) {
      request.ownerId = owner.data;
      if (typeof iam.userArn === 'string') request.callerArn = iam.userArn;
    }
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
