import { HttpApi, HttpMethod, PayloadFormatVersion } from 'aws-cdk-lib/aws-apigatewayv2';
import { HttpIamAuthorizer } from 'aws-cdk-lib/aws-apigatewayv2-authorizers';
import { HttpLambdaIntegration } from 'aws-cdk-lib/aws-apigatewayv2-integrations';
import { IFunction } from 'aws-cdk-lib/aws-lambda';
import { Construct } from 'constructs';

// Define the public HTTP contract and forward each signed request to NestJS.
export function createProductsApi(scope: Construct, handler: IFunction): HttpApi {
  const api = new HttpApi(scope, 'ProductsApi', {
    defaultAuthorizer: new HttpIamAuthorizer(),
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
  return api;
}
