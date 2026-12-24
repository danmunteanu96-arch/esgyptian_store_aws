import { HttpApi, HttpMethod, PayloadFormatVersion } from 'aws-cdk-lib/aws-apigatewayv2';
import { HttpLambdaIntegration } from 'aws-cdk-lib/aws-apigatewayv2-integrations';
import type { IFunction } from 'aws-cdk-lib/aws-lambda';

export function addOrdersRoutes(api: HttpApi, apiHandler: IFunction): void {
  const integration = new HttpLambdaIntegration(
    "OrdersIntegration",
    apiHandler,
    { payloadFormatVersion: PayloadFormatVersion.VERSION_2_0 },
  );
  api.addRoutes({ path: "/orders", methods: [HttpMethod.GET], integration });
  api.addRoutes({
    path: "/orders/{orderId}",
    methods: [HttpMethod.GET],
    integration,
  });
}
