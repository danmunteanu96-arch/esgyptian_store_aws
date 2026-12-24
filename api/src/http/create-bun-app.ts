import {
  ConsoleLogger,
  StandardSchemaValidationPipe,
  type DynamicModule,
  type Type,
} from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { bindAwsContext } from './aws-context.js';

export async function createBunApp(module: Type | DynamicModule) {
  const app = await NestFactory.create(module, {
    abortOnError: false,
    logger: new ConsoleLogger({ json: true }),
  });
  app.use(bindAwsContext);
  app.use(
    (
      _request: import('node:http').IncomingMessage,
      response: import('node:http').ServerResponse,
      next: () => void,
    ) => {
      response.setHeader('Cache-Control', 'no-store');
      next();
    },
  );
  app.useGlobalPipes(new StandardSchemaValidationPipe());
  return app;
}
