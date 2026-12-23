# Deploy and test Products and Basket on AWS dev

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

Preview the dev stack before deploying:

```bash
npm --prefix api run package:lambda
(cd infra && DEPLOY_ENV=dev npx --no-install cdk diff InfraStack --profile "$AWS_PROFILE")
```

Expect a Basket table, a Bun image Lambda, three Basket routes, and a Basket event bus if those resources aren't deployed yet. There is no coupon table. Stop if the diff shows an unexpected deletion or table replacement.

From the repository root, run the deploy script. It packages Products, checks its startup, and deploys the dev stack; CDK builds and publishes the Basket image. Wait for success and copy `ProductsApiUrl`, the shared base URL for both APIs.

```bash
bash workscripts/deploy.sh
```

## 3. Set up signed requests in httpYac

[httpYac](https://httpyac.github.io/) is the test client for REST now and [GraphQL](https://httpyac.github.io/guide/request.html#graphql) when we add it. Products currently has no GraphQL endpoint. Use the CLI in the same Git Bash terminal to inherit the AWS variables; it needs no project dependency.

Paste the `ProductsApiUrl` stack output below **without `/product` or `/basket` at the end**. Both request files add their own endpoint paths. Export the selected profile's credentials to this shell and build the [SigV4 authorization value](https://httpyac.github.io/guide/variables.html#aws-signature-v4) for API Gateway. If credential export fails, stop and refresh your login. Don't print the signing variables or use httpYac `exchange` output with real credentials.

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

## 5. Test Basket one request at a time

Use `endpoint-tests/basket.http` with a **dedicated dev caller**. The test overwrites and clears the signed caller's basket. `TEST20` works only in dev and is submitted at checkout, not on save.

```bash
basket_test() {
  (cd endpoint-tests && npx --yes httpyac@6.16.7 send basket.http --name "$1" \
    --output response --output-failed response --raw)
}

basket_test createBasketProduct
```

Expect `201`; copy `id` from the response and set `export PRODUCT_ID='PASTE_TEST_PRODUCT_ID'`. Run the remaining requests in order. Stop and inspect any unexpected status before moving on.

| Command | Expected result |
| --- | --- |
| `basket_test saveBasket` | `200`. Two units at `2500` cents each; subtotal and total are `5000`. The client didn't send a price. |
| `basket_test readBasketBeforeCheckout` | `200`. A fresh GET returns `5000` cents and zero discount. |
| `basket_test rejectInvalidCoupon` | `422`. Copy the response's `x-request-id` for the Lambda log check. |
| `basket_test checkoutTest20` | `202` with `eventId`. EventBridge accepted the event; this does not prove an order or payment happened. |
| `basket_test readBasketAfterCheckout` | `200`. A fresh GET returns coupon `TEST20`, subtotal `5000`, discount `1000`, and payable total `4000`. |
| `basket_test rejectUnsignedBasket` | `403` from API Gateway. Copy `apigw-requestid` for the Gateway log check. |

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
GATEWAY_LOG=$(log_group ProductsApiAccessLogs)
printf 'Basket: %s\nGateway: %s\n' "$BASKET_LOG" "$GATEWAY_LOG"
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

## 7. Clean up the Basket test data

```bash
basket_test clearBasket          # 200: empty items and zero total
basket_test rejectEmptyCheckout  # 409
basket_test deleteBasketProduct  # 204
```

Once you've done the walkthrough, you can run the full Basket suite in one command. It creates its own product and deletes it if it reaches cleanup. If it stops early, copy the fixture ID from the `201`, export it as `PRODUCT_ID`, then run `clearBasket` and `deleteBasketProduct` manually.

```bash
(cd endpoint-tests && npx --yes httpyac@6.16.7 send basket.http --all --bail --output response --output-failed response --raw)
```

No stack destroy is needed to clean up test data. Close the test shell when finished to clear its exported signing variables.

## 8. Optional: tear down the dev stack

From the repository root, run the interactive destroy script. It shows the AWS target and asks for confirmation before deleting the dev stack, table data, and app logs.

```bash
bash workscripts/destroy
```

Choose **no** when asked about `CDKToolkit` unless this account and region were bootstrapped exclusively for this project. Choosing **yes** removes the dedicated bootstrap resources, including staged S3 assets; the next deployment will need bootstrap again.
