import {
  HttpApi,
  HttpMethod,
  PayloadFormatVersion,
} from "aws-cdk-lib/aws-apigatewayv2";
import { HttpLambdaIntegration } from "aws-cdk-lib/aws-apigatewayv2-integrations";
import type { IFunction } from "aws-cdk-lib/aws-lambda";

// Keep unmatched paths at the gateway and inherit its existing IAM authorizer.
export function addBasketRoutes(api: HttpApi, handler: IFunction): void {
  const integration = new HttpLambdaIntegration("BasketIntegration", handler, {
    payloadFormatVersion: PayloadFormatVersion.VERSION_2_0,
  });
  api.addRoutes({
    path: "/basket",
    methods: [HttpMethod.GET, HttpMethod.PUT],
    integration,
  });
  api.addRoutes({
    path: "/basket/checkout",
    methods: [HttpMethod.POST],
    integration,
  });
}
