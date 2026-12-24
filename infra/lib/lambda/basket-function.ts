import type { ITableV2 } from "aws-cdk-lib/aws-dynamodb";
import type { IEventBus } from "aws-cdk-lib/aws-events";
import { PolicyStatement } from "aws-cdk-lib/aws-iam";
import type { DockerImageCode, DockerImageFunction, IFunction } from "aws-cdk-lib/aws-lambda";
import { RetentionDays } from "aws-cdk-lib/aws-logs";
import type { Construct } from "constructs";
import { createBunHttpFunction } from "./bun-http-function";
import type { DeploymentEnvironment } from "../dynamodb/products-table";

// Bun runs inside the image; Lambda Web Adapter bridges the HTTP API into Nest.
export function createBasketFunction(
  scope: Construct,
  code: DockerImageCode,
  table: ITableV2,
  productsTable: ITableV2,
  couponEvaluator: IFunction,
  bus: IEventBus,
  environment: DeploymentEnvironment,
): DockerImageFunction {
  const handler = createBunHttpFunction(
    scope, "Basket", code, environment,
    {
      BASKET_TABLE_NAME: table.tableName,
      PRODUCTS_TABLE_NAME: productsTable.tableName,
      COUPON_EVALUATOR_FUNCTION_NAME: couponEvaluator.functionName,
      BASKET_EVENT_BUS_NAME: bus.eventBusName,
    },
    environment === "dev" ? RetentionDays.ONE_WEEK : RetentionDays.ONE_MONTH,
  );

  table.grant(
    handler,
    "dynamodb:GetItem",
    "dynamodb:PutItem",
    "dynamodb:DeleteItem",
  );
  couponEvaluator.grantInvoke(handler);
  bus.grantPutEventsTo(handler);
  // Basket can batch-read catalog prices, but cannot write Products or query its indexes.
  handler.addToRolePolicy(
    new PolicyStatement({
      actions: ["dynamodb:BatchGetItem"],
      resources: [productsTable.tableArn],
    }),
  );
  return handler;
}
