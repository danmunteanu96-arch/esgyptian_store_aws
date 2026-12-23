import { App, Stack } from 'aws-cdk-lib/core';
import { Template } from 'aws-cdk-lib/assertions';
import { createProductsTable } from '../lib/dynamodb/products-table';

// Development is disposable; production data survives stack deletion and replacement.
test.each([['dev', 'Delete'], ['prod', 'Retain']] as const)(
  '%s uses %s for product table lifecycle',
  (environment, policy) => {
    const stack = new Stack(new App(), 'TestStack');
    createProductsTable(stack, environment);
    Template.fromStack(stack).hasResource('AWS::DynamoDB::GlobalTable', {
      DeletionPolicy: policy,
      UpdateReplacePolicy: policy,
    });
  },
);
