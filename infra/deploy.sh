#!/usr/bin/env bash
# Updates the running Docker Compose stack on the server after `git pull`.
# Invoked by `/home/telkens/.local/bin/deploy-mostsaver` (GitHub Actions SSH)
# or by hand on the server (`./infra/deploy.sh`).
set -euo pipefail

BEFORE="${1:-}"
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
AFTER="$(git -C "$ROOT" rev-parse HEAD)"

cd "$ROOT/infra"

echo "==> Deploying commit ${AFTER:0:7} (previous: ${BEFORE:+${BEFORE:0:7}}${BEFORE:-none})"

# Pull the latest app images from GHCR (fast no-op when an image did not change).
docker compose pull web ytdlp

# Reconcile services (only containers whose image or config changed are recreated)
# and wait until every service with a healthcheck reports healthy.
if ! docker compose up -d --remove-orphans --wait --wait-timeout 120; then
  echo "==> Deploy failed; container status and recent logs:" >&2
  docker compose ps >&2
  docker compose logs --tail=40 web ytdlp >&2
  exit 1
fi

# Caddy does not pick up a replaced Caddyfile on reload (infra/README.md):
# restart proxy whenever infra/Caddyfile changed in this update.
if [ -n "$BEFORE" ] && [ "$BEFORE" != "$AFTER" ] && \
   git -C "$ROOT" diff --name-only "$BEFORE" "$AFTER" -- infra/Caddyfile | grep -q .; then
  echo "==> infra/Caddyfile changed; restarting proxy"
  docker compose restart proxy
fi

# Remove superseded image layers so small VPS disks do not fill up over time.
docker image prune -f >/dev/null

docker compose ps
echo "==> Deploy complete (${AFTER:0:7})"
