#!/usr/bin/env bash
set -euo pipefail

fail() { printf 'Error: %s\n' "$*" >&2; exit 1; }
(( $# == 0 )) || fail 'Run bash workscripts/destroy.sh without arguments.'

profile=${AWS_PROFILE:-default}
read -r -p "AWS profile [$profile]: " selected
profile=${selected:-$profile}
region=${AWS_REGION:-${AWS_DEFAULT_REGION:-}}
if [[ -z $region ]]; then
  region=$(aws configure get region --profile "$profile" 2>/dev/null || true)
  region=${region%$'\r'}
fi
read -r -p "AWS region [${region:-required}]: " selected
region=${selected:-$region}
[[ $region =~ ^[a-z0-9]+(-[a-z0-9]+)+-[0-9]+$ ]] || fail 'Enter a valid AWS region.'

aws_target() {
  MSYS2_ARG_CONV_EXCL='*' aws --profile "$profile" --region "$region" --no-cli-pager "$@"
}

account=$(aws_target sts get-caller-identity --query Account --output text)
account=${account%$'\r'}
[[ $account =~ ^[0-9]{12}$ ]] || fail 'Could not verify the AWS account.'
if ! stack=$(aws_target cloudformation describe-stacks --stack-name InfraStack \
  --query 'Stacks[0].[StackId,StackStatus,EnableTerminationProtection]' --output text 2>&1); then
  if [[ $stack == *'(ValidationError)'* && $stack == *'does not exist'* ]]; then
    printf 'No dev InfraStack in %s/%s. Nothing deleted.\n' "$account" "$region"
    exit 0
  fi
  fail "$stack"
fi
IFS=$'\t' read -r stack_id status protected <<< "${stack//$'\r'/}"
[[ $stack_id == arn:*:cloudformation:"$region":"$account":stack/InfraStack/* ]] || fail 'Unexpected stack ARN.'
[[ ${protected,,} == false ]] || fail 'InfraStack is protected or its protection status could not be verified.'

# Verify this is the store stack, not another application with the same name.
resources=$(aws_target cloudformation list-stack-resources --stack-name "$stack_id" \
  --query "StackResourceSummaries[?ResourceType=='AWS::ApiGatewayV2::Api' && starts_with(LogicalResourceId, 'ProductsApi')].LogicalResourceId | [0]" --output text)
[[ $resources == ProductsApi* ]] || fail 'InfraStack does not match the store API.'

confirmation="$account/$region/InfraStack"
printf '\nDelete dev InfraStack (%s)? This permanently removes its dev tables, queues and logs.\n' "$status"
printf 'The bootstrap stack and any previously retained resources are not removed.\n'
read -r -p "Type $confirmation to continue: " answer
[[ $answer == "$confirmation" ]] || fail 'Confirmation did not match. Nothing deleted.'

if [[ $status != DELETE_IN_PROGRESS ]]; then
  aws_target cloudformation delete-stack --stack-name "$stack_id"
fi
aws_target cloudformation wait stack-delete-complete --stack-name "$stack_id"
printf 'Deleted dev InfraStack. CDKToolkit was left untouched.\n'
