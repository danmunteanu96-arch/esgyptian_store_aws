import { AsyncLocalStorage } from 'node:async_hooks';

interface RequestContext {
  requestId?: string;
  lambdaRequestId?: string;
  route?: string;
}

// Carry trusted invocation metadata without sharing mutable state between requests.
export const requestContext = new AsyncLocalStorage<RequestContext>();
