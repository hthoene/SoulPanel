#!/usr/bin/env bash
# Builds the service as one file with the website in it, target/image/soulpanel-service, and the
# container image from it. Nothing is pushed.
#
# IMAGE names the image (default ghcr.io/hthoene/soulpanel:<version>), BUILDER the program that
# builds it: docker, podman or buildah; `none` leaves the image out. PROFILE as for package.sh.
set -euo pipefail
. "$(dirname "$0")/env.sh"

triple=x86_64-unknown-linux-musl
version=$(PYTHONPATH=scripts python3 -c 'from project import VERSION; print(VERSION)')
image=${IMAGE:-ghcr.io/hthoene/soulpanel:$version}
profile=${PROFILE:-release}
folder=$TARGET/image
rm -rf "$folder"
mkdir -p "$folder/site"
folder=$(realpath "$folder")

# The compiler for the C parts of the cryptography.
command -v musl-gcc >/dev/null || {
    echo "musl-gcc is needed (Debian: apt install musl-tools)" >&2
    exit 1
}
rustup target list --installed | grep -qx "$triple" || rustup target add "$triple"

(. scripts/site-env.sh && npm run --silent build)
cp -r site/dist "$folder/site/1"
python3 scripts/licences.py site/node_modules >"$folder/site/1/licences.txt"
(cd "$folder/site" && find . -type f -print0 | sort -z | xargs -0 sha256sum) >"$folder/site.sha256"

SITE=$folder/site cargo build --locked --profile "$profile" --target "$triple" -p soulpanel-service
cp "$TARGET/$triple/$profile/soulpanel-service" "$folder/"
rm -r "$folder/site"
cp deploy/Dockerfile "$folder/"
ls -l "$folder/soulpanel-service"

builder=${BUILDER:-$(basename "$(command -v docker || command -v podman || command -v buildah || echo none)")}
[ "$builder" = none ] || "$builder" build --platform linux/amd64 -t "$image" "$folder"
