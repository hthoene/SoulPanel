#!/usr/bin/env bash
# Builds the service as one file with the website in it, for x86-64 and ARM, and its container image.
#
# usage: image.sh            the programs, target/image/soulpanel-service-<architecture>, and the image
#                            for this computer if docker, podman or buildah is there
#        image.sh archive    the programs, and one image for all architectures as the file
#                            target/image/soulpanel.tar. Needs podman or buildah
#        image.sh push       hands that file as it is to the registry, as IMAGE:VERSION, and prints the
#                            digest. A tag that is there is never replaced; if it is the same image,
#                            that is fine. Needs skopeo, logged in
#        image.sh follow     lets the tag of the main version, such as :0, lead to IMAGE:VERSION, which
#                            is what `docker compose up -d --pull always` follows
#
# IMAGE is the name without a tag (default ghcr.io/hthoene/soulpanel), VERSION the version of the
# repository, ARCHITECTURES which are built (amd64 arm64). PROFILE as for package.sh.
set -uo pipefail
. "$(dirname "$0")/env.sh"
set -e

number=$(PYTHONPATH=scripts python3 -c 'from project import VERSION; print(VERSION)')
version=${VERSION:-$number}
image=${IMAGE:-ghcr.io/hthoene/soulpanel}
profile=${PROFILE:-release}
folder=$TARGET/image
archive=$folder/soulpanel.tar
read -ra architectures <<<"${ARCHITECTURES:-amd64 arm64}"
declare -A triples=([amd64]=x86_64-unknown-linux-musl [arm64]=aarch64-unknown-linux-musl)
# The same tools as release.sh takes. zig compiles the C parts of the cryptography and links.
TOOLS=${XDG_CACHE_HOME:-$HOME/.cache}/soulshale-plugin-tools/release

fail() {
    echo "$1" >&2
    exit 1
}

programs() {
    local architecture targets=()
    rm -rf "$folder"
    mkdir -p "$folder/site"
    folder=$(realpath "$folder")
    [ -d "$TOOLS/zig/ziglang" ] ||
        python3 -m pip install --quiet --no-deps --target "$TOOLS/zig" ziglang==0.14.1
    [ -x "$TOOLS/bin/cargo-zigbuild" ] || CARGO_TARGET_DIR=$TARGET/tools-cargo-zigbuild cargo install \
        --debug --locked --root "$TOOLS" --version 0.24.1 cargo-zigbuild
    for architecture in "${architectures[@]}"; do
        targets+=("--target=${triples[$architecture]}")
    done
    rustup target add "${targets[@]#--target=}"

    (. scripts/site-env.sh && npm run --silent build)
    cp -r site/dist "$folder/site/1"
    python3 scripts/licences.py site/node_modules >"$folder/site/1/licences.txt"
    (cd "$folder/site" && find . -type f -print0 | sort -z | xargs -0 sha256sum) >"$folder/site.sha256"

    PATH=$TOOLS/bin:$PATH CARGO_ZIGBUILD_ZIG_PATH=$TOOLS/zig/ziglang/zig SITE=$folder/site \
        cargo zigbuild --locked --profile "$profile" -p soulpanel-service "${targets[@]}"
    for architecture in "${architectures[@]}"; do
        cp "$TARGET/${triples[$architecture]}/$profile/soulpanel-service" \
            "$folder/soulpanel-service-$architecture"
    done
    rm -r "$folder/site"
    cp deploy/Dockerfile "$folder/"
    ls -l "$folder"/soulpanel-service-*
}

# The same commit gives the same image, whenever it is built.
about=(--build-arg "VERSION=$version" --build-arg "REVISION=$(git rev-parse HEAD)")
of_commit=(--timestamp "$(git log -1 --format=%ct)")

here() {
    local builder machine
    builder=$(basename "$(command -v docker || command -v podman || command -v buildah || echo none)")
    [ "$builder" != none ] || return 0
    case $(uname -m) in aarch64 | arm64) machine=arm64 ;; *) machine=amd64 ;; esac
    "$builder" build --platform "linux/$machine" --build-arg "TARGETARCH=$machine" "${about[@]}" \
        -t "$image:$version" -t "$image:${number%%.*}" "$folder"
}

all_in_one() {
    local builder list=localhost/soulpanel-all
    builder=$(basename "$(command -v podman || command -v buildah || fail "podman or buildah is needed")")
    "$builder" manifest rm "$list" 2>/dev/null || true
    "$builder" build --platform "$(printf ',linux/%s' "${architectures[@]}" | cut -c2-)" "${about[@]}" \
        "${of_commit[@]}" --manifest "$list" "$folder"
    "$builder" manifest push --all "$list" "oci-archive:$archive"
    ls -l "$archive"
}

push() {
    local said own digest=$folder/digest
    [ -f "$archive" ] || fail "$archive is missing: scripts/image.sh archive"
    own=$(skopeo inspect --raw "oci-archive:$archive" | sha256sum)
    if said=$(skopeo inspect --raw "docker://$image:$version" 2>&1); then
        if [ "$(skopeo inspect --raw "docker://$image:$version" | sha256sum)" = "$own" ]; then
            echo "$image:$version@sha256:${own%% *} is there already"
            return
        fi
        fail "$image:$version is there already, and versions are never replaced"
    fi
    grep -qiE 'manifest unknown|name unknown|not found' <<<"$said" || fail "$said"
    skopeo copy --all --preserve-digests --digestfile "$digest" "oci-archive:$archive" \
        "docker://$image:$version"
    echo "$image:$version@$(cat "$digest")"
}

follow() {
    [[ $version != *-* ]] || fail "$version is a trial, which nobody follows"
    skopeo copy --all --preserve-digests "docker://$image:$version" "docker://$image:${version%%.*}"
}

case ${1:-} in
"") programs && here ;;
archive) programs && all_in_one ;;
push) push ;;
follow) follow ;;
*) fail "usage: $0 [archive | push | follow]" ;;
esac
