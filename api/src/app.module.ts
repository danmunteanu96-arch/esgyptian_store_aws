import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { ProductsModule } from './products/products.module.js';

// Reject missing deployment configuration before handling requests.
@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      ignoreEnvFile: true,
      validate: (config: Record<string, unknown>) => {
        for (const key of ['PRODUCTS_TABLE_NAME', 'PRODUCTS_CATALOG_INDEX_NAME', 'PRODUCTS_CATEGORY_INDEX_NAME']) {
          const value = config[key];
          if (typeof value !== 'string' || !value.trim()) throw new Error(`Missing ${key}`);
        }
        return config;
      },
    }),
    ProductsModule,
  ],
})
export class AppModule {}
