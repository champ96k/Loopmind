#!/bin/sh
# Release check: pack the bundle, install the tarball in an empty folder, and drive it the way a new user would.
# Usage: pnpm bundle && sh scripts/smoke.sh
set -e
ROOT=$(cd "$(dirname "$0")/.." && pwd)
W=$(mktemp -d)
(cd "$ROOT/release" && npm pack --pack-destination "$W" >/dev/null 2>&1)
mkdir "$W/install" && cd "$W/install" && npm init -y >/dev/null && npm install "$W"/loopmind-*.tgz >/dev/null 2>&1
L="$W/install/node_modules/.bin/loopmind"
P="$W/project"; mkdir -p "$P/.claude" "$P/.cursor" "$P/.codex"; cd "$P"
echo '{ // comments are allowed
  "model": "x/y",
}' > opencode.jsonc
$L init >/dev/null
$L install | grep -c connected | grep -q 4 || { echo "FAIL: not all four agents connected"; exit 1; }
echo '{"session_id":"s","cwd":"'"$P"'","prompt":"hello"}' | node "$W/install/node_modules/loopmind/dist/hook.js" claude UserPromptSubmit
echo '{"conversation_id":"c","workspace_roots":["'"$P"'"],"prompt":"hello"}' | node "$W/install/node_modules/loopmind/dist/hook.js" cursor beforeSubmitPrompt | grep -q continue || { echo "FAIL: cursor reply"; exit 1; }
[ "$(wc -l < .loopmind/traces/current.jsonl)" -ge 2 ] || { echo "FAIL: hooks recorded nothing"; exit 1; }
$L doctor | grep -q "No problems" || { echo "FAIL: doctor"; exit 1; }
node "$W/install/node_modules/loopmind/dist/index.js" dashboard --port 47999 >/dev/null 2>&1 & D=$!
sleep 2
curl -sf http://127.0.0.1:47999/ >/dev/null && curl -sf http://127.0.0.1:47999/api/runs >/dev/null || { kill $D; echo "FAIL: dashboard"; exit 1; }
kill $D
echo "smoke test passed"
