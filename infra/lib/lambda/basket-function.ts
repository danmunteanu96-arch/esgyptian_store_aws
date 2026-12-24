import type { ITableV2 } from "aws-cdk-lib/aws-dynamodb";
import type { HttpApi } from "aws-cdk-lib/aws-apigatewayv2";
import { PolicyStatement } from "aws-cdk-lib/aws-iam";
import type { IEventBus } from "aws-cdk-lib/aws-events";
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
  productsApi: HttpApi,
  couponEvaluator: IFunction,
  bus: IEventBus,
  environment: DeploymentEnvironment,
): DockerImageFunction {
  const handler = createBunHttpFunction(
    scope, "Basket", code, environment,
    {
      BASKET_TABLE_NAME: table.tableName,
      PRODUCTS_API_URL: productsApi.apiEndpoint,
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
  handler.addToRolePolicy(new PolicyStatement({
    actions: ["execute-api:Invoke"],
    resources: [productsApi.arnForExecuteApi("POST", "/product/prices", "$default")],
  }));
  return handler;
}
