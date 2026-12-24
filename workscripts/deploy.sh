#!/usr/bin/env bash
set -euo pipefail

root=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)
profile=${AWS_PROFILE:-default}

# Fail before packaging or touching AWS if CDK cannot build the Bun image.
if [[ $(docker info --format '{{.OSType}}') != linux ]]; then
  printf 'Start Docker Desktop in Linux containers mode before deploying.\n' >&2
  exit 1
fi
if [[ -z ${COUPON_ADMIN_ARN:-} ]]; then
  printf 'COUPON_ADMIN_ARN is unset: coupon administration routes will deny all callers.\n' >&2
fi

# Only Products uses the Node ZIP. CDK builds the Basket, Coupons and Orders Bun images.
cd "$root/api"
npm run package:lambda

cd "$root/infra"
DEPLOY_ENV=dev npx --no-install cdk deploy InfraStack --profile "$profile"
