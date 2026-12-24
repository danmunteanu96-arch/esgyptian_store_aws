import { Duration, RemovalPolicy } from "aws-cdk-lib/core";
import {
  Architecture,
  DockerImageFunction,
  type DockerImageCode,
} from "aws-cdk-lib/aws-lambda";
import { LogGroup, RetentionDays } from "aws-cdk-lib/aws-logs";
import type { Construct } from "constructs";
import type { DeploymentEnvironment } from "../dynamodb/products-table";

export function createBunHttpFunction(
  scope: Construct,
  id: string,
  code: DockerImageCode,
  environment: DeploymentEnvironment,
  variables: Record<string, string>,
  logRetention: RetentionDays = RetentionDays.ONE_MONTH,
) {
  const handler = new DockerImageFunction(scope, id + "Function", {
    architecture: Architecture.X86_64,
    code,
    memorySize: 512,
    timeout: Duration.seconds(10),
    logGroup: new LogGroup(scope, id + "LogGroup", {
      retention: logRetention,
      removalPolicy:
        environment === "dev" ? RemovalPolicy.DESTROY : RemovalPolicy.RETAIN,
    }),
    environment: {
      APP_ENV: environment,
      PORT: "8080",
      AWS_LWA_READINESS_CHECK_PATH: "/_ready",
      ...variables,
    },
  });
  return handler;
}
