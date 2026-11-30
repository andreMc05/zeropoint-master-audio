#!/usr/bin/env bash
# Start the ZeroPoint Audio dev server (http://127.0.0.1:5173).
set -euo pipefail

cd "$(dirname "$0")"

if ! command -v node >/dev/null 2>&1; then
  echo "Node.js is required (>= 20.19). Install it, then run this script again." >&2
  exit 1
fi

if ! command -v npm >/dev/null 2>&1; then
  echo "npm is required. Install Node.js, then run this script again." >&2
  exit 1
fi

node -e '
const [major, minor] = process.versions.node.split(".").map(Number);
if (major < 20 || (major === 20 && minor < 19)) {
  console.error("Node " + process.versions.node + " is too old. Need >= 20.19.");
  process.exit(1);
}
'

if [[ ! -d node_modules ]]; then
  npm ci
fi

exec npm run dev
