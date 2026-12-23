import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb';
import { Module } from '@nestjs/common';
import { ProductsController } from './products.controller.js';
import { ProductsRepository } from './products.repository.js';
import { ProductsService } from './products.service.js';

// Share one SDK client per Lambda environment; use the execution role for credentials.
@Module({
  controllers: [ProductsController],
  providers: [
    ProductsService,
    ProductsRepository,
    {
      provide: DynamoDBDocumentClient,
      useFactory: () => DynamoDBDocumentClient.from(new DynamoDBClient({})),
    },
  ],
})
export class ProductsModule {}
