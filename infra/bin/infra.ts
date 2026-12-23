#!/usr/bin/env node
import { join } from 'node:path';
import { App } from 'aws-cdk-lib/core';
import { Code } from 'aws-cdk-lib/aws-lambda';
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
});
