# Deploy and test the Products API

Run these steps in Git Bash from the repository root unless noted. Use Node.js 24, AWS CLI v2, and a dev profile with deploy and `execute-api:Invoke` permissions.

## 1. Check the AWS target

Set the profile and region, then confirm the returned account is your dev account. On a fresh checkout, install the locked dependencies before running the API tests.

```bash
export AWS_PROFILE=default AWS_REGION=eu-central-1
aws sts get-caller-identity --profile "$AWS_PROFILE" --region "$AWS_REGION"
npm --prefix api ci
npm --prefix infra ci
npm --prefix api test -- --runInBand
```

## 2. Deploy with the project script

If this account and region have not been bootstrapped (or you deleted `CDKToolkit`), run the following from the repository root. Replace `ACCOUNT_ID` with the account you just verified.

```bash
(cd infra && npx --no-install cdk bootstrap "aws://ACCOUNT_ID/$AWS_REGION" --profile "$AWS_PROFILE")
```

For an optional preview, package the API with `npm --prefix api run package:lambda`, then run `(cd infra && DEPLOY_ENV=dev npx --no-install cdk diff InfraStack --profile "$AWS_PROFILE")`. Stop if the diff shows an unexpected table replacement.

From the repository root, run the deploy script. It packages Lambda, runs its startup check, and deploys the dev stack. Copy `ProductsApiUrl` from the output.

```bash
bash workscripts/deploy.sh
```

## 3. Set up signed requests in httpYac

[httpYac](https://httpyac.github.io/) is the test client for REST now and [GraphQL](https://httpyac.github.io/guide/request.html#graphql) when we add it. Products currently has no GraphQL endpoint. Use the CLI in the same Git Bash terminal to inherit the AWS variables; it needs no project dependency.

Paste the `ProductsApiUrl` stack output below **without `/product` at the end**. The request file adds the endpoint path. Export the selected profile's credentials to this shell and build the [SigV4 authorization value](https://httpyac.github.io/guide/variables.html#aws-signature-v4) for API Gateway. If credential export fails, stop and refresh your login. Don't print the signing variables or use httpYac `exchange` output with real credentials.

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

## 5. Find the logs

- **Lambda:** For a NestJS error, search the Products function's CloudWatch log group by the response's `x-request-id`. Dev includes selected diagnostic fields, not raw credentials or payloads.
- **API Gateway:** For the unknown-route `404` or unsigned `403`, search by `apigw-requestid` in the `ProductsApiAccessLogs` group listed under **CloudFormation → InfraStack → Resources**.
- To see response headers or the created ID, use `--output response` instead of `--output short`. Close the test shell when done to clear its exported signing variables.

## 6. Tear down dev when finished

From the repository root, run the interactive destroy script. It shows the AWS target and asks for confirmation before deleting the dev stack, table data, and app logs.

```bash
bash workscripts/destroy
```

Choose **no** when asked about `CDKToolkit` unless this account and region were bootstrapped exclusively for this project. Choosing **yes** removes the dedicated bootstrap resources, including staged S3 assets; the next deployment will need bootstrap again.
