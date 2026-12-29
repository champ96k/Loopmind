#!/bin/sh
cd "$(dirname "$0")/../.." || exit 1
rm -f tests/ab/firm.done
unset LOOPMIND_INJECT
for shape in fields rules defaults; do
  node tests/ab/run.ts "${1:-6}" claude-agent/claude-sonnet-5 "tests/ab/f-midrun-$shape.json" "$shape" > "tests/ab/f-midrun-$shape.log" 2>&1
done
date > tests/ab/firm.done
