import {
  HttpApi,
  HttpMethod,
  PayloadFormatVersion,
} from "aws-cdk-lib/aws-apigatewayv2";
import { HttpLambdaIntegration } from "aws-cdk-lib/aws-apigatewayv2-integrations";
import type { IFunction } from "aws-cdk-lib/aws-lambda";

export function addCouponsRoutes(api: HttpApi, admin: IFunction): void {
  const integration = new HttpLambdaIntegration("CouponsIntegration", admin, {
    payloadFormatVersion: PayloadFormatVersion.VERSION_2_0,
  });
  api.addRoutes({
    path: "/coupons",
    methods: [HttpMethod.GET, HttpMethod.POST],
    integration,
  });
  api.addRoutes({
    path: "/coupons/{code}",
    methods: [HttpMethod.GET, HttpMethod.PUT, HttpMethod.DELETE],
    integration,
  });
}
