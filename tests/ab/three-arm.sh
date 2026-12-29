#!/bin/sh
# Three arms (no memory / AGENTS.md / Loopmind) on three task classes. Sequential: do not use opencode meanwhile.
cd "$(dirname "$0")/../.." || exit 1
rm -f tests/ab/three-arm.done
unset LOOPMIND_INJECT
for shape in fields rules defaults; do
  AB_FILE=1 node tests/ab/run.ts "${1:-6}" claude-agent/claude-sonnet-5 "tests/ab/t-$shape.json" "$shape" > "tests/ab/t-$shape.log" 2>&1
done
date > tests/ab/three-arm.done
