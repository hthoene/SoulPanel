#!/usr/bin/env bash
# Measures how fast the website is: goals G1 to G6 of the specification, with the real build.
# Not part of the check, since times hang on the machine; sizes (G7 to G11) are held there.
# usage: scripts/speed.sh [<rounds>]. CHROMIUM names the browser.
. "$(dirname "$0")/site-env.sh"
node build.mjs | grep "^Until" || exit 1
exec node tests/speed/run.ts "${CHROMIUM:-$(command -v chromium || command -v google-chrome)}" "$@"
