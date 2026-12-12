#!/bin/sh
# Packaged services accept only the location covered by their persistent report volume.
set -eu
mount=$1
shift
if [ "${REPORT_ROOT:-}" != /var/lib/starterkit/reports ] || ! mountpoint -q "$mount"; then
  export REPORT_ROOT=
fi
exec "$@"
