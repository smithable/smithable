#!/bin/bash
# Chromium's system packages, mostly fonts (T6947): browser-packages.sh FOLDER
# Installs the .deb files in FOLDER, which the action keeps in GitHub's cache. When there are none, or they do
# not install, they are fetched into it first. apt leaves a mirror that stalls but not one that is slow, so the
# first try has a time limit, and the second goes on from the next address in the runner image's own list, up
# to the step's limit. What the first try fetched in full is kept.
set -euo pipefail
debs=$1 mirrors=${APT_MIRRORS:-/etc/apt/apt-mirrors.txt}

install() { compgen -G "$debs/*.deb" > /dev/null && sudo dpkg -i "$debs"/*.deb; }

# fetch SECONDS-FOR-THE-LISTS SECONDS-FOR-THE-PACKAGES (0: no limit)
fetch() {
  local said names
  sudo timeout "$1" apt-get update || return 1
  # Playwright names what is missing, and exits 1 when something is.
  said=$(pnpm exec playwright install-deps --dry-run chromium) || true
  if [[ $said == *"All system dependencies are installed."* ]]; then exit 0; fi
  names=$(sed -n 's/^  \([a-z0-9][a-z0-9.+:-]*\)$/\1/p' <<< "$said")
  [ -n "$names" ] || { echo "Playwright names no packages: $said"; return 1; }
  # shellcheck disable=SC2086 # one word per package
  sudo timeout "$2" apt-get install -y --no-install-recommends --download-only -o Dir::Cache::archives="$debs" $names
}

if install; then exit 0; fi
rm -rf "$debs"
mkdir -p "$debs/partial"
if ! fetch "${LISTS_LIMIT:-60}" "${PACKAGES_LIMIT:-90}"; then
  echo "::warning::The first package mirror was too slow or failed; trying the next one (T6947)."
  if [ -f "$mirrors" ] && [ "$(wc -l < "$mirrors")" -gt 1 ]; then sudo sed -i '/priority:1$/d' "$mirrors"; fi
  fetch 0 0
fi
# Only whole packages, readable by the step that saves the cache.
sudo rm -rf "$debs/partial" "$debs/lock"
sudo chown -R "$(id -u)" "$debs"
install
