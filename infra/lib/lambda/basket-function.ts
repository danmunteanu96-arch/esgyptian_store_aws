import type { ITableV2 } from "aws-cdk-lib/aws-dynamodb";
import type { IEventBus } from "aws-cdk-lib/aws-events";
import { PolicyStatement } from "aws-cdk-lib/aws-iam";
import {
  Architecture,
  DockerImageCode,
  DockerImageFunction,
} from "aws-cdk-lib/aws-lambda";
import { LogGroup, RetentionDays } from "aws-cdk-lib/aws-logs";
import { Duration, RemovalPolicy } from "aws-cdk-lib/core";
import { Construct } from "constructs";
import type { DeploymentEnvironment } from "../dynamodb/products-table";

// Bun runs inside the image; Lambda Web Adapter bridges the HTTP API into Nest.
export function createBasketFunction(
  scope: Construct,
  code: DockerImageCode,
  table: ITableV2,
  productsTable: ITableV2,
  bus: IEventBus,
  environment: DeploymentEnvironment,
): DockerImageFunction {
  const handler = new DockerImageFunction(scope, "BasketFunction", {
    code,
    architecture: Architecture.X86_64,
    memorySize: 512,
    timeout: Duration.seconds(10),
    logGroup: new LogGroup(scope, "BasketLogGroup", {
      retention:
        environment === "dev"
          ? RetentionDays.ONE_WEEK
          : RetentionDays.ONE_MONTH,
      removalPolicy:
        environment === "dev" ? RemovalPolicy.DESTROY : RemovalPolicy.RETAIN,
    }),
    environment: {
      APP_ENV: environment,
      BASKET_TABLE_NAME: table.tableName,
      PRODUCTS_TABLE_NAME: productsTable.tableName,
      BASKET_EVENT_BUS_NAME: bus.eventBusName,
      PORT: "8080",
      AWS_LWA_READINESS_CHECK_PATH: "/_ready",
    },
  });

  table.grant(handler, "dynamodb:GetItem", "dynamodb:PutItem");
  bus.grantPutEventsTo(handler);
  // Basket can batch-read catalog prices, but cannot write Products or query its indexes.
  handler.addToRolePolicy(new PolicyStatement({
    actions: ["dynamodb:BatchGetItem"],
    resources: [productsTable.tableArn],
  }));
  return handler;
}
