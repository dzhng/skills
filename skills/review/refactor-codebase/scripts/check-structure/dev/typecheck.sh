#!/bin/sh
# Type-checks the port. Node only strips types, so nothing else checks them.
# TypeScript and Node's types are installed once into a cache outside the repo.
set -e
here=$(cd "$(dirname "$0")/.." && pwd)
cache="${TMPDIR:-/tmp}/check-structure-typecheck"
if [ ! -x "$cache/node_modules/.bin/tsc" ]; then
  npm install --silent --no-save --prefix "$cache" typescript@5.9.3 @types/node@24.10.1 >/dev/null
fi
exec "$cache/node_modules/.bin/tsc" -p "$here" --typeRoots "$cache/node_modules/@types"
