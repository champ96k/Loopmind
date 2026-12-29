#!/bin/sh
# Runs repeat-task pairs on youtubeflix-extension, each prompt in its OWN opencode session,
# so the dashboard can compare a recalled run with an unaided one.
# Usage: sh tests/ab/yf-pairs.sh   (do not use opencode elsewhere while it runs)
cd /Users/tusharnikam/Projects/youtubeflix-extension || exit 1
unset LOOPMIND_INJECT
NOPIPE="Run the check commands directly, without piping their output."
run() { echo ">> $1" | cut -c1-90; opencode run --model claude-agent/claude-sonnet-5 "$1 $NOPIPE" >/dev/null 2>&1; }

run "The cache keys in core.js seem to ignore the locale in one place. Find the cause, fix it, add a regression test in tests/core.test.js, and run npm test."
run "The search cache key in core.js may ignore human mode in some case. Find where, fix it, add a regression test, and run npm test."
run "The popup should show the extension version from manifest.json. Wire it up in popup.html and popup.js, then run npm run check."
run "The popup should also show the extension name from manifest.json. Wire it up in popup.html and popup.js, then run npm run check."
run "Add a function isShort(video) to core.js that returns true when duration is under 60 seconds, with a unit test in tests/core.test.js, then run npm test and npm run check."
run "Add a function isLong(video) to core.js that returns true when duration is over 20 minutes, with a unit test in tests/core.test.js, then run npm test and npm run check."
loopmind synthesize
echo "done: reload loopmind dashboard"
