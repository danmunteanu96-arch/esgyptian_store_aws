import { AttributeType, Billing, TableV2 } from "aws-cdk-lib/aws-dynamodb";
import { RemovalPolicy } from "aws-cdk-lib/core";
import type { Construct } from "constructs";
import type { DeploymentEnvironment } from "./products-table";

export function createOrdersTable(
  scope: Construct,
  environment: DeploymentEnvironment,
): TableV2 {
  return new TableV2(scope, "OrdersTable", {
    partitionKey: { name: "ownerId", type: AttributeType.STRING },
    sortKey: { name: "orderId", type: AttributeType.STRING },
    billing: Billing.onDemand(),
    removalPolicy:
      environment === "dev" ? RemovalPolicy.DESTROY : RemovalPolicy.RETAIN,
  });
}
