import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { EventBridgeClient } from '@aws-sdk/client-eventbridge';
import { LambdaClient } from '@aws-sdk/client-lambda';
import { DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb';
import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { APP_FILTER } from '@nestjs/core';
import { HttpExceptionFilter } from '../http/http-exception.filter.js';
import { BasketReadinessController } from './basket-readiness.controller.js';
import { BasketController } from './basket.controller.js';
import { BasketRepository } from './basket.repository.js';
import { BasketService } from './basket.service.js';
import { CheckoutPublisher } from './checkout.publisher.js';
import { CouponLookup } from './coupon-lookup.js';
import { ProductPricesRepository } from './product-prices.repository.js';

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      ignoreEnvFile: true,
      validate: (config: Record<string, unknown>) => {
        // Fail startup if CDK did not supply the resource names.
        for (const key of [
          'BASKET_TABLE_NAME',
          'BASKET_EVENT_BUS_NAME',
          'PRODUCTS_TABLE_NAME',
          'COUPON_EVALUATOR_FUNCTION_NAME',
        ]) {
          const value = config[key];
          if (typeof value !== 'string' || !value.trim())
            throw new Error('Missing ' + key);
        }
        return config;
      },
    }),
  ],
  controllers: [BasketController, BasketReadinessController],
  providers: [
    BasketService,
    BasketRepository,
    ProductPricesRepository,
    CheckoutPublisher,
    CouponLookup,
    { provide: APP_FILTER, useClass: HttpExceptionFilter },
    {
      provide: DynamoDBDocumentClient,
      useFactory: () => DynamoDBDocumentClient.from(new DynamoDBClient({})),
    },
    { provide: EventBridgeClient, useFactory: () => new EventBridgeClient({}) },
    { provide: LambdaClient, useFactory: () => new LambdaClient({}) },
  ],
})
export class BasketAppModule {}
