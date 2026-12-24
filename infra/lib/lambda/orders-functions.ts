import type { ITableV2 } from "aws-cdk-lib/aws-dynamodb";
import type { DockerImageCode } from "aws-cdk-lib/aws-lambda";
import type { Construct } from "constructs";
import type { DeploymentEnvironment } from "../dynamodb/products-table";
import { createBunHttpFunction } from "./bun-http-function";

export function createOrdersFunctions(
  scope: Construct,
  orders: ITableV2,
  code: DockerImageCode,
  environment: DeploymentEnvironment,
) {
  // Use separate Lambda roles while deploying one Orders image.
  const apiHandler = createBunHttpFunction(
    scope,
    "OrdersApi",
    code,
    environment,
    {
      ORDERS_TABLE_NAME: orders.tableName,
      ORDERS_ROLE: "api",
    },
  );
  const worker = createBunHttpFunction(
    scope,
    "OrdersWorker",
    code,
    environment,
    {
      ORDERS_TABLE_NAME: orders.tableName,
      ORDERS_ROLE: "worker",
      AWS_LWA_PASS_THROUGH_PATH: "/events",
      AWS_LWA_ERROR_STATUS_CODES: "400-599",
    },
  );
  orders.grant(apiHandler, "dynamodb:GetItem", "dynamodb:Query");
  orders.grant(worker, "dynamodb:PutItem");
  return { apiHandler, worker };
}
