import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb';
import { Module, type DynamicModule } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { APP_FILTER } from '@nestjs/core';
import { HttpExceptionFilter } from './http-exception.filter.js';

@Module({})
export class BunRuntimeModule {
  static withRequiredTable(tableEnv: string): DynamicModule {
    return {
      module: BunRuntimeModule,
      imports: [
        ConfigModule.forRoot({
          ignoreEnvFile: true,
          validate(config: Record<string, unknown>) {
            const name = config[tableEnv];
            if (typeof name !== 'string' || !name.trim())
              throw new Error('Missing ' + tableEnv);
            return { [tableEnv]: name };
          },
        }),
      ],
      providers: [
        {
          provide: DynamoDBDocumentClient,
          useFactory: () => DynamoDBDocumentClient.from(new DynamoDBClient({})),
        },
        { provide: APP_FILTER, useClass: HttpExceptionFilter },
      ],
      exports: [ConfigModule, DynamoDBDocumentClient],
    };
  }
}
