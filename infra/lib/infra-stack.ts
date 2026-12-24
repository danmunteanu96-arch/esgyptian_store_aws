import * as cdk from "aws-cdk-lib/core";
import { SqsEventSource } from "aws-cdk-lib/aws-lambda-event-sources";
import { Code, DockerImageCode } from "aws-cdk-lib/aws-lambda";
import { Construct } from "constructs";
import { addBasketRoutes } from "./api-gateway/basket-routes";
import { createProductsApi } from "./api-gateway/products-api";
import { createBasketTable } from "./dynamodb/basket-table";
import {
  createProductsTable,
  type DeploymentEnvironment,
} from "./dynamodb/products-table";
import { createBasketFunction } from "./lambda/basket-function";
import { createProductsFunction } from "./lambda/products-function";
import { createOrdersTable } from "./dynamodb/orders-table";
import { createCouponsTable } from "./dynamodb/coupons-table";
import { createOrdersFunctions } from "./lambda/orders-functions";
import { createCouponsFunctions } from "./lambda/coupons-functions";
import { addOrdersRoutes } from "./api-gateway/orders-routes";
import { addCouponsRoutes } from "./api-gateway/coupons-routes";
import { createOrdersQueues } from "./sqs/orders-queue";
import {
  createBasketBus,
  routeCheckoutToOrders,
} from "./eventbridge/basket-events";

interface InfraStackProps extends cdk.StackProps {
  // The entry point supplies the release asset; the test supplies its own fixture.
  readonly productsCode: Code;
  readonly basketCode: DockerImageCode;
  readonly ordersCode: DockerImageCode;
  readonly couponsCode: DockerImageCode;
  readonly deploymentEnvironment: DeploymentEnvironment;
  readonly couponAdminArn?: string;
}

export class InfraStack extends cdk.Stack {
  constructor(
    scope: Construct,
    id: string,
    {
      productsCode,
      basketCode,
      ordersCode,
      couponsCode,
      deploymentEnvironment,
      couponAdminArn,
      ...props
    }: InfraStackProps,
  ) {
    super(scope, id, props);

    // Compose the storage, runtime, and HTTP layers without nesting their IDs.
    const table = createProductsTable(this, deploymentEnvironment);
    const handler = createProductsFunction(
      this,
      productsCode,
      table,
      deploymentEnvironment,
    );
    const api = createProductsApi(this, handler, deploymentEnvironment);

    // Basket shares the gateway, but has its own runtime and only batch-read access to Products.
    const basketTable = createBasketTable(this, deploymentEnvironment);
    const basketBus = createBasketBus(this, deploymentEnvironment);

    const ordersTable = createOrdersTable(this, deploymentEnvironment);
    const orders = createOrdersFunctions(
      this,
      ordersTable,
      ordersCode,
      deploymentEnvironment,
    );
    addOrdersRoutes(api, orders.apiHandler);
    const { queue, dlq } = createOrdersQueues(this, deploymentEnvironment);
    routeCheckoutToOrders(this, basketBus, queue, dlq);
    orders.worker.addEventSource(new SqsEventSource(queue, { batchSize: 1 }));

    const couponsTable = createCouponsTable(this, deploymentEnvironment);
    const coupons = createCouponsFunctions(
      this,
      couponsTable,
      couponsCode,
      deploymentEnvironment,
      couponAdminArn,
    );
    addCouponsRoutes(api, coupons.admin);
    const basketHandler = createBasketFunction(
      this,
      basketCode,
      basketTable,
      table,
      coupons.evaluator,
      basketBus,
      deploymentEnvironment,
    );
    addBasketRoutes(api, basketHandler);

    new cdk.CfnOutput(this, "ProductsApiUrl", { value: api.apiEndpoint });
  }
}
