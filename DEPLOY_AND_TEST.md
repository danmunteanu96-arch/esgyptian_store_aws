# Deploy and test the Products API

Run these steps in Git Bash from the repository root unless noted. Use Node.js 24, AWS CLI v2, and a dev profile with deploy and `execute-api:Invoke` permissions.

## 1. Check the AWS target and package the API

Set the profile and region, then confirm the returned account is your dev account. Install the locked dependencies on a fresh checkout; run the tests and build the Lambda package before deploying.

```bash
export AWS_PROFILE=default AWS_REGION=eu-central-1
aws sts get-caller-identity --profile "$AWS_PROFILE" --region "$AWS_REGION"
npm --prefix api ci
npm --prefix infra ci
npm --prefix api test -- --runInBand
npm --prefix api run package:lambda
```

## 2. Preview and deploy

From `infra/`, if this account and region have never been bootstrapped (or you deleted `CDKToolkit`), run `npx --no-install cdk bootstrap "aws://ACCOUNT_ID/$AWS_REGION" --profile "$AWS_PROFILE"` with your actual account ID. Otherwise skip bootstrap.

Review the diff, then deploy and copy the `ProductsApiUrl` output. Stop if the diff proposes an unexpected table replacement.

```bash
cd infra
DEPLOY_ENV=dev npx --no-install cdk diff InfraStack --profile "$AWS_PROFILE"
DEPLOY_ENV=dev npx --no-install cdk deploy InfraStack --profile "$AWS_PROFILE"
```

## 3. Set up signed curl requests

In the same terminal, set `API_URL` to the stack output and load signing credentials from the selected profile. Stop if the export fails. Do not print or share the credentials.

```bash
API_URL='PASTE_PRODUCTS_API_URL'
API_URL=${API_URL%/}
if credentials=$(aws configure export-credentials --profile "$AWS_PROFILE" --format env); then
  unset AWS_SESSION_TOKEN AWS_SECURITY_TOKEN
  eval "$credentials"
  unset credentials
fi

# Sign API Gateway requests; include the session token only when credentials have one.
api() {
  local token=()
  if [[ -n ${AWS_SESSION_TOKEN:-} ]]; then
    token=(-H "x-amz-security-token: $AWS_SESSION_TOKEN")
  fi
  curl -sS -i --aws-sigv4 "aws:amz:${AWS_REGION}:execute-api" \
    --user "$AWS_ACCESS_KEY_ID:$AWS_SECRET_ACCESS_KEY" "${token[@]}" "$@"
}
```

## 4. Test all five endpoints

Create a categorized product. Expect `201`, then copy its `id` for the next requests.

```bash
api -X POST "$API_URL/product" -H 'Content-Type: application/json' \
  --data '{"name":"Smoke Test Phone","priceInCents":29900,"currency":"USD","category":"phones"}'
```

Read the product (`200`), list products (`200`), and query `phones` (`200`). The index can lag briefly. If `nextCursor` is returned, retry the category list with `&cursor=PASTE_CURSOR` to test the next page.

```bash
ID='PASTE_PRODUCT_ID'
api "$API_URL/product/$ID"
api "$API_URL/product?limit=2"
api "$API_URL/product?category=phones&limit=2"
```

Replace the product (`200`) and read it again. Expect price `39900`; `category` should be absent because `PUT` replaces the full product.

```bash
api -X PUT "$API_URL/product/$ID" -H 'Content-Type: application/json' \
  --data '{"name":"Smoke Test Phone Pro","priceInCents":39900,"currency":"USD"}'
api "$API_URL/product/$ID"
```

Delete the fixture (`204`), verify a fresh read gives `404`, then verify `PUT` on the deleted ID also gives `404` and doesn’t recreate it.

```bash
api -X DELETE "$API_URL/product/$ID"
api "$API_URL/product/$ID"
api -X PUT "$API_URL/product/$ID" -H 'Content-Type: application/json' \
  --data '{"name":"Must Not Reappear","priceInCents":100,"currency":"USD"}'
```

## 5. Find the logs

- **Lambda:** Search the Products function's CloudWatch log group by the `x-request-id` from a NestJS error, such as the final `404`. In dev, safe diagnostic fields are included without raw credentials or payloads.
- **API Gateway:** Send `curl -i "$API_URL/product"` without signing. Expect `403`; search by its `apigw-requestid` in the `ProductsApiAccessLogs` log group listed under **CloudFormation → InfraStack → Resources**. This rejection does not invoke Lambda.
