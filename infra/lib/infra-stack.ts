import * as cdk from 'aws-cdk-lib/core';
import { EventBus } from 'aws-cdk-lib/aws-events';
import { Code, DockerImageCode } from 'aws-cdk-lib/aws-lambda';
import { Construct } from 'constructs';
import { addBasketRoutes } from './api-gateway/basket-routes';
import { createProductsApi } from './api-gateway/products-api';
import { createBasketTable } from './dynamodb/basket-table';
import { createProductsTable, type DeploymentEnvironment } from './dynamodb/products-table';
import { createBasketFunction } from './lambda/basket-function';
import { createProductsFunction } from './lambda/products-function';

interface InfraStackProps extends cdk.StackProps {
  // The entry point supplies the release asset; the test supplies its own fixture.
  readonly productsCode: Code;
  readonly basketCode: DockerImageCode;
  readonly deploymentEnvironment: DeploymentEnvironment;
}

export class InfraStack extends cdk.Stack {
  constructor(scope: Construct, id: string, { productsCode, basketCode, deploymentEnvironment, ...props }: InfraStackProps) {
    super(scope, id, props);

    // Compose the storage, runtime, and HTTP layers without nesting their IDs.
    const table = createProductsTable(this, deploymentEnvironment);
    const handler = createProductsFunction(this, productsCode, table, deploymentEnvironment);
    const api = createProductsApi(this, handler, deploymentEnvironment);

    // Basket shares the gateway, but has its own runtime and only batch-read access to Products.
    const basketTable = createBasketTable(this, deploymentEnvironment);
    const basketBus = new EventBus(this, 'BasketEventBus', { eventBusName: `${deploymentEnvironment}-basket-events` });
    const basketHandler = createBasketFunction(this, basketCode, basketTable, table, basketBus, deploymentEnvironment);
    addBasketRoutes(api, basketHandler);

    new cdk.CfnOutput(this, 'ProductsApiUrl', { value: api.apiEndpoint });
  }
}
