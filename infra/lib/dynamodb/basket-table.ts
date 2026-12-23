import { AttributeType, Billing, TableV2 } from "aws-cdk-lib/aws-dynamodb";
import { RemovalPolicy } from "aws-cdk-lib/core";
import { Construct } from "constructs";
import type { DeploymentEnvironment } from "./products-table";

// Each authenticated IAM caller owns one basket item.
export function createBasketTable(
  scope: Construct,
  environment: DeploymentEnvironment,
): TableV2 {
  return new TableV2(scope, "BasketTable", {
    partitionKey: { name: "ownerId", type: AttributeType.STRING },
    billing: Billing.onDemand(),
    removalPolicy:
      environment === "dev" ? RemovalPolicy.DESTROY : RemovalPolicy.RETAIN,
  });
}
