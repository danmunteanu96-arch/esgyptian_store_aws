#!/usr/bin/env node
import { join } from 'node:path';
import { App } from 'aws-cdk-lib/core';
import { Platform } from 'aws-cdk-lib/aws-ecr-assets';
import { Code, DockerImageCode } from 'aws-cdk-lib/aws-lambda';
import { InfraStack } from '../lib/infra-stack';

// Require an explicit environment and keep dev and prod on different stacks.
const deploymentEnvironment = process.env.DEPLOY_ENV;
if (deploymentEnvironment !== 'dev' && deploymentEnvironment !== 'prod') {
  throw new Error('Set DEPLOY_ENV to dev or prod before running CDK.');
}

new InfraStack(new App(), deploymentEnvironment === 'dev' ? 'InfraStack' : 'InfraProdStack', {
  deploymentEnvironment,
  // CDK archives the compiled handler and production dependencies.
  productsCode: Code.fromAsset(join(__dirname, '../../api/dist/lambda')),
  // CDK publishes the Linux Bun image to the bootstrap ECR repository.
  basketCode: DockerImageCode.fromImageAsset(join(__dirname, '../../api'), {
    file: 'Dockerfile.basket',
    platform: Platform.LINUX_AMD64,
  }),
});
