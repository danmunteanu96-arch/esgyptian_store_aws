import { RemovalPolicy } from "aws-cdk-lib/core";
import {
  AttributeType,
  Billing,
  ProjectionType,
  TableV2,
} from "aws-cdk-lib/aws-dynamodb";
import { Construct } from "constructs";

export const PRODUCTS_CATALOG_INDEX = "ProductsByCatalog";
export const PRODUCTS_CATEGORY_INDEX = "ProductsByCategory";
export type DeploymentEnvironment = "dev" | "prod";

// Keep direct lookups on the table and list the catalog by querying its index.
export function createProductsTable(
  scope: Construct,
  environment: DeploymentEnvironment,
): TableV2 {
  return new TableV2(scope, "ProductsTable", {
    partitionKey: { name: "id", type: AttributeType.STRING },
    billing: Billing.onDemand(),
    removalPolicy:
      environment === "dev" ? RemovalPolicy.DESTROY : RemovalPolicy.RETAIN,
    globalSecondaryIndexes: [
      {
        indexName: PRODUCTS_CATALOG_INDEX,
        partitionKey: { name: "catalog", type: AttributeType.STRING },
        sortKey: { name: "id", type: AttributeType.STRING },
        projectionType: ProjectionType.ALL,
      },
      {
        // DynamoDB indexes only items that have the category partition key.
        indexName: PRODUCTS_CATEGORY_INDEX,
        partitionKey: { name: "category", type: AttributeType.STRING },
        sortKey: { name: "id", type: AttributeType.STRING },
        projectionType: ProjectionType.ALL,
      },
    ],
  });
}
