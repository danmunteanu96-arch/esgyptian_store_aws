import * as cdk from 'aws-cdk-lib/core';
import { Code } from 'aws-cdk-lib/aws-lambda';
import { Construct } from 'constructs';
import { createProductsApi } from './api-gateway/products-api';
import { createProductsTable, type DeploymentEnvironment } from './dynamodb/products-table';
import { createProductsFunction } from './lambda/products-function';

interface InfraStackProps extends cdk.StackProps {
  // The entry point supplies the release asset; the test supplies its own fixture.
  readonly productsCode: Code;
  readonly deploymentEnvironment: DeploymentEnvironment;
}

export class InfraStack extends cdk.Stack {
  constructor(scope: Construct, id: string, { productsCode, deploymentEnvironment, ...props }: InfraStackProps) {
    super(scope, id, props);

    // Compose the storage, runtime, and HTTP layers without nesting their IDs.
    const table = createProductsTable(this, deploymentEnvironment);
    const handler = createProductsFunction(this, productsCode, table, deploymentEnvironment);
    const api = createProductsApi(this, handler, deploymentEnvironment);

    new cdk.CfnOutput(this, 'ProductsApiUrl', { value: api.apiEndpoint });
  }
}
