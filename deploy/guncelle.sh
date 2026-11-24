#!/bin/sh
# Elle calistirilir (otomatik deploy yok): GitHub'dan cek, yeniden derle, baslat.
# Kullanim (VDS): /opt/discord-okey/deploy/guncelle.sh
set -eu
cd "$(dirname "$0")/.."
test -f deploy/.env || { echo "deploy/.env yok (bkz. deploy/.env.example)"; exit 1; }
git fetch --quiet origin
git merge --ff-only origin/master
echo "Surum: $(git log --oneline -1)"
cd deploy
docker compose build --pull
docker compose up -d
docker image prune -f --filter label=com.docker.compose.project=okey >/dev/null
sleep 3
docker compose ps
curl -fsS -o /dev/null -w "web: %{http_code}\n" http://127.0.0.1:3010/ || echo "UYARI: web yanit vermedi"
