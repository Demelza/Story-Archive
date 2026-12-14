#!/bin/sh
# Compatibility entry point. Setup also refreshes import dependencies.
set -eu
exec "$(dirname "$0")/install.sh" "$@"
