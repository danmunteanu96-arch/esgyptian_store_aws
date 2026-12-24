# Products API

NestJS runs in one Node.js 24 Lambda behind an API Gateway HTTP API. CDK infrastructure lives in `../infra`. Develop against the AWS dev stack; no local HTTP server or emulator is required.

- `src/products/lambda.ts` initializes Nest once per execution environment and adapts API Gateway HTTP API v2 events.
- `src/products/` owns the HTTP and DynamoDB code. `GET /product` queries the catalog index; `GET /product?category=phones` queries the category index instead. Both accept `limit` (1–100, default 25) and `cursor`. Neither uses `Scan`.
- CDK injects the table and index names. Lambda uses its execution role for credentials. Both indexes are eventually consistent; uncategorized products appear only in the catalog index.

## Product routes

| Method and path | Success | Behavior |
| --- | --- | --- |
| `POST /product/prices` | `200` | Reads prices for 1–50 distinct product IDs. Missing products are omitted only after DynamoDB completes the read. |
| `POST /product` | `201` | Creates a product and returns its generated UUID. |
| `GET /product` | `200` | Returns `items` and, if available, `nextCursor`. An optional `category` restricts the query to that category. |
| `GET /product/{id}` | `200` | Reads from the table consistently; returns `404` if absent. |
| `PUT /product/{id}` | `200` | Replaces an existing product; returns `404` if absent. |
| `DELETE /product/{id}` | `204` | Deletes the product; also succeeds if it is already absent. |

Example JSON body for both POST and PUT:

```json
{"name":"Phone","description":"Unlocked","priceInCents":29900,"currency":"USD","category":"phones"}
```

`description` and `category` are optional. A product can belong to one category. Category slugs are trimmed and lowercased (e.g. `Home-Audio` becomes `home-audio`). PUT replaces the whole product: omit `category` to remove it from that category.

For a category page, use `GET /product?category=phones&limit=2`. If a cursor is returned, call `GET /product?category=phones&limit=2&cursor=<nextCursor>` with the same category. Use the individual GET for immediate read-after-write checks; the index can lag.

## Build and package

From `mine/api/`, run the repository test, then stage the compiled code and locked production dependencies for CDK:

```bash
npm test -- --runInBand
npm run package:lambda
```

This creates `api/dist/lambda/`. `npm run build` alone compiles TypeScript but does not stage the production dependencies. CDK archives the staged directory; there is no manual ZIP step.

## Preview and deploy

From `mine/infra/` in Git Bash, preview the dev stack before deploying. Confirm that your AWS CLI credentials and region point to the intended dev target:

```bash
DEPLOY_ENV=dev npx cdk diff InfraStack
DEPLOY_ENV=dev npx cdk deploy InfraStack
```

`DEPLOY_ENV` is a local CDK setting, not a Lambda environment variable. `dev` selects `InfraStack`, whose DynamoDB table is deleted with the stack. `prod` selects `InfraProdStack`, whose table is retained on stack deletion or replacement. The setting does not select AWS credentials or a region.

The stack outputs `ProductsApiUrl`. Requests to `GET /product` require an AWS Signature Version 4 signature and a caller with `execute-api:Invoke` permission.
