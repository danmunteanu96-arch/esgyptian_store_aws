# Deploy and test Products, Basket, Orders, and Coupons on AWS dev

Run these steps in Git Bash from the repository root (`mine/`) unless noted. Use Node.js 24, AWS CLI v2, Docker Desktop in Linux containers mode, and a dev profile with deploy and `execute-api:Invoke` permissions. For the log commands, the profile also needs permission to list CloudFormation resources and read CloudWatch Logs.

## 1. Check the AWS target

Check that Docker's Linux engine is running; CDK needs it to build the Bun-based Basket Lambda image.

```bash
node --version
aws --version
docker info --format '{{.OSType}}'
```

Use Node.js 24 and AWS CLI v2. Stop if Docker doesn't print `linux`. Then set the profile and region and confirm the returned `Account` and `Arn` are the intended dev account and caller. If your SSO session has expired, run `aws sso login --profile "$AWS_PROFILE"` and check again.

```bash
export AWS_PROFILE=default AWS_REGION=eu-central-1
export AWS_DEFAULT_REGION="$AWS_REGION"
aws sts get-caller-identity --profile "$AWS_PROFILE" --region "$AWS_REGION"
```

Once the target is confirmed, install the locked dependencies and run the local tests. These do not prove AWS runtime permissions or a deployed API.

```bash
npm --prefix api ci
npm --prefix infra ci
npm --prefix api test -- --runInBand
npm --prefix infra test -- --runInBand
```

## 2. Deploy with the project script

Check whether this account and region are already bootstrapped. `hnb659fds` is the CDK qualifier this repo expects. In Git Bash on Windows, `MSYS2_ARG_CONV_EXCL='*'` keeps Git Bash from rewriting the SSM parameter name as a Windows file path.

```bash
MSYS2_ARG_CONV_EXCL='*' aws ssm get-parameter --name /cdk-bootstrap/hnb659fds/version \
  --profile "$AWS_PROFILE" --region "$AWS_REGION" \
  --query 'Parameter.Value' --output text
```

If it prints a version, skip bootstrap. If it returns `ParameterNotFound`, set `ACCOUNT_ID` to the 12-digit account you just verified. Run bootstrap from `mine/`, not `infra/`: this uses the repo's CDK without loading the application config or requiring `DEPLOY_ENV`. Bootstrap creates AWS resources. If the check returns `AccessDenied`, resolve access first rather than assuming bootstrap is missing.

```bash
ACCOUNT_ID='PASTE_VERIFIED_12_DIGIT_ACCOUNT_ID'
MSYS2_ARG_CONV_EXCL='aws://' npm exec --offline --prefix infra -- cdk bootstrap \
  "aws://$ACCOUNT_ID/$AWS_REGION" --profile "$AWS_PROFILE"
```

After bootstrap succeeds, rerun the SSM check above before continuing.

Set the exact IAM principal ARN allowed to manage coupons. In dev, this can be the dedicated test IAM user whose ARN you verified in step 1. Coupon management requires signed IAM requests **and** this ARN to match; leaving it unset disables management. Use the same value for preview and deploy.

```bash
export COUPON_ADMIN_ARN='PASTE_VERIFIED_ADMIN_IAM_USER_ARN'
```

Preview the dev stack before deploying:

```bash
npm --prefix api run package:lambda
(cd infra && DEPLOY_ENV=dev npx --no-install cdk diff InfraStack --profile "$AWS_PROFILE")
```

Expect Orders and Coupons tables; separate Bun images for Orders and Coupons, each with an API Lambda and a privately invoked Lambda; an EventBridge rule on the existing Basket bus; one SQS work queue and one shared dead-letter queue. Basket can invoke the private coupon evaluator and sign a single `POST /product/prices` request per non-empty save to the existing Products Lambda. It cannot read the Products or Coupons tables. Stop for any unexpected table or queue replacement. If the earlier Node-based Orders draft was deployed, stop and review the Lambda/SQS cutover before continuing.

From the repository root, run the deploy script. It checks Docker, packages the Node.js Products ZIP, and deploys the dev stack. CDK builds and publishes the Basket, Orders and Coupons Bun images. Wait for success and copy `ProductsApiUrl`, the shared base URL.

```bash
bash workscripts/deploy.sh
```

## 3. Set up signed requests in httpYac

[httpYac](https://httpyac.github.io/) is the test client for REST now and [GraphQL](https://httpyac.github.io/guide/request.html#graphql) when we add it. Products currently has no GraphQL endpoint. Use the CLI in the same Git Bash terminal to inherit the AWS variables; it needs no project dependency.

Paste the `ProductsApiUrl` stack output below **without an endpoint suffix**. Both request files add their own endpoint paths. Export the selected profile's credentials to this shell and build the [SigV4 authorization value](https://httpyac.github.io/guide/variables.html#aws-signature-v4) for API Gateway. If credential export fails, stop and refresh your login. Don't print the signing variables or use httpYac `exchange` output with real credentials.

```bash
export PRODUCTS_API_URL='PASTE_PRODUCTS_API_URL'
PRODUCTS_API_URL=${PRODUCTS_API_URL%/}
unset PRODUCTS_HTTPYAC_AUTH
if credentials=$(aws configure export-credentials --profile "$AWS_PROFILE" --format env); then
  unset AWS_SESSION_TOKEN AWS_SECURITY_TOKEN
  eval "$credentials"
  unset credentials
  # httpYac expects an optional session token before the region and service.
  export PRODUCTS_HTTPYAC_AUTH="AWS $AWS_ACCESS_KEY_ID $AWS_SECRET_ACCESS_KEY${AWS_SESSION_TOKEN:+ token:$AWS_SESSION_TOKEN} region:$AWS_REGION service:execute-api"
else
  printf 'Credential export failed. Stop and refresh your AWS login.\n' >&2
fi
```

## 4. Test all five endpoints

The request file is `endpoint-tests/products.http`. It reads credentials and the base URL from your shell. The create request saves the returned ID for the remaining requests.

From the repository root, run httpYac inside `endpoint-tests/`. The subshell leaves your terminal in `mine/`. If a test stops after creation, use the returned ID to delete the fixture before rerunning.

```bash
(cd endpoint-tests && npx --yes httpyac@6.16.7 send products.http --all --bail --output response --output-failed response --raw)
```

To run one request at a time, define this helper from `mine/`. It shows the response status, headers, and unformatted body without sending the other requests:

```bash
# Pass one request name to run only that request.
product_test() {
  (cd endpoint-tests && npx --yes httpyac@6.16.7 send products.http --name "$1" --output response --output-failed response --raw)
}
```

Run `product_test createProduct` (`201`) and copy the returned ID. Set `export PRODUCT_ID='PASTE_TEST_PRODUCT_ID'` before running `getProduct`, `replaceProduct`, or `deleteProduct`. `listProducts` and `listByCategory` do not need an ID. Each `product_test` invocation runs only the named request; use `getDeletedProduct` after deleting the fixture to verify `404`.

## 5. Test Coupons → Basket → Orders

This is publish/subscribe: Basket publishes to the bus, not to the Orders Lambda. The EventBridge rule picks events with `source=basket` and `detail-type=place_order`. SQS buffers them, and Orders consumes them independently.

```text
POST /basket/checkout → Basket Lambda ──private Invoke──► Coupon evaluator → Coupons table
                              │
                              ▼
                      EventBridge → SQS → Orders worker → Orders table
                              │                                ▲
                    accepted → delete basket                  │
GET /orders and /orders/{orderId} → API Gateway → Orders API ──┘

/coupons (IAM admin) → API Gateway → Coupons API → Coupons table
```

Use a dedicated dev caller. The test replaces and consumes that caller's basket. For this walkthrough, sign with the configured coupon admin so the same shell can manage test coupons and exercise checkout. In normal use shoppers can check out with a code but cannot manage coupons.

```bash
basket_test() {
  (cd endpoint-tests && npx --yes httpyac@6.16.7 send basket.http --name "$1" \
    --output response --output-failed response --raw)
}

basket_test createCoupon
```

Expect `201` and one generated 20% code with `minimumSpend: {"currency":"USD","amountInCents":5000}`. `POST /coupons` accepts quantity 1–25 and percentage 1–100. Omit `minimumSpend` for a reusable coupon with no threshold. For a threshold, the currency must match and the saved subtotal must meet or exceed it. Copy the code, then create the test product:

```bash
export COUPON_CODE='PASTE_RETURNED_CODE'
basket_test getCoupon
basket_test listCoupons
basket_test createBasketProduct
export PRODUCT_ID='PASTE_RETURNED_PRODUCT_ID'
```

| Command | Expected result |
| --- | --- |
| `basket_test saveBelowMinimum` | `200`. A one-unit basket totals 2500 cents. |
| `basket_test rejectBelowMinimum` | `422` for a real code below its minimum; no event is published. |
| `basket_test readBelowMinimumBasket` | `200`. The 2500-cent basket still exists. |
| `basket_test saveBasket` | `200`. Two units at 2500 cents; total 5000. |
| `basket_test readBasketBeforeCheckout` | `200`. A fresh GET confirms the saved total. |
| `basket_test rejectInvalidCoupon` | `422`. Save the `x-request-id` for the Lambda log check. |
| `basket_test checkoutWithCoupon` | `202` with `orderId` and `eventId`. The event was accepted; no payment occurred. |
| `basket_test readBasketAfterCheckout` | `404`. The checked-out basket was consumed. |
| `basket_test getOrder` | Export `ORDER_ID` from checkout first. Retry briefly if initially `404`; expect `200` with subtotal 5000, discount 1000, and payable total 4000. |
| `basket_test listOrders` | `200`. Only the signed caller's orders. Follow `nextCursor` as `?cursor=...` if needed. |
| `basket_test rejectUnsignedBasket` | `403`. Save `apigw-requestid` for the Gateway logs. |

For an isolation check, sign as a different IAM caller that can invoke the API and retry `getOrder` with the same `ORDER_ID`: expect `404`. Restore the original signing identity before cleanup.

`202` does not guarantee the order is already readable. If checkout is interrupted between publishing and deleting, the basket may remain. Retrying with the same coupon while that basket still exists resends the same frozen order ID. The Orders write deduplicates it.

## 6. Find the logs and identify which layer answered

Resolve the physical log group names from CloudFormation, or look them up under **CloudFormation → InfraStack → Resources**.

```bash
log_group() {
  aws cloudformation list-stack-resources --stack-name InfraStack \
    --profile "$AWS_PROFILE" --region "$AWS_REGION" \
    --query "StackResourceSummaries[?ResourceType=='AWS::Logs::LogGroup' && starts_with(LogicalResourceId, '$1')].PhysicalResourceId | [0]" \
    --output text
}
BASKET_LOG=$(log_group BasketLogGroup)
ORDERS_LOG=$(log_group OrdersWorkerLogGroup)
COUPON_LOG=$(log_group CouponEvaluatorLogGroup)
GATEWAY_LOG=$(log_group ProductsApiAccessLogs)
printf 'Basket: %s\nOrders worker: %s\nCoupon evaluator: %s\nGateway: %s\n' \
  "$BASKET_LOG" "$ORDERS_LOG" "$COUPON_LOG" "$GATEWAY_LOG"
```

**Invalid coupon (`422`):** This reached NestJS. Search Basket's logs for the response's `x-request-id` and look for `http.request.failed`, the checkout route, and `statusCode: 422`.

```bash
APP_REQUEST_ID='PASTE_x-request-id_FROM_THE_422'
aws logs tail "$BASKET_LOG" --since 1h --filter-pattern "\"$APP_REQUEST_ID\"" \
  --profile "$AWS_PROFILE" --region "$AWS_REGION"
```

**Unsigned request (`403`):** API Gateway rejected it before invoking Lambda. Search the shared access logs for `apigw-requestid`; don't expect a matching NestJS exception.

```bash
GATEWAY_REQUEST_ID='PASTE_apigw-requestid_FROM_THE_403'
aws logs tail "$GATEWAY_LOG" --since 1h --filter-pattern "\"$GATEWAY_REQUEST_ID\"" \
  --profile "$AWS_PROFILE" --region "$AWS_REGION"
```

The same Gateway group covers Products. For a Products NestJS error, search the Products function's log group by `x-request-id` instead. If the logs aren't there yet, wait briefly and rerun the search. For successful requests, use Gateway access logs and the fresh GET; the NestJS exception filter doesn't log every success.

**Checkout returns `503`:** Check Basket and Coupon evaluator logs. A failed evaluation must not consume the basket. The evaluator has no public URL; do not try to call it through API Gateway.

**Accepted checkout but order still missing:** Check EventBridge rule metrics, then the Orders queue backlog and the Orders Lambda logs. `OrdersProcessingDlq` serves both failure paths. Inspect message attributes and EventBridge delivery metrics before deciding whether delivery to SQS failed or the worker repeatedly failed. Inspect errors before replaying. Don't log or paste raw coupon codes or order payloads.

## 7. Clean up the fixtures

```bash
basket_test updateCoupon         # 200: change the code to 25% after checkout
basket_test deleteBasketProduct  # 204: deletes only the test product
basket_test deleteCoupon         # 204: admin removes only the test coupon
basket_test getOrder             # 200: the order snapshot is still readable
```

The normal checkout already deleted the basket. If the test stopped before checkout, use `basket_test clearBasket` only for your dedicated test caller. Orders are retained as evidence until dev teardown. Close the test shell to clear its exported signing credentials.

## 8. Optional: tear down the dev stack

```bash
bash workscripts/destroy.sh
```

The script verifies the AWS target and the store's `InfraStack`, then requires typed confirmation. CloudFormation deletes the dev application resources; the script **never** deletes `CDKToolkit`, prod, or resources retained by older deployments. Do not destroy the stack just to clean up smoke fixtures.
