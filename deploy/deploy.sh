#!/usr/bin/env bash
set -euo pipefail

if [[ $# != 2 || ! "$2" =~ ^[0-9a-f]{40}$ ]]; then
  echo "Usage: bash deploy/deploy.sh /absolute/path/to/production.env RELEASE_SHA" >&2
  exit 2
fi
env_file=$1
export RELEASE_TAG=$2
deploy_dir=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)

# The environment file and this lock must live in a stable directory across releases.
exec 9>"${env_file}.lock"
flock 9

compose=(docker compose --env-file "$env_file" --file "$deploy_dir/compose.yaml")
"${compose[@]}" pull postgres migrate api web
"${compose[@]}" up -d --wait postgres
"${compose[@]}" run --rm -T migrate
"${compose[@]}" up -d --wait api web

site_address=$("${compose[@]}" config --format json | jq -er '.services.web.environment.SITE_ADDRESS')
curl --fail --silent --show-error --retry 8 --retry-all-errors --retry-delay 3 \
  "https://${site_address}/api/health" | jq -e '.status == "ok"' > /dev/null
curl --fail --silent --show-error "https://${site_address}/" > /dev/null
