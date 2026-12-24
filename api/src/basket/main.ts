import { ConsoleLogger, StandardSchemaValidationPipe } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { BasketAppModule } from './basket-app.module.js';
import { bindAwsContext } from '../http/aws-context.js';

// Tests import the factory to use the same middleware and validation as Lambda.
export async function createBasketApp() {
  const app = await NestFactory.create(BasketAppModule, {
    abortOnError: false,
    logger: new ConsoleLogger({ json: true }),
  });
  app.use(bindAwsContext);
  app.useGlobalPipes(new StandardSchemaValidationPipe());
  return app;
}

// Only a direct Bun invocation opens the container's HTTP port.
if (import.meta.main) {
  const app = await createBasketApp();
  await app.listen(Number(process.env.PORT ?? 8080), '0.0.0.0');
}
