import { Duration, RemovalPolicy } from 'aws-cdk-lib/core';
import { ITableV2 } from 'aws-cdk-lib/aws-dynamodb';
import { PolicyStatement } from 'aws-cdk-lib/aws-iam';
import { Code, Function, Runtime } from 'aws-cdk-lib/aws-lambda';
import { LogGroup, RetentionDays } from 'aws-cdk-lib/aws-logs';
import { Construct } from 'constructs';
import { PRODUCTS_CATALOG_INDEX, PRODUCTS_CATEGORY_INDEX, type DeploymentEnvironment } from '../dynamodb/products-table';

// Configure the NestJS runtime and grant only the storage actions the API needs.
export function createProductsFunction(scope: Construct, code: Code, table: ITableV2, environment: DeploymentEnvironment): Function {
  const handler = new Function(scope, 'ProductsFunction', {
    runtime: Runtime.NODEJS_24_X,
    handler: 'products/lambda.handler',
    code,
    memorySize: 512,
    timeout: Duration.seconds(10),
    logGroup: new LogGroup(scope, 'ProductsLogGroup', {
      retention: RetentionDays.ONE_MONTH,
      removalPolicy: environment === 'dev' ? RemovalPolicy.DESTROY : RemovalPolicy.RETAIN,
    }),
    environment: {
      APP_ENV: environment,
      PRODUCTS_TABLE_NAME: table.tableName,
      PRODUCTS_CATALOG_INDEX_NAME: PRODUCTS_CATALOG_INDEX,
      PRODUCTS_CATEGORY_INDEX_NAME: PRODUCTS_CATEGORY_INDEX,
    },
  });

  table.grant(handler, 'dynamodb:GetItem', 'dynamodb:PutItem', 'dynamodb:DeleteItem');
  handler.addToRolePolicy(new PolicyStatement({
    actions: ['dynamodb:BatchGetItem'], resources: [table.tableArn],
  }));
  handler.addToRolePolicy(new PolicyStatement({
    actions: ['dynamodb:Query'],
    resources: [PRODUCTS_CATALOG_INDEX, PRODUCTS_CATEGORY_INDEX].map(index => `${table.tableArn}/index/${index}`),
  }));

  return handler;
}
