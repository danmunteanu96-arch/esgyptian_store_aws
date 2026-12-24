import { AccessLogFormat } from 'aws-cdk-lib/aws-apigateway';
import { HttpApi, HttpMethod, HttpStage, LogGroupLogDestination, PayloadFormatVersion } from 'aws-cdk-lib/aws-apigatewayv2';
import { HttpIamAuthorizer } from 'aws-cdk-lib/aws-apigatewayv2-authorizers';
import { HttpLambdaIntegration } from 'aws-cdk-lib/aws-apigatewayv2-integrations';
import { IFunction } from 'aws-cdk-lib/aws-lambda';
import { LogGroup, RetentionDays } from 'aws-cdk-lib/aws-logs';
import { RemovalPolicy } from 'aws-cdk-lib/core';
import { Construct } from 'constructs';
import type { DeploymentEnvironment } from '../dynamodb/products-table';

// Define the public HTTP contract and forward each signed request to NestJS.
export function createProductsApi(scope: Construct, handler: IFunction, environment: DeploymentEnvironment): HttpApi {
  const api = new HttpApi(scope, 'ProductsApi', {
    createDefaultStage: false,
    defaultAuthorizer: new HttpIamAuthorizer(),
  });
  const accessLogs = new LogGroup(scope, 'ProductsApiAccessLogs', {
    retention: environment === 'dev' ? RetentionDays.ONE_WEEK : RetentionDays.ONE_MONTH,
    removalPolicy: environment === 'dev' ? RemovalPolicy.DESTROY : RemovalPolicy.RETAIN,
  });
  // Use the same construct path as the implicit stage to avoid replacing a deployed stage.
  new HttpStage(api, 'DefaultStage', {
    httpApi: api,
    stageName: '$default',
    autoDeploy: true,
    accessLogSettings: {
      destination: new LogGroupLogDestination(accessLogs),
      format: AccessLogFormat.custom(JSON.stringify({
        requestId: '$context.requestId',
        routeKey: '$context.routeKey',
        status: '$context.status',
        errorType: '$context.error.responseType',
        integrationStatus: '$context.integration.status',
        integrationRequestId: '$context.integration.requestId',
        latencyMs: '$context.responseLatency',
      })),
    },
  });
  const integration = new HttpLambdaIntegration('ProductsIntegration', handler, {
    payloadFormatVersion: PayloadFormatVersion.VERSION_2_0,
  });
  api.addRoutes({
    path: '/product',
    methods: [HttpMethod.GET, HttpMethod.POST],
    integration,
  });
  api.addRoutes({
    path: '/product/{id}',
    methods: [HttpMethod.GET, HttpMethod.PUT, HttpMethod.DELETE],
    integration,
  });
  api.addRoutes({ path: '/product/prices', methods: [HttpMethod.POST], integration });
  return api;
}
