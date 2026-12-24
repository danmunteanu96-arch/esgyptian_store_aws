import { App, Stack } from "aws-cdk-lib/core";
import { HttpApi } from "aws-cdk-lib/aws-apigatewayv2";
import { Match, Template } from "aws-cdk-lib/assertions";
import { Repository } from "aws-cdk-lib/aws-ecr";
import { Code, DockerImageCode } from "aws-cdk-lib/aws-lambda";
import { InfraStack } from "../lib/infra-stack";

// Supply a prebuilt image reference so template tests never require a Docker daemon.
function serviceImages(app: App) {
  const images = new Stack(app, "TestImages");
  const image = (id: string) =>
    DockerImageCode.fromEcr(new Repository(images, id), {
      tagOrDigest: "test",
    });
  return {
    basketCode: image("BasketImage"),
    ordersCode: image("OrdersImage"),
    couponsCode: image("CouponsImage"),
  };
}

test("routes Basket to an image Lambda with its own table and event bus", () => {
  const app = new App();
  const template = Template.fromStack(
    new InfraStack(app, "TestStack", {
      productsCode: Code.fromInline("exports.handler = async () => {};"),
      ...serviceImages(app),
      deploymentEnvironment: "dev",
    }),
  );
  template.hasResource("AWS::DynamoDB::GlobalTable", {
    DeletionPolicy: "Delete",
    Properties: { KeySchema: [{ AttributeName: "ownerId", KeyType: "HASH" }] },
  });
  template.hasResourceProperties("AWS::Events::EventBus", {
    Name: "dev-basket-events",
  });
  const busId = template.getResourceId("AWS::Events::EventBus");
  template.resourceCountIs("AWS::DynamoDB::GlobalTable", 4);
  const ordersTable = template.getResourceId("AWS::DynamoDB::GlobalTable", {
    Properties: {
      KeySchema: [
        { AttributeName: "ownerId", KeyType: "HASH" },
        { AttributeName: "orderId", KeyType: "RANGE" },
      ],
    },
  });
  const couponsTable = template.getResourceId("AWS::DynamoDB::GlobalTable", {
    Properties: {
      KeySchema: [
        { AttributeName: "scope", KeyType: "HASH" },
        { AttributeName: "code", KeyType: "RANGE" },
      ],
    },
  });
  const orderWorker = template.getResourceId("AWS::Lambda::Function", {
    Properties: {
      PackageType: "Image",
      Environment: {
        Variables: Match.objectLike({
          ORDERS_ROLE: "worker",
          ORDERS_TABLE_NAME: { Ref: ordersTable },
          AWS_LWA_ERROR_STATUS_CODES: "400-599",
        }),
      },
    },
  });
  const evaluator = template.getResourceId("AWS::Lambda::Function", {
    Properties: {
      PackageType: "Image",
      Environment: {
        Variables: Match.objectLike({
          COUPONS_ROLE: "evaluator",
          COUPONS_TABLE_NAME: { Ref: couponsTable },
        }),
      },
    },
  });
  template.resourceCountIs("AWS::SQS::Queue", 2);
  const dlqId = template.getResourceId("AWS::SQS::Queue", {
    Properties: { MessageRetentionPeriod: 1209600 },
  });
  const dlqArn = { "Fn::GetAtt": [dlqId, "Arn"] };
  template.hasResourceProperties("AWS::Events::Rule", {
    EventBusName: { Ref: busId },
    EventPattern: { source: ["basket"], "detail-type": ["place_order"] },
    Targets: Match.arrayWith([
      Match.objectLike({
        Arn: Match.anyValue(),
        DeadLetterConfig: { Arn: dlqArn },
      }),
    ]),
  });
  template.hasResourceProperties("AWS::SQS::Queue", {
    RedrivePolicy: { deadLetterTargetArn: dlqArn, maxReceiveCount: 5 },
  });
  template.hasResourceProperties("AWS::Lambda::EventSourceMapping", {
    FunctionName: { Ref: orderWorker },
    BatchSize: 1,
    FunctionResponseTypes: Match.absent(),
  });
  const productsTableId = template.getResourceId("AWS::DynamoDB::GlobalTable", {
    Properties: { KeySchema: [{ AttributeName: "id", KeyType: "HASH" }] },
  });
  template.hasResourceProperties("AWS::Lambda::Function", {
    PackageType: "Image",
    Runtime: Match.absent(),
    Environment: {
      Variables: Match.objectLike({
        BASKET_TABLE_NAME: Match.anyValue(),
        BASKET_EVENT_BUS_NAME: { Ref: busId },
        PRODUCTS_TABLE_NAME: Match.absent(),
        PRODUCTS_API_URL: Match.anyValue(),
        COUPON_EVALUATOR_FUNCTION_NAME: { Ref: evaluator },
        COUPONS_TABLE_NAME: Match.absent(),
        APP_ENV: "dev",
      }),
    },
  });
  template.hasResourceProperties("AWS::IAM::Policy", {
    PolicyDocument: {
      Statement: Match.arrayWith([
        Match.objectLike({
          Action: "events:PutEvents",
          Resource: { "Fn::GetAtt": [busId, "Arn"] },
        }),

      ]),
    },
  });
  const rendered = template.toJSON().Resources;
  const policyFor = (functionPrefix: string) => {
    const functionId = Object.keys(rendered).find(
      (id) =>
        id.startsWith(functionPrefix) &&
        rendered[id].Type === "AWS::Lambda::Function",
    )!;
    const roleId = rendered[functionId].Properties.Role["Fn::GetAtt"][0];
    const policies = Object.values(
      template.findResources("AWS::IAM::Policy"),
    ) as Array<{
      Properties: {
        Roles: Array<{ Ref: string }>;
        PolicyDocument: { Statement: unknown[] };
      };
    }>;
    return policies
      .filter(({ Properties }) =>
        Properties.Roles.some((role) => role.Ref === roleId),
      )
      .flatMap(({ Properties }) => Properties.PolicyDocument.Statement);
  };
  const basketPolicy = policyFor("BasketFunction");
  expect(basketPolicy).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ Action: "lambda:InvokeFunction" }),
    ]),
  );
  expect(JSON.stringify(basketPolicy)).toContain(evaluator);
  expect(JSON.stringify(basketPolicy)).not.toContain(productsTableId);
  expect(basketPolicy).toContainEqual(expect.objectContaining({ Action: "execute-api:Invoke" }));
  expect(JSON.stringify(basketPolicy)).toContain("$default/POST/product/prices");
  expect(JSON.stringify(basketPolicy)).not.toContain(couponsTable);
  expect(policyFor("CouponEvaluatorFunction")).toEqual([
    expect.objectContaining({
      Action: "dynamodb:GetItem",
      Resource: { "Fn::GetAtt": [couponsTable, "Arn"] },
    }),
  ]);
  const ordersApiPolicy = policyFor("OrdersApiFunction");
  expect(ordersApiPolicy).toEqual([
    expect.objectContaining({ Action: ["dynamodb:GetItem", "dynamodb:Query"] }),
  ]);
  expect(JSON.stringify(policyFor("OrdersWorkerFunction"))).not.toMatch(
    /dynamodb:(GetItem|Query)|CouponsTable/,
  );
  expect(
    JSON.stringify(template.findResources("AWS::ApiGatewayV2::Route")),
  ).not.toContain("/events");

  for (const route of ["GET /basket", "PUT /basket", "POST /basket/checkout"]) {
    template.hasResourceProperties("AWS::ApiGatewayV2::Route", {
      RouteKey: route,
      AuthorizationType: "AWS_IAM",
    });
  }
});

// Access logging must be enabled on the existing HTTP API stage, before Lambda is invoked.
test("ships dev gateway access logs without adding a second stage", () => {
  const app = new App();
  const stack = new InfraStack(app, "TestStack", {
    productsCode: Code.fromInline("exports.handler = async () => {};"),
    ...serviceImages(app),
    deploymentEnvironment: "dev",
  });
  const template = Template.fromStack(stack);
  const previous = new Stack(new App(), "TestStack");
  new HttpApi(previous, "ProductsApi");
  // Preserve the existing implicit stage's logical ID so logging is an in-place update.
  expect(template.getResourceId("AWS::ApiGatewayV2::Stage")).toBe(
    Template.fromStack(previous).getResourceId("AWS::ApiGatewayV2::Stage"),
  );
  template.resourceCountIs("AWS::ApiGatewayV2::Stage", 1);
  template.hasResourceProperties("AWS::ApiGatewayV2::Stage", {
    StageName: "$default",
    AccessLogSettings: {
      DestinationArn: Match.anyValue(),
      Format: Match.stringLikeRegexp(
        "\\$context\\.requestId.*\\$context\\.error\\.responseType",
      ),
    },
  });
  template.hasResource("AWS::Logs::LogGroup", {
    DeletionPolicy: "Delete",
    Properties: { RetentionInDays: 7 },
  });
  template.hasResourceProperties("AWS::Lambda::Function", {
    Environment: { Variables: Match.objectLike({ APP_ENV: "dev" }) },
  });
});

// Test the generated infrastructure without packaging a NestJS release.
test("routes product CRUD through a single Lambda to a retained products table", () => {
  const app = new App();
  const stack = new InfraStack(app, "TestStack", {
    productsCode: Code.fromInline("exports.handler = async () => {};"),
    ...serviceImages(app),
    deploymentEnvironment: "prod",
  });
  const template = Template.fromStack(stack);

  template.hasResourceProperties("AWS::ApiGatewayV2::Api", {
    ProtocolType: "HTTP",
  });
  template.resourceCountIs("AWS::ApiGatewayV2::Integration", 4);
  template.hasResourceProperties("AWS::ApiGatewayV2::Integration", {
    PayloadFormatVersion: "2.0",
  });
  template.resourceCountIs("AWS::Lambda::Function", 6);
  template.hasResourceProperties("AWS::Lambda::Function", {
    Runtime: "nodejs24.x",
    Environment: {
      Variables: {
        PRODUCTS_TABLE_NAME: Match.anyValue(),
        PRODUCTS_CATALOG_INDEX_NAME: "ProductsByCatalog",
        PRODUCTS_CATEGORY_INDEX_NAME: "ProductsByCategory",
        APP_ENV: "prod",
      },
    },
  });
  template.hasResource("AWS::DynamoDB::GlobalTable", {
    DeletionPolicy: "Retain",
    Properties: {
      BillingMode: "PAY_PER_REQUEST",
      KeySchema: [{ AttributeName: "id", KeyType: "HASH" }],
      GlobalSecondaryIndexes: [
        {
          IndexName: "ProductsByCatalog",
          KeySchema: [
            { AttributeName: "catalog", KeyType: "HASH" },
            { AttributeName: "id", KeyType: "RANGE" },
          ],
          Projection: { ProjectionType: "ALL" },
        },
        {
          IndexName: "ProductsByCategory",
          KeySchema: [
            { AttributeName: "category", KeyType: "HASH" },
            { AttributeName: "id", KeyType: "RANGE" },
          ],
          Projection: { ProjectionType: "ALL" },
        },
      ],
    },
  });

  // Listing can query the index, but the Lambda cannot scan the table or index.
  template.hasResourceProperties("AWS::IAM::Policy", {
    PolicyDocument: {
      Statement: Match.arrayWith([
        Match.objectLike({
          Action: "dynamodb:Query",
          Resource: [
            { "Fn::Join": ["", Match.arrayWith(["/index/ProductsByCatalog"])] },
            {
              "Fn::Join": ["", Match.arrayWith(["/index/ProductsByCategory"])],
            },
          ],
        }),
      ]),
    },
  });
  expect(
    JSON.stringify(template.findResources("AWS::IAM::Policy")),
  ).not.toContain("dynamodb:Scan");

  // Explicit routes only, no catch-all.
  template.resourceCountIs("AWS::ApiGatewayV2::Route", 16);
  for (const route of [
    "GET /orders",
    "GET /orders/{orderId}",
    "POST /coupons",
    "GET /coupons",
    "GET /coupons/{code}",
    "PUT /coupons/{code}",
    "DELETE /coupons/{code}",
  ]) {
    template.hasResourceProperties("AWS::ApiGatewayV2::Route", {
      RouteKey: route,
      AuthorizationType: "AWS_IAM",
    });
  }
  for (const route of [
    "GET /product",
    "POST /product",
    "POST /product/prices",
    "GET /product/{id}",
    "PUT /product/{id}",
    "DELETE /product/{id}",
  ]) {
    template.hasResourceProperties("AWS::ApiGatewayV2::Route", {
      RouteKey: route,
      AuthorizationType: "AWS_IAM",
    });
  }
});
