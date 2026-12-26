#!/usr/bin/env bash
# Package the Node service for a single persistent host. Supply secrets on the host.
set -euo pipefail
umask 077
cd "$(dirname "$0")/../server"
mkdir -p ../outputs
archive=$(mktemp ../outputs/.cricedge-api.XXXXXX)
trap 'rm -f "$archive"' EXIT

# Keep this list narrow. A git archive would include the legacy client key and
# user import, and could miss new source files in a local preview.
files=(
  package.json package-lock.json index.js seedAdmin.js socketInstance.js
  scripts/fix-agent-base.js scripts/migrate_subscription_payments.js
  prisma.config.ts prisma/schema.prisma
  data/league_rules.json data/ended_matches_cache.json data/ended_toss_cache.json
  data/polymarket-cricket.json.gz data/verified_toss_results.json data/toss_dataset.json
)
for file in "${files[@]}"; do
  [[ -f "$file" && ! -L "$file" ]] || { echo "Missing or unsafe file: $file" >&2; exit 1; }
done
{
  printf '%s\0' "${files[@]}"
  find config db lib middleware routes services shared utils -type f \
    \( -name '*.js' -o -name '*.mjs' -o -name '*.cjs' \) ! -name '*.test.*' -print0
  find prisma/migrations -type f \( -name migration.sql -o -name migration_lock.toml \) -print0
} | COPYFILE_DISABLE=1 tar -czf "$archive" --null -T -
mv "$archive" ../outputs/cricedge-api.tar.gz
echo 'Created outputs/cricedge-api.tar.gz'
