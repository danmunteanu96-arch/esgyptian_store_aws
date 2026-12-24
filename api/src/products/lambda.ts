import { ConsoleLogger, StandardSchemaValidationPipe } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { configure } from '@codegenie/serverless-express';
import type {
  APIGatewayProxyEventV2,
  APIGatewayProxyResultV2,
  Context,
} from 'aws-lambda';
import { ProductsAppModule } from './products-app.module.js';
import { requestContext } from '../http/request-context.js';

type AsyncHandler = (
  event: APIGatewayProxyEventV2,
  context: Context,
) => Promise<APIGatewayProxyResultV2>;

async function bootstrap(): Promise<AsyncHandler> {
  const app = await NestFactory.create(ProductsAppModule, {
    abortOnError: false,
    logger: new ConsoleLogger({ json: true }),
  });
  // Validate the declared request schemas before controller code runs.
  app.useGlobalPipes(new StandardSchemaValidationPipe());
  await app.init();
  // The v5 adapter returns a promise, but its declarations still use the legacy Handler type.
  return configure<APIGatewayProxyEventV2, APIGatewayProxyResultV2>({
    app: app.getHttpAdapter().getInstance(),
  }) as unknown as AsyncHandler;
}

let server: ReturnType<typeof bootstrap> | undefined;

// Reuse the initialized Nest application on warm invocations without opening a port.
export const handler: AsyncHandler = async (event, context) => {
  // Take correlation IDs from API Gateway and Lambda, not client-supplied headers.
  return requestContext.run(
    {
      requestId: event.requestContext?.requestId,
      lambdaRequestId: context.awsRequestId,
      route: event.routeKey,
    },
    async () => {
      server ??= bootstrap().catch((error: unknown) => {
        server = undefined;
        throw error;
      });
      return (await server)(event, context);
    },
  );
};
