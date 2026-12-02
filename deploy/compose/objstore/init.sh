#!/bin/sh
# Starts Garage, then (idempotently) assigns the layout, creates the
# sessions bucket and imports the development key the services use.
set -e
garage server &
pid=$!
for _ in $(seq 1 60); do garage status >/dev/null 2>&1 && break; sleep 1; done
node="$(garage node id -q 2>/dev/null | cut -d@ -f1)"
garage layout assign -z dc1 -c 2G "$node" >/dev/null 2>&1 || true
ver="$(garage layout show 2>/dev/null | sed -n 's/.*apply --version \([0-9]*\).*/\1/p' | head -1)"
[ -n "$ver" ] && garage layout apply --version "$ver" >/dev/null 2>&1 || true
garage bucket create "${S3_BUCKET:-sessions}" >/dev/null 2>&1 || true
garage key import --yes -n dev "$S3_ACCESS_KEY" "$S3_SECRET_KEY" >/dev/null 2>&1 || true
garage bucket allow --read --write --owner "${S3_BUCKET:-sessions}" --key dev >/dev/null 2>&1 || true
echo "garage: bucket ${S3_BUCKET:-sessions} ready"
wait $pid
