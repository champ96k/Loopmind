#!/bin/sh
# Runs the four recall configurations back to back (they share one OpenCode service, so not in parallel).
#   sh tests/ab/matrix.sh [pairs=10] [model]
cd "$(dirname "$0")/../.." || exit 1
PAIRS=${1:-10}
MODEL=${2:-claude-agent/claude-sonnet-5}
for MODE in midrun prompt; do
  for SHAPE in fields rules; do
    LOOPMIND_INJECT=$MODE node tests/ab/run.ts "$PAIRS" "$MODEL" "tests/ab/m-$MODE-$SHAPE.json" "$SHAPE" > "tests/ab/m-$MODE-$SHAPE.log" 2>&1
  done
done
echo finished > tests/ab/matrix.done
