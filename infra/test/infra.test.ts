import { App } from 'aws-cdk-lib/core';
import { Match, Template } from 'aws-cdk-lib/assertions';
import { Code } from 'aws-cdk-lib/aws-lambda';
import { InfraStack } from '../lib/infra-stack';

// Test the generated infrastructure without packaging a NestJS release.
test('routes product CRUD through a single Lambda to a retained products table', () => {
  const stack = new InfraStack(new App(), 'TestStack', {
    productsCode: Code.fromInline('exports.handler = async () => {};'),
    deploymentEnvironment: 'prod',
  });
  const template = Template.fromStack(stack);

  template.hasResourceProperties('AWS::ApiGatewayV2::Api', { ProtocolType: 'HTTP' });
  template.resourceCountIs('AWS::ApiGatewayV2::Integration', 1);
  template.hasResourceProperties('AWS::ApiGatewayV2::Integration', { PayloadFormatVersion: '2.0' });
  template.resourceCountIs('AWS::Lambda::Function', 1);
  template.hasResourceProperties('AWS::Lambda::Function', {
    Runtime: 'nodejs24.x',
    Environment: {
      Variables: {
        PRODUCTS_TABLE_NAME: Match.anyValue(),
        PRODUCTS_CATALOG_INDEX_NAME: 'ProductsByCatalog',
        PRODUCTS_CATEGORY_INDEX_NAME: 'ProductsByCategory',
      },
    },
  });
  template.hasResource('AWS::DynamoDB::GlobalTable', {
    DeletionPolicy: 'Retain',
    Properties: {
      BillingMode: 'PAY_PER_REQUEST',
      KeySchema: [{ AttributeName: 'id', KeyType: 'HASH' }],
      GlobalSecondaryIndexes: [{
        IndexName: 'ProductsByCatalog',
        KeySchema: [
          { AttributeName: 'catalog', KeyType: 'HASH' },
          { AttributeName: 'id', KeyType: 'RANGE' },
        ],
        Projection: { ProjectionType: 'ALL' },
      }, {
        IndexName: 'ProductsByCategory',
        KeySchema: [
          { AttributeName: 'category', KeyType: 'HASH' },
          { AttributeName: 'id', KeyType: 'RANGE' },
        ],
        Projection: { ProjectionType: 'ALL' },
      }],
    },
  });

  // Listing can query the index, but the Lambda cannot scan the table or index.
  template.hasResourceProperties('AWS::IAM::Policy', {
    PolicyDocument: {
      Statement: Match.arrayWith([Match.objectLike({
        Action: 'dynamodb:Query',
        Resource: [
          { 'Fn::Join': ['', Match.arrayWith(['/index/ProductsByCatalog'])] },
          { 'Fn::Join': ['', Match.arrayWith(['/index/ProductsByCategory'])] },
        ],
      })]),
    },
  });
  expect(JSON.stringify(template.findResources('AWS::IAM::Policy'))).not.toContain('dynamodb:Scan');

  // Require exactly the public contract, with no leftover plural or PATCH routes.
  template.resourceCountIs('AWS::ApiGatewayV2::Route', 5);
  for (const route of ['GET /product', 'POST /product', 'GET /product/{id}', 'PUT /product/{id}', 'DELETE /product/{id}']) {
    template.hasResourceProperties('AWS::ApiGatewayV2::Route', { RouteKey: route, AuthorizationType: 'AWS_IAM' });
  }
});
