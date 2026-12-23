import { randomUUID } from 'node:crypto';
import { STATUS_CODES } from 'node:http';
import {
  ArgumentsHost,
  Catch,
  ExceptionFilter,
  HttpException,
  HttpStatus,
  Logger,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { HttpAdapterHost } from '@nestjs/core';
import { developmentDiagnostics } from './development-diagnostics.js';
import { requestContext } from './request-context.js';

@Catch()
export class HttpExceptionFilter implements ExceptionFilter<unknown> {
  private readonly logger = new Logger(HttpExceptionFilter.name);

  constructor(
    private readonly adapterHost: HttpAdapterHost,
    private readonly config: ConfigService,
  ) {}

  catch(exception: unknown, host: ArgumentsHost): void {
    const { httpAdapter } = this.adapterHost;
    const http = host.switchToHttp();
    const response = http.getResponse();
    const request = http.getRequest();
    const invocation = requestContext.getStore();
    const requestId = invocation?.requestId || randomUUID();
    const statusCode = statusOf(exception);
    const error = STATUS_CODES[statusCode] ?? 'HTTP Error';
    const message = publicMessage(statusCode, error);

    // Production stays metadata-only. Dev adds only the allowlisted diagnostics.
    const details = {
      event: 'http.request.failed',
      requestId,
      lambdaRequestId: invocation?.lambdaRequestId,
      route: invocation?.route,
      method: httpAdapter.getRequestMethod(request),
      statusCode,
      errorType:
        exception instanceof Error ? identifier(exception.name) : 'NonError',
      ...(this.config.get('APP_ENV') === 'dev'
        ? { development: developmentDiagnostics(request, exception, statusCode) }
        : {}),
    };
    if (statusCode >= 500) {
      this.logger.error({ ...details, ...diagnostics(exception) });
    } else {
      this.logger.warn(details);
    }

    if (httpAdapter.isHeadersSent(response)) {
      httpAdapter.end(response);
      return;
    }
    httpAdapter.setHeader(response, 'x-request-id', requestId);
    httpAdapter.reply(
      response,
      { statusCode, error, message, requestId },
      statusCode,
    );
  }
}

// Keep valid Nest and HTTP-adapter error statuses; other exceptions are server errors.
function statusOf(exception: unknown): number {
  const candidate =
    exception instanceof HttpException
      ? exception.getStatus()
      : exception instanceof Error && 'statusCode' in exception
        ? exception.statusCode
        : undefined;
  return typeof candidate === 'number' &&
    Number.isInteger(candidate) &&
    candidate >= 400 &&
    candidate <= 599
    ? candidate
    : HttpStatus.INTERNAL_SERVER_ERROR;
}

function publicMessage(statusCode: number, label: string): string {
  if (statusCode >= 500) return 'An unexpected error occurred.';
  // Keep actionable client errors independent of the original exception text.
  switch (statusCode) {
    case HttpStatus.BAD_REQUEST:
      return 'Invalid request.';
    case HttpStatus.UNAUTHORIZED:
      return 'Authentication required.';
    case HttpStatus.FORBIDDEN:
      return 'Access denied.';
    case HttpStatus.NOT_FOUND:
      return 'Resource not found.';
    case HttpStatus.CONFLICT:
      return 'Request conflicts with the current resource state.';
    case HttpStatus.UNPROCESSABLE_ENTITY:
      return 'Invalid request data.';
    case HttpStatus.TOO_MANY_REQUESTS:
      return 'Too many requests. Try again later.';
    default:
      return label;
  }
}

function identifier(value: unknown): string | undefined {
  return typeof value === 'string' && /^[a-zA-Z0-9._+=/-]{1,128}$/.test(value)
    ? value
    : undefined;
}

// Retain only stack frames and allowlisted SDK metadata for CloudWatch investigation.
function diagnostics(exception: unknown) {
  if (!(exception instanceof Error)) return {};
  const metadata = '$metadata' in exception ? exception.$metadata : undefined;
  return {
    errorCode: 'code' in exception ? identifier(exception.code) : undefined,
    upstreamRequestId:
      typeof metadata === 'object' &&
      metadata !== null &&
      'requestId' in metadata
        ? identifier(metadata.requestId)
        : undefined,
    stackFrames: exception.stack
      ?.split('\n')
      .filter((frame) => /^\s+at .+:\d+:\d+\)?$/.test(frame))
      .slice(0, 12),
  };
}
