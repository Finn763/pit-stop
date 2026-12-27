#!/bin/sh
# Compatibility entry point. Node runs the same guard cases on all hosts.
set -eu
dir=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
if [ ! -x "$dir/block-destructive" ]; then
  echo 'FAIL hooks/block-destructive requires executable permissions' >&2
  exit 1
fi
exec node --test --test-name-pattern='^guard ' "$dir/../test/adapters.test.mjs"
