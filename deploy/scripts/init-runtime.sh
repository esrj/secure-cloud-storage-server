#!/bin/sh
# Create the runtime folder: TLS certificates for the Cloud Server and the TA, the SFTP host key,
# and config files from the templates. Files that already exist are kept.
# Usage: deploy/scripts/init-runtime.sh <server public IP or DNS name>
set -eu
HOST="${1:?usage: init-runtime.sh <server public IP or DNS name>}"
DEPLOY_DIR="$(cd "$(dirname "$0")/.." && pwd)"
RT="${SCS_RUNTIME:-$DEPLOY_DIR/runtime}"

mkdir -p "$RT/server/config" "$RT/server/certs" "$RT/server/ssh" "$RT/server/blockchain" \
  "$RT/server/uploads" "$RT/ta/data"

case "$HOST" in
  *[!0-9.]*) SAN="DNS:$HOST" ;;
  *) SAN="IP:$HOST" ;;
esac

make_cert() {
  if [ -f "$1/tls.key" ] && [ -f "$1/tls.crt" ]; then
    echo "keep   $1/tls.crt"
    return
  fi
  openssl req -x509 -newkey rsa:2048 -nodes -days 825 -subj "/CN=$HOST" \
    -addext "subjectAltName=$SAN,DNS:localhost,DNS:server,DNS:ta" \
    -keyout "$1/tls.key" -out "$1/tls.crt" 2>/dev/null
  chmod 600 "$1/tls.key"
  echo "create $1/tls.crt ($SAN)"
}
make_cert "$RT/server/certs"
make_cert "$RT/ta/data"

if [ -f "$RT/server/ssh/id_ed25519" ]; then
  echo "keep   $RT/server/ssh/id_ed25519"
else
  ssh-keygen -q -t ed25519 -N "" -C "scs-sftp-host" -f "$RT/server/ssh/id_ed25519"
  echo "create $RT/server/ssh/id_ed25519"
fi

copy_template() {
  if [ -f "$2" ]; then
    echo "keep   $2"
  else
    cp "$1" "$2"
    chmod 600 "$2"
    echo "create $2${3:+ ($3)}"
  fi
}
copy_template "$DEPLOY_DIR/templates/server.local.yaml" "$RT/server/config/local.yaml" "replace every CHANGE_ME"
copy_template "$DEPLOY_DIR/templates/ta.env" "$RT/ta/data/.env"

echo
echo "Next: copy wallet.key and abi.json into $RT/server/blockchain/"
echo "Then: sudo chown -R 1000:1000 \"$RT\"   (both containers run as uid 1000)"
