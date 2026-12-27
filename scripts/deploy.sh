#!/bin/sh
# Uploads dist/ to the web host over SSH. Set DEPLOY_TO in .env to the login that NFSN's "SSH/SFTP
# Information" box shows, as DEPLOY_TO=member_site@ssh.example.com.
set -eu
cd "$(dirname "$0")/.."
if [ -f .env ]; then
  # shellcheck source=/dev/null
  . ./.env
fi
: "${DEPLOY_TO:?Set DEPLOY_TO in .env to the SSH login, as member_site@ssh.example.com}"
dest="${DEPLOY_TO}:/home/public/"

# .well-known belongs to the host, which uses it to renew the TLS certificate. _headers is for other
# hosts.
upload() {
  rsync -rlt --compress --chmod=D755,F644 --exclude=/.well-known --exclude=/_headers "$@" \
    dist/ "${dest}"
}

# New files go up first and the page last, so that the page online never asks for data that isn't
# there yet. Then the old versions go, so they don't pile up.
upload --exclude=/index.html --exclude=/index.html.br
upload --delete-after
echo "Uploaded dist/ to ${dest}"
