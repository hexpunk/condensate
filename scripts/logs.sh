#!/bin/sh
# Copies the web host's logs into logs/, adding only what is new. Uses DEPLOY_TO from .env, as
# scripts/deploy.sh does.
set -eu
cd "$(dirname "$0")/.."
if [ -f .env ]; then
  # shellcheck source=/dev/null
  . ./.env
fi
: "${DEPLOY_TO:?Set DEPLOY_TO in .env to the SSH login, as member_site@ssh.example.com}"
mkdir -p logs
rsync -rt --compress "${DEPLOY_TO}:/home/logs/" logs/
ls -l logs
