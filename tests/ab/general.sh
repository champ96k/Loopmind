#!/bin/sh
# Generalized note (sibling directories named), two injection modes x three task classes. Sequential.
cd "$(dirname "$0")/../.." || exit 1
rm -f tests/ab/general.done
for mode in prompt midrun; do
  for shape in fields rules defaults; do
    LOOPMIND_INJECT=$mode node tests/ab/run.ts "${1:-6}" claude-agent/claude-sonnet-5 "tests/ab/g-$mode-$shape.json" "$shape" > "tests/ab/g-$mode-$shape.log" 2>&1
  done
done
date > tests/ab/general.done
