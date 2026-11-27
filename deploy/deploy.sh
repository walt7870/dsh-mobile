#!/usr/bin/env bash
# Deploy DSH 随行 to a server with Docker and nginx/OpenResty in front (see README「部署」).
#   DEPLOY_SSH=root@your-server deploy/deploy.sh          build, upload, (re)start the container, check health
#   DEPLOY_SSH=root@your-server deploy/deploy.sh restart  restart only (e.g. after editing /etc/dsh-mobile/relay.env)
#   DEPLOY_SSH=root@your-server deploy/deploy.sh models   upload the speech model mirror (once; see packages/bridge/src/asr.ts)
set -euo pipefail
cd "$(dirname "$0")/.."
: "${DEPLOY_SSH:?set DEPLOY_SSH, e.g. DEPLOY_SSH=root@example.com}"
REMOTE=/opt/dsh-mobile
NAME=dsh-mobile-relay

restart_remote='
set -e
docker rm -f '"$NAME"' >/dev/null 2>&1 || true
docker run -d --name '"$NAME"' --restart unless-stopped \
  -p 127.0.0.1:18930:18930 \
  --env-file /etc/dsh-mobile/relay.env \
  -v /var/lib/dsh-mobile:/data \
  -v '"$REMOTE"'/current:/app:ro \
  -w /app --memory 256m --log-opt max-size=10m --log-opt max-file=3 \
  node:24-alpine node main.js >/dev/null
for i in $(seq 1 20); do curl -fsS http://127.0.0.1:18930/healthz >/dev/null 2>&1 && break; sleep 0.5; done
curl -fsS http://127.0.0.1:18930/healthz; echo
'

if [ "${1:-}" = restart ]; then
  ssh "$DEPLOY_SSH" "$restart_remote"
  exit 0
fi

if [ "${1:-}" = models ]; then
  dir="$(node scripts/fetch-asr-model.mjs)"
  id="$(basename "$dir")"
  ssh "$DEPLOY_SSH" "mkdir -p /var/lib/dsh-mobile/models/$id"
  scp -q "$dir/model.int8.onnx" "$dir/tokens.txt" "$DEPLOY_SSH":/var/lib/dsh-mobile/models/$id/
  ssh "$DEPLOY_SSH" "cd /var/lib/dsh-mobile/models/$id && sha256sum model.int8.onnx tokens.txt"
  exit 0
fi

node scripts/build-static.mjs
release="$(date +%Y%m%d%H%M%S)"
COPYFILE_DISABLE=1 tar --no-xattrs -czf /tmp/dsh-mobile-$release.tgz -C packages/relay/dist main.js -C ../../.. static
scp -q /tmp/dsh-mobile-$release.tgz "$DEPLOY_SSH":/tmp/
rm -f /tmp/dsh-mobile-$release.tgz
ssh "$DEPLOY_SSH" "
set -e
mkdir -p $REMOTE/releases/$release /var/lib/dsh-mobile /etc/dsh-mobile
tar -xzf /tmp/dsh-mobile-$release.tgz -C $REMOTE/releases/$release
rm -f /tmp/dsh-mobile-$release.tgz
ln -sfn $REMOTE/releases/$release $REMOTE/current
ls -1dt $REMOTE/releases/* | tail -n +6 | xargs -r rm -rf
"
ssh "$DEPLOY_SSH" "$restart_remote"
echo "deployed $release"
