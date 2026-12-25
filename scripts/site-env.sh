# Sourced by the scripts of the website: goes to site/ and installs its packages when they are
# missing or older than the lockfile.
# shellcheck shell=bash
cd "$(dirname "${BASH_SOURCE[0]}")/../site" || exit 1
node -e 'const [a, b] = process.versions.node.split("."); process.exit(a > 22 || (a == 22 && b >= 18) ? 0 : 1)' 2>/dev/null || {
    echo "Node.js 22.18 or newer is needed: https://nodejs.org" >&2
    exit 1
}
if [ ! -e node_modules/.package-lock.json ] || [ package-lock.json -nt node_modules/.package-lock.json ]; then
    echo "installing packages ..."
    npm ci --no-progress --loglevel=error || exit 1
    touch node_modules/.package-lock.json
fi
