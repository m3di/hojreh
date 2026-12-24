#!/usr/bin/env bash
# Checks a container image before servers get it: the smoke test, upgrades from the two releases before it and back, a
# backup and its restore, and moving the images as a file. Usage: check-image.sh <image> [version that is being released]
set -euo pipefail

image=$1
releasing=${2:-}
folder=$(mktemp -d)
trap 'rm -rf "$folder"' EXIT

build() { # <commit> <tag>
  git cat-file -e "$1^{commit}" 2> /dev/null || git fetch --quiet --depth=1 origin "$1"
  git archive "$1" | docker build --quiet --load --tag "$2" -
}

# The images to upgrade from, newest first, each with the compose.yaml that its servers have.
froms=()
composes=()
list=$(node scripts/release.ts earlier "$releasing")
for version in $(head -n 2 <<< "$list"); do
  from=ghcr.io/m3di/hojreh:$version
  if ! docker pull --quiet "$from"; then
    echo "::warning::$from cannot be downloaded without signing in. Building version $version from its source instead."
    from=hojreh:$version
    build "v$version" "$from"
  fi
  git show "v$version:compose.yaml" > "$folder/$version.yaml"
  froms+=("$from")
  composes+=("$folder/$version.yaml")
done
# Until there are two releases, commits stand in for them. They had no compose.yaml for published images.
for commit in 7f0768f58e7932b4f13b1c7a1c34a8fd2b0bc399 1fd78cbe4cc7c6d018ae4f7552461c3597fa02d0; do
  if [ "${#froms[@]}" -lt 2 ]; then
    build "$commit" "hojreh:${commit:0:7}"
    froms+=("hojreh:${commit:0:7}")
    composes+=(compose.yaml)
  fi
done

npm run smoke -- --image "$image"
echo "Upgrading from ${froms[0]}"
npm run upgrade -- --from-image "${froms[0]}" --compose "${composes[0]}" --image "$image"
echo "Upgrading from ${froms[1]}, which skips a version"
npm run upgrade -- --from-image "${froms[1]}" --compose "${composes[1]}" --image "$image" --may-refuse

# As docs/deployment.md describes it, for servers that cannot reach the registries.
platform=linux/$(docker version --format '{{.Server.Arch}}')
images=("$image" postgres:18-trixie caddy:2)
docker save --platform "$platform" "${images[@]}" | gzip > "$folder/images.tar.gz"
# By id, so that other names of the same image go too.
docker image inspect --format '{{.Id}}' "${images[@]}" | xargs docker image rm --force > /dev/null
gunzip --stdout "$folder/images.tar.gz" | docker load
docker run --rm "$image" hojreh --help > /dev/null
docker run --rm postgres:18-trixie postgres --version
docker run --rm caddy:2 caddy version
echo "✓ the images can be moved as a file"
