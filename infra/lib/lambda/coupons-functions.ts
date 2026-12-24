import type { ITableV2 } from "aws-cdk-lib/aws-dynamodb";
import type { DockerImageCode } from "aws-cdk-lib/aws-lambda";
import type { Construct } from "constructs";
import type { DeploymentEnvironment } from "../dynamodb/products-table";
import { createBunHttpFunction } from "./bun-http-function";

export function createCouponsFunctions(
  scope: Construct,
  coupons: ITableV2,
  code: DockerImageCode,
  environment: DeploymentEnvironment,
  adminArn?: string,
) {
  const admin = createBunHttpFunction(scope, "CouponsApi", code, environment, {
    COUPONS_TABLE_NAME: coupons.tableName,
    COUPONS_ROLE: "api",
    ...(adminArn ? { COUPON_ADMIN_ARN: adminArn } : {}),
  });
  const evaluator = createBunHttpFunction(
    scope,
    "CouponEvaluator",
    code,
    environment,
    {
      COUPONS_TABLE_NAME: coupons.tableName,
      COUPONS_ROLE: "evaluator",
      AWS_LWA_PASS_THROUGH_PATH: "/events",
      AWS_LWA_ERROR_STATUS_CODES: "400-599",
    },
  );
  // DynamoDB authorizes the transactional batch via PutItem on the target table.
  coupons.grant(
    admin,
    "dynamodb:PutItem",
    "dynamodb:GetItem",
    "dynamodb:Query",
    "dynamodb:DeleteItem",
  );
  coupons.grant(evaluator, "dynamodb:GetItem");
  return { admin, evaluator };
}
