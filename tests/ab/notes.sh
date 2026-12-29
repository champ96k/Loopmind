#!/bin/sh
# Generated AGENTS.md notes vs no memory vs Loopmind recall, three task classes. Sequential: no other opencode meanwhile.
cd "$(dirname "$0")/../.." || exit 1
rm -f tests/ab/notes.done
unset LOOPMIND_INJECT
for shape in fields rules defaults; do
  AB_NOTES=1 node tests/ab/run.ts "${1:-6}" claude-agent/claude-sonnet-5 "tests/ab/n-$shape.json" "$shape" > "tests/ab/n-$shape.log" 2>&1
done
date > tests/ab/notes.done
