#!/usr/bin/env bash
set -euo pipefail

# This script is intended to run inside the Muse-hosted Space build VM.

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"

require_file() {
  if [[ ! -f "$1" ]]; then
    printf 'MISSING: %s\n' "$1" >&2
    exit 2
  fi
}

command -v bun >/dev/null 2>&1 || {
  echo "Bun is required in the Muse Space build environment." >&2
  exit 2
}

# These are host-provisioned artifacts, not public npm packages.
require_file "/opt/hatch/skills/spaces/ts-runtime/dist/space-sdk.tgz"
require_file "/home/hatch/workspace/space-deps/muse/dbcbef5279ca43f741c22090b70270ed06ae62713bc9dd82ca9e2d4d3269be0957e043296df95c74182b813a17da3ef507762fba02bf347dc119493e13fa7f17.tgz"
if [[ ! -f "$ROOT/server/.generated/privileged.contract.ts" && ! -f "$ROOT/server/.generated/privileged.contract.d.ts" && ! -f "$ROOT/server/.generated/privileged.contract.js" ]]; then
  echo "MISSING: server/.generated/privileged.contract (host-generated TypeScript contract)" >&2
  exit 2
fi

echo "Installing against the host-provisioned Space SDK and icon bundle..."
bun install --frozen-lockfile

echo "Typechecking client and server against the real generated host contracts..."
bun run typecheck

echo "Building the actual Space client and server artifacts..."
bun run build

echo "SPACE_SDK_HOST_VALIDATION=PASS"
