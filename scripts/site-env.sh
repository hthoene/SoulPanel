# Sourced by the scripts of the website: goes to site/ and installs its packages when they are
# missing or older than the lockfile. Of two that start side by side, one installs.
# shellcheck shell=bash
cd "$(dirname "${BASH_SOURCE[0]}")/../site" || exit 1
node -e 'process.exit(parseInt(process.versions.node) >= 24 ? 0 : 1)' 2>/dev/null || {
    echo "Node.js 24 or newer is needed: https://nodejs.org" >&2
    exit 1
}
exec {installing}<package-lock.json
! command -v flock >/dev/null || flock "$installing"
if [ ! -e node_modules/.package-lock.json ] || [ package-lock.json -nt node_modules/.package-lock.json ]; then
    echo "installing packages ..."
    npm ci --no-progress --loglevel=error || exit 1
    touch node_modules/.package-lock.json
fi
exec {installing}<&-
