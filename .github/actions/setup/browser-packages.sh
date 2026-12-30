#!/bin/bash
# Chromium's system packages, mostly fonts (T6947): browser-packages.sh FOLDER
# Installs the .deb files in FOLDER, which the action keeps in GitHub's cache, when they are all there and whole
# by the list of checksums beside them: a font that is missing fails nothing, it only draws other pictures.
# Otherwise they are fetched into it first. apt leaves a mirror that stalls but not one that is slow, so each
# of the two tries has a time limit, and the second asks Ubuntu's main archive instead of Azure's copy. What the
# first fetched in full is kept. The four limits, seven minutes together, leave the step's ten room to install.
set -euo pipefail
debs=$1 apt=${APT_DIR:-/etc/apt} sums=packages.sha256
read -r -a limits <<< "${LIMITS:-60 90 90 180}"

whole() { [ -s "$debs/$sums" ] && (cd "$debs" && sha256sum --check --strict --quiet "$sums"); }
install() { sudo dpkg -i "$debs"/*.deb; }

# fetch SECONDS-FOR-THE-LISTS SECONDS-FOR-THE-PACKAGES
fetch() {
  local said names
  sudo timeout -k 5 "$1" apt-get update || return 1
  # Playwright names what is missing, and exits 1 when something is.
  said=$(pnpm exec playwright install-deps --dry-run chromium) || true
  if [[ $said == *"All system dependencies are installed."* ]]; then exit 0; fi
  names=$(sed -n 's/^  \([a-z0-9][a-z0-9.+:-]*\)$/\1/p' <<< "$said")
  [ -n "$names" ] || { echo "Playwright names no packages: $said"; return 1; }
  # shellcheck disable=SC2086 # one word per package
  sudo timeout -k 5 "$2" apt-get install -y --no-install-recommends --download-only -o Dir::Cache::archives="$debs" $names
}

if whole && install; then exit 0; fi
rm -rf "$debs"
mkdir -p "$debs/partial"
if ! fetch "${limits[0]}" "${limits[1]}"; then
  echo "::warning::The package mirror was too slow or failed; trying Ubuntu's main archive (T6947)."
  # In the image's list of mirrors, and in a source that names Azure's copy itself.
  sudo find "$apt" -type f \( -name apt-mirrors.txt -o -name '*.list' -o -name '*.sources' \) \
    -exec sed -i 's#http://azure\.archive\.ubuntu\.com#http://archive.ubuntu.com#g' {} +
  fetch "${limits[2]}" "${limits[3]}" || { echo "::error::The browser's packages could not be fetched in time from either archive."; exit 1; }
fi
# Only whole packages, readable by the step that saves the cache.
sudo rm -rf "$debs/partial" "$debs/lock"
sudo chown -R "$(id -u)" "$debs"
(cd "$debs" && sha256sum -- *.deb > "$sums")
install
