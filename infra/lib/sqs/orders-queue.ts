import { Queue } from "aws-cdk-lib/aws-sqs";
import { Duration, RemovalPolicy } from "aws-cdk-lib/core";
import type { Construct } from "constructs";
import type { DeploymentEnvironment } from "../dynamodb/products-table";

export function createOrdersQueues(
  scope: Construct,
  environment: DeploymentEnvironment,
) {
  const removalPolicy =
    environment === "dev" ? RemovalPolicy.DESTROY : RemovalPolicy.RETAIN;
  // Both delivery failures and repeatedly failed orders end up here.
  const dlq = new Queue(scope, "OrdersProcessingDlq", {
    retentionPeriod: Duration.days(14),
    removalPolicy,
  });
  const queue = new Queue(scope, "OrdersQueue", {
    visibilityTimeout: Duration.seconds(60),
    deadLetterQueue: { queue: dlq, maxReceiveCount: 5 },
    removalPolicy,
  });
  return { queue, dlq };
}
