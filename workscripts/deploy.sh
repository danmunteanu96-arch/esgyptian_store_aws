#!/usr/bin/env bash
set -euo pipefail

root=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)
profile=${AWS_PROFILE:-default}

cd "$root/api"
npm run package:lambda

cd "$root/infra"
DEPLOY_ENV=dev npx --no-install cdk deploy InfraStack --profile "$profile"
