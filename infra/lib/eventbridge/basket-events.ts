import { EventBus, Rule } from "aws-cdk-lib/aws-events";
import { SqsQueue } from "aws-cdk-lib/aws-events-targets";
import type { IQueue } from "aws-cdk-lib/aws-sqs";
import type { Construct } from "constructs";
import type { DeploymentEnvironment } from "../dynamodb/products-table";

export function createBasketBus(
  scope: Construct,
  environment: DeploymentEnvironment,
) {
  return new EventBus(scope, "BasketEventBus", {
    eventBusName: `${environment}-basket-events`,
  });
}

export function routeCheckoutToOrders(
  scope: Construct,
  bus: EventBus,
  queue: IQueue,
  dlq: IQueue,
) {
  const rule = new Rule(scope, "PlaceOrderRule", {
    eventBus: bus,
    eventPattern: { source: ["basket"], detailType: ["place_order"] },
  });
  rule.addTarget(new SqsQueue(queue, { deadLetterQueue: dlq }));
}
