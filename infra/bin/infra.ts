#!/usr/bin/env node
import { join } from "node:path";
import { App } from "aws-cdk-lib/core";
import { Platform } from "aws-cdk-lib/aws-ecr-assets";
import { Code, DockerImageCode } from "aws-cdk-lib/aws-lambda";
import { InfraStack } from "../lib/infra-stack";

function bunServiceCode(service: "basket" | "orders" | "coupons") {
  return DockerImageCode.fromImageAsset(join(__dirname, "../../api"), {
    file: "Dockerfile.bun-service",
    platform: Platform.LINUX_AMD64,
    buildArgs: { SERVICE: service },
    // Keep shared contracts and runtime helpers, but don't rebuild one service for
    // changes to another service's private source or to test fixtures.
    exclude: [
      ...["products", "basket", "orders", "coupons"]
        .filter((other) => other !== service)
        .map((other) => `src/${other}`),
      "src/**/*.spec.ts",
    ],
    cmd: [`dist/${service}/main.js`],
  });
}

// Require an explicit environment and keep dev and prod on different stacks.
const deploymentEnvironment = process.env.DEPLOY_ENV;
if (deploymentEnvironment !== "dev" && deploymentEnvironment !== "prod") {
  throw new Error("Set DEPLOY_ENV to dev or prod before running CDK.");
}

new InfraStack(
  new App(),
  deploymentEnvironment === "dev" ? "InfraStack" : "InfraProdStack",
  {
    deploymentEnvironment,
    couponAdminArn: process.env.COUPON_ADMIN_ARN,
    ordersCode: bunServiceCode("orders"),
    couponsCode: bunServiceCode("coupons"),
    // CDK archives the compiled handler and production dependencies.
    productsCode: Code.fromAsset(join(__dirname, "../../api/dist/lambda")),
    // CDK publishes the Linux Bun image to the bootstrap ECR repository.
    basketCode: bunServiceCode("basket"),
  },
);
