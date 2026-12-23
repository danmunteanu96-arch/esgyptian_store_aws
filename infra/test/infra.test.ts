import { App, Stack } from 'aws-cdk-lib/core';
import { HttpApi } from 'aws-cdk-lib/aws-apigatewayv2';
import { Match, Template } from 'aws-cdk-lib/assertions';
import { Repository } from 'aws-cdk-lib/aws-ecr';
import { Code, DockerImageCode } from 'aws-cdk-lib/aws-lambda';
import { InfraStack } from '../lib/infra-stack';

// Supply a prebuilt image reference so template tests never require a Docker daemon.
function basketImage(app: App): DockerImageCode {
  const images = new Stack(app, 'TestImages');
  return DockerImageCode.fromEcr(new Repository(images, 'BasketImage'), { tagOrDigest: 'test' });
}

test('routes Basket to an image Lambda with its own table and event bus', () => {
  const app = new App();
  const template = Template.fromStack(new InfraStack(app, 'TestStack', {
    productsCode: Code.fromInline('exports.handler = async () => {};'),
    basketCode: basketImage(app),
    deploymentEnvironment: 'dev',
  }));
  template.hasResource('AWS::DynamoDB::GlobalTable', {
    DeletionPolicy: 'Delete',
    Properties: { KeySchema: [{ AttributeName: 'ownerId', KeyType: 'HASH' }] },
  });
  template.hasResourceProperties('AWS::Events::EventBus', { Name: 'dev-basket-events' });
  const busId = template.getResourceId('AWS::Events::EventBus');
  template.resourceCountIs('AWS::DynamoDB::GlobalTable', 2);
  const productsTableId = template.getResourceId('AWS::DynamoDB::GlobalTable', {
    Properties: { KeySchema: [{ AttributeName: 'id', KeyType: 'HASH' }] },
  });
  template.hasResourceProperties('AWS::Lambda::Function', {
    PackageType: 'Image',
    Runtime: Match.absent(),
    Environment: { Variables: Match.objectLike({
      BASKET_TABLE_NAME: Match.anyValue(),
      BASKET_EVENT_BUS_NAME: { Ref: busId },
      PRODUCTS_TABLE_NAME: { Ref: productsTableId },
      APP_ENV: 'dev',
    }) },
  });
  template.hasResourceProperties('AWS::IAM::Policy', {
    PolicyDocument: { Statement: Match.arrayWith([Match.objectLike({
      Action: 'events:PutEvents',
      Resource: { 'Fn::GetAtt': [busId, 'Arn'] },
    }), Match.objectLike({
      Action: 'dynamodb:BatchGetItem',
      Resource: { 'Fn::GetAtt': [productsTableId, 'Arn'] },
    })]) },
  });
  for (const route of ['GET /basket', 'PUT /basket', 'POST /basket/checkout']) {
    template.hasResourceProperties('AWS::ApiGatewayV2::Route', { RouteKey: route, AuthorizationType: 'AWS_IAM' });
  }
});

// Access logging must be enabled on the existing HTTP API stage, before Lambda is invoked.
test('ships dev gateway access logs without adding a second stage', () => {
  const app = new App();
  const stack = new InfraStack(app, 'TestStack', {
    productsCode: Code.fromInline('exports.handler = async () => {};'),
    basketCode: basketImage(app),
    deploymentEnvironment: 'dev',
  });
  const template = Template.fromStack(stack);
  const previous = new Stack(new App(), 'TestStack');
  new HttpApi(previous, 'ProductsApi');
  // Preserve the existing implicit stage's logical ID so logging is an in-place update.
  expect(template.getResourceId('AWS::ApiGatewayV2::Stage')).toBe(
    Template.fromStack(previous).getResourceId('AWS::ApiGatewayV2::Stage'),
  );
  template.resourceCountIs('AWS::ApiGatewayV2::Stage', 1);
  template.hasResourceProperties('AWS::ApiGatewayV2::Stage', {
    StageName: '$default',
    AccessLogSettings: {
      DestinationArn: Match.anyValue(),
      Format: Match.stringLikeRegexp('\\$context\\.requestId.*\\$context\\.error\\.responseType'),
    },
  });
  template.hasResource('AWS::Logs::LogGroup', {
    DeletionPolicy: 'Delete',
    Properties: { RetentionInDays: 7 },
  });
  template.hasResourceProperties('AWS::Lambda::Function', {
    Environment: { Variables: Match.objectLike({ APP_ENV: 'dev' }) },
  });
});

// Test the generated infrastructure without packaging a NestJS release.
test('routes product CRUD through a single Lambda to a retained products table', () => {
  const app = new App();
  const stack = new InfraStack(app, 'TestStack', {
    productsCode: Code.fromInline('exports.handler = async () => {};'),
    basketCode: basketImage(app),
    deploymentEnvironment: 'prod',
  });
  const template = Template.fromStack(stack);

  template.hasResourceProperties('AWS::ApiGatewayV2::Api', { ProtocolType: 'HTTP' });
  template.resourceCountIs('AWS::ApiGatewayV2::Integration', 2);
  template.hasResourceProperties('AWS::ApiGatewayV2::Integration', { PayloadFormatVersion: '2.0' });
  template.resourceCountIs('AWS::Lambda::Function', 2);
  template.hasResourceProperties('AWS::Lambda::Function', {
    Runtime: 'nodejs24.x',
    Environment: {
      Variables: {
        PRODUCTS_TABLE_NAME: Match.anyValue(),
        PRODUCTS_CATALOG_INDEX_NAME: 'ProductsByCatalog',
        PRODUCTS_CATEGORY_INDEX_NAME: 'ProductsByCategory',
        APP_ENV: 'prod',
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

  // Keep five Products routes and three Basket routes, with no catch-all.
  template.resourceCountIs('AWS::ApiGatewayV2::Route', 8);
  for (const route of ['GET /product', 'POST /product', 'GET /product/{id}', 'PUT /product/{id}', 'DELETE /product/{id}']) {
    template.hasResourceProperties('AWS::ApiGatewayV2::Route', { RouteKey: route, AuthorizationType: 'AWS_IAM' });
  }
});
