#!/bin/sh
# Downside of a generated rule: an unrelated task, and a task that looks similar but needs a different fix.
cd "$(dirname "$0")/../.." || exit 1
rm -f tests/ab/risk.done
unset LOOPMIND_INJECT
for kind in unrelated wrong; do
  AB_RISK=$kind node tests/ab/run.ts "${1:-8}" claude-agent/claude-sonnet-5 "tests/ab/r-$kind.json" rules > "tests/ab/r-$kind.log" 2>&1
done
date > tests/ab/risk.done
