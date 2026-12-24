import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { APP_FILTER } from '@nestjs/core';
import { HttpExceptionFilter } from '../http/http-exception.filter.js';
import { ProductsModule } from './products.module.js';

// Reject missing deployment configuration before handling requests.
@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      ignoreEnvFile: true,
      validate: (config: Record<string, unknown>) => {
        for (const key of [
          'PRODUCTS_TABLE_NAME',
          'PRODUCTS_CATALOG_INDEX_NAME',
          'PRODUCTS_CATEGORY_INDEX_NAME',
        ]) {
          const value = config[key];
          if (typeof value !== 'string' || !value.trim())
            throw new Error(`Missing ${key}`);
        }
        return config;
      },
    }),
    ProductsModule,
  ],
  // Apply one error contract to all HTTP routes and validation failures.
  providers: [{ provide: APP_FILTER, useClass: HttpExceptionFilter }],
})
export class ProductsAppModule {}
